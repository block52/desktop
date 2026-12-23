/** The request of the Go sidecar's hand-strength call, and the checks on it. No SDK or Electron imports: the main process and the renderer both use this. */

/** What the Go sidecar is asked: one player's hole cards, the board so far, and the game ("texas-holdem" or "omaha"; Texas Hold'em when absent). */
export interface GoHandStrengthRequest {
    hole: string[];
    board: string[];
    variant?: string;
}

const MAX_HOLE_CARDS = 4;
const MAX_BOARD_CARDS = 5;
const CARD_CODE = /^(?:10|[2-9TJQKA])[CDHS]$/i;

/** A real card code ("AS", "10H"), as opposed to a hidden card's placeholder ("X", "??"). */
export function isCardCode(code: string): boolean {
    return CARD_CODE.test(code);
}

function isCardList(value: unknown, max: number): value is string[] {
    return Array.isArray(value) && value.length <= max && value.every(card => typeof card === "string" && isCardCode(card));
}

/** The renderer is not trusted: the main process checks the shape and bounds before the sidecar sees a request. */
export function isGoHandStrengthRequest(value: unknown): value is GoHandStrengthRequest {
    if (typeof value !== "object" || value === null) return false;
    const request = value as Record<string, unknown>;
    return (
        isCardList(request.hole, MAX_HOLE_CARDS) &&
        request.hole.length >= 2 &&
        isCardList(request.board, MAX_BOARD_CARDS) &&
        (request.variant === undefined || request.variant === "texas-holdem" || request.variant === "omaha")
    );
}

/** Whether the hand-strength words come from the Go sidecar (the default) rather than the SDK's TypeScript solver; only VITE_GO_HAND_STRENGTH=false switches back. */
export function goHandStrengthOn(value: string | undefined): boolean {
    return value === undefined || value.trim().toLowerCase() !== "false";
}
