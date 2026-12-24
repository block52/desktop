package poker

import (
	_ "embed"
	"encoding/json"
	"strings"
	"testing"
)

// strength_golden.json is captured from the SDK by testdata/gen_strength_golden.mjs:
// the words the table showed for a Texas Hold'em hand before the sidecar wrote them.
// They must not change, so every case must match exactly.
//
//go:embed testdata/strength_golden.json
var strengthGolden []byte

func TestDescribeHandStrengthMatchesSDKCorpus(t *testing.T) {
	var cases []struct {
		Hole  []string `json:"hole"`
		Board []string `json:"board"`
		Words string   `json:"words"`
	}
	if err := json.Unmarshal(strengthGolden, &cases); err != nil {
		t.Fatal(err)
	}
	// The corpus must exercise every wording, or a passing run proves little.
	want := []string{
		"Pocket ", "Royal Flush in ", "Straight Flush, ", "Quad ", "Full House, ", "Flush, ", "Straight, ",
		"Trip ", "Two Pair, ", "Pair of ", " high",
	}
	seen := map[string]int{}
	streets := map[int]int{}
	for _, c := range cases {
		got, err := DescribeHandStrength(VariantTexasHoldem, parseCards(t, c.Hole), parseCards(t, c.Board))
		if err != nil {
			t.Fatalf("%v on %v: %v", c.Hole, c.Board, err)
		}
		if got != c.Words {
			t.Fatalf("%v on %v: got %q, SDK says %q", c.Hole, c.Board, got, c.Words)
		}
		streets[len(c.Board)]++
		for _, w := range want {
			if strings.Contains(got, w) {
				seen[w]++
			}
		}
	}
	for _, w := range want {
		if seen[w] < 10 {
			t.Errorf("corpus has only %d cases of %q", seen[w], w)
		}
	}
	for _, board := range []int{0, 3, 4, 5} {
		if streets[board] < 90 {
			t.Errorf("corpus has only %d cases with a %d-card board", streets[board], board)
		}
	}
}

func TestDescribeHandStrengthOmaha(t *testing.T) {
	tests := []struct {
		name  string
		hole  []string
		board []string
		want  string
	}{
		{"before the flop, the highest pair", []string{"7S", "7H", "AS", "AD"}, nil, "Pocket Aces"},
		{"before the flop, a low pair", []string{"7S", "7H", "AS", "KD"}, nil, "Pocket 7s"},
		{"before the flop, no pair", []string{"7S", "TH", "QS", "KD"}, nil, "K high"},
		// Four spades on the board and one in the hand is no flush in Omaha: two hole cards must play.
		{"one spade in the hand is not a flush", []string{"AS", "KD", "7C", "2H"}, []string{"3S", "8S", "9S", "JS", "QD"}, "Ace high"},
		{"two spades in the hand are a flush", []string{"AS", "KS", "7C", "2H"}, []string{"3S", "8S", "9S", "JD", "QD"}, "Spade Flush, Ace high"},
		// Three aces in the hand: only two of them play, so a pair on the board makes no full house.
		{"three of a rank in the hand play as a pair", []string{"AS", "AH", "AD", "2C"}, []string{"KS", "KD", "7C"}, "Two Pair, Aces and Kings"},
		{"quads on the board need a pair in the hand to matter", []string{"AS", "KD", "7C", "2H"}, []string{"9S", "9H", "9D", "9C", "3D"}, "Trip Nines"},
		{"the flop", []string{"JS", "TS", "4C", "4D"}, []string{"9S", "8S", "7S"}, "Spade Straight Flush, Jack high"},
		{"the turn", []string{"JH", "TS", "4C", "4D"}, []string{"9S", "8S", "7S", "4H"}, "Straight, Jack high"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := DescribeHandStrength(VariantOmaha, parseCards(t, tt.hole), parseCards(t, tt.board))
			if err != nil {
				t.Fatal(err)
			}
			if got != tt.want {
				t.Errorf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestDescribeHandStrengthRejectsBadInput(t *testing.T) {
	tests := []struct {
		name    string
		variant GameVariant
		hole    []string
		board   []string
	}{
		{"one hole card", VariantTexasHoldem, []string{"AS"}, nil},
		{"four hole cards in Texas Hold'em", VariantTexasHoldem, []string{"AS", "AH", "KS", "KH"}, nil},
		{"two hole cards in Omaha", VariantOmaha, []string{"AS", "AH"}, nil},
		{"a two-card board", VariantTexasHoldem, []string{"AS", "AH"}, []string{"2C", "3C"}},
		{"a six-card board", VariantTexasHoldem, []string{"AS", "AH"}, []string{"2C", "3C", "4C", "5C", "6C", "7C"}},
		{"the same card twice", VariantTexasHoldem, []string{"AS", "AH"}, []string{"AS", "3C", "4C"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got, err := DescribeHandStrength(tt.variant, parseCards(t, tt.hole), parseCards(t, tt.board)); err == nil {
				t.Errorf("want an error, got %q", got)
			}
		})
	}
}
