import { spawn } from "node:child_process";

const GPG = "gpg";
const QUICK_TIMEOUT_MS = 15_000;
/** Unlocking waits for the user to type a passphrase or touch a hardware key. */
const DECRYPT_TIMEOUT_MS = 120_000;

/** The PGP operations the vault needs, so it can be tested without gpg or the sidecar. */
export interface PgpTool {
    isAvailable: () => Promise<boolean>;
    /** Encrypts to a public key. Throws for anything that is not exactly one public key. */
    encryptTo: (publicKey: string, plaintext: string) => Promise<{ fingerprint: string; armored: string }>;
    /** Decrypts with the user's own gpg, which asks for the passphrase or hardware key itself. */
    decrypt: (armored: string) => Promise<string>;
}

interface GpgResult {
    code: number;
    stdout: string;
    stderr: string;
}

type GpgRunner = (args: string[], input: string, timeoutMs: number) => Promise<GpgResult>;

const runGpg: GpgRunner = (args, input, timeoutMs) =>
    new Promise((resolve, reject) => {
        const child = spawn(GPG, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
        let stdout = "";
        let stderr = "";
        const timer = setTimeout(() => {
            child.kill();
            reject(new Error("gpg took too long."));
        }, timeoutMs);
        child.stdout.setEncoding("utf8").on("data", chunk => (stdout += chunk));
        child.stderr.setEncoding("utf8").on("data", chunk => (stderr += chunk));
        child.on("error", error => {
            clearTimeout(timer);
            reject("code" in error && error.code === "ENOENT" ? new Error("gpg was not found. Install GnuPG to use a PGP key.") : error);
        });
        child.on("close", code => {
            clearTimeout(timer);
            resolve({ code: code ?? 1, stdout, stderr });
        });
        child.stdin.on("error", () => undefined);
        child.stdin.end(input);
    });

/** Encrypts text to exactly one armored public key; in the app this is the Go sidecar (`WalletSidecar.pgpEncrypt`). */
export type PgpEncrypt = (publicKey: string, plaintext: string) => Promise<{ fingerprint: string; armored: string }>;

/**
 * Encrypting to the public key is done by the Go sidecar, with no keyring and nothing on disk. Unlocking is the
 * user's own gpg: it holds the private key and asks for the passphrase or hardware key itself, so neither ever
 * enters this app. gpg must therefore be installed before PGP protection can be turned on.
 */
export function createPgpTool(encrypt: PgpEncrypt, run: GpgRunner = runGpg): PgpTool {
    return {
        async isAvailable() {
            try {
                return (await run(["--version"], "", QUICK_TIMEOUT_MS)).code === 0;
            } catch {
                return false;
            }
        },

        encryptTo: encrypt,

        async decrypt(armored) {
            const result = await run(["--batch", "--quiet", "--decrypt"], armored, DECRYPT_TIMEOUT_MS);
            if (result.code !== 0) throw new Error("gpg could not unlock the wallet key (wrong passphrase, key missing, or cancelled).");
            return result.stdout;
        },
    };
}
