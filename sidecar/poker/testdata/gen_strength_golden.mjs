// Captures strength_golden.json from the SDK, the way the table worded a hand before the Go sidecar did:
// PokerSolver.evaluatePartialHand, then its description before the flop and
// PokerGameIntegration.formatHandDescription after it. The SDK is only read, never changed. Run from a
// checkout that has the SDK installed:
//
//   node testdata/gen_strength_golden.mjs <path to node_modules/@block52/poker-vm-sdk> > testdata/strength_golden.json
//
// Texas Hold'em only: two hole cards and a board of 0, 3, 4 or 5. Every pair of ranks is there before the
// flop; after it, random deals plus deals with a planted hand (a royal, a wheel, quads, ...) so that every
// category is well represented. The seed is fixed, so the file regenerates byte for byte.
import { createRequire } from "node:module";
import path from "node:path";

const sdkPath = path.resolve(process.argv[2]);
const require = createRequire(path.join(sdkPath, "package.json"));
const { Deck, PokerSolver, PokerGameIntegration } = require(sdkPath);

let state = 0x9e3779b9;
function rand() {
    // mulberry32
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (n) => Math.floor(rand() * n);

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K"];
const SUITS = ["C", "D", "H", "S"];
const ALL = RANKS.flatMap((r) => SUITS.map((s) => r + s));

function shuffled(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
        const j = pick(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// Five planted cards, by category.
function plant(kind) {
    const suit = SUITS[pick(4)];
    const ranks = shuffled(RANKS);
    const of = (rank, n) => shuffled(SUITS).slice(0, n).map((s) => rank + s);
    const run = () => {
        const start = pick(10); // 0 = the wheel (A-5) ... 9 = T-A
        return start === 9 ? ["T", "J", "Q", "K", "A"] : RANKS.slice(start, start + 5);
    };
    switch (kind) {
        case "royal":
            return ["T", "J", "Q", "K", "A"].map((r) => r + suit);
        case "straightFlush":
            return run().map((r) => r + suit);
        case "quads":
            return [...of(ranks[0], 4), ranks[1] + suit];
        case "fullHouse":
            return [...of(ranks[0], 3), ...of(ranks[1], 2)];
        case "flush":
            return ranks.slice(0, 5).map((r) => r + suit);
        case "straight":
            return run().map((r) => r + SUITS[pick(4)]);
        case "trips":
            return [...of(ranks[0], 3), ranks[1] + SUITS[pick(4)], ranks[2] + SUITS[pick(4)]];
        default:
            return [...of(ranks[0], 2), ...of(ranks[1], 2), ranks[2] + SUITS[pick(4)]];
    }
}

function words(hole, board) {
    const all = [...hole, ...board];
    const evaluation = PokerSolver.evaluatePartialHand(all.map((code) => Deck.fromString(code)));
    return all.length === 2 ? evaluation.description : PokerGameIntegration.formatHandDescription(evaluation);
}

const cases = [];
const add = (hole, board) => cases.push({ hole, board, words: words(hole, board) });

// Before the flop: every pair of ranks, as a pair and as two different cards.
for (let i = 0; i < RANKS.length; i++) {
    for (let j = i; j < RANKS.length; j++) {
        add(i === j ? [RANKS[i] + "S", RANKS[j] + "H"] : [RANKS[i] + "S", RANKS[j] + "D"], []);
    }
}
// Random deals, at each street.
for (let n = 0; n < 250; n++) {
    const deck = shuffled(ALL);
    for (const boardSize of [3, 4, 5]) add(deck.slice(0, 2), deck.slice(2, 2 + boardSize));
}
// Planted hands, shuffled between the hole cards and the board, at each street.
for (const kind of ["royal", "straightFlush", "quads", "fullHouse", "flush", "straight", "trips", "twoPair"]) {
    for (let n = 0; n < 12; n++) {
        const planted = shuffled(plant(kind));
        const rest = shuffled(ALL.filter((c) => !planted.includes(c)));
        for (const boardSize of [3, 4, 5]) add(planted.slice(0, 2), [...planted.slice(2), ...rest.slice(0, boardSize - 3)]);
    }
}
console.log(JSON.stringify(cases, null, 0).replace(/\},\{/g, "},\n{"));
