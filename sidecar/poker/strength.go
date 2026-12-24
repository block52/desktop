package poker

import (
	"fmt"
	"strconv"
)

// Hand strength: the words for a player's hand so far, from their hole cards
// and whatever board is out. This file is the sidecar's own (the engine only
// describes a finished, winning hand); it is built on the engine's evaluator
// and wording, and its Texas Hold'em output is checked against a corpus
// captured from the SDK (testdata/strength_golden.json), which is what the
// table showed before.

// DescribeHandStrength is the best hand a player holds right now, in words.
//
// Before the flop it names the hole cards the way the SDK does ("Pocket Aces",
// "Pocket 9s", "K high"). From the flop on it is the best five cards in
// DescribeHand's wording ("Two Pair, Aces and Sevens"): any five of hole and
// board in Texas Hold'em, exactly two hole cards and three board cards in Omaha.
func DescribeHandStrength(variant GameVariant, hole, board []Card) (string, error) {
	if want := HoleCardsPerPlayer(variant); len(hole) != want {
		return "", fmt.Errorf("%s needs %d hole cards, got %d", variant, want, len(hole))
	}
	if len(board) != 0 && (len(board) < 3 || len(board) > 5) {
		return "", fmt.Errorf("a board has 0, 3, 4 or 5 cards, got %d", len(board))
	}
	seen := map[int]bool{}
	for _, c := range append(append([]Card{}, hole...), board...) {
		if seen[c.Value] {
			return "", fmt.Errorf("duplicate card %s", c.Mnemonic)
		}
		seen[c.Value] = true
	}

	if len(board) == 0 {
		return describeHoleCards(hole), nil
	}

	var best *HandEvaluation
	consider := func(five []Card) error {
		ev, err := EvaluateHand(five)
		if err != nil {
			return err
		}
		if best == nil || CompareHands(ev, *best) > 0 {
			best = &ev
		}
		return nil
	}
	var err error
	if variant == VariantOmaha {
		err = eachCombination(hole, 2, func(two []Card) error {
			return eachCombination(board, 3, func(three []Card) error {
				return consider(append(append(make([]Card, 0, 5), two...), three...))
			})
		})
	} else {
		all := append(append(make([]Card, 0, len(hole)+len(board)), hole...), board...)
		err = eachCombination(all, 5, func(five []Card) error {
			return consider(append(make([]Card, 0, 5), five...))
		})
	}
	if err != nil {
		return "", err
	}
	return DescribeHand(*best)
}

// describeHoleCards names hole cards before the flop: the highest pair among
// them ("Pocket Aces", "Pocket 9s"), otherwise the highest card ("K high").
// The wording is the SDK's evaluatePreflopHand, which spells the ranks from
// ten up and writes the rest as digits.
func describeHoleCards(hole []Card) string {
	high, pair := 0, 0
	counts := map[int]int{}
	for _, c := range hole {
		r := highRank(c.Rank)
		counts[r]++
		high = max(high, r)
		if counts[r] >= 2 {
			pair = max(pair, r)
		}
	}
	if pair == 0 {
		return shortRank(high) + " high"
	}
	if pair >= 10 {
		return "Pocket " + rankWords[pair][1]
	}
	return "Pocket " + strconv.Itoa(pair) + "s"
}

// shortRank is the SDK's formatRank: a letter for an ace or a face card, digits otherwise.
func shortRank(rank int) string {
	switch rank {
	case 14:
		return "A"
	case 13:
		return "K"
	case 12:
		return "Q"
	case 11:
		return "J"
	}
	return strconv.Itoa(rank)
}

// eachCombination calls fn with every k-card subset of cards. The slice passed
// to fn is reused between calls, so fn must copy it to keep it.
func eachCombination(cards []Card, k int, fn func([]Card) error) error {
	chosen := make([]Card, 0, k)
	var walk func(start int) error
	walk = func(start int) error {
		if len(chosen) == k {
			return fn(chosen)
		}
		for i := start; i <= len(cards)-(k-len(chosen)); i++ {
			chosen = append(chosen, cards[i])
			if err := walk(i + 1); err != nil {
				return err
			}
			chosen = chosen[:len(chosen)-1]
		}
		return nil
	}
	return walk(0)
}
