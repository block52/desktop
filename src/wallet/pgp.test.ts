import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPgpTool } from "./pgp";

const gpgInstalled = (() => {
    try {
        execFileSync("gpg", ["--version"], { stdio: "ignore" });
        return true;
    } catch {
        return false;
    }
})();

const noEncrypt = async () => Promise.reject(new Error("not used"));

describe("createPgpTool", () => {
    it("hands encryption to the sidecar and never starts gpg for it", async () => {
        const encrypt = vi.fn(async () => ({ fingerprint: "AB".repeat(20), armored: "-----BEGIN PGP MESSAGE-----" }));
        const run = vi.fn();
        const tool = createPgpTool(encrypt, run);

        expect(await tool.encryptTo("a public key", "a wallet key")).toEqual({ fingerprint: "AB".repeat(20), armored: "-----BEGIN PGP MESSAGE-----" });
        expect(encrypt).toHaveBeenCalledExactlyOnceWith("a public key", "a wallet key");
        expect(run).not.toHaveBeenCalled();
    });

    it("passes on the sidecar's refusal", async () => {
        const tool = createPgpTool(async () => Promise.reject(new Error("That is a private key. Paste the public key only.")), vi.fn());
        await expect(tool.encryptTo("x", "y")).rejects.toThrow(/private key/);
    });

    it("is available only when gpg runs, because unlocking needs it", async () => {
        expect(await createPgpTool(noEncrypt, async () => ({ code: 0, stdout: "gpg (GnuPG) 2.4", stderr: "" })).isAvailable()).toBe(true);
        expect(await createPgpTool(noEncrypt, async () => ({ code: 2, stdout: "", stderr: "" })).isAvailable()).toBe(false);
        expect(await createPgpTool(noEncrypt, async () => Promise.reject(new Error("gpg was not found."))).isAvailable()).toBe(false);
    });

    it("unlocks with gpg, and says so when gpg refuses", async () => {
        const run = vi.fn(async () => ({ code: 0, stdout: "ab".repeat(32), stderr: "" }));
        expect(await createPgpTool(noEncrypt, run).decrypt("-----BEGIN PGP MESSAGE-----")).toBe("ab".repeat(32));
        expect(run).toHaveBeenCalledExactlyOnceWith(["--batch", "--quiet", "--decrypt"], "-----BEGIN PGP MESSAGE-----", 120_000);

        const refused = createPgpTool(noEncrypt, async () => ({ code: 2, stdout: "", stderr: "decryption failed" }));
        await expect(refused.decrypt("x")).rejects.toThrow(/could not unlock/);
    });
});

describe.skipIf(!gpgInstalled)("createPgpTool with a real gpg", () => {
    let home: string;
    let previousHome: string | undefined;

    beforeAll(async () => {
        home = await mkdtemp(path.join(os.tmpdir(), "b52-gpgtest-"));
        previousHome = process.env.GNUPGHOME;
        process.env.GNUPGHOME = home;
        execFileSync("gpg", ["--batch", "--passphrase", "", "--quick-gen-key", "Test <test@example.com>", "default", "default", "never"], { stdio: "ignore" });
    }, 60_000);

    afterAll(async () => {
        try {
            execFileSync("gpgconf", ["--kill", "gpg-agent"], { stdio: "ignore" });
        } catch {
            // best effort
        }
        if (previousHome === undefined) delete process.env.GNUPGHOME;
        else process.env.GNUPGHOME = previousHome;
        await rm(home, { recursive: true, force: true });
    });

    it("decrypts a message to the owner's key with the owner's gpg", async () => {
        const secret = "ab".repeat(32);
        const armored = execFileSync("gpg", ["--batch", "--armor", "--trust-model", "always", "--encrypt", "--recipient", "Test"], { input: secret, encoding: "utf8" });
        const tool = createPgpTool(noEncrypt);

        expect(await tool.isAvailable()).toBe(true);
        expect((await tool.decrypt(armored)).trim()).toBe(secret);
        await expect(tool.decrypt("not a message")).rejects.toThrow(/could not unlock/);
    }, 60_000);
});
