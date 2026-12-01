import { describe, expect, it } from "vitest";
import { goEquityOn, goEquityRequest, isGoEquityRequest } from "./goEquity";

const hands = [
    ["AS", "AD"],
    ["KS", "KD"]
];

describe("goEquityRequest", () => {
    it("gives the same spot the same seed, and another spot another one", () => {
        const a = goEquityRequest(hands, ["2S", "7D", "9C"], 5000);
        expect(goEquityRequest(hands, ["2S", "7D", "9C"], 5000).seed).toBe(a.seed);
        expect(goEquityRequest(hands, ["2S", "7D", "9H"], 5000).seed).not.toBe(a.seed);
        expect(Number.isSafeInteger(a.seed)).toBe(true);
        expect(a).toMatchObject({ hands, board: ["2S", "7D", "9C"], iterations: 5000 });
    });
});

describe("isGoEquityRequest", () => {
    const good = goEquityRequest(hands, [], 5000);

    it("accepts a well-formed request", () => {
        expect(isGoEquityRequest(good)).toBe(true);
    });

    it.each([
        ["not an object", "hands"],
        ["null", null],
        ["one hand", { ...good, hands: [["AS", "AD"]] }],
        ["eleven hands", { ...good, hands: Array.from({ length: 11 }, () => ["AS", "AD"]) }],
        ["a hand that is not cards", { ...good, hands: [["AS", 7], ["KS", "KD"]] }],
        ["a six-card board", { ...good, board: ["2S", "3S", "4S", "5S", "6S", "7S"] }],
        ["a very long card code", { ...good, board: ["2S".repeat(50)] }],
        ["zero iterations", { ...good, iterations: 0 }],
        ["a huge sample", { ...good, iterations: 10_000_000 }],
        ["fractional iterations", { ...good, iterations: 10.5 }],
        ["a seed that is not an integer", { ...good, seed: 1.5 }]
    ])("rejects %s", (_name, value) => {
        expect(isGoEquityRequest(value)).toBe(false);
    });
});

describe("goEquityOn", () => {
    it("is on by default and off only for an explicit false", () => {
        expect(goEquityOn(undefined)).toBe(true);
        expect(goEquityOn("")).toBe(true);
        expect(goEquityOn("true")).toBe(true);
        expect(goEquityOn("false")).toBe(false);
        expect(goEquityOn(" FALSE ")).toBe(false);
    });
});
