/** The request and result of the Go sidecar's equity call, and the checks on them. No SDK or Electron imports: the main process and the renderer both use this. */

/** What the Go sidecar is asked: card codes, a sample size and a seed (the same spot always gives the same numbers). */
export interface GoEquityRequest {
    hands: string[][];
    board: string[];
    iterations: number;
    seed: number;
}

export interface GoEquityResult {
    winPercentages: number[];
    tiePercentage: number;
    exact: boolean;
    runouts: number;
}

const MAX_GO_ITERATIONS = 100_000;
const MAX_GO_HANDS = 10;

/** FNV-1a: a stable seed from the spot, so re-rendering the same hands and board never changes the numbers. */
function seedFor(key: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
        hash ^= key.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash;
}

export function goEquityRequest(hands: string[][], board: string[], iterations: number): GoEquityRequest {
    return { hands, board, iterations, seed: seedFor(JSON.stringify({ hands, board })) };
}

function isCardList(value: unknown, max: number): value is string[] {
    return Array.isArray(value) && value.length <= max && value.every(card => typeof card === "string" && card.length <= 3);
}

/** The renderer is not trusted: the main process checks the shape and bounds before the sidecar sees a request. */
export function isGoEquityRequest(value: unknown): value is GoEquityRequest {
    if (typeof value !== "object" || value === null) return false;
    const request = value as Record<string, unknown>;
    return (
        Array.isArray(request.hands) &&
        request.hands.length >= 2 &&
        request.hands.length <= MAX_GO_HANDS &&
        request.hands.every(hand => isCardList(hand, 4)) &&
        isCardList(request.board, 5) &&
        Number.isInteger(request.iterations) &&
        (request.iterations as number) > 0 &&
        (request.iterations as number) <= MAX_GO_ITERATIONS &&
        Number.isSafeInteger(request.seed)
    );
}

/** Whether equity runs in the Go sidecar (the default) rather than the SDK's TypeScript solver; only VITE_GO_EQUITY=false switches back. */
export function goEquityOn(value: string | undefined): boolean {
    return value === undefined || value.trim().toLowerCase() !== "false";
}
