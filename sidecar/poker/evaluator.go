package poker

import (
	"fmt"
	"sort"
)

// Hand evaluator, ported 1:1 from the SDK (sdk/src/pokerSolver.ts). This is
// the showdown hot path: best 5-card hand from 7, hand comparison and winner
// selection. Ported faithfully so the Go engine produces byte-identical
// showdown DTOs to TS.
//
// The engine does NOT produce the hand's wording ("Full House, Eights over
// Sevens"): presentation text is not consensus state (#2721). The winner's
// best five cards go into WinnerDTO.cards and the SDK describes them
// (PokerGameIntegration.describeWinningHand).
//
// Ranks are compared "high-ace": ace (rank 1) counts as 14 except in the
// A-2-3-4-5 wheel. rankValues encodes the tiebreak ordering per hand type,
// matching the SDK exactly so compareHands ties out the same way.

// HandType is the hand category, weakest to strongest. (sdk: HandType)
type HandType int

const (
	HighCard      HandType = 0
	Pair          HandType = 1
	TwoPair       HandType = 2
	ThreeOfAKind  HandType = 3
	Straight      HandType = 4
	Flush         HandType = 5
	FullHouse     HandType = 6
	FourOfAKind   HandType = 7
	StraightFlush HandType = 8
	RoyalFlush    HandType = 9
)

// HandEvaluation is the result of evaluating a 5-card hand. (sdk: HandEvaluation)
type HandEvaluation struct {
	HandType HandType
	BestHand []Card
	// RankValues encodes the tiebreak ordering (see evaluateHand), used by
	// CompareHands.
	RankValues []int
	// Description is the terse category ("Straight"), mirroring the SDK solver.
	Description string
}

// highRank maps ace (1) to 14 for high-ace comparison, mirroring getHighRank.
func highRank(rank int) int {
	if rank == 1 {
		return 14
	}
	return rank
}

// EvaluateHand evaluates exactly 5 cards, mirroring PokerSolver.evaluateHand.
func EvaluateHand(cards []Card) (HandEvaluation, error) {
	if len(cards) != 5 {
		return HandEvaluation{}, fmt.Errorf("hand evaluation requires exactly 5 cards, got %d", len(cards))
	}

	// Sort by high-ace rank descending. Go's sort isn't stable by default;
	// the SDK uses Array.sort which IS stable in modern V8, so use a stable
	// sort to match tie ordering of equal-rank cards.
	sorted := make([]Card, len(cards))
	copy(sorted, cards)
	sort.SliceStable(sorted, func(i, j int) bool {
		return highRank(sorted[i].Rank) > highRank(sorted[j].Rank)
	})

	// Count ranks and suits.
	rankCounts := map[int]int{}
	suitCounts := map[Suit]int{}
	for _, c := range sorted {
		rankCounts[highRank(c.Rank)]++
		suitCounts[c.Suit]++
	}

	isFlush := len(suitCounts) == 1
	isStraight := isStraightHand(sorted)
	isLowStraight := isLowStraightHand(sorted)

	// Straight flush / royal flush — including the wheel (A-2-3-4-5 suited).
	// Dropping isLowStraight here (the original port did) sent a steel wheel down
	// to the plain Flush branch below, so it lost to any flush. The SDK
	// (sdk/src/pokerSolver.ts) has always had both.
	if isFlush && (isStraight || isLowStraight) {
		// A royal is the HIGH-ace straight only, never the wheel — which also sorts
		// ace-first, so the isStraight guard is what keeps A-5-4-3-2 out.
		if isStraight && highRank(sorted[0].Rank) == 14 && highRank(sorted[1].Rank) == 13 {
			return HandEvaluation{HandType: RoyalFlush, BestHand: sorted, RankValues: []int{14}, Description: "Royal Flush"}, nil
		}
		rv := []int{highRank(sorted[0].Rank)}
		if isLowStraight {
			rv = []int{5}
		}
		return HandEvaluation{HandType: StraightFlush, BestHand: sorted, RankValues: rv, Description: "Straight Flush"}, nil
	}

	// rankCountsArray: entries sorted by count desc, then rank desc (matches
	// the SDK's sort comparator b[1]-a[1] || b[0]-a[0]).
	rankCountsArray := sortedRankCounts(rankCounts)

	// Four of a kind.
	if rankCountsArray[0].count == 4 {
		return HandEvaluation{HandType: FourOfAKind, BestHand: sorted,
			RankValues: []int{rankCountsArray[0].rank, rankCountsArray[1].rank}, Description: "Four of a Kind"}, nil
	}

	// Full house.
	if rankCountsArray[0].count == 3 && rankCountsArray[1].count == 2 {
		return HandEvaluation{HandType: FullHouse, BestHand: sorted,
			RankValues: []int{rankCountsArray[0].rank, rankCountsArray[1].rank}, Description: "Full House"}, nil
	}

	// Flush.
	if isFlush {
		return HandEvaluation{HandType: Flush, BestHand: sorted,
			RankValues: highRanksOf(sorted), Description: "Flush"}, nil
	}

	// Straight.
	if isStraight || isLowStraight {
		rv := []int{highRank(sorted[0].Rank)}
		if isLowStraight {
			rv = []int{5}
		}
		return HandEvaluation{HandType: Straight, BestHand: sorted, RankValues: rv, Description: "Straight"}, nil
	}

	// Three of a kind.
	if rankCountsArray[0].count == 3 {
		return HandEvaluation{HandType: ThreeOfAKind, BestHand: sorted,
			RankValues:  []int{rankCountsArray[0].rank, rankCountsArray[1].rank, rankCountsArray[2].rank},
			Description: "Three of a Kind"}, nil
	}

	// Two pair.
	if rankCountsArray[0].count == 2 && rankCountsArray[1].count == 2 {
		return HandEvaluation{HandType: TwoPair, BestHand: sorted,
			RankValues:  []int{rankCountsArray[0].rank, rankCountsArray[1].rank, rankCountsArray[2].rank},
			Description: "Two Pair"}, nil
	}

	// Pair.
	if rankCountsArray[0].count == 2 {
		return HandEvaluation{HandType: Pair, BestHand: sorted,
			RankValues:  []int{rankCountsArray[0].rank, rankCountsArray[1].rank, rankCountsArray[2].rank, rankCountsArray[3].rank},
			Description: "Pair"}, nil
	}

	// High card.
	return HandEvaluation{HandType: HighCard, BestHand: sorted,
		RankValues: highRanksOf(sorted), Description: "High Card"}, nil
}

// isStraightHand mirrors isStraight (excludes the wheel): consecutive
// high-ace ranks across the sorted-descending 5 cards.
func isStraightHand(sorted []Card) bool {
	for i := 0; i < 4; i++ {
		if highRank(sorted[i].Rank)-highRank(sorted[i+1].Rank) != 1 {
			return false
		}
	}
	return true
}

// isLowStraightHand mirrors isLowStraight: the A-2-3-4-5 wheel.
func isLowStraightHand(sorted []Card) bool {
	ranks := highRanksOf(sorted)
	asc := make([]int, len(ranks))
	copy(asc, ranks)
	sort.Ints(asc)
	return asc[0] == 2 && asc[1] == 3 && asc[2] == 4 && asc[3] == 5 && asc[4] == 14
}

func highRanksOf(cards []Card) []int {
	out := make([]int, len(cards))
	for i, c := range cards {
		out[i] = highRank(c.Rank)
	}
	return out
}

type rankCount struct {
	rank  int
	count int
}

// sortedRankCounts mirrors Array.from(rankCounts.entries()).sort((a,b) =>
// b[1]-a[1] || b[0]-a[0]): by count desc, then rank desc.
func sortedRankCounts(counts map[int]int) []rankCount {
	arr := make([]rankCount, 0, len(counts))
	for r, c := range counts {
		arr = append(arr, rankCount{rank: r, count: c})
	}
	sort.SliceStable(arr, func(i, j int) bool {
		if arr[i].count != arr[j].count {
			return arr[i].count > arr[j].count
		}
		return arr[i].rank > arr[j].rank
	})
	return arr
}

// FindBestHand returns the best 5-card hand from exactly 7 cards, mirroring
// PokerSolver.findBestHand. It evaluates all 21 combinations and keeps the
// best per CompareHands.
func FindBestHand(cards []Card) (HandEvaluation, error) {
	if len(cards) != 7 {
		return HandEvaluation{}, fmt.Errorf("Texas Hold'em requires exactly 7 cards, got %d", len(cards))
	}

	var best *HandEvaluation
	for i := 0; i < 7; i++ {
		for j := i + 1; j < 7; j++ {
			for k := j + 1; k < 7; k++ {
				for l := k + 1; l < 7; l++ {
					for m := l + 1; m < 7; m++ {
						combo := []Card{cards[i], cards[j], cards[k], cards[l], cards[m]}
						ev, err := EvaluateHand(combo)
						if err != nil {
							return HandEvaluation{}, err
						}
						if best == nil || CompareHands(ev, *best) > 0 {
							e := ev
							best = &e
						}
					}
				}
			}
		}
	}
	if best == nil {
		return HandEvaluation{}, fmt.Errorf("failed to evaluate hand")
	}
	return *best, nil
}

// CompareHands returns 1 if a beats b, -1 if b beats a, 0 on a tie, mirroring
// PokerSolver.compareHands (compare handType, then rankValues lexicographically
// with missing entries treated as 0).
func CompareHands(a, b HandEvaluation) int {
	if a.HandType != b.HandType {
		if a.HandType > b.HandType {
			return 1
		}
		return -1
	}
	n := len(a.RankValues)
	if len(b.RankValues) > n {
		n = len(b.RankValues)
	}
	for i := 0; i < n; i++ {
		var r1, r2 int
		if i < len(a.RankValues) {
			r1 = a.RankValues[i]
		}
		if i < len(b.RankValues) {
			r2 = b.RankValues[i]
		}
		if r1 != r2 {
			if r1 > r2 {
				return 1
			}
			return -1
		}
	}
	return 0
}

// FindWinners returns the indices of the winning hand(s) (ties included),
// mirroring PokerSolver.findWinners.
func FindWinners(hands []HandEvaluation) []int {
	if len(hands) == 0 {
		return []int{}
	}
	if len(hands) == 1 {
		return []int{0}
	}
	bestIdx := []int{0}
	best := hands[0]
	for i := 1; i < len(hands); i++ {
		cmp := CompareHands(hands[i], best)
		if cmp > 0 {
			bestIdx = []int{i}
			best = hands[i]
		} else if cmp == 0 {
			bestIdx = append(bestIdx, i)
		}
	}
	return bestIdx
}

// HandTypeName is the category name, mirroring PokerSolver.getHandTypeName.
func HandTypeName(ht HandType) string {
	switch ht {
	case HighCard:
		return "High Card"
	case Pair:
		return "Pair"
	case TwoPair:
		return "Two Pair"
	case ThreeOfAKind:
		return "Three of a Kind"
	case Straight:
		return "Straight"
	case Flush:
		return "Flush"
	case FullHouse:
		return "Full House"
	case FourOfAKind:
		return "Four of a Kind"
	case StraightFlush:
		return "Straight Flush"
	case RoyalFlush:
		return "Royal Flush"
	default:
		return ""
	}
}
