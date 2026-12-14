import { describe, expect, it, vi } from "vitest";
import { boardCards, buildIndexerRead, parseIndexerRead, runIndexerRead } from "./indexerReads";

const ADDRESS = "b521kjpfyeyg3watq2f978vhu48ju3xjwdp0wjgp5t";
const TABLE = "0x4586811f4b94af11e9a36590af48490ab083a3c0a92e3f6494bf8c624257a276-t1";

describe("buildIndexerRead", () => {
    it("sorts hands the way REST does and filters by table only when asked", () => {
        const all = buildIndexerRead({ name: "hands", gameId: null, limit: 25, offset: 50 });
        expect(all.query).toContain("order_by: [{block_height: desc}, {hand_number: desc}]");
        expect(all.variables).toEqual({ where: {}, limit: 25, offset: 50 });
        expect(buildIndexerRead({ name: "hands", gameId: TABLE, limit: 200, offset: 0 }).variables.where).toEqual({ game_id: { _eq: TABLE } });
    });

    it("accepts both table id forms", () => {
        expect(() => buildIndexerRead({ name: "hands", gameId: "0xabc/t1", limit: 1, offset: 0 })).not.toThrow();
    });

    it("sorts players with nulls last and the address as the tie-break, as REST does", () => {
        const request = buildIndexerRead({ name: "players", search: "", sort: "last_seen_block", order: "desc", limit: 15, offset: 0 });
        expect(request.variables.order).toEqual([{ last_seen_block: "desc_nulls_last" }, { player_address: "asc" }]);
        expect(request.variables.where).toEqual({});
    });

    it("matches a player search as text, not as a pattern", () => {
        const request = buildIndexerRead({ name: "players", search: "b52_%", sort: "net_profit", order: "asc", limit: 15, offset: 0 });
        expect(request.variables.where).toEqual({ player_address: { _ilike: "%b52\\_\\%%" } });
        expect(request.variables.order).toEqual([{ net_profit: "asc_nulls_last" }, { player_address: "asc" }]);
    });

    it("refuses a read the app does not make, and values that are not what they claim", () => {
        expect(() => buildIndexerRead({ name: "api_keys" })).toThrow("Unknown indexer read.");
        expect(() => buildIndexerRead("{ api_keys { key_hash } }")).toThrow("Unknown indexer read.");
        expect(() => buildIndexerRead({ name: "players", search: "", sort: "player_address; drop", order: "desc", limit: 15, offset: 0 })).toThrow("Invalid sort.");
        expect(() => buildIndexerRead({ name: "playerHands", address: "b521\"}", limit: 10, offset: 0 })).toThrow("Invalid address.");
        expect(() => buildIndexerRead({ name: "playerSessions", address: ADDRESS, limit: 1001, offset: 0 })).toThrow("Invalid page size.");
        expect(() => buildIndexerRead({ name: "hand", gameId: TABLE, handNumber: 1.5 })).toThrow("Invalid hand number.");
    });
});

describe("parseIndexerRead", () => {
    it("returns a page of hands in the REST shape", () => {
        const body = {
            data: {
                rows: [{ game_id: TABLE, hand_number: 51, block_height: 1510583, deck_seed: "0c21", indexed_at: "2026-12-12T10:53:39.274394+00:00" }],
                total: { aggregate: { count: 6720 } },
            },
        };
        expect(parseIndexerRead({ name: "hands", gameId: null, limit: 1, offset: 0 }, body)).toEqual({
            data: [{ game_id: TABLE, hand_number: 51, block_height: 1510583, deck_seed: "0c21", created_at: "2026-12-12T10:53:39.274394Z" }],
            pagination: { limit: 1, offset: 0, total: 6720 },
        });
    });

    it("returns null for a hand the indexer does not have", () => {
        expect(parseIndexerRead({ name: "hand", gameId: TABLE, handNumber: 9 }, { data: { rows: [] } })).toBeNull();
    });

    it("works out a player's rakeback from their tier", () => {
        const row = { player_address: ADDRESS, total_hands: 871, total_actions: 3000, net_profit: -5, total_rake_contributed: 12, last_seen_block: null };
        const body = { data: { rows: [{ ...row, vip_tier: "gold" }, { ...row, vip_tier: "bronze" }], total: { aggregate: { count: 2 } } } };
        const page = parseIndexerRead({ name: "players", search: "", sort: "net_profit", order: "desc", limit: 15, offset: 0 }, body) as {
            data: { rakeback_pct: number; last_seen_block?: number }[];
        };
        expect(page.data.map(player => player.rakeback_pct)).toEqual([10, 0]);
        expect(page.data[0].last_seen_block).toBeUndefined();
    });

    it("leaves an open session's leave block and cash-out unset", () => {
        const body = {
            data: {
                rows: [{ player_address: ADDRESS, game_id: TABLE, join_block: 10, leave_block: null, buy_in_amount: 1000000, cash_out_amount: null, indexed_at: "2026-12-01T00:00:00Z" }],
                total: { aggregate: { count: 1 } },
            },
        };
        const page = parseIndexerRead({ name: "playerSessions", address: ADDRESS, limit: 1, offset: 0 }, body) as { data: object[] };
        expect(page.data[0]).toEqual({ player_address: ADDRESS, game_id: TABLE, join_block: 10, buy_in_amount: 1000000, created_at: "2026-12-01T00:00:00Z" });
    });

    it("turns the indexer's own error into the message", () => {
        const read = { name: "hands" as const, gameId: null, limit: 1, offset: 0 };
        expect(() => parseIndexerRead(read, { errors: [{ message: "query took too long" }] })).toThrow("Indexer query failed: query took too long");
        expect(() => parseIndexerRead(read, { data: {} })).toThrow("unexpected response");
    });
});

describe("boardCards", () => {
    it("reads a Postgres array, a list, and no board", () => {
        expect(boardCards("{2h,8d,Th,Kd,4s}")).toEqual(["2h", "8d", "Th", "Kd", "4s"]);
        expect(boardCards(["2h", "8d"])).toEqual(["2h", "8d"]);
        expect(boardCards("{}")).toEqual([]);
        expect(boardCards(null)).toEqual([]);
    });
});

describe("runIndexerRead", () => {
    const hand = { game_id: TABLE, seat: 2, status: "active", won_amount: 0, block_height: 100, ended_at: "2026-12-04T10:29:15.496011+00:00" };

    function connection(responses: unknown[]) {
        const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => responses.shift() }));
        return { options: { indexerUrl: "https://indexer.example/", apiKey: "k", fetch }, fetch };
    }

    it("sends the key as a bearer token and makes one request when every hand has its board", async () => {
        const { options, fetch } = connection([
            { data: { rows: [{ ...hand, hand_number: 3, hand: { hand_number: 3, result: { community_cards: "{8h,7h,6h}", winner_count: 1 } } }], total: { aggregate: { count: 1 } } } },
        ]);
        const page = (await runIndexerRead(options, { name: "playerHands", address: ADDRESS, limit: 10, offset: 0 })) as { data: object[] };
        expect(fetch).toHaveBeenCalledTimes(1);
        const [url, init] = fetch.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
        expect(url).toBe("https://indexer.example/graphql");
        expect(init.headers.Authorization).toBe("Bearer k");
        expect(page.data[0]).toMatchObject({ community_cards: ["8h", "7h", "6h"], winner_count: 1, ended_at: "2026-12-04T10:29:15.496011Z" });
    });

    it("fetches the board directly for a hand the indexer has no poker_hands row for", async () => {
        const { options, fetch } = connection([
            {
                data: {
                    rows: [
                        { ...hand, hand_number: 2, hand: { hand_number: 2, result: null } },
                        { ...hand, hand_number: 1, hand: null },
                    ],
                    total: { aggregate: { count: 2 } },
                },
            },
            { data: { rows: [{ game_id: TABLE, hand_number: 1, community_cards: "{2h,8d,Th,Kd,4s}", winner_count: 1 }] } },
        ]);
        const page = (await runIndexerRead(options, { name: "playerHands", address: ADDRESS, limit: 10, offset: 0 })) as {
            data: { community_cards: string[]; winner_count: number }[];
        };
        expect(fetch).toHaveBeenCalledTimes(2);
        const second = JSON.parse((fetch.mock.calls[1] as unknown as [string, { body: string }])[1].body) as { variables: unknown };
        expect(second.variables).toEqual({ where: { _or: [{ game_id: { _eq: TABLE }, hand_number: { _eq: 1 } }] }, limit: 1 });
        // A hand still in play has no result: an empty board, as REST sends.
        expect(page.data[0]).toMatchObject({ community_cards: [], winner_count: 0 });
        expect(page.data[1]).toMatchObject({ community_cards: ["2h", "8d", "Th", "Kd", "4s"], winner_count: 1 });
    });

    it("fails on an HTTP error, so the caller can use REST", async () => {
        const fetch = vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }));
        await expect(runIndexerRead({ indexerUrl: "https://indexer.example", apiKey: "k", fetch }, { name: "hands", gameId: null, limit: 1, offset: 0 })).rejects.toThrow(
            "Indexer GraphQL responded 429",
        );
    });
});
