// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { indexerApi } from "./indexer";

const page = { data: [{ game_id: "0xabc-t1", hand_number: 1, block_height: 5, deck_seed: "s", created_at: "2026-12-01T00:00:00Z" }], pagination: { limit: 25, offset: 0, total: 1 } };

function restAnswers(body: unknown) {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

function bridge(read: () => Promise<unknown>) {
    window.electronAPI = { openExternal: vi.fn(), wallet: {} as never, indexer: { isSearchAvailable: async () => true, searchHands: vi.fn(), read: read as never } };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as { electronAPI?: unknown }).electronAPI;
});

describe("indexerApi reads", () => {
    it("uses GraphQL through the main process and makes no REST call", async () => {
        const fetchMock = restAnswers({});
        const read = vi.fn(async () => ({ available: true, data: page }));
        bridge(read);
        await expect(indexerApi.getRecentHands(25, 0)).resolves.toEqual(page);
        expect(read).toHaveBeenCalledWith({ name: "hands", gameId: null, limit: 25, offset: 0 });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("uses REST when the build has no API key", async () => {
        const fetchMock = restAnswers(page);
        bridge(async () => ({ available: false }));
        await expect(indexerApi.getHandsForGame("0xabc-t1", 25, 0)).resolves.toEqual(page);
        expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/api/v1/hands?game_id=0xabc-t1&limit=25&offset=0");
    });

    it("uses REST when the GraphQL read fails", async () => {
        const fetchMock = restAnswers(page);
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        bridge(async () => {
            throw new Error("Indexer GraphQL responded 429");
        });
        await expect(indexerApi.getRecentHands(25, 0)).resolves.toEqual(page);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("uses REST outside the desktop app", async () => {
        const fetchMock = restAnswers(page);
        await expect(indexerApi.getRecentHands(25, 0)).resolves.toEqual(page);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("says a hand is missing the way REST does", async () => {
        restAnswers({});
        bridge(async () => ({ available: true, data: null }));
        await expect(indexerApi.getHand("0xabc-t1", 9)).rejects.toThrow("Indexer has no hand 9 at 0xabc-t1");
    });

    it("does not fall back to REST for a request that was cancelled", async () => {
        const fetchMock = restAnswers(page);
        const controller = new AbortController();
        bridge(async () => {
            controller.abort();
            return { available: true, data: page };
        });
        await expect(indexerApi.getRecentHands(25, 0, controller.signal)).rejects.toThrow();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
