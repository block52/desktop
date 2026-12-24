import { describe, expect, it } from "vitest";
import { goHandStrengthOn, isCardCode, isGoHandStrengthRequest } from "./goHandStrength";

describe("isCardCode", () => {
    it.each(["AS", "10H", "TD", "2c", "kh"])("accepts %s", code => {
        expect(isCardCode(code)).toBe(true);
    });

    it.each(["X", "??", "XX", "", "1S", "11S", "AX", "ASS"])("rejects %j", code => {
        expect(isCardCode(code)).toBe(false);
    });
});

describe("isGoHandStrengthRequest", () => {
    const good = { hole: ["AS", "AD"], board: ["2S", "7D", "9C"] };

    it("accepts a well-formed request, with or without a variant", () => {
        expect(isGoHandStrengthRequest(good)).toBe(true);
        expect(isGoHandStrengthRequest({ ...good, variant: "texas-holdem" })).toBe(true);
        expect(isGoHandStrengthRequest({ hole: ["AS", "AD", "KS", "KD"], board: [], variant: "omaha" })).toBe(true);
    });

    it.each([
        ["not an object", "hole"],
        ["null", null],
        ["no hole cards", { board: [] }],
        ["one hole card", { ...good, hole: ["AS"] }],
        ["five hole cards", { ...good, hole: ["AS", "AD", "KS", "KD", "QS"] }],
        ["a hidden hole card", { ...good, hole: ["X", "X"] }],
        ["a hole card that is not a string", { ...good, hole: ["AS", 7] }],
        ["no board", { hole: ["AS", "AD"] }],
        ["a six-card board", { ...good, board: ["2S", "3S", "4S", "5S", "6S", "7S"] }],
        ["a very long card code", { ...good, board: ["2S".repeat(50)] }],
        ["an unknown variant", { ...good, variant: "stud" }]
    ])("rejects %s", (_name, value) => {
        expect(isGoHandStrengthRequest(value)).toBe(false);
    });
});

describe("goHandStrengthOn", () => {
    it("is on unless the flag says false", () => {
        expect(goHandStrengthOn(undefined)).toBe(true);
        expect(goHandStrengthOn("")).toBe(true);
        expect(goHandStrengthOn("true")).toBe(true);
        expect(goHandStrengthOn("false")).toBe(false);
        expect(goHandStrengthOn(" FALSE ")).toBe(false);
    });
});
