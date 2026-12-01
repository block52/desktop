package poker

import "fmt"

// GameVariant is the poker variant: it decides how many hole cards a player
// holds and which best-hand rule applies.
type GameVariant string

const (
	VariantTexasHoldem GameVariant = "texas-holdem"
	VariantOmaha       GameVariant = "omaha"
)

// HoleCardsPerPlayer is how many hole cards a variant deals each player.
func HoleCardsPerPlayer(v GameVariant) int {
	if v == VariantOmaha {
		return 4
	}
	return 2
}

// ParseVariant accepts the variants the equity code can score. Empty is Texas
// Hold'em; anything else is an error, so a request never silently scores the
// wrong game.
func ParseVariant(s string) (GameVariant, error) {
	switch GameVariant(s) {
	case "", VariantTexasHoldem:
		return VariantTexasHoldem, nil
	case VariantOmaha:
		return VariantOmaha, nil
	}
	return "", fmt.Errorf("unsupported game variant %q", s)
}
