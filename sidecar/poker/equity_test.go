package poker

import (
	_ "embed"
	"encoding/json"
	"math"
	"reflect"
	"testing"
)

// equity_golden.json is captured from the SDK's
// PokerSolver.calculateMultiPlayerEquity by testdata/gen_equity_golden.mjs, 300,000
// samples per spot. The SDK is the reference the clients show today, so the Go
// numbers must land on it, within the sampling error of both sides.
//
//go:embed testdata/equity_golden.json
var equityGolden []byte

type equityGoldenSpot struct {
	Variant           string     `json:"variant"`
	Hands             [][]string `json:"hands"`
	Board             []string   `json:"board"`
	SDKWinPercentages []float64  `json:"sdkWinPercentages"`
	SDKTiePercentage  float64    `json:"sdkTiePercentage"`
}

func equityInputFor(t *testing.T, variant string, hands [][]string, board []string, iterations int) EquityInput {
	t.Helper()
	v, err := ParseVariant(variant)
	if err != nil {
		t.Fatal(err)
	}
	in := EquityInput{Variant: v, Board: parseCards(t, board), Iterations: iterations, Seed: 7}
	for _, h := range hands {
		in.Hands = append(in.Hands, parseCards(t, h))
	}
	return in
}

func TestEquityMatchesSDKCorpus(t *testing.T) {
	var corpus struct {
		Spots []equityGoldenSpot `json:"spots"`
	}
	if err := json.Unmarshal(equityGolden, &corpus); err != nil {
		t.Fatal(err)
	}
	if len(corpus.Spots) < 20 {
		t.Fatalf("corpus has %d spots, expected the full set", len(corpus.Spots))
	}
	exactSpots := 0
	for i, spot := range corpus.Spots {
		got, err := CalculateEquity(equityInputFor(t, spot.Variant, spot.Hands, spot.Board, 6000))
		if err != nil {
			t.Fatalf("spot %d %v %v: %v", i, spot.Hands, spot.Board, err)
		}
		if got.Exact {
			exactSpots++
		}
		// An exact Go figure only has the SDK's sampling error (about 0.1 points);
		// 6,000 samples carry about 0.65 points of error. Both bounds are several sigma.
		tolerance := 0.6
		if !got.Exact {
			tolerance = 3.0
		}
		for h := range spot.Hands {
			if math.Abs(got.WinPercentages[h]-spot.SDKWinPercentages[h]) > tolerance {
				t.Errorf("spot %d %s %v on %v: hand %d is %.2f%%, the SDK says %.2f%% (tolerance %.1f)",
					i, spot.Variant, spot.Hands, spot.Board, h, got.WinPercentages[h], spot.SDKWinPercentages[h], tolerance)
			}
		}
		if math.Abs(got.TiePercentage-spot.SDKTiePercentage) > tolerance {
			t.Errorf("spot %d %v on %v: ties are %.2f%%, the SDK says %.2f%%", i, spot.Hands, spot.Board, got.TiePercentage, spot.SDKTiePercentage)
		}
	}
	if exactSpots == 0 || exactSpots == len(corpus.Spots) {
		t.Fatalf("expected a mix of exact and sampled spots, got %d exact of %d", exactSpots, len(corpus.Spots))
	}
}

// Worked by hand: aces against kings on 2c 7s 9d Tc. Only a king on the river
// helps the kings (Kc or Ks, a set), 2 of the 44 unseen cards; no straight or
// flush is possible for either hand. So kings win 2/44 and aces the rest.
func TestEquityExactByHand(t *testing.T) {
	got, err := CalculateEquity(equityInputFor(t, "texas-holdem",
		[][]string{{"AH", "AD"}, {"KH", "KD"}}, []string{"2C", "7S", "9D", "TC"}, 0))
	if err != nil {
		t.Fatal(err)
	}
	if !got.Exact || got.Runouts != 44 {
		t.Fatalf("expected 44 exact runouts, got exact=%v runouts=%d", got.Exact, got.Runouts)
	}
	wantKings := 2.0 / 44 * 100
	if math.Abs(got.WinPercentages[1]-wantKings) > 1e-9 || math.Abs(got.WinPercentages[0]-(100-wantKings)) > 1e-9 {
		t.Fatalf("got %v, want kings %.6f", got.WinPercentages, wantKings)
	}
	if got.TiePercentage != 0 {
		t.Fatalf("expected no ties, got %.4f", got.TiePercentage)
	}
}

func TestEquityRiverIsDeterministic(t *testing.T) {
	// The board is the nuts for both: a split every time.
	got, err := CalculateEquity(equityInputFor(t, "texas-holdem",
		[][]string{{"2H", "3H"}, {"2D", "3D"}}, []string{"AS", "KS", "QS", "JS", "TS"}, 0))
	if err != nil {
		t.Fatal(err)
	}
	if !got.Exact || got.Runouts != 1 || got.WinPercentages[0] != 50 || got.WinPercentages[1] != 50 || got.TiePercentage != 100 {
		t.Fatalf("expected one runout and a 50/50 split, got %+v", got)
	}
}

func TestEquityPercentagesSumToOneHundred(t *testing.T) {
	for _, in := range []EquityInput{
		equityInputFor(t, "texas-holdem", [][]string{{"AS", "AH"}, {"KS", "KH"}, {"QS", "QH"}}, nil, 5000),
		equityInputFor(t, "omaha", [][]string{{"AS", "AH", "KS", "KH"}, {"QS", "QH", "JS", "JH"}}, []string{"2C", "7D", "9H"}, 0),
	} {
		got, err := CalculateEquity(in)
		if err != nil {
			t.Fatal(err)
		}
		sum := 0.0
		for _, w := range got.WinPercentages {
			sum += w
		}
		if math.Abs(sum-100) > 1e-9 {
			t.Fatalf("shares sum to %.9f, want 100", sum)
		}
	}
}

func TestEquitySampledResultRepeatsWithTheSameSeed(t *testing.T) {
	in := equityInputFor(t, "texas-holdem", [][]string{{"AS", "KS"}, {"QH", "QD"}}, nil, 3000)
	a, errA := CalculateEquity(in)
	b, errB := CalculateEquity(in)
	if errA != nil || errB != nil {
		t.Fatal(errA, errB)
	}
	if a.Exact || a.Runouts != 3000 || a.WinPercentages[0] != b.WinPercentages[0] || a.TiePercentage != b.TiePercentage {
		t.Fatalf("expected two identical sampled results, got %+v and %+v", a, b)
	}
	in.Seed = 8
	c, _ := CalculateEquity(in)
	if c.WinPercentages[0] == a.WinPercentages[0] {
		t.Fatalf("a different seed gave the same figure %.4f", c.WinPercentages[0])
	}
}

func TestEquityDeadCardsLeaveTheDeck(t *testing.T) {
	// Burning the two kings that could beat aces on the turn leaves the aces a lock.
	in := equityInputFor(t, "texas-holdem", [][]string{{"AH", "AD"}, {"KH", "KD"}}, []string{"2C", "7S", "9D", "TC"}, 0)
	in.Dead = parseCards(t, []string{"KC", "KS"})
	got, err := CalculateEquity(in)
	if err != nil {
		t.Fatal(err)
	}
	if got.Runouts != 42 || got.WinPercentages[0] != 100 {
		t.Fatalf("expected 42 runouts and aces at 100%%, got %+v", got)
	}
}

func TestEquityRejectsBadInput(t *testing.T) {
	two := [][]string{{"AS", "AH"}, {"KS", "KH"}}
	cases := map[string]EquityInput{
		"one hand":          equityInputFor(t, "texas-holdem", [][]string{{"AS", "AH"}}, nil, 100),
		"short hand":        equityInputFor(t, "texas-holdem", [][]string{{"AS"}, {"KS", "KH"}}, nil, 100),
		"omaha two cards":   equityInputFor(t, "omaha", two, nil, 100),
		"long board":        equityInputFor(t, "texas-holdem", two, []string{"2C", "3C", "4C", "5C", "6C", "7C"}, 100),
		"duplicate in hand": equityInputFor(t, "texas-holdem", [][]string{{"AS", "AH"}, {"AS", "KH"}}, nil, 100),
		"duplicate board":   equityInputFor(t, "texas-holdem", two, []string{"AS", "2C", "3C"}, 100),
		"no iterations":     equityInputFor(t, "texas-holdem", two, nil, 0),
	}
	for name, in := range cases {
		if _, err := CalculateEquity(in); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	bad := equityInputFor(t, "texas-holdem", two, nil, 100)
	bad.Variant = "stud"
	if _, err := CalculateEquity(bad); err == nil {
		t.Error("unknown variant: expected an error")
	}
	many := equityInputFor(t, "texas-holdem", two, nil, 100)
	for i := 0; i < 9; i++ {
		many.Hands = append(many.Hands, many.Hands[0])
	}
	if _, err := CalculateEquity(many); err == nil {
		t.Error("eleven hands: expected an error")
	}
}

func TestRunoutCount(t *testing.T) {
	for _, c := range []struct{ n, k, want int }{{45, 2, 990}, {44, 1, 44}, {48, 0, 1}, {5, 6, 0}} {
		if got := runoutCount(c.n, c.k); got != c.want {
			t.Errorf("runoutCount(%d,%d) = %d, want %d", c.n, c.k, got, c.want)
		}
	}
	if got := runoutCount(48, 5); got <= exactRunoutLimit {
		t.Errorf("preflop runouts should be over the exact limit, got %d", got)
	}
}

// The worker count must never change the answer: the same input gives the very
// same numbers (not just close ones) on one goroutine or many, for a sampled
// spot and an enumerated one.
func TestEquityDoesNotDependOnWorkers(t *testing.T) {
	spots := []struct {
		name  string
		in    EquityInput
		exact bool
	}{
		{"sampled preflop", equityInputFor(t, "texas-holdem", [][]string{{"AS", "KS"}, {"QH", "QD"}, {"9C", "9D"}}, nil, 5000), false},
		{"sampled omaha", equityInputFor(t, "omaha", [][]string{{"AS", "AH", "KS", "KH"}, {"QS", "QH", "JS", "JH"}}, nil, 2000), false},
		{"exact flop", equityInputFor(t, "texas-holdem", [][]string{{"AS", "KS"}, {"QH", "QD"}}, []string{"2S", "7S", "JC"}, 0), true},
		{"exact river", equityInputFor(t, "texas-holdem", [][]string{{"AS", "KS"}, {"QH", "QD"}}, []string{"2S", "7S", "JC", "9S", "3D"}, 0), true},
	}
	for _, spot := range spots {
		t.Run(spot.name, func(t *testing.T) {
			spot.in.Workers = 1
			want, err := CalculateEquity(spot.in)
			if err != nil {
				t.Fatal(err)
			}
			if want.Exact != spot.exact {
				t.Fatalf("exact = %v, want %v", want.Exact, spot.exact)
			}
			for _, workers := range []int{0, 2, 3, 8} {
				spot.in.Workers = workers
				got, err := CalculateEquity(spot.in)
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, want) {
					t.Errorf("workers=%d: %+v, single worker gave %+v", workers, got, want)
				}
			}
		})
	}
}

func TestEquityRejectsNegativeWorkers(t *testing.T) {
	in := equityInputFor(t, "texas-holdem", [][]string{{"AS", "KS"}, {"QH", "QD"}}, nil, 100)
	in.Workers = -1
	if _, err := CalculateEquity(in); err == nil {
		t.Error("negative workers: want an error")
	}
}

// BenchmarkEquityWorkers shows how the speed scales with cores:
//
//	go test -run '^$' -bench EquityWorkers -cpu 1,2,4,8,16
//
// -cpu sets GOMAXPROCS, which is what Workers: 0 follows.
func BenchmarkEquityWorkers(b *testing.B) {
	hands := [][]Card{}
	for _, h := range [][]string{{"AS", "KS"}, {"QH", "QD"}, {"9C", "9D"}} {
		var cards []Card
		for _, m := range h {
			c, err := CardFromString(m)
			if err != nil {
				b.Fatal(err)
			}
			cards = append(cards, c)
		}
		hands = append(hands, cards)
	}
	in := EquityInput{Variant: VariantTexasHoldem, Hands: hands, Iterations: 20000, Seed: 1}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := CalculateEquity(in); err != nil {
			b.Fatal(err)
		}
	}
}

func parseCards(t *testing.T, mnems []string) []Card {
	t.Helper()
	cards := make([]Card, len(mnems))
	for i, m := range mnems {
		c, err := CardFromString(m)
		if err != nil {
			t.Fatalf("CardFromString(%q): %v", m, err)
		}
		cards[i] = c
	}
	return cards
}
