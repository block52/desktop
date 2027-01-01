// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import PlayerActionButtons, { actionMin, formatAmount, presetForPot, primaryAction } from "./PlayerActionButtons";
import { PlayerActionType } from "@block52/poker-vm-sdk";

afterEach(cleanup);

const BET = { action: PlayerActionType.BET, min: "200000", max: "5000000", index: 0 };
const RAISE = { action: PlayerActionType.RAISE, min: "400000", max: "5000000", index: 1 };
const CALL = { action: PlayerActionType.CALL, min: "200000", max: "200000", index: 2 };
const CHECK = { action: PlayerActionType.CHECK, min: undefined, max: undefined, index: 3 };
const FOLD = { action: PlayerActionType.FOLD, min: undefined, max: undefined, index: 4 };

describe("formatAmount", () => {
    it("formats micro to dollars", () => {
        expect(formatAmount("200000")).toBe("0.20");
        expect(formatAmount("5000000")).toBe("5.00");
        expect(formatAmount("725000000")).toBe("725.00");
    });
});

describe("actionMin", () => {
    it("returns the min of the matching action", () => {
        expect(actionMin([BET, CALL], PlayerActionType.CALL)).toBe("200000");
        expect(actionMin([BET, CALL], PlayerActionType.BET)).toBe("200000");
    });

    it("returns null when the action is not offered", () => {
        expect(actionMin([FOLD], PlayerActionType.CALL)).toBeNull();
    });
});

describe("primaryAction", () => {
    it("prefers bet over raise", () => {
        expect(primaryAction([BET, RAISE])).toEqual({ type: "bet", min: "200000", max: "5000000" });
    });

    it("falls back to raise", () => {
        expect(primaryAction([CALL, RAISE])).toEqual({ type: "raise", min: "400000", max: "5000000" });
    });

    it("returns null when neither is legal", () => {
        expect(primaryAction([CALL, CHECK, FOLD])).toBeNull();
    });
});

describe("presetForPot", () => {
    it("computes the preset amount clamped to the action bounds", () => {
        expect(presetForPot(0.5, 0.4, 0.2, 5)).toBe("0.20"); // 0.2 below min → clamped to min
        expect(presetForPot(0.75, 0.4, 0.2, 5)).toBe("0.30");
        expect(presetForPot(1, 10, 0.2, 5)).toBe("5.00"); // above max → clamped to max
    });
});

const BASE_PROPS = {
    isSubmitting: false,
    legalActions: [BET, CALL, CHECK, FOLD] as never,
    isPlayerTurn: true,
    wagerAmount: "0.40",
    onWagerChange: () => {},
    potValue: 0.4,
    onBet: () => {},
    onCall: () => {},
    onRaise: () => {},
    onCheck: () => {},
    onFold: () => {},
    onMuck: () => {},
    onShow: () => {},
    onSitIn: () => {},
    onSitInAndWait: () => {}
};

describe("PlayerActionButtons", () => {
    it("shows the turn status, presets, and a labelled call button", () => {
        render(<PlayerActionButtons {...BASE_PROPS} />);

        expect(screen.getByText("Your turn")).toBeTruthy();
        expect(screen.getByRole("button", { name: "½ pot" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "¾ pot" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Pot" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Call $0.20" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Bet $0.40" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Check" })).toBeTruthy();
    });

    it("labels the primary as Raise to when only raise is legal", () => {
        render(<PlayerActionButtons {...BASE_PROPS} legalActions={[CALL, RAISE, FOLD] as never} />);
        expect(screen.getByRole("button", { name: "Raise to $0.40" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Check" })).toBeNull();
    });

    it("adds the street commitment to the Raise to label but not to the wager", () => {
        // BB has $0.20 in; engine min raise delta is $0.40 → true raise-to is $0.60 (desktop#157).
        render(<PlayerActionButtons {...BASE_PROPS} legalActions={[CALL, RAISE, FOLD] as never} raiseToOffset={0.2} />);
        expect(screen.getByRole("button", { name: "Raise to $0.60" })).toBeTruthy();
    });

    it("adds the street commitment to the all-in raise label", () => {
        // Max delta $5.00 + $0.20 already in → all-in total $5.20.
        render(<PlayerActionButtons {...BASE_PROPS} legalActions={[CALL, RAISE, FOLD] as never} raiseToOffset={0.2} wagerAmount="5.00" />);
        expect(screen.getByRole("button", { name: "All-in $5.20" })).toBeTruthy();
    });

    it("never offsets a bet label — there is no prior commitment to a bet", () => {
        render(<PlayerActionButtons {...BASE_PROPS} raiseToOffset={0.2} />);
        expect(screen.getByRole("button", { name: "Bet $0.40" })).toBeTruthy();
    });

    it("disables actions when not the player's turn", () => {
        render(<PlayerActionButtons {...BASE_PROPS} isPlayerTurn={false} />);
        expect(screen.getByText("Not your turn")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Bet $0.40" })).toHaveProperty("disabled", true);
    });

    it("sizes a raise preset on the pot after calling, clamped to the legal range", () => {
        const onWagerChange = vi.fn();
        // Pot $2.00, call $0.20: ½ pot = 0.20 + 0.5 × (0.20 + 2.00) = $1.30.
        render(<PlayerActionButtons {...BASE_PROPS} onWagerChange={onWagerChange} potValue={2} />);
        fireEvent.click(screen.getByRole("button", { name: "½ pot" }));
        expect(onWagerChange).toHaveBeenCalledWith("1.30");
    });

    it("offers a quarter pot and an all-in that fills the maximum", () => {
        const onWagerChange = vi.fn();
        render(<PlayerActionButtons {...BASE_PROPS} onWagerChange={onWagerChange} potValue={2} />);
        expect(screen.getByRole("button", { name: "¼ pot" })).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "All-in" }));
        expect(onWagerChange).toHaveBeenCalledWith("5.00");
    });

    it("hides wager controls when no bet or raise is legal", () => {
        render(<PlayerActionButtons {...BASE_PROPS} legalActions={[CALL, FOLD] as never} />);
        expect(screen.queryByRole("button", { name: "Pot" })).toBeNull();
    });

    it("holds back its actions while a blind or the deal step is due", () => {
        render(<PlayerActionButtons {...BASE_PROPS} stepActive />);
        expect(screen.queryByRole("button", { name: "Fold" })).toBeNull();
    });
});

describe("pre-action bar", () => {
    const bar = (armed: "check" | "check-fold" | "call-exact" | null, onArm = vi.fn()) => ({
        buttons: ["check-fold", "check", "call-any"] as never,
        armed: armed as never,
        callAmountLabel: "$0.60",
        onArm
    });

    it("renders one pill per button and arms on click", () => {
        const onArm = vi.fn();
        render(<PlayerActionButtons {...BASE_PROPS} isPlayerTurn={false} preActions={bar(null, onArm)} />);
        expect(screen.getByRole("checkbox", { name: "Check/Fold" })).toBeTruthy();
        expect(screen.getByRole("checkbox", { name: "Call Any" })).toBeTruthy();
        fireEvent.click(screen.getByRole("checkbox", { name: "Check/Fold" }));
        expect(onArm).toHaveBeenCalledWith("check-fold");
    });

    it("clicking the armed pill disarms it", () => {
        const onArm = vi.fn();
        render(<PlayerActionButtons {...BASE_PROPS} isPlayerTurn={false} preActions={bar("check", onArm)} />);
        const armed = screen.getByRole("checkbox", { name: /Check$/ });
        expect(armed.getAttribute("aria-checked")).toBe("true");
        fireEvent.click(armed);
        expect(onArm).toHaveBeenCalledWith(null);
    });

    it("labels Call {amount} with the owed amount", () => {
        render(
            <PlayerActionButtons
                {...BASE_PROPS}
                isPlayerTurn={false}
                preActions={{ buttons: ["fold", "call-exact", "call-any"] as never, armed: null, callAmountLabel: "$0.60", onArm: vi.fn() }}
            />
        );
        expect(screen.getByRole("checkbox", { name: "Call $0.60" })).toBeTruthy();
    });
});
