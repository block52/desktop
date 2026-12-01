// Captures equity_golden.json from the SDK's PokerSolver.calculateMultiPlayerEquity.
// The SDK is only read, never changed. Run from a checkout that has the SDK built or installed:
//
//   node testdata/gen_equity_golden.mjs <path to node_modules/@block52/poker-vm-sdk> > testdata/equity_golden.json
//
// Each spot is sampled 300,000 times, so the SDK figure is within about 0.1 points of the truth.
import { createRequire } from "node:module";
import path from "node:path";

const sdkPath = path.resolve(process.argv[2]);
const require = createRequire(path.join(sdkPath, "package.json"));
const { Deck, PokerSolver, GameVariant } = require(sdkPath);

const SIMS = 300000;
const holdem = [
    // preflop, two hands
    [["AS", "AH"], ["KS", "KH"]],
    [["AS", "KS"], ["QH", "QD"]],
    [["7H", "2D"], ["AC", "KC"]],
    [["JH", "TH"], ["AD", "9S"]],
    [["8C", "8D"], ["AH", "QH"]],
    // preflop, three and four hands
    [["AS", "AH"], ["KS", "KH"], ["QS", "QH"]],
    [["AS", "KD"], ["9H", "9D"], ["7S", "6S"]],
    [["AC", "AD"], ["KC", "KD"], ["QC", "QD"], ["JC", "JD"]],
];
const spots = [];
for (const hands of holdem) spots.push({ variant: "texas-holdem", hands, board: [] });
// flop, turn, river
spots.push({ variant: "texas-holdem", hands: [["AS", "KS"], ["QH", "QD"]], board: ["2S", "7S", "JC"] });
spots.push({ variant: "texas-holdem", hands: [["AS", "KS"], ["QH", "QD"]], board: ["2S", "7S", "JC", "9S"] });
spots.push({ variant: "texas-holdem", hands: [["AS", "KS"], ["QH", "QD"]], board: ["2S", "7S", "JC", "9S", "3D"] });
spots.push({ variant: "texas-holdem", hands: [["9H", "9D"], ["AC", "KC"], ["JS", "TS"]], board: ["9C", "8S", "2D"] });
spots.push({ variant: "texas-holdem", hands: [["AH", "5H"], ["KD", "KC"]], board: ["4H", "3H", "KS", "2C"] });
spots.push({ variant: "texas-holdem", hands: [["AH", "AD"], ["AC", "AS"]], board: ["2H", "7D", "9C"] });
spots.push({ variant: "texas-holdem", hands: [["AH", "KD"], ["AC", "KS"]], board: ["2H", "7D", "9C", "4S", "5S"] });
// Omaha: two from the hand, three from the board
const omaha = [
    [[["AS", "AH", "KS", "KH"], ["QS", "QH", "JS", "JH"]], []],
    [[["AS", "KS", "7D", "2C"], ["QH", "QD", "TH", "9H"]], []],
    [[["AS", "AH", "KS", "KH"], ["QS", "QH", "JS", "JH"], ["9C", "9D", "8C", "8D"]], []],
    [[["AS", "KS", "QD", "JD"], ["9H", "9D", "8H", "7H"]], ["TS", "2S", "6D"]],
    [[["AS", "KS", "QD", "JD"], ["9H", "9D", "8H", "7H"]], ["TS", "2S", "6D", "3S"]],
    [[["AH", "2H", "KC", "KD"], ["QS", "QD", "JC", "TC"]], ["3H", "4H", "KS", "9D", "7C"]],
];
for (const [hands, board] of omaha) spots.push({ variant: "omaha", hands, board });

const card = (code) => Deck.fromString(code);
const out = spots.map((spot) => {
    const variant = spot.variant === "omaha" ? GameVariant.OMAHA : undefined;
    const r = PokerSolver.calculateMultiPlayerEquity(spot.hands.map((h) => h.map(card)), spot.board.map(card), SIMS, variant);
    return { ...spot, sims: SIMS, sdkWinPercentages: r.winPercentages, sdkTiePercentage: r.tiePercentage };
});
console.log(JSON.stringify({ sdk: "poker-vm-sdk calculateMultiPlayerEquity", spots: out }, null, 1));
