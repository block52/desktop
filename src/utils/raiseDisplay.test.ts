import { describe, expect, it } from "vitest";
import { ActionDTO, PlayerActionType, NonPlayerActionType, TexasHoldemRound } from "@block52/poker-vm-sdk";
import { streetCommitment } from "./raiseDisplay";

const ME = "b52me";
const VILLAIN = "b52villain";

function action(overrides: Partial<ActionDTO> & { action: ActionDTO["action"] }): ActionDTO {
    return {
        playerId: ME,
        seat: 1,
        amount: "0",
        round: TexasHoldemRound.PREFLOP,
        index: 0,
        timestamp: 0,
        ...overrides
    };
}

describe("streetCommitment", () => {
    it("returns 0 with no actions or no player", () => {
        expect(streetCommitment([], TexasHoldemRound.PREFLOP, ME)).toBe(0);
        expect(streetCommitment([action({ action: PlayerActionType.BET, amount: "100" })], TexasHoldemRound.FLOP, "")).toBe(0);
    });

    it("counts a blind posted in the ante round toward preflop", () => {
        // BB posted 20000 in ANTE; facing a raise preflop having added nothing else.
        const actions = [
            action({ action: PlayerActionType.BIG_BLIND, amount: "20000", round: TexasHoldemRound.ANTE }),
            action({ action: PlayerActionType.RAISE, amount: "60000", round: TexasHoldemRound.PREFLOP, playerId: VILLAIN })
        ];
        expect(streetCommitment(actions, TexasHoldemRound.PREFLOP, ME)).toBe(20000);
    });

    it("sums blind plus preflop call when facing a re-raise", () => {
        const actions = [
            action({ action: PlayerActionType.SMALL_BLIND, amount: "10000", round: TexasHoldemRound.ANTE }),
            action({ action: PlayerActionType.CALL, amount: "10000", round: TexasHoldemRound.PREFLOP }),
            action({ action: PlayerActionType.RAISE, amount: "80000", round: TexasHoldemRound.PREFLOP, playerId: VILLAIN })
        ];
        expect(streetCommitment(actions, TexasHoldemRound.PREFLOP, ME)).toBe(20000);
    });

    it("ignores the blind and earlier streets after the flop", () => {
        const actions = [
            action({ action: PlayerActionType.BIG_BLIND, amount: "20000", round: TexasHoldemRound.ANTE }),
            action({ action: PlayerActionType.CALL, amount: "40000", round: TexasHoldemRound.PREFLOP }),
            action({ action: PlayerActionType.BET, amount: "50000", round: TexasHoldemRound.FLOP })
        ];
        expect(streetCommitment(actions, TexasHoldemRound.FLOP, ME)).toBe(50000);
        expect(streetCommitment(actions, TexasHoldemRound.TURN, ME)).toBe(0);
    });

    it("ignores other players and non-committing actions", () => {
        const actions = [
            action({ action: PlayerActionType.BET, amount: "30000", round: TexasHoldemRound.FLOP, playerId: VILLAIN }),
            action({ action: NonPlayerActionType.DEAL, amount: "0", round: TexasHoldemRound.FLOP }),
            action({ action: PlayerActionType.FOLD, amount: "0", round: TexasHoldemRound.FLOP })
        ];
        expect(streetCommitment(actions, TexasHoldemRound.FLOP, ME)).toBe(0);
    });

    it("matches the player address case-insensitively", () => {
        const actions = [action({ action: PlayerActionType.BET, amount: "30000", round: TexasHoldemRound.FLOP, playerId: "B52Me" })];
        expect(streetCommitment(actions, TexasHoldemRound.FLOP, "b52ME")).toBe(30000);
    });
});
