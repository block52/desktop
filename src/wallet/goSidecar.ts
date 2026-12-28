import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import path from "node:path";
import { app } from "electron";
import { sidecarBinaryName } from "./sidecarBinary";
import type { GoEquityRequest, GoEquityResult } from "../utils/goEquity";
import type { GoHandStrengthRequest } from "../utils/goHandStrength";
import type { FoundPgpKey } from "./types";

/**
 * Client for the Go wallet sidecar (`sidecar/`, built to a `b52-wallet` binary).
 *
 * The sidecar is a stateless, loopback-only crypto helper: it does the pure
 * wallet crypto (generate, derive, address, EIP-191 signQuery) with the shared
 * Go module, matching the TypeScript/SDK output byte for byte. It never opens a
 * port and never persists anything — the sealed vault and the OS keychain stay
 * on this (Electron main) side. We talk to it with one JSON request per line in
 * and one JSON response per line out.
 */

interface SidecarResponse {
    id: number;
    result?: unknown;
    error?: string;
}

/** One recent block from the light-node window. */
export interface SidecarBlock {
    height: number;
    time: string;
    hash: string;
    proposer: string;
    numTxs: number;
}

/** Dev: sidecar/dist/<bin> next to the repo. Packaged: bundled via forge extraResource. */
function binaryPath(): string {
    const name = sidecarBinaryName(process.platform);
    if (app.isPackaged) {
        return path.join(process.resourcesPath, name);
    }
    return path.join(app.getAppPath(), "sidecar", "dist", name);
}

export class WalletSidecar {
    private proc: ChildProcessWithoutNullStreams | null = null;
    private nextId = 1;
    private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

    private process(): ChildProcessWithoutNullStreams {
        if (this.proc !== null && this.proc.exitCode === null) return this.proc;

        const proc = spawn(binaryPath(), [], { stdio: ["pipe", "pipe", "pipe"] });
        const rl = createInterface({ input: proc.stdout });
        rl.on("line", line => {
            if (line.trim() === "") return;
            let message: SidecarResponse;
            try {
                message = JSON.parse(line) as SidecarResponse;
            } catch {
                return;
            }
            const waiter = this.pending.get(message.id);
            if (waiter === undefined) return;
            this.pending.delete(message.id);
            if (typeof message.error === "string" && message.error !== "") waiter.reject(new Error(message.error));
            else waiter.resolve(message.result);
        });
        const failAll = (error: Error): void => {
            for (const waiter of this.pending.values()) waiter.reject(error);
            this.pending.clear();
            if (this.proc === proc) this.proc = null;
        };
        proc.on("exit", () => failAll(new Error("wallet sidecar exited")));
        proc.on("error", error => failAll(error instanceof Error ? error : new Error(String(error))));
        this.proc = proc;
        return proc;
    }

    private call(method: string, params: Record<string, unknown>): Promise<unknown> {
        const proc = this.process();
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            proc.stdin.write(JSON.stringify({ id, method, ...params }) + "\n", error => {
                if (error !== null && error !== undefined) {
                    this.pending.delete(id);
                    reject(error);
                }
            });
        });
    }

    async generate(bits: number): Promise<{ mnemonic: string; address: string }> {
        return (await this.call("generate", { bits })) as { mnemonic: string; address: string };
    }

    async address(mnemonic: string): Promise<string> {
        return ((await this.call("address", { mnemonic })) as { address: string }).address;
    }

    async validateMnemonic(mnemonic: string): Promise<boolean> {
        return ((await this.call("validateMnemonic", { mnemonic })) as { valid: boolean }).valid;
    }

    async signQuery(mnemonic: string, timestamp: number): Promise<string> {
        return ((await this.call("signQuery", { mnemonic, timestamp })) as { signature: string }).signature;
    }

    /**
     * Signs a transaction and broadcasts it over gRPC the way the SDK does for each kind: a game
     * `action` is unordered (like performActionSync) and returns once the node accepts it;
     * `join`, `leave` and `topUp` are ordered, wait until the chain has committed them and reject
     * with the chain's log if execution fails. A code-32 rejection keeps the node's
     * "account sequence mismatch" text so the caller's existing retry recognises it.
     */
    async broadcast(params: {
        mnemonic: string;
        grpc: string;
        chainId: string;
        kind: "action" | "join" | "leave" | "topUp" | "send";
        gameId: string;
        action?: string;
        amount?: number;
        data?: string;
        seat?: number;
        buyIn?: number;
        finishingOrder?: string[];
        /** send (a bank transfer): the amount is in the denom's smallest unit. The sidecar only signs as its own wallet. */
        from?: string;
        to?: string;
        denom?: string;
    }): Promise<{ txHash: string; gameId: string }> {
        return (await this.call("broadcast", params)) as { txHash: string; gameId: string };
    }

    /**
     * The most recent `count` blocks from the Go sidecar's in-memory window
     * (last 1000, polled from the node's Tendermint RPC). Served locally after
     * the first refresh, so it is cheap to poll.
     */
    async recentBlocks(rpc: string, count: number): Promise<{ latest: number; blocks: SidecarBlock[] }> {
        return (await this.call("recentBlocks", { rpc, count })) as { latest: number; blocks: SidecarBlock[] };
    }

    /**
     * Each hand's share of the pot for the known cards, from the Go sidecar's copy of the engine's evaluator
     * (every runout counted when there are few, otherwise `iterations` random ones from `seed`).
     */
    async equity(request: GoEquityRequest): Promise<GoEquityResult> {
        return (await this.call("equity", {
            hands: request.hands,
            board: request.board,
            iterations: request.iterations,
            equitySeed: request.seed,
        })) as GoEquityResult;
    }

    /** The words for one player's hand so far ("Pocket Aces", "Two Pair, Aces and Sevens"), from the Go sidecar's copy of the engine's evaluator. */
    async handStrength(request: GoHandStrengthRequest): Promise<string> {
        const result = (await this.call("handStrength", { hole: request.hole, board: request.board, variant: request.variant })) as { description: string };
        return result.description;
    }

    /**
     * Encrypts text to exactly one armored PGP public key and returns that key's fingerprint with the armored
     * message. Rejects, with the message to show, for a private key, several keys, junk, or a key that cannot encrypt.
     */
    async pgpEncrypt(publicKey: string, plaintext: string): Promise<{ fingerprint: string; armored: string }> {
        return (await this.call("pgpEncrypt", { publicKey, plaintext })) as { fingerprint: string; armored: string };
    }

    /**
     * Looks a PGP public key up by email or fingerprint, on the user's key server first ("" for none) and then the
     * popular ones. A key server is only a directory, so the caller must show the fingerprint for the user to confirm.
     */
    async pgpFindKey(query: string, keyServer: string): Promise<FoundPgpKey> {
        return (await this.call("pgpFindKey", { query, keyServer })) as FoundPgpKey;
    }

    stop(): void {
        if (this.proc !== null) {
            this.proc.kill();
            this.proc = null;
        }
    }
}
