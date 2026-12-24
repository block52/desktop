package poker

import "fmt"

// Hand wording, ported from the SDK (PokerGameIntegration.describeWinningHand
// and formatHandDescription). It is presentation, not consensus state
// (poker-vm#2721): nothing in the engine's game state calls it, so a wording
// change can never fork the chain. Clients that want the words ask for them.

// rankWords holds the singular and plural word of each high-ace rank (2..14).
var rankWords = map[int][2]string{
	14: {"Ace", "Aces"},
	13: {"King", "Kings"},
	12: {"Queen", "Queens"},
	11: {"Jack", "Jacks"},
	10: {"Ten", "Tens"},
	9:  {"Nine", "Nines"},
	8:  {"Eight", "Eights"},
	7:  {"Seven", "Sevens"},
	6:  {"Six", "Sixes"},
	5:  {"Five", "Fives"},
	4:  {"Four", "Fours"},
	3:  {"Three", "Threes"},
	2:  {"Two", "Twos"},
}

func rankWord(rank int, plural bool) (string, error) {
	words, ok := rankWords[rank]
	if !ok {
		return "", fmt.Errorf("no word for rank %d", rank)
	}
	if plural {
		return words[1], nil
	}
	return words[0], nil
}

// flushSuitWord is the suit every card shares ("Diamond"), or "" for mixed suits.
func flushSuitWord(cards []Card) string {
	if len(cards) == 0 {
		return ""
	}
	suit := cards[0].Suit
	for _, c := range cards {
		if c.Suit != suit {
			return ""
		}
	}
	switch suit {
	case Clubs:
		return "Club"
	case Diamonds:
		return "Diamond"
	case Hearts:
		return "Heart"
	case Spades:
		return "Spade"
	default:
		return ""
	}
}

// DescribeHand is the hand in words: "Full House, Eights over Sevens", "Quad
// Fours", "Diamond Flush, Six high", "Ace high". A flush names its suit.
func DescribeHand(e HandEvaluation) (string, error) {
	suit := flushSuitWord(e.BestHand)
	suited := func(hand string) string {
		if suit == "" {
			return hand
		}
		return suit + " " + hand
	}
	// Every category below reads rank values, at least one of them.
	need := map[HandType]int{
		RoyalFlush: 0, StraightFlush: 1, FourOfAKind: 1, FullHouse: 2, Flush: 1,
		Straight: 1, ThreeOfAKind: 1, TwoPair: 2, Pair: 1, HighCard: 1,
	}
	n, known := need[e.HandType]
	if !known {
		return "", fmt.Errorf("unknown hand type %d", int(e.HandType))
	}
	if len(e.RankValues) < n {
		return "", fmt.Errorf("%s needs %d rank values, got %d", e.Description, n, len(e.RankValues))
	}
	word := func(i int, plural bool) string {
		w, err := rankWord(e.RankValues[i], plural)
		if err != nil {
			// Unreachable for an evaluation from EvaluateHand (ranks are 2..14).
			return ""
		}
		return w
	}
	for i := 0; i < n; i++ {
		if _, err := rankWord(e.RankValues[i], false); err != nil {
			return "", err
		}
	}

	switch e.HandType {
	case RoyalFlush:
		if suit != "" {
			return "Royal Flush in " + suit + "s", nil
		}
		return "Royal Flush", nil
	case StraightFlush:
		return suited("Straight Flush") + ", " + word(0, false) + " high", nil
	case FourOfAKind:
		return "Quad " + word(0, true), nil
	case FullHouse:
		return "Full House, " + word(0, true) + " over " + word(1, true), nil
	case Flush:
		return suited("Flush") + ", " + word(0, false) + " high", nil
	case Straight:
		return "Straight, " + word(0, false) + " high", nil
	case ThreeOfAKind:
		return "Trip " + word(0, true), nil
	case TwoPair:
		return "Two Pair, " + word(0, true) + " and " + word(1, true), nil
	case Pair:
		return "Pair of " + word(0, true), nil
	default:
		return word(0, false) + " high", nil
	}
}

// DescribeWinningHand is the winning hand in words, from the winner's best five
// cards (WinnerDTO.cards) and the board. The board tells a set (a pocket pair
// plus one card on the board) from trips (one hole card plus a board pair, or
// all three on the board), which the five cards alone cannot. No cards (an
// uncontested pot) gives "".
func DescribeWinningHand(cards []string, board []string) (string, error) {
	if len(cards) == 0 {
		return "", nil
	}
	if len(cards) != 5 {
		return "", fmt.Errorf("DescribeWinningHand expects the winning five cards, got %d", len(cards))
	}
	hand, err := parseMnemonics(cards)
	if err != nil {
		return "", err
	}
	evaluation, err := EvaluateHand(hand)
	if err != nil {
		return "", err
	}
	if evaluation.HandType == ThreeOfAKind {
		boardCards, err := parseMnemonics(board)
		if err != nil {
			return "", err
		}
		onBoard := 0
		for _, c := range boardCards {
			if highRank(c.Rank) == evaluation.RankValues[0] {
				onBoard++
			}
		}
		if onBoard == 1 {
			w, err := rankWord(evaluation.RankValues[0], true)
			if err != nil {
				return "", err
			}
			return "Set of " + w, nil
		}
	}
	return DescribeHand(evaluation)
}

func parseMnemonics(mnemonics []string) ([]Card, error) {
	cards := make([]Card, len(mnemonics))
	for i, m := range mnemonics {
		c, err := CardFromString(m)
		if err != nil {
			return nil, err
		}
		cards[i] = c
	}
	return cards, nil
}
