package poker

import (
	"fmt"
	"strconv"
	"strings"
)

// The card domain model, ported 1:1 from the SDK (sdk/src/deck.ts,
// sdk/src/types/game.ts). Cards are internal values; over the wire they are
// just mnemonic strings ("AS", "TC"). Keeping suit/rank/value here lets the
// evaluator and managers reason about cards without re-parsing strings.

// Suit mirrors the SDK SUIT enum. The integer values matter: card.value is
// derived from them, so they must stay CLUBS=1..SPADES=4.
type Suit int

const (
	Clubs    Suit = 1
	Diamonds Suit = 2
	Hearts   Suit = 3
	Spades   Suit = 4
)

// Rank bounds (A=1 .. K=13), matching the SDK.
const (
	rankAce   = 1
	rankTen   = 10
	rankJack  = 11
	rankQueen = 12
	rankKing  = 13
)

// Card is the internal card value, mirroring the SDK Card type. value is the
// unique 0..51 index (13*(suit-1)+(rank-1)); mnemonic is the canonical string.
type Card struct {
	Suit     Suit
	Rank     int
	Value    int
	Mnemonic string
}

// rankToString / suitToString mirror Deck.RANK_MAP / Deck.SUIT_MAP. Numeric
// ranks 2..9 render as their digits.
func rankToString(rank int) string {
	switch rank {
	case rankAce:
		return "A"
	case rankTen:
		return "T"
	case rankJack:
		return "J"
	case rankQueen:
		return "Q"
	case rankKing:
		return "K"
	default:
		return strconv.Itoa(rank)
	}
}

func suitToString(suit Suit) (string, error) {
	switch suit {
	case Clubs:
		return "C", nil
	case Diamonds:
		return "D", nil
	case Hearts:
		return "H", nil
	case Spades:
		return "S", nil
	default:
		return "", fmt.Errorf("invalid suit: %d", int(suit))
	}
}

// CardMnemonic builds the canonical mnemonic for a suit/rank, mirroring
// Deck.getCardMnemonic.
func CardMnemonic(suit Suit, rank int) (string, error) {
	suitStr, err := suitToString(suit)
	if err != nil {
		return "", err
	}
	return rankToString(rank) + suitStr, nil
}

// cardValue is the unique 0..51 index for a suit/rank, mirroring the SDK
// (13*(suit-1)+(rank-1)).
func cardValue(suit Suit, rank int) int {
	return 13*(int(suit)-1) + (rank - 1)
}

// NewCard builds a Card from suit/rank, computing value and mnemonic. It is the
// constructor the standard-deck builder uses.
func NewCard(suit Suit, rank int) (Card, error) {
	mnemonic, err := CardMnemonic(suit, rank)
	if err != nil {
		return Card{}, err
	}
	return Card{Suit: suit, Rank: rank, Value: cardValue(suit, rank), Mnemonic: mnemonic}, nil
}

// CardFromString parses a card mnemonic ("AS", "td", "10H") into a Card,
// mirroring Deck.fromString. Rank/suit chars are case-insensitive; the original
// (un-normalized) mnemonic is preserved on the Card for round-trip fidelity,
// exactly as the TS does.
func CardFromString(mnemonic string) (Card, error) {
	rankStr, suitChar, ok := splitMnemonic(mnemonic)
	if !ok {
		return Card{}, fmt.Errorf("invalid card mnemonic: %s", mnemonic)
	}

	var rank int
	switch rankStr {
	case "A":
		rank = rankAce
	case "T":
		rank = rankTen
	case "J":
		rank = rankJack
	case "Q":
		rank = rankQueen
	case "K":
		rank = rankKing
	default:
		n, err := strconv.Atoi(rankStr)
		if err != nil {
			return Card{}, fmt.Errorf("invalid card mnemonic: %s", mnemonic)
		}
		rank = n
	}

	var suit Suit
	switch suitChar {
	case "C":
		suit = Clubs
	case "D":
		suit = Diamonds
	case "H":
		suit = Hearts
	case "S":
		suit = Spades
	default:
		return Card{}, fmt.Errorf("invalid suit character: %s", suitChar)
	}

	return Card{
		Suit:     suit,
		Rank:     rank,
		Value:    cardValue(suit, rank),
		Mnemonic: mnemonic, // preserve original, like the SDK
	}, nil
}

// splitMnemonic mirrors the SDK regex ^([AJQKTajqkt]|[0-9]+)([CDHS])$ (case
// insensitive): a rank token (a letter or digits) followed by exactly one suit
// letter. Returns the uppercased rank token and suit char.
func splitMnemonic(mnemonic string) (rankStr, suitChar string, ok bool) {
	if len(mnemonic) < 2 {
		return "", "", false
	}
	last := mnemonic[len(mnemonic)-1]
	suitChar = string(last)
	upperSuit := strings.ToUpper(suitChar)
	if upperSuit != "C" && upperSuit != "D" && upperSuit != "H" && upperSuit != "S" {
		return "", "", false
	}

	rankPart := mnemonic[:len(mnemonic)-1]
	// Single letter rank (A/J/Q/K/T) or one-or-more digits.
	if len(rankPart) == 1 && isRankLetter(rankPart[0]) {
		return strings.ToUpper(rankPart), upperSuit, true
	}
	for i := 0; i < len(rankPart); i++ {
		if rankPart[i] < '0' || rankPart[i] > '9' {
			return "", "", false
		}
	}
	if len(rankPart) == 0 {
		return "", "", false
	}
	return rankPart, upperSuit, true
}

func isRankLetter(b byte) bool {
	switch b {
	case 'A', 'J', 'Q', 'K', 'T', 'a', 'j', 'q', 'k', 't':
		return true
	}
	return false
}
