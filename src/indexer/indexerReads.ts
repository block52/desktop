import type { IndexedHand, Paged, PlayerHand, PlayerListItem, PlayerSession } from "../utils/indexer";

/**
 * The indexer reads the app makes through GraphQL instead of REST. Each is a fixed query with a name: the page asks
 * for a read by name and never sends query text, and every value reaches the query as a variable.
 *
 * Each read returns exactly what its REST endpoint returns (same rows, same order, same field names), so a build
 * without an API key can use REST for the same call. The fairness endpoints (/stats/*, /analysis/randomness,
 * /status) and /players/:address/stats stay on REST: they are computed by the indexer (chi-squared, distinct counts
 * over several tables), which the GraphQL API has no way to express.
 */
export type IndexerRead =
    | { name: "hands"; gameId: string | null; limit: number; offset: number }
    | { name: "hand"; gameId: string; handNumber: number }
    | { name: "players"; search: string; sort: string; order: string; limit: number; offset: number }
    | { name: "playerSessions"; address: string; limit: number; offset: number }
    | { name: "playerHands"; address: string; limit: number; offset: number };

export interface IndexerReadData {
    hands: Paged<IndexedHand>;
    hand: IndexedHand | null;
    players: Paged<PlayerListItem>;
    playerSessions: Paged<PlayerSession>;
    playerHands: Paged<PlayerHand>;
}

/** What the page gets back from a read. `available` is false when this build has no indexer API key. */
export type IndexerReadResult = { available: false } | { available: true; data: unknown };

// The GraphQL API returns at most 1,000 rows per list.
const MAX_LIMIT = 1000;
// Table ids (0x… with an optional -t<N> or /t<N> suffix) and b52 addresses.
const ID = /^[A-Za-z0-9/-]{1,100}$/;
const PLAYER_SORTS = ["net_profit", "total_hands", "total_rake_contributed", "vip_points", "last_seen_block"];
// vip_tier → rakeback %, the indexer's get_rakeback_percentage().
const RAKEBACK_PCT: Record<string, number> = { diamond: 20, platinum: 15, gold: 10, silver: 5 };

const HAND_FIELDS = "game_id hand_number block_height deck_seed indexed_at";

const QUERIES = {
    hands: `query Hands($where: poker_hands_bool_exp, $limit: Int, $offset: Int) {
  rows: poker_hands(where: $where, order_by: [{block_height: desc}, {hand_number: desc}], limit: $limit, offset: $offset) { ${HAND_FIELDS} }
  total: poker_hands_aggregate(where: $where) { aggregate { count } }
}`,
    hand: `query Hand($where: poker_hands_bool_exp) {
  rows: poker_hands(where: $where, limit: 1) { ${HAND_FIELDS} }
}`,
    players: `query Players($where: player_stats_bool_exp, $order: [player_stats_order_by!], $limit: Int, $offset: Int) {
  rows: player_stats(where: $where, order_by: $order, limit: $limit, offset: $offset) {
    player_address vip_tier total_hands total_actions net_profit total_rake_contributed last_seen_block
  }
  total: player_stats_aggregate(where: $where) { aggregate { count } }
}`,
    playerSessions: `query PlayerSessions($where: player_sessions_bool_exp, $limit: Int, $offset: Int) {
  rows: player_sessions(where: $where, order_by: [{join_block: desc}], limit: $limit, offset: $offset) {
    player_address game_id join_block leave_block buy_in_amount cash_out_amount indexed_at
  }
  total: player_sessions_aggregate(where: $where) { aggregate { count } }
}`,
    // Boards for hands the indexer has a result for but no poker_hands row (see fillMissingBoards).
    boards: `query Boards($where: hand_results_bool_exp, $limit: Int) {
  rows: hand_results(where: $where, limit: $limit) { game_id hand_number community_cards winner_count }
}`,
    playerHands: `query PlayerHands($where: hand_players_bool_exp, $limit: Int, $offset: Int) {
  rows: hand_players(where: $where, order_by: [{block_height: desc}, {hand_number: desc}], limit: $limit, offset: $offset) {
    game_id hand_number seat status won_amount block_height ended_at
    hand { hand_number result { community_cards winner_count } }
  }
  total: hand_players_aggregate(where: $where) { aggregate { count } }
}`,
};

function id(value: unknown, what: string): string {
    if (typeof value !== "string" || !ID.test(value)) throw new Error(`Invalid ${what}.`);
    return value;
}

function page(read: { limit: unknown; offset: unknown }): { limit: number; offset: number } {
    const { limit, offset } = read;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new Error("Invalid page size.");
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0) throw new Error("Invalid page.");
    return { limit, offset };
}

/** The request body for a read. Throws on a read the app does not make or a value that is not what it claims. */
export function buildIndexerRead(input: unknown): { query: string; variables: Record<string, unknown> } {
    const read = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
    switch (read.name) {
        case "hands": {
            const where = read.gameId === null ? {} : { game_id: { _eq: id(read.gameId, "table id") } };
            return { query: QUERIES.hands, variables: { where, ...page(read as { limit: unknown; offset: unknown }) } };
        }
        case "hand": {
            if (typeof read.handNumber !== "number" || !Number.isInteger(read.handNumber) || read.handNumber < 0) throw new Error("Invalid hand number.");
            return { query: QUERIES.hand, variables: { where: { game_id: { _eq: id(read.gameId, "table id") }, hand_number: { _eq: read.handNumber } } } };
        }
        case "players": {
            if (typeof read.search !== "string" || read.search.length > 100) throw new Error("Invalid search.");
            if (typeof read.sort !== "string" || !PLAYER_SORTS.includes(read.sort)) throw new Error("Invalid sort.");
            // REST matches the address with ILIKE %search%, wildcards and all; escape them so the text is literal.
            const literal = read.search.replace(/[\\%_]/g, "\\$&");
            const where = read.search === "" ? {} : { player_address: { _ilike: `%${literal}%` } };
            const direction = read.order === "asc" ? "asc_nulls_last" : "desc_nulls_last";
            return {
                query: QUERIES.players,
                variables: { where, order: [{ [read.sort]: direction }, { player_address: "asc" }], ...page(read as { limit: unknown; offset: unknown }) },
            };
        }
        case "playerSessions":
            return {
                query: QUERIES.playerSessions,
                variables: { where: { player_address: { _eq: id(read.address, "address") } }, ...page(read as { limit: unknown; offset: unknown }) },
            };
        case "playerHands":
            return {
                query: QUERIES.playerHands,
                variables: { where: { player_address: { _eq: id(read.address, "address") } }, ...page(read as { limit: unknown; offset: unknown }) },
            };
        default:
            throw new Error("Unknown indexer read.");
    }
}

type Row = Record<string, unknown>;

function num(row: Row, field: string): number {
    const value = row[field];
    if (typeof value !== "number") throw new Error(`Indexer returned no ${field}.`);
    return value;
}

function text(row: Row, field: string): string {
    const value = row[field];
    if (typeof value !== "string") throw new Error(`Indexer returned no ${field}.`);
    return value;
}

function optionalNum(row: Row, field: string): number | undefined {
    const value = row[field];
    if (value === null || value === undefined) return undefined;
    if (typeof value !== "number") throw new Error(`Indexer returned a bad ${field}.`);
    return value;
}

/** GraphQL writes UTC as "+00:00" where REST writes "Z"; send the REST form. */
function timestamp(value: string): string {
    return value.replace(/\+00:00$/, "Z");
}

function child(row: Row, field: string): Row | null {
    const value = row[field];
    return typeof value === "object" && value !== null ? (value as Row) : null;
}

/** The api view sends the board as a Postgres array literal ("{Ah,Kd,7c}") or a JSON list, depending on its age. */
export function boardCards(value: unknown): string[] {
    if (Array.isArray(value)) return value.filter((card): card is string => typeof card === "string");
    if (typeof value !== "string") return [];
    const inner = value.replace(/^\{|\}$/g, "").trim();
    return inner === "" ? [] : inner.split(",").map(card => card.trim().replace(/^"|"$/g, ""));
}

// The api views have indexed_at rather than created_at; REST sends the same column as created_at.
function hand(row: Row): IndexedHand {
    return {
        game_id: text(row, "game_id"),
        hand_number: num(row, "hand_number"),
        block_height: num(row, "block_height"),
        deck_seed: text(row, "deck_seed"),
        created_at: timestamp(text(row, "indexed_at")),
    };
}

function player(row: Row): PlayerListItem {
    const tier = text(row, "vip_tier");
    return {
        player_address: text(row, "player_address"),
        vip_tier: tier,
        rakeback_pct: RAKEBACK_PCT[tier] ?? 0,
        total_hands: num(row, "total_hands"),
        total_actions: num(row, "total_actions"),
        net_profit: num(row, "net_profit"),
        total_rake_contributed: num(row, "total_rake_contributed"),
        last_seen_block: optionalNum(row, "last_seen_block"),
    };
}

function session(row: Row): PlayerSession {
    return {
        player_address: text(row, "player_address"),
        game_id: text(row, "game_id"),
        join_block: num(row, "join_block"),
        leave_block: optionalNum(row, "leave_block"),
        buy_in_amount: num(row, "buy_in_amount"),
        cash_out_amount: optionalNum(row, "cash_out_amount"),
        created_at: timestamp(text(row, "indexed_at")),
    };
}

function playerHand(row: Row): PlayerHand {
    const dealt = child(row, "hand");
    const result = dealt === null ? null : child(dealt, "result");
    return {
        game_id: text(row, "game_id"),
        hand_number: num(row, "hand_number"),
        seat: num(row, "seat"),
        status: text(row, "status"),
        won_amount: num(row, "won_amount"),
        block_height: num(row, "block_height"),
        ended_at: typeof row.ended_at === "string" ? timestamp(row.ended_at) : undefined,
        community_cards: result === null ? [] : boardCards(result.community_cards),
        winner_count: result === null ? 0 : (optionalNum(result, "winner_count") ?? 0),
    };
}

function paged<T>(data: Row, read: { limit: number; offset: number }, shape: (row: Row) => T): Paged<T> {
    const rows = data.rows;
    const total = child(child(data, "total") ?? {}, "aggregate")?.count;
    if (!Array.isArray(rows) || typeof total !== "number") throw new Error("Indexer returned an unexpected response.");
    return { data: rows.map(row => shape(row as Row)), pagination: { limit: read.limit, offset: read.offset, total } };
}

/** Reads a GraphQL response into what the REST endpoint for the same read returns. */
export function parseIndexerRead(read: IndexerRead, body: unknown): IndexerReadData[IndexerRead["name"]] {
    const response = (typeof body === "object" && body !== null ? body : {}) as { data?: unknown; errors?: unknown };
    if (Array.isArray(response.errors) && response.errors.length > 0) {
        const first = response.errors[0] as { message?: unknown };
        throw new Error(`Indexer query failed: ${typeof first.message === "string" ? first.message : "unknown error"}`);
    }
    const data = (typeof response.data === "object" && response.data !== null ? response.data : {}) as Row;
    switch (read.name) {
        case "hands":
            return paged(data, read, hand);
        case "hand": {
            if (!Array.isArray(data.rows)) throw new Error("Indexer returned an unexpected response.");
            return data.rows.length === 0 ? null : hand(data.rows[0] as Row);
        }
        case "players":
            return paged(data, read, player);
        case "playerSessions":
            return paged(data, read, session);
        case "playerHands":
            return paged(data, read, playerHand);
    }
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
}>;

interface Connection {
    indexerUrl: string;
    apiKey: string;
    fetch: Fetch;
}

const REQUEST_TIMEOUT_MS = 15_000;

async function post(options: Connection, request: { query: string; variables: Record<string, unknown> }): Promise<unknown> {
    const response = await options.fetch(`${options.indexerUrl.replace(/\/+$/, "")}/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.apiKey}` },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Indexer GraphQL responded ${response.status}`);
    return response.json();
}

/**
 * hand_players reaches its board through poker_hands, and the indexer has no poker_hands row for some hands it has
 * a result for (the first hand at a table). REST joins hand_results directly, so ask for those boards the same way.
 */
async function fillMissingBoards(options: Connection, body: unknown, hands: PlayerHand[]): Promise<void> {
    const rows = (body as { data?: { rows?: Row[] } }).data?.rows ?? [];
    const missing = hands.filter((_, index) => child(rows[index], "hand") === null);
    if (missing.length === 0) return;
    const where = { _or: missing.map(row => ({ game_id: { _eq: row.game_id }, hand_number: { _eq: row.hand_number } })) };
    const response = (await post(options, { query: QUERIES.boards, variables: { where, limit: missing.length } })) as { data?: { rows?: unknown }; errors?: unknown };
    if (!Array.isArray(response.data?.rows)) throw new Error("Indexer returned an unexpected response.");
    const results = new Map((response.data.rows as Row[]).map(row => [`${text(row, "game_id")}#${num(row, "hand_number")}`, row]));
    for (const row of missing) {
        const result = results.get(`${row.game_id}#${row.hand_number}`);
        if (result === undefined) continue;
        row.community_cards = boardCards(result.community_cards);
        row.winner_count = optionalNum(result, "winner_count") ?? 0;
    }
}

/** Runs one read against the indexer's GraphQL endpoint with the API key. */
export async function runIndexerRead(options: Connection, input: unknown): Promise<unknown> {
    const request = buildIndexerRead(input);
    const read = input as IndexerRead;
    const body = await post(options, request);
    const data = parseIndexerRead(read, body);
    if (read.name === "playerHands") await fillMissingBoards(options, body, (data as Paged<PlayerHand>).data);
    return data;
}
