package main

import (
	"fmt"
	"runtime"

	"github.com/block52/desktop/sidecar/poker"
)

// maxEquityWorkers caps the cores one equity call uses. The speed-up flattens
// after about four (memory allocation, not the CPU, becomes the limit) and the
// app's window needs the rest.
const maxEquityWorkers = 4

// equity returns each hand's share of the pot when the rest of the board is dealt from the unseen cards:
// every runout is counted when there are few enough, otherwise `iterations` random ones, repeatable from
// `equitySeed`. The same hand evaluator the chain uses (see poker/doc.go).
func equity(req request) response {
	variant, err := poker.ParseVariant(req.Variant)
	if err != nil {
		return response{ID: req.ID, Error: err.Error()}
	}
	in := poker.EquityInput{
		Variant:    variant,
		Iterations: req.Iterations,
		Seed:       req.EquitySeed,
		Workers:    min(maxEquityWorkers, runtime.GOMAXPROCS(0)),
	}
	for i, hand := range req.Hands {
		cards, err := parseCards(hand)
		if err != nil {
			return response{ID: req.ID, Error: fmt.Sprintf("hand %d: %v", i, err)}
		}
		in.Hands = append(in.Hands, cards)
	}
	if in.Board, err = parseCards(req.Board); err != nil {
		return response{ID: req.ID, Error: fmt.Sprintf("board: %v", err)}
	}
	if in.Dead, err = parseCards(req.Dead); err != nil {
		return response{ID: req.ID, Error: fmt.Sprintf("dead cards: %v", err)}
	}

	result, err := poker.CalculateEquity(in)
	if err != nil {
		return response{ID: req.ID, Error: err.Error()}
	}
	return response{ID: req.ID, Result: map[string]any{
		"winPercentages": result.WinPercentages,
		"tiePercentage":  result.TiePercentage,
		"exact":          result.Exact,
		"runouts":        result.Runouts,
	}}
}

func parseCards(mnemonics []string) ([]poker.Card, error) {
	cards := make([]poker.Card, 0, len(mnemonics))
	for _, m := range mnemonics {
		c, err := poker.CardFromString(m)
		if err != nil {
			return nil, err
		}
		cards = append(cards, c)
	}
	return cards, nil
}
