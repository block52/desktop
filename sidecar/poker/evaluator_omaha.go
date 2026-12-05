package poker

import "fmt"

// Omaha hand selection. The hand *ranking* is identical to Texas Hold'em, so
// this file adds no new ranking logic — it reuses EvaluateHand (5-card ranking)
// and CompareHands. The only difference is the combination constraint: an Omaha
// hand must use EXACTLY two of the four hole cards and EXACTLY three of the five
// board cards. See ui/docs/designs/omaha-plo.md (block52/ui#763).

// FindBestOmahaHand returns the best 5-card hand formed from exactly 2 of the 4
// hole cards and exactly 3 of the 5 board cards. It enumerates C(4,2)=6 hole
// pairs × C(5,3)=10 board triples = 60 candidates, evaluates each with the
// shared EvaluateHand, and keeps the best per CompareHands — mirroring the
// structure of FindBestHand but with the Omaha selection constraint.
//
// The constraint is what makes Omaha Omaha: a player can never play the board
// (three hole cards would be required), and a flush needs exactly two hole
// cards of the suit — the nut-flush trap. Both fall straight out of enumerating
// only 2-hole + 3-board combinations.
func FindBestOmahaHand(holeCards []Card, boardCards []Card) (HandEvaluation, error) {
	if len(holeCards) != 4 {
		return HandEvaluation{}, fmt.Errorf("Omaha requires exactly 4 hole cards, got %d", len(holeCards))
	}
	if len(boardCards) != 5 {
		return HandEvaluation{}, fmt.Errorf("Omaha requires exactly 5 board cards, got %d", len(boardCards))
	}

	var best *HandEvaluation
	// 2 of 4 hole cards.
	for h1 := 0; h1 < 4; h1++ {
		for h2 := h1 + 1; h2 < 4; h2++ {
			// 3 of 5 board cards.
			for b1 := 0; b1 < 5; b1++ {
				for b2 := b1 + 1; b2 < 5; b2++ {
					for b3 := b2 + 1; b3 < 5; b3++ {
						combo := []Card{
							holeCards[h1], holeCards[h2],
							boardCards[b1], boardCards[b2], boardCards[b3],
						}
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
		return HandEvaluation{}, fmt.Errorf("failed to evaluate Omaha hand")
	}
	return *best, nil
}

// BestHandForVariant is the single dispatch point for computing a player's best
// hand at showdown. Texas Hold'em takes the best 5 of (board + hole); Omaha
// applies the 2-hole + 3-board constraint. Callers pass the full 5-card board
// and the player's hole cards (2 for Hold'em, 4 for Omaha).
func BestHandForVariant(variant GameVariant, holeCards []Card, boardCards []Card) (HandEvaluation, error) {
	switch variant {
	case VariantOmaha:
		return FindBestOmahaHand(holeCards, boardCards)
	case VariantTexasHoldem:
		all := append(append([]Card{}, boardCards...), holeCards...)
		return FindBestHand(all)
	default:
		return HandEvaluation{}, fmt.Errorf("unknown game variant %q", variant)
	}
}
