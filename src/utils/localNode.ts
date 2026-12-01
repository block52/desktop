import { isNewer } from "../updates/updateCheck";

// The node running on this machine (the one the "Localhost" network points at),
// read from its CometBFT RPC. Pure logic here; the card renders what
// describeLocalNode() decides.

export const LOCAL_RPC = "http://localhost:26657";

/** Further behind than this and the node is no longer "in sync". */
const SYNCED_WITHIN_BLOCKS = 20;
/** Reachable, not catching up, yet this far behind: it stopped following the chain (a missed upgrade or a fork). */
const STALLED_BEHIND_BLOCKS = 200;

export interface LocalNodeProbe {
    reachable: boolean;
    height: number | null;
    catchingUp: boolean;
    /** The running node's app version, from abci_info, e.g. "0.1.213". */
    runningVersion: string | null;
}

export interface BinaryFacts {
    /** Installed pokerchaind version, null when not installed. */
    installed: string | null;
    /** Latest published version, null when unknown. */
    latest: string | null;
}

export type LocalNodeState = "not-installed" | "not-running" | "restart" | "stalled" | "syncing" | "synced";

export interface LocalNodeDescription {
    state: LocalNodeState;
    headline: string;
    detail: string;
    /** The tone the badge takes. */
    tone: "ok" | "attention" | "muted";
    /** An action the card offers, when there is one. */
    action: "update" | "download" | null;
}

export const START_COMMAND = "pokerchaind start --home ~/.pokerchain";

export function parseLocalProbe(status: unknown, abciInfo: unknown): LocalNodeProbe {
    const sync = (status as { result?: { sync_info?: { latest_block_height?: unknown; catching_up?: unknown } } } | null)?.result?.sync_info;
    if (sync === undefined) return { reachable: false, height: null, catchingUp: false, runningVersion: null };
    const height = Number(sync.latest_block_height);
    const version = (abciInfo as { result?: { response?: { version?: unknown } } } | null)?.result?.response?.version;
    return {
        reachable: true,
        height: Number.isFinite(height) ? height : null,
        catchingUp: sync.catching_up === true,
        runningVersion: typeof version === "string" && version !== "" ? version.replace(/^v/, "") : null
    };
}

export async function probeLocalNode(signal: AbortSignal): Promise<LocalNodeProbe> {
    const get = async (path: string): Promise<unknown> => {
        try {
            const response = await fetch(`${LOCAL_RPC}${path}`, { signal });
            return response.ok ? await response.json() : null;
        } catch {
            return null;
        }
    };
    const [status, abci] = await Promise.all([get("/status"), get("/abci_info")]);
    return parseLocalProbe(status, abci);
}

/** What to tell the user about the local node, and the one thing to do next. `tip` is the highest height a remote node reports. */
export function describeLocalNode(probe: LocalNodeProbe, binary: BinaryFacts, tip: number | null): LocalNodeDescription {
    if (binary.installed === null && !probe.reachable) {
        return { state: "not-installed", headline: "No local node", detail: "Download pokerchaind to run your own node and read the chain from this machine.", tone: "muted", action: "download" };
    }
    const behindBinary = binary.installed !== null && binary.latest !== null && isNewer(binary.latest, binary.installed);
    if (!probe.reachable) {
        return {
            state: "not-running",
            headline: "Local node not running",
            detail: behindBinary
                ? `pokerchaind ${binary.installed} is installed but ${binary.latest} is out. Update it, then start the node.`
                : `Start it with: ${START_COMMAND}`,
            tone: "attention",
            action: behindBinary ? "update" : null
        };
    }
    if (probe.runningVersion !== null && binary.installed !== null && isNewer(binary.installed, probe.runningVersion)) {
        return { state: "restart", headline: "Restart to finish the update", detail: `The node is running ${probe.runningVersion}; ${binary.installed} is installed. Restart it.`, tone: "attention", action: null };
    }
    const behind = probe.height !== null && tip !== null ? Math.max(0, tip - probe.height) : null;
    if (behind !== null && behind > STALLED_BEHIND_BLOCKS && !probe.catchingUp) {
        return {
            state: "stalled",
            headline: `Stopped ${behind.toLocaleString()} blocks behind`,
            detail: behindBinary
                ? `It is running ${probe.runningVersion ?? "an older version"} and the chain has moved to ${binary.latest}. Update, then re-sync with state sync.`
                : "It is not following the chain. This usually means it missed a chain upgrade: update, then re-sync with state sync.",
            tone: "attention",
            action: behindBinary ? "update" : null
        };
    }
    if (probe.catchingUp || (behind !== null && behind > SYNCED_WITHIN_BLOCKS)) {
        return { state: "syncing", headline: "Syncing", detail: behind === null ? "Catching up with the chain." : `${behind.toLocaleString()} blocks behind.`, tone: "attention", action: null };
    }
    return {
        state: "synced",
        headline: "In sync",
        detail: behindBinary ? `A newer pokerchaind (${binary.latest}) is out.` : probe.runningVersion === null ? "Following the chain." : `Running pokerchaind ${probe.runningVersion}.`,
        tone: "ok",
        action: behindBinary ? "update" : null
    };
}
