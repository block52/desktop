import { useEffect, useState } from "react";
import type { GameVariant } from "@block52/poker-vm-sdk";
import { describeHandStrength } from "../utils/handStrength";
import { goHandStrengthOn, isCardCode } from "../utils/goHandStrength";

/**
 * Plain-language strength of the player's hand from their hole cards and the board ("Pocket Aces",
 * "Two Pair, Aces and Sevens"), worded by the Go sidecar with the evaluator the chain uses. Null until the
 * hole cards are known (hidden cards arrive as placeholders), and for the moment a new street takes to
 * come back. With VITE_GO_HAND_STRENGTH=false, or outside Electron, the SDK words it on this thread.
 */
export function useHandStrength(holeCards: readonly string[] | undefined, communityCards: readonly string[], variant: GameVariant | undefined): string | null {
    const bridge = window.electronAPI?.handStrength;
    const useGo = goHandStrengthOn(import.meta.env.VITE_GO_HAND_STRENGTH) && bridge !== undefined;
    const board = communityCards.filter(isCardCode);
    const known = holeCards !== undefined && holeCards.length >= 2 && holeCards.every(isCardCode);
    const key = useGo && known ? JSON.stringify({ hole: holeCards, board, variant }) : "";
    const [described, setDescribed] = useState<{ key: string; description: string | null }>({ key: "", description: null });

    useEffect(() => {
        if (key === "" || bridge === undefined) return;
        let cancelled = false;
        bridge
            .describe(JSON.parse(key) as { hole: string[]; board: string[]; variant?: string })
            .then(description => {
                if (!cancelled) setDescribed({ key, description });
            })
            .catch((error: unknown) => {
                console.error("Could not describe the hand", error);
                if (!cancelled) setDescribed({ key, description: null });
            });
        return () => {
            cancelled = true;
        };
    }, [key, bridge]);

    if (!useGo) return describeHandStrength(holeCards, communityCards);
    return key !== "" && described.key === key ? described.description : null;
}
