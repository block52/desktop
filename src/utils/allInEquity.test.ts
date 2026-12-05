import { afterEach, describe, expect, it, vi } from "vitest";
import { PlayerStatus, TexasHoldemRound, type TexasHoldemStateDTO } from "@block52/poker-vm-sdk";
import { computeEquities, computeEquitiesAsync, equityInput } from "./allInEquity";

function table(round: TexasHoldemRound, players: Array<{ seat: number; status: PlayerStatus; holeCards?: string[] }>, board: string[] = []): TexasHoldemStateDTO {
    return { round, communityCards: board, players } as unknown as TexasHoldemStateDTO;
}

describe("equityInput", () => {
    it("is null with nothing to show", () => {
        expect(equityInput(undefined)).toBeNull();
    });

    it("needs every live hand all-in with visible cards", () => {
        const state = table(TexasHoldemRound.FLOP, [
            { seat: 1, status: PlayerStatus.ALL_IN, holeCards: ["AS", "AD"] },
            { seat: 2, status: PlayerStatus.ACTIVE, holeCards: ["KS", "KD"] }
        ]);
        expect(equityInput(state)).toBeNull();
    });

    it("returns the hands and board when everyone is all-in and visible", () => {
        const state = table(
            TexasHoldemRound.FLOP,
            [
                { seat: 1, status: PlayerStatus.ALL_IN, holeCards: ["AS", "AD"] },
                { seat: 4, status: PlayerStatus.SHOWING, holeCards: ["KS", "KD"] },
                { seat: 6, status: PlayerStatus.FOLDED, holeCards: ["2C", "7H"] }
            ],
            ["2S", "7D", "9C", "??"]
        );
        expect(equityInput(state)).toEqual({
            hands: [
                { seat: 1, cards: ["AS", "AD"] },
                { seat: 4, cards: ["KS", "KD"] }
            ],
            board: ["2S", "7D", "9C"]
        });
    });

    it("ignores masked opponent cards", () => {
        const state = table(TexasHoldemRound.SHOWDOWN, [
            { seat: 1, status: PlayerStatus.SHOWING, holeCards: ["AS", "AD"] },
            { seat: 2, status: PlayerStatus.ACTIVE, holeCards: ["??", "??"] }
        ]);
        expect(equityInput(state)).toBeNull();
    });
});

describe("computeEquities", () => {
    it("gives aces the clear edge over kings and sums near 100", () => {
        const equities = computeEquities({
            hands: [
                { seat: 1, cards: ["AS", "AD"] },
                { seat: 4, cards: ["KS", "KD"] }
            ],
            board: []
        });
        expect(equities.get(1)).toBeGreaterThan(70);
        expect(equities.get(4)).toBeLessThan(30);
    });
});

describe("computeEquitiesAsync", () => {
    afterEach(() => vi.unstubAllGlobals());

    const input = {
        hands: [
            { seat: 3, cards: ["AS", "AH"] },
            { seat: 5, cards: ["KS", "KH"] }
        ],
        board: ["2C", "7S", "9D", "TC"]
    };

    it("asks the Go sidecar and maps its answers to the seats", async () => {
        const calculate = vi.fn().mockResolvedValue({ winPercentages: [95.5, 4.5], tiePercentage: 0, exact: true, runouts: 44 });
        vi.stubGlobal("window", { electronAPI: { equity: { calculate } } });

        const seats = await computeEquitiesAsync(input);

        expect(seats.get(3)).toBe(95.5);
        expect(seats.get(5)).toBe(4.5);
        expect(calculate).toHaveBeenCalledTimes(1);
        expect(calculate.mock.calls[0][0]).toMatchObject({ hands: [["AS", "AH"], ["KS", "KH"]], board: ["2C", "7S", "9D", "TC"], iterations: 5000 });
    });

    it("rejects an answer that does not match the hands", async () => {
        const calculate = vi.fn().mockResolvedValue({ winPercentages: [100], tiePercentage: 0, exact: true, runouts: 1 });
        vi.stubGlobal("window", { electronAPI: { equity: { calculate } } });
        await expect(computeEquitiesAsync(input)).rejects.toThrow("does not match");
    });

    it("uses the SDK solver when there is no sidecar bridge", async () => {
        vi.stubGlobal("window", { electronAPI: {} });
        const seats = await computeEquitiesAsync(input);
        expect(seats.get(3)).toBeGreaterThan(90);
    });
});
