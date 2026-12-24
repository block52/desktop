import type { WalletBridge } from "./wallet/types";
import type { UpdateInfo } from "./updates/updateCheck";
import type { HandSearchResult } from "./indexer/handSearch";
import type { IndexerRead, IndexerReadResult } from "./indexer/indexerReads";
import type { PlayersBridge } from "./players/types";
import type { BinaryStatus } from "./binaries/binaryRelease";
import type { GoEquityRequest, GoEquityResult } from "./utils/goEquity";
import type { GoHandStrengthRequest } from "./utils/goHandStrength";

declare global {
    interface Window {
        /** Exposed by the preload script; absent when the renderer runs in a plain browser. */
        electronAPI?: {
            openExternal: (url: string) => void;
            platform?: string;
            wallet: WalletBridge;
            /** Each hand's share of the pot, computed in the Go sidecar. */
            equity?: {
                calculate: (request: GoEquityRequest) => Promise<GoEquityResult>;
            };
            /** The words for the player's hand so far, from the Go sidecar. */
            handStrength?: {
                describe: (request: GoHandStrengthRequest) => Promise<string>;
            };
            menu?: {
                /** The window menu asked to open a screen. Returns an unsubscribe function. */
                onNavigate: (listener: (route: string) => void) => () => void;
            };
            deepLink?: {
                /** A block52:// link asked to open a page (a route). Returns an unsubscribe function. */
                onOpen: (listener: (route: string) => void) => () => void;
            };
            updates?: {
                check: () => Promise<UpdateInfo | null>;
                open: (version: string) => void;
            };
            indexer?: {
                /** False when this build has no indexer API key, so GraphQL search cannot run. */
                isSearchAvailable: () => Promise<boolean>;
                /** Hands whose table id or a player's address contains `text`, through the indexer's GraphQL API. */
                searchHands: (text: string, limit: number, offset: number) => Promise<HandSearchResult>;
                /** One of the app's named indexer reads, through the indexer's GraphQL API. */
                read: (read: IndexerRead) => Promise<IndexerReadResult>;
            };
            /** Local, private player notes/nicknames/tags (SQLite in the main process). */
            players?: PlayersBridge;
            /** Node binary (pokerchaind, ws-server) installed vs latest versions + update flag. */
            binaries?: {
                status: () => Promise<BinaryStatus[]>;
                /** Download, verify (sha256) and install the latest release of a binary. Resolves with the installed version. */
                download: (name: string) => Promise<{ version: string }>;
                /** Download progress for the binary currently installing. Returns an unsubscribe function. */
                onProgress: (listener: (p: { name: string; received: number; total: number | null }) => void) => () => void;
            };
        };
    }
}
