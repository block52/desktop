package poker

import (
	"fmt"
	"math/rand"
	"runtime"
	"sync"
	"sync/atomic"
)

// All-in equity (#2810): the share of the pot each hand wins when the rest of
// the board is dealt from the cards nobody holds. This is display maths for
// clients, not game state: nothing here touches a Game, and nothing consensus
// reads it.
//
// It scores every runout with BestHandForVariant and FindWinners, the same
// functions showdown uses, so it cannot disagree with the engine about who
// wins a hand. The SDK keeps its own TypeScript PokerSolver.calculateMultiPlayerEquity;
// this is the Go counterpart and the two agree within Monte Carlo error
// (equity_test.go checks both against a corpus captured from the SDK).
//
// Tie accounting matches the SDK: a runout won by n hands credits each 1/n,
// and TiePercentage is the share of runouts that ended in any tie.

const (
	maxEquityHands = 10
	boardSize      = 5
	// exactRunoutLimit is the most runouts that are enumerated exactly. Past it
	// the answer is sampled. 50,000 covers everything from the flop on (45
	// choose 2 is 990) and a turn or river with any number of hands, and keeps
	// a call to a fraction of a second.
	exactRunoutLimit = 50_000
	// sampleChunk is how many sampled runouts one unit of work covers. Each
	// chunk has its own random stream, derived from the seed and the chunk's
	// number, so the result is the same however the chunks are shared out.
	sampleChunk = 512
	// shareUnits is divisible by every number of winners (1 to 10), so a split
	// pot is credited in whole units. Summing integers makes the total
	// independent of the order the workers finish in.
	shareUnits = 2520
)

// EquityInput describes the spot to evaluate.
type EquityInput struct {
	Variant GameVariant
	// Hands holds each player's hole cards: 2 for Texas Hold'em, 4 for Omaha.
	Hands [][]Card
	// Board is the community cards dealt so far, 0 to 5.
	Board []Card
	// Dead are cards known to be out of the deck that are not on the board or
	// in a hand (mucked or burned cards).
	Dead []Card
	// Iterations is the number of sampled runouts. Required when the spot has
	// too many runouts to enumerate; ignored when it is enumerated exactly.
	Iterations int
	// Seed makes a sampled result repeatable. The caller picks it; there is no
	// default.
	Seed int64
	// Workers is how many goroutines share the work. 0 uses every core Go may
	// run on (runtime.GOMAXPROCS); 1 is single-threaded. The answer does not
	// depend on it: the same input gives the same result for any worker count.
	Workers int
}

// EquityResult is the outcome per hand, in the order the hands were given.
type EquityResult struct {
	// WinPercentages is each hand's share of the pot, ties split equally,
	// summing to 100.
	WinPercentages []float64
	// TiePercentage is the share of runouts won by more than one hand.
	TiePercentage float64
	// Exact is true when every runout was enumerated, false when sampled.
	Exact bool
	// Runouts is how many runouts were scored.
	Runouts int
}

// CalculateEquity returns each hand's equity for the spot.
func CalculateEquity(in EquityInput) (EquityResult, error) {
	switch in.Variant {
	case VariantTexasHoldem, VariantOmaha:
	default:
		return EquityResult{}, fmt.Errorf("unknown game variant %q", in.Variant)
	}
	if len(in.Hands) < 2 {
		return EquityResult{}, fmt.Errorf("need at least 2 hands to calculate equity")
	}
	if len(in.Hands) > maxEquityHands {
		return EquityResult{}, fmt.Errorf("maximum %d hands supported", maxEquityHands)
	}
	holeCount := HoleCardsPerPlayer(in.Variant)
	for i, hand := range in.Hands {
		if len(hand) != holeCount {
			return EquityResult{}, fmt.Errorf("hand %d must have exactly %d cards", i, holeCount)
		}
	}
	if in.Workers < 0 {
		return EquityResult{}, fmt.Errorf("workers cannot be negative")
	}
	if len(in.Board) > boardSize {
		return EquityResult{}, fmt.Errorf("community cards cannot exceed %d cards", boardSize)
	}

	known := make(map[int]bool)
	remember := func(cards []Card) error {
		for _, c := range cards {
			if known[c.Value] {
				return fmt.Errorf("duplicate card %s", c.Mnemonic)
			}
			known[c.Value] = true
		}
		return nil
	}
	for _, hand := range in.Hands {
		if err := remember(hand); err != nil {
			return EquityResult{}, err
		}
	}
	if err := remember(in.Board); err != nil {
		return EquityResult{}, err
	}
	if err := remember(in.Dead); err != nil {
		return EquityResult{}, err
	}

	var remaining []Card
	for suit := Clubs; suit <= Spades; suit++ {
		for rank := rankAce; rank <= rankKing; rank++ {
			c, err := NewCard(suit, rank)
			if err != nil {
				return EquityResult{}, err
			}
			if !known[c.Value] {
				remaining = append(remaining, c)
			}
		}
	}

	need := boardSize - len(in.Board)
	if need > len(remaining) {
		return EquityResult{}, fmt.Errorf("not enough cards left to finish the board")
	}

	exact := runoutCount(len(remaining), need) <= exactRunoutLimit
	var jobs []equityJob
	if exact {
		jobs = exactJobs(remaining, need)
	} else {
		if in.Iterations <= 0 {
			return EquityResult{}, fmt.Errorf("iterations must be positive for a spot with this many runouts")
		}
		jobs = sampledJobs(remaining, need, in.Iterations, in.Seed)
	}

	tally, err := runEquityJobs(in, jobs, workerCount(in.Workers, len(jobs)))
	if err != nil {
		return EquityResult{}, err
	}
	return tally.result(exact), nil
}

func workerCount(requested, jobs int) int {
	n := requested
	if n == 0 {
		n = runtime.GOMAXPROCS(0)
	}
	if n > jobs {
		n = jobs
	}
	if n < 1 {
		n = 1
	}
	return n
}

// equityJob scores one slice of the spot (a group of runouts) through score.
type equityJob func(score func(runout []Card) error) error

// exactJobs splits the enumeration by the first card dealt, so each job walks
// the runouts that start with one card.
func exactJobs(deck []Card, need int) []equityJob {
	if need == 0 {
		return []equityJob{func(score func([]Card) error) error { return score(nil) }}
	}
	var jobs []equityJob
	for first := 0; first <= len(deck)-need; first++ {
		jobs = append(jobs, func(score func([]Card) error) error {
			chosen := make([]Card, need)
			chosen[0] = deck[first]
			return walkRunouts(deck, need, first+1, 1, chosen, score)
		})
	}
	return jobs
}

// walkRunouts fills chosen[depth:] with every way to pick the rest of the
// cards from deck[start:], calling fn on each complete runout.
func walkRunouts(deck []Card, k, start, depth int, chosen []Card, fn func([]Card) error) error {
	if depth == k {
		return fn(chosen)
	}
	for i := start; i <= len(deck)-(k-depth); i++ {
		chosen[depth] = deck[i]
		if err := walkRunouts(deck, k, i+1, depth+1, chosen, fn); err != nil {
			return err
		}
	}
	return nil
}

// sampledJobs deals iterations random runouts in chunks. A chunk's random
// stream depends only on the seed and the chunk's number.
func sampledJobs(remaining []Card, need, iterations int, seed int64) []equityJob {
	var jobs []equityJob
	for chunk, done := 0, 0; done < iterations; chunk, done = chunk+1, done+sampleChunk {
		n := sampleChunk
		if iterations-done < n {
			n = iterations - done
		}
		rng := rand.New(rand.NewSource(chunkSeed(seed, chunk)))
		jobs = append(jobs, func(score func([]Card) error) error {
			deck := append([]Card(nil), remaining...)
			runout := make([]Card, need)
			for ; n > 0; n-- {
				// A partial Fisher-Yates: only the cards we deal are shuffled.
				for i := 0; i < need; i++ {
					j := i + rng.Intn(len(deck)-i)
					deck[i], deck[j] = deck[j], deck[i]
					runout[i] = deck[i]
				}
				if err := score(runout); err != nil {
					return err
				}
			}
			return nil
		})
	}
	return jobs
}

// chunkSeed mixes the caller's seed with a chunk number (splitmix64), so
// neighbouring chunks get unrelated streams.
func chunkSeed(seed int64, chunk int) int64 {
	z := uint64(seed) + (uint64(chunk)+1)*0x9e3779b97f4a7c15
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return int64(z ^ (z >> 31))
}

// runEquityJobs shares the jobs between workers. Each worker keeps its own
// tally and scratch space; the tallies are added up at the end.
func runEquityJobs(in EquityInput, jobs []equityJob, workers int) (*equityTally, error) {
	var (
		next     atomic.Int64
		failed   atomic.Bool
		firstErr error
		errOnce  sync.Once
		wg       sync.WaitGroup
	)
	tallies := make([]*equityTally, workers)
	for w := 0; w < workers; w++ {
		tallies[w] = newEquityTally(len(in.Hands))
		wg.Add(1)
		go func(tally *equityTally) {
			defer wg.Done()
			board := make([]Card, 0, boardSize)
			evals := make([]HandEvaluation, len(in.Hands))
			score := func(runout []Card) error {
				board = append(append(board[:0], in.Board...), runout...)
				for i, hand := range in.Hands {
					ev, err := BestHandForVariant(in.Variant, hand, board)
					if err != nil {
						return err
					}
					evals[i] = ev
				}
				tally.add(FindWinners(evals))
				return nil
			}
			for !failed.Load() {
				i := int(next.Add(1)) - 1
				if i >= len(jobs) {
					return
				}
				if err := jobs[i](score); err != nil {
					errOnce.Do(func() { firstErr = err })
					failed.Store(true)
					return
				}
			}
		}(tallies[w])
	}
	wg.Wait()
	if firstErr != nil {
		return nil, firstErr
	}
	total := newEquityTally(len(in.Hands))
	for _, t := range tallies {
		total.merge(t)
	}
	return total, nil
}

// equityTally counts in integer units (shareUnits per runout) so adding
// tallies in any order gives the same total.
type equityTally struct {
	wins    []int64
	ties    int64
	runouts int64
}

func newEquityTally(hands int) *equityTally {
	return &equityTally{wins: make([]int64, hands)}
}

func (t *equityTally) add(winners []int) {
	t.runouts++
	if len(winners) > 1 {
		t.ties++
	}
	share := int64(shareUnits / len(winners))
	for _, w := range winners {
		t.wins[w] += share
	}
}

func (t *equityTally) merge(other *equityTally) {
	for i, w := range other.wins {
		t.wins[i] += w
	}
	t.ties += other.ties
	t.runouts += other.runouts
}

func (t *equityTally) result(exact bool) EquityResult {
	pct := make([]float64, len(t.wins))
	for i, w := range t.wins {
		pct[i] = float64(w) / float64(t.runouts*shareUnits) * 100
	}
	return EquityResult{
		WinPercentages: pct,
		TiePercentage:  float64(t.ties) / float64(t.runouts) * 100,
		Exact:          exact,
		Runouts:        int(t.runouts),
	}
}

// runoutCount is n choose k, stopping early once it passes exactRunoutLimit so
// a large spot never overflows.
func runoutCount(n, k int) int {
	if k < 0 || k > n {
		return 0
	}
	if k > n-k {
		k = n - k
	}
	result := 1
	for i := 1; i <= k; i++ {
		result = result * (n - k + i) / i
		if result > exactRunoutLimit {
			return exactRunoutLimit + 1
		}
	}
	return result
}
