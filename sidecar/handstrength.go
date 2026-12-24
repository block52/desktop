package main

import (
	"fmt"

	"github.com/block52/desktop/sidecar/poker"
)

// handStrength returns the words for a player's hand so far ("Pocket Aces", "Two Pair, Aces and Sevens") from
// their hole cards and the board, with the same evaluator and wording the chain's engine uses (see poker/doc.go).
func handStrength(req request) response {
	variant, err := poker.ParseVariant(req.Variant)
	if err != nil {
		return response{ID: req.ID, Error: err.Error()}
	}
	hole, err := parseCards(req.Hole)
	if err != nil {
		return response{ID: req.ID, Error: fmt.Sprintf("hole cards: %v", err)}
	}
	board, err := parseCards(req.Board)
	if err != nil {
		return response{ID: req.ID, Error: fmt.Sprintf("board: %v", err)}
	}
	description, err := poker.DescribeHandStrength(variant, hole, board)
	if err != nil {
		return response{ID: req.ID, Error: err.Error()}
	}
	return response{ID: req.ID, Result: map[string]string{"description": description}}
}
