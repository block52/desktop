import React from "react";
import { NonPlayerActionType, PlayerActionType, hasAction } from "@block52/poker-vm-sdk";
import type { LegalActionDTO } from "@block52/poker-vm-sdk";
import { potBetAmount } from "../../utils/potBet";
import styles from "./PlayerActionButtons.module.css";

export interface PlayerActionButtonsProps {
    isSubmitting: boolean;
    legalActions: LegalActionDTO[];
    isPlayerTurn: boolean;
    /** Wager amount in display units (USDC for cash, chips for tournaments). */
    wagerAmount: string;
    onWagerChange: (value: string) => void;
    /** Pot in the same display units, for the ½/¾/Pot presets. */
    potValue: number;
    /** How the player may sit in right now: no buttons, a single "Sit in", or the post-now / next-big-blind choice. */
    sitInMode?: "none" | "bootstrap" | "options";
    /** Passive status text ("Waiting for next big blind…", "Waiting for players to join…"); replaces the turn label. */
    seatNotice?: string | null;
    /** A blind or the deal is due: the step buttons under your seat take over, so the bar holds back its actions. */
    stepActive?: boolean;
    /** Big blind in raw units; floors an opening pot-fraction bet. */
    bigBlind?: string;
    /** What the game is doing for you automatically right now ("Posting small blind…"); shown in the status chip. */
    activity?: string | null;
    /** Label of the action currently being sent ("Call", "Bet", ...); that button shows a spinner. */
    pendingAction?: string | null;
    /** Plain-language strength of the player's hand ("Pair of Aces"); null when unknown or folded. */
    handLabel?: string | null;
    /** Cash games: the "sit out next hand / next big blind" boxes. Omitted when sitting out isn't allowed. */
    sitOut?: {
        nextHandChecked: boolean;
        nextBbChecked: boolean;
        onToggleNextHand: () => void;
        onToggleNextBb: () => void;
    };
    /** Offer the pre-selected "Check" box (before your turn, check is free). */
    showPreCheck?: boolean;
    preCheckQueued?: boolean;
    onPreCheckChange?: (queued: boolean) => void;
    /** Raw units per displayed unit: 1_000_000 for cash (micro-USDC), 1 for tournament chips. */
    microPerUnit?: number;
    /**
     * What the player has already committed this street, in display units
     * (getRaiseToAmount(0, …) from @block52/poker-ui-core/utils/raiseUtils).
     * The engine's raise min/max — and so the wager the slider holds and the
     * chain is sent — are deltas on top of this; the "Raise to" / all-in
     * labels add it back so they state the true total (desktop#157).
     */
    raiseToOffset?: number;
    /** Prefix for amounts: "$" for cash, "" for tournament chips. */
    currencySymbol?: string;
    onBet: () => void;
    onCall: () => void;
    onRaise: () => void;
    onCheck: () => void;
    onFold: () => void;
    onMuck: () => void;
    onShow: () => void;
    onSitIn: () => void;
    onSitInAndWait: () => void;
}

/** Micro → display units with two decimals (matches the mock's $0.08 style). */
export function formatAmount(micro: string, microPerUnit = 1_000_000): string {
    return (Number(micro) / microPerUnit).toFixed(microPerUnit === 1 ? 0 : 2);
}

export function actionMin(legalActions: LegalActionDTO[], action: PlayerActionType): string | null {
    const match = legalActions.find(candidate => candidate.action === action);
    return match?.min ?? null;
}

export function primaryAction(legalActions: LegalActionDTO[]): { type: "bet" | "raise"; min: string; max: string } | null {
    const bet = legalActions.find(candidate => candidate.action === PlayerActionType.BET && candidate.min !== undefined && candidate.max !== undefined);
    if (bet !== undefined && bet.min !== undefined && bet.max !== undefined) {
        return { type: "bet", min: bet.min, max: bet.max };
    }
    const raise = legalActions.find(candidate => candidate.action === PlayerActionType.RAISE && candidate.min !== undefined && candidate.max !== undefined);
    if (raise !== undefined && raise.min !== undefined && raise.max !== undefined) {
        return { type: "raise", min: raise.min, max: raise.max };
    }
    return null;
}

/** Preset wager for a pot fraction, clamped to the action's min/max. */
export function presetForPot(fraction: number, potValue: number, min: number, max: number, decimals = 2): string {
    const raw = potValue * fraction;
    const clamped = Math.min(Math.max(raw, min), max);
    return clamped.toFixed(decimals);
}

const PRESETS: Array<{ label: string; fraction: number }> = [
    { label: "¼ pot", fraction: 0.25 },
    { label: "½ pot", fraction: 0.5 },
    { label: "¾ pot", fraction: 0.75 },
    { label: "Pot", fraction: 1 }
];

export const PlayerActionButtons: React.FC<PlayerActionButtonsProps> = ({
    isSubmitting,
    legalActions,
    isPlayerTurn,
    wagerAmount,
    onWagerChange,
    potValue,
    bigBlind,
    sitInMode = "none",
    seatNotice = null,
    stepActive = false,
    activity = null,
    pendingAction = null,
    handLabel = null,
    sitOut,
    showPreCheck = false,
    preCheckQueued = false,
    onPreCheckChange,
    microPerUnit = 1_000_000,
    raiseToOffset = 0,
    currencySymbol = "$",
    onBet,
    onCall,
    onRaise,
    onCheck,
    onFold,
    onMuck,
    onShow,
    onSitIn,
    onSitInAndWait
}) => {
    const primary = primaryAction(legalActions);
    const callMin = actionMin(legalActions, PlayerActionType.CALL);
    const canCheck = hasAction(legalActions, PlayerActionType.CHECK);
    const canMuck = hasAction(legalActions, PlayerActionType.MUCK);
    const canShow = hasAction(legalActions, PlayerActionType.SHOW);
    const canSitIn = sitInMode !== "none" && hasAction(legalActions, NonPlayerActionType.SIT_IN);
    const canSitInAndWait = sitInMode === "options" && hasAction(legalActions, NonPlayerActionType.SIT_IN_AND_WAIT);
    const turnLocked = isSubmitting || !isPlayerTurn;

    const primaryMin = primary !== null ? Number(primary.min) / microPerUnit : 0;
    const primaryMax = primary !== null ? Number(primary.max) / microPerUnit : 0;
    const wager = parseFloat(wagerAmount) || 0;
    const decimals = microPerUnit === 1 ? 0 : 2;
    // Engine raise bounds are deltas on top of what the player already put in
    // this street; the labels state totals, so add that commitment back
    // (desktop#157). Bets carry no prior commitment and get no offset.
    const labelOffset = primary?.type === "raise" ? raiseToOffset : 0;

    const primaryLabel =
        primary === null
            ? "Bet"
            : wager > 0 && primaryMax > 0 && wager >= primaryMax
              ? `All-in ${currencySymbol}${(primaryMax + labelOffset).toFixed(decimals)}`
              : `${primary.type === "bet" ? "Bet" : "Raise to"} ${currencySymbol}${((wager > 0 ? wager : primaryMin) + labelOffset).toFixed(decimals)}`;

    const sliderStep = primaryMin > 0 ? primaryMin : 0.01;
    const stepWager = (direction: 1 | -1): string => {
        const next = Math.min(Math.max((wager > 0 ? wager : primaryMin) + direction * sliderStep, primaryMin), primaryMax);
        return next.toFixed(decimals);
    };
    const actionsVisible = !(stepActive || sitInMode !== "none" || seatNotice !== null);

    const actionsBlock = (
        <div className={styles.actions}>
            <button className={`btn-ghost ${styles.btn}`} disabled={turnLocked} onClick={onFold}>
                {pendingAction === "Fold" && <span className={styles.spinner} />}
                Fold
            </button>
            {canCheck && (
                <button className={`btn-ghost ${styles.btn}`} disabled={turnLocked} onClick={onCheck}>
                    {pendingAction === "Check" && <span className={styles.spinner} />}
                    Check
                </button>
            )}
            {callMin !== null && (
                <button className={`btn-ghost ${styles.btn}`} disabled={turnLocked} onClick={onCall}>
                    {pendingAction === "Call" && <span className={styles.spinner} />}
                    Call {currencySymbol}{formatAmount(callMin, microPerUnit)}
                </button>
            )}
            {canMuck && (
                <button className={`btn-ghost ${styles.btn}`} disabled={turnLocked} onClick={onMuck}>
                    {pendingAction === "Muck" && <span className={styles.spinner} />}
                    Muck cards
                </button>
            )}
            {canShow && (
                <button className={`btn-ghost ${styles.btn}`} disabled={turnLocked} onClick={onShow}>
                    {pendingAction === "Show" && <span className={styles.spinner} />}
                    Show cards
                </button>
            )}
            <button
                className={`btn-glow shimmer-hover ${styles.primaryBtn}`}
                disabled={turnLocked || primary === null}
                onClick={primary?.type === "raise" ? onRaise : onBet}
            >
                {(pendingAction === "Bet" || pendingAction === "Raise") && <span className={styles.spinner} />}
                {primaryLabel}
            </button>
        </div>
    );

    // A blind or the deal is due: the step buttons on the felt take over, so the floating bar stays out of their way.
    if (stepActive) return null;

    return (
        <div className={`pane ${styles.bar}`}>
            <div className={styles.turn}>
                <div className={styles.statusRow}>
                    <span className={`${styles.statusChip} ${isPlayerTurn || activity !== null ? styles.statusOn : ""}`}>
                        {activity !== null || seatNotice !== null ? <span className={styles.spinner} /> : <span className={styles.statusDot} />}
                        {activity !== null ? activity : seatNotice !== null ? seatNotice : isPlayerTurn ? "Your turn" : "Not your turn"}
                    </span>
                    {handLabel !== null && <span className={styles.handLabel}>{handLabel}</span>}
                </div>
                {sitOut !== undefined && (
                    <div className={styles.sitOutBoxes}>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={sitOut.nextHandChecked}
                            className={`${styles.toggle} ${sitOut.nextHandChecked ? styles.toggleOn : ""}`}
                            onClick={sitOut.onToggleNextHand}
                        >
                            <span className={styles.toggleTrack} />
                            Sit out next hand
                        </button>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={sitOut.nextBbChecked}
                            className={`${styles.toggle} ${sitOut.nextBbChecked ? styles.toggleOn : ""}`}
                            onClick={sitOut.onToggleNextBb}
                        >
                            <span className={styles.toggleTrack} />
                            Sit out next big blind
                        </button>
                    </div>
                )}
                {(canSitIn || canSitInAndWait) && (
                    <div className={styles.sitRow}>
                        {canSitIn && (
                            <button className={styles.sitButton} disabled={isSubmitting} onClick={onSitIn}>
                                {pendingAction === "Sit in" && <span className={styles.spinner} />}
                                {sitInMode === "options" ? "Post blinds now" : "Sit in"}
                            </button>
                        )}
                        {canSitInAndWait && (
                            <button className={styles.sitButton} disabled={isSubmitting} onClick={onSitInAndWait}>
                                {pendingAction === "Sit in and wait" && <span className={styles.spinner} />}
                                Wait for big blind
                            </button>
                        )}
                    </div>
                )}
            </div>

            {showPreCheck && onPreCheckChange !== undefined && (
                <button
                    type="button"
                    role="checkbox"
                    aria-checked={preCheckQueued}
                    className={`btn-ghost ${styles.preCheck} ${preCheckQueued ? styles.preCheckOn : ""}`}
                    title="Checks for you when your turn comes if it is still free. If someone bets first this clears and it is your decision."
                    onClick={() => onPreCheckChange(!preCheckQueued)}
                >
                    <span className={styles.preCheckBox}>{preCheckQueued ? "✓" : ""}</span>
                    Check when it&apos;s my turn
                </button>
            )}

            {actionsVisible && actionsBlock}

            {primary !== null && (
                <div className={styles.wagerRow}>
                    <div className={styles.presets}>
                        {PRESETS.map(({ label, fraction }) => {
                            const callUnits = callMin !== null ? Number(callMin) / microPerUnit : 0;
                            const bigBlindUnits = bigBlind !== undefined ? Number(bigBlind) / microPerUnit : 0;
                            const sized = potBetAmount(fraction, potValue, callUnits, bigBlindUnits);
                            const value = Math.min(Math.max(sized, primaryMin), primaryMax).toFixed(decimals);
                            const selected = wager > 0 && value === wager.toFixed(decimals);
                            return (
                                <button
                                    key={label}
                                    className={`${styles.preset} ${selected ? styles.presetOn : ""}`}
                                    disabled={turnLocked}
                                    onClick={() => onWagerChange(value)}
                                >
                                    {label}
                                </button>
                            );
                        })}
                        <button
                            className={`${styles.preset} ${wager > 0 && wager >= primaryMax ? styles.presetOn : ""}`}
                            disabled={turnLocked}
                            onClick={() => onWagerChange(primaryMax.toFixed(decimals))}
                        >
                            All-in
                        </button>
                    </div>
                    <div className={styles.wager}>
                        <button
                            type="button"
                            className={styles.stepBtn}
                            disabled={turnLocked}
                            onClick={() => onWagerChange(stepWager(-1))}
                            aria-label="Decrease wager"
                        >
                            -
                        </button>
                        <input
                            type="range"
                            className={styles.slider}
                            min={primaryMin}
                            max={primaryMax}
                            step={sliderStep}
                            value={Math.min(Math.max(wager, primaryMin), primaryMax)}
                            disabled={turnLocked}
                            onChange={e => onWagerChange(e.target.value)}
                            aria-label="Wager amount"
                        />
                        <button
                            type="button"
                            className={styles.stepBtn}
                            disabled={turnLocked}
                            onClick={() => onWagerChange(stepWager(1))}
                            aria-label="Increase wager"
                        >
                            +
                        </button>
                        <label className={styles.amountBox}>
                            <span className={styles.amountPrefix}>{currencySymbol}</span>
                            <input
                                type="number"
                                className={styles.amountInput}
                                value={wagerAmount}
                                min={primaryMin}
                                max={primaryMax}
                                step="0.01"
                                disabled={turnLocked}
                                onChange={e => onWagerChange(e.target.value)}
                                aria-label="Wager value"
                            />
                        </label>
                    </div>
                </div>
            )}
        </div>
    );
};

export default PlayerActionButtons;
