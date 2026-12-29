// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { PreAction } from "@block52/poker-ui-core/utils/preActions";
import { usePreAction } from "./useAutoActions";
import { AUTO_ACTION_DELAY_MS } from "./useLatchedDelay";

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

const LEGAL_ALL = { hasCheckAction: true, hasCallAction: true, hasFoldAction: true };
const NO_GUARD = { armedCallMicro: null, owedMicro: 0n };

function makeActs() {
    return {
        check: vi.fn(() => Promise.resolve()),
        fold: vi.fn(() => Promise.resolve()),
        call: vi.fn(() => Promise.resolve())
    };
}

function run(args: Partial<Parameters<typeof usePreAction>[0]> & { action: PreAction | null }) {
    const acts = makeActs();
    const onResolved = vi.fn();
    const hook = renderHook(
        props =>
            usePreAction({
                legal: LEGAL_ALL,
                callGuard: NO_GUARD,
                isUsersTurn: true,
                isBusy: false,
                onResolved,
                ...acts,
                ...props
            }),
        { initialProps: args }
    );
    return { ...acts, onResolved, hook };
}

describe("usePreAction", () => {
    it("fires the resolved move once on the turn and consumes the intent", () => {
        vi.useFakeTimers();
        const { check, fold, onResolved } = run({ action: "check" });
        act(() => {
            vi.advanceTimersByTime(AUTO_ACTION_DELAY_MS + 50);
        });
        expect(check).toHaveBeenCalledTimes(1);
        expect(fold).not.toHaveBeenCalled();
        expect(onResolved).toHaveBeenCalledTimes(1);
    });

    it("check-fold folds when a bet is owed (no free check)", () => {
        vi.useFakeTimers();
        const { check, fold } = run({ action: "check-fold", legal: { hasCheckAction: false, hasCallAction: true, hasFoldAction: true } });
        act(() => {
            vi.advanceTimersByTime(AUTO_ACTION_DELAY_MS + 50);
        });
        expect(fold).toHaveBeenCalledTimes(1);
        expect(check).not.toHaveBeenCalled();
    });

    it("stands an armed Call {amount} down when the owed amount changed (ui#875), consuming without acting", () => {
        vi.useFakeTimers();
        const { call, onResolved } = run({
            action: "call-exact",
            callGuard: { armedCallMicro: 200000n, owedMicro: 600000n }
        });
        act(() => {
            vi.advanceTimersByTime(AUTO_ACTION_DELAY_MS + 50);
        });
        expect(call).not.toHaveBeenCalled();
        expect(onResolved).toHaveBeenCalledTimes(1);
    });

    it("call-any calls whatever is owed, guard or not", () => {
        vi.useFakeTimers();
        const { call } = run({ action: "call-any", callGuard: { armedCallMicro: null, owedMicro: 600000n } });
        act(() => {
            vi.advanceTimersByTime(AUTO_ACTION_DELAY_MS + 50);
        });
        expect(call).toHaveBeenCalledTimes(1);
    });

    it("consumes without acting while an action is already in flight", () => {
        vi.useFakeTimers();
        const { check, onResolved } = run({ action: "check", isBusy: true });
        act(() => {
            vi.advanceTimersByTime(AUTO_ACTION_DELAY_MS + 50);
        });
        expect(check).not.toHaveBeenCalled();
        expect(onResolved).toHaveBeenCalledTimes(1);
    });

    it("does nothing while nothing is armed", () => {
        vi.useFakeTimers();
        const { check, fold, call, onResolved } = run({ action: null });
        act(() => {
            vi.advanceTimersByTime(AUTO_ACTION_DELAY_MS + 50);
        });
        expect(check).not.toHaveBeenCalled();
        expect(fold).not.toHaveBeenCalled();
        expect(call).not.toHaveBeenCalled();
        expect(onResolved).not.toHaveBeenCalled();
    });
});
