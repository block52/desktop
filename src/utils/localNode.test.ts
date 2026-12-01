import { describe, expect, it } from "vitest";
import { describeLocalNode, parseLocalProbe, START_COMMAND, type LocalNodeProbe } from "./localNode";

const running = (over: Partial<LocalNodeProbe> = {}): LocalNodeProbe => ({ reachable: true, height: 1_328_000, catchingUp: false, runningVersion: "0.1.213", ...over });
const down: LocalNodeProbe = { reachable: false, height: null, catchingUp: false, runningVersion: null };

describe("parseLocalProbe", () => {
    it("reads height, catching_up and the app version", () => {
        const probe = parseLocalProbe({ result: { sync_info: { latest_block_height: "1328041", catching_up: false } } }, { result: { response: { version: "v0.1.213" } } });
        expect(probe).toEqual({ reachable: true, height: 1328041, catchingUp: false, runningVersion: "0.1.213" });
    });
    it("is unreachable when /status gave nothing", () => {
        expect(parseLocalProbe(null, null).reachable).toBe(false);
    });
    it("tolerates a missing abci_info", () => {
        expect(parseLocalProbe({ result: { sync_info: { latest_block_height: "5", catching_up: true } } }, null)).toMatchObject({ reachable: true, catchingUp: true, runningVersion: null });
    });
});

describe("describeLocalNode", () => {
    const current = { installed: "0.1.213", latest: "0.1.213" };

    it("offers a download when nothing is installed or running", () => {
        expect(describeLocalNode(down, { installed: null, latest: "0.1.213" }, 1_328_000)).toMatchObject({ state: "not-installed", action: "download" });
    });
    it("says how to start a stopped node", () => {
        const d = describeLocalNode(down, current, 1_328_000);
        expect(d.state).toBe("not-running");
        expect(d.detail).toContain(START_COMMAND);
        expect(d.tone).toBe("bad");
    });
    it("offers the update before the start when the binary is behind", () => {
        expect(describeLocalNode(down, { installed: "0.1.211", latest: "0.1.213" }, null)).toMatchObject({ state: "not-running", action: "update" });
    });
    it("asks for a restart when the installed binary is newer than the running one", () => {
        expect(describeLocalNode(running({ runningVersion: "0.1.211" }), current, 1_328_000).state).toBe("restart");
    });
    it("spots a node stuck behind after a missed upgrade", () => {
        const d = describeLocalNode(running({ height: 1_327_600, runningVersion: "0.1.211" }), { installed: "0.1.211", latest: "0.1.213" }, 1_328_100);
        expect(d).toMatchObject({ state: "stalled", action: "update", tone: "bad" });
    });
    it("calls a node that is catching up syncing", () => {
        expect(describeLocalNode(running({ catchingUp: true, height: 1_000_000 }), current, 1_328_000).tone).toBe("attention");
    });
    it("reports in sync within a few blocks of the tip", () => {
        expect(describeLocalNode(running({ height: 1_327_995 }), current, 1_328_000)).toMatchObject({ state: "synced", tone: "ok", action: null });
    });
    it("is in sync when the tip is unknown", () => {
        expect(describeLocalNode(running(), current, null).state).toBe("synced");
    });
    it("offers an update on a healthy node when a newer release is out", () => {
        expect(describeLocalNode(running(), { installed: "0.1.213", latest: "0.1.214" }, 1_328_000)).toMatchObject({ state: "synced", action: "update" });
    });
});
