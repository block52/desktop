import { resolvePreAction } from "@block52/poker-ui-core/utils/preActions";
import type { PreAction, PreActionCallGuard, PreActionLegal, ResolvedPreAction } from "@block52/poker-ui-core/utils/preActions";
import { useLatchedDelay } from "./useLatchedDelay";

interface AutoActionCallbacks {
    onError?: (error: Error) => void;
}

function toError(err: unknown): Error {
    return err instanceof Error ? err : new Error(String(err));
}

/**
 * Fold — or check, when it is free — once the player's turn clock has run out. Holds back while an action is in
 * flight (`isBusy`): a fold queued behind it would land on the player's next decision.
 */
export function useAutoFold(args: {
    enabled: boolean;
    hasFoldAction: boolean;
    hasCheckAction: boolean;
    isUsersTurn: boolean;
    timeRemaining: number;
    isBusy: boolean;
    fold: () => Promise<unknown>;
    check: () => Promise<unknown>;
    onSubmitted?: (action: "fold" | "check") => void;
} & AutoActionCallbacks): void {
    const { enabled, hasFoldAction, hasCheckAction, isUsersTurn, timeRemaining, isBusy, fold, check, onSubmitted, onError } = args;
    const shouldArm = enabled && (hasFoldAction || hasCheckAction) && isUsersTurn && timeRemaining === 0 && !isBusy;
    const shouldReset = !isUsersTurn || timeRemaining > 0;

    useLatchedDelay(shouldArm, shouldReset, () => {
        if (isBusy) return false;
        // Prefer a free check over a fold; read at fire time, not when the timer armed.
        const action = hasCheckAction ? "check" : "fold";
        (action === "check" ? check() : fold()).then(() => onSubmitted?.(action)).catch(err => onError?.(toError(err)));
        return true;
    });
}

export function useAutoShowCards(args: {
    hasShowAction: boolean;
    isUsersTurn: boolean;
    timeRemaining: number;
    isBusy: boolean;
    show: () => Promise<unknown>;
    onSubmitted?: () => void;
} & AutoActionCallbacks): void {
    const { hasShowAction, isUsersTurn, timeRemaining, isBusy, show, onSubmitted, onError } = args;
    const shouldArm = hasShowAction && isUsersTurn && timeRemaining === 0 && !isBusy;
    const shouldReset = !isUsersTurn || timeRemaining > 0;

    useLatchedDelay(shouldArm, shouldReset, () => {
        if (isBusy) return false;
        show().then(() => onSubmitted?.()).catch(err => onError?.(toError(err)));
        return true;
    });
}

export function useAutoMuck(args: {
    enabled: boolean;
    hasMuckAction: boolean;
    isUsersTurn: boolean;
    isBusy: boolean;
    muck: () => Promise<unknown>;
    onSubmitted?: () => void;
} & AutoActionCallbacks): void {
    const { enabled, hasMuckAction, isUsersTurn, isBusy, muck, onSubmitted, onError } = args;
    const shouldArm = enabled && hasMuckAction && isUsersTurn && !isBusy;
    // Not clock-driven: the opportunity ends with the turn.
    const shouldReset = !isUsersTurn;

    useLatchedDelay(shouldArm, shouldReset, () => {
        if (isBusy) return false;
        muck().then(() => onSubmitted?.()).catch(err => onError?.(toError(err)));
        return true;
    });
}

/**
 * The armed pre-action (Check/Fold, Check, Fold, Call {amount}, Call Any, All In — ui#388): fires exactly once
 * on the rising edge of the player's turn, resolving against the legal actions AT FIRE TIME. When nothing
 * resolves (a bet slipped in under an armed Check, the player already acted by hand, or a raise stood a
 * "Call {amount}" down — ui#875) the intent is consumed without acting and the player takes their normal turn.
 */
export function usePreAction(args: {
    /** The armed pre-action, or null when nothing is armed. */
    action: PreAction | null;
    legal: PreActionLegal;
    /** What "Call {amount}" was armed at vs what is owed now; checked at fire time (ui#875). */
    callGuard: PreActionCallGuard;
    isUsersTurn: boolean;
    isBusy: boolean;
    check: () => Promise<unknown>;
    fold: () => Promise<unknown>;
    call: () => Promise<unknown>;
    onResolved: () => void;
    onSubmitted?: (action: ResolvedPreAction) => void;
} & AutoActionCallbacks): void {
    const { action, legal, callGuard, isUsersTurn, isBusy, check, fold, call, onResolved, onSubmitted, onError } = args;

    useLatchedDelay(action !== null && isUsersTurn, !isUsersTurn, () => {
        if (action !== null && !isBusy) {
            const resolved = resolvePreAction(action, legal, callGuard);
            const act = resolved === "check" ? check : resolved === "fold" ? fold : resolved === "call" ? call : null;
            if (act !== null && resolved !== null) {
                act().then(() => onSubmitted?.(resolved)).catch(err => onError?.(toError(err)));
            }
        }
        // Consumed either way: the armed button must not stay ticked (ui#605).
        onResolved();
        return true;
    });
}
