import { ActionDTO, PlayerActionType, TexasHoldemRound } from "@block52/poker-vm-sdk";

// The chain records every action's amount as the chips that LEFT THE STACK on
// that action (a stack delta), and the engine's RAISE legal-action min/max are
// deltas from the player's current street commitment (poker-vm
// pvm/go/engine/actions.go maxRaiseDelta). A "Raise to" label therefore needs
// the player's prior commitment added back. Port of the web UI's
// getRaiseToAmount (@block52/poker-ui-core/utils/raiseUtils) — desktop#157;
// moves to @block52/ui-sdk once ui-sdk#9 ships.

const COMMITTING_ACTIONS: ReadonlySet<string> = new Set([
    PlayerActionType.BET,
    PlayerActionType.RAISE,
    PlayerActionType.CALL,
    PlayerActionType.SMALL_BLIND,
    PlayerActionType.BIG_BLIND
]);

/**
 * Chips the player has committed to `round` so far, in raw units (micro-USDC
 * for cash, whole chips for tournaments). Blinds post in the ante round but
 * count toward preflop, matching how the engine nets them against a preflop
 * raise.
 */
export function streetCommitment(actions: ActionDTO[], round: TexasHoldemRound, playerId: string): number {
    if (actions.length === 0 || playerId === "") {
        return 0;
    }
    const mine = actions.filter(action => action.playerId.toLowerCase() === playerId.toLowerCase());
    const thisStreet = mine.filter(action => action.round === round);
    if (round === TexasHoldemRound.PREFLOP) {
        const blind = mine.find(action => action.action === PlayerActionType.SMALL_BLIND || action.action === PlayerActionType.BIG_BLIND);
        if (blind !== undefined) {
            thisStreet.push(blind);
        }
    }
    return thisStreet
        .filter(action => COMMITTING_ACTIONS.has(action.action))
        .reduce((sum, action) => sum + (action.amount !== "" ? Number(action.amount) : 0), 0);
}
