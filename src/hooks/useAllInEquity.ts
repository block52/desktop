import { useEffect, useState } from "react";
import type { TexasHoldemStateDTO } from "@block52/poker-vm-sdk";
import { computeEquitiesAsync, equityInput } from "../utils/allInEquity";

const NO_EQUITIES: ReadonlyMap<number, number> = new Map();

/**
 * Win chances by seat while every live hand is all-in (or showing) or at showdown. Recomputed only when the
 * revealed hands or the board actually change, not on every table frame; the work runs off this thread, in the
 * Go sidecar, so the table never freezes while it is counted.
 */
export function useAllInEquity(gameState: TexasHoldemStateDTO | undefined): ReadonlyMap<number, number> {
    const input = equityInput(gameState);
    const key = input === null ? "" : JSON.stringify(input);
    const [computed, setComputed] = useState<{ key: string; equities: ReadonlyMap<number, number> }>({ key: "", equities: NO_EQUITIES });

    useEffect(() => {
        if (key === "") return;
        let cancelled = false;
        computeEquitiesAsync(JSON.parse(key) as NonNullable<ReturnType<typeof equityInput>>)
            .then(equities => {
                if (!cancelled) setComputed({ key, equities });
            })
            .catch((error: unknown) => {
                console.error("Could not compute all-in equity", error);
                if (!cancelled) setComputed({ key, equities: NO_EQUITIES });
            });
        return () => {
            cancelled = true;
        };
    }, [key]);

    return key !== "" && computed.key === key ? computed.equities : NO_EQUITIES;
}
