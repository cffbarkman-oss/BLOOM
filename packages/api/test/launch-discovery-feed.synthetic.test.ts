import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  createLaunchFeed, encodeCursor, matchRoute, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, LIVE_LAUNCHES_SCHEMA, LIVE_LAUNCHES_TYPE,
  MAX_LAUNCH_RECORDS, WIRE_ROUTES, WIRE_SCHEMAS, type LaunchFacts, type LaunchFeedBody, type LaunchFeedItem,
  type LaunchFeedReply, type LaunchFeedSource, type LaunchpadCoverage, type LaunchpadEvidence, type LaunchReading,
  type LaunchRecord, type WireSchema,
} from "../src/index.js";

// Offline. Every token, time and source is invented, and the clock is a number.

const NOW = Date.parse("2026-12-30T12:00:00Z") / 1000;
const iso = (secondsAgo: number) => new Date((NOW - secondsAgo) * 1000).toISOString();
const seen = <T>(value: T, coverage: LaunchpadCoverage = "observed", secondsAgo = 1): LaunchpadEvidence<T> =>
  ({ state: "observed", value, source: "synthetic-indexer", observedAt: iso(secondsAgo), coverage });
const UNKNOWN: LaunchpadEvidence<never> = { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" };
const UNAVAILABLE: LaunchpadEvidence<never> = { ...UNKNOWN, state: "unavailable" };
/** A distinct base58 address for each number. */
const mint = (n: number) => ("Mint" + String(n).replaceAll("0", "z")).padEnd(40, "A");
const token = (n: number, chain = "solana-devnet") => seen({ chain, address: mint(n) });

function launch(n: number, facts: Partial<LaunchFacts> = {}, more: Partial<LaunchRecord> = {}): LaunchRecord {
  return { id: "project-" + n, commitment: "confirmed", publication: "public",
    facts: { stage: seen("curve-trading"), tokenId: token(n), launchedAt: seen(iso(100 + n)), ...facts }, ...more };
}
const reading = (launches: readonly LaunchRecord[], more: Partial<LaunchReading> = {}): LaunchReading =>
  ({ synthetic: false, status: "live", launches: seen(launches), ...more });
const source = (read: () => unknown, more: Partial<LaunchFeedSource> = {}): LaunchFeedSource =>
  ({ network: "solana-devnet", maxAgeSeconds: 30, read: read as LaunchFeedSource["read"], ...more });

/** One request through the route table, exactly as a host would make it. */
async function get(from: LaunchFeedSource, query: Record<string, string | readonly string[]> = {}, now = NOW): Promise<LaunchFeedReply> {
  const url = new URL("https://bark.invalid/launchpad/discovery");
  for (const [name, values] of Object.entries({ mode: "demo", commitment: "confirmed", ...query }))
    for (const value of [values].flat()) url.searchParams.append(name, value);
  const match = matchRoute("GET", url.pathname);
  assert.ok(match);
  const reply = await createLaunchFeed(from)(match, url, now, "request-1");
  assert.ok(reply);
  return reply;
}
async function body(from: LaunchFeedSource, query: Parameters<typeof get>[1] = {}, now = NOW): Promise<LaunchFeedBody> {
  const reply = await get(from, query, now);
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.headers, { "content-type": LIVE_LAUNCHES_TYPE, "cache-control": "no-store" });
  const sent = JSON.parse(JSON.stringify(reply.body)) as LaunchFeedBody;
  assert.deepEqual(sent, reply.body, "every value survives JSON");
  assert.ok(admits(LIVE_LAUNCHES_SCHEMA, sent), "wire shape: " + JSON.stringify(sent));
  return sent;
}
const items = ({ evidence }: LaunchFeedBody): readonly LaunchFeedItem[] => {
  assert.equal(evidence.state, "observed");
  return evidence.value!.items;
};
const ids = (sent: LaunchFeedBody) => items(sent).map(({ id }) => id);
async function only(record: LaunchRecord, more: Partial<LaunchReading> = {}): Promise<LaunchFeedItem> {
  const [item, ...others] = items(await body(source(() => reading([record], more))));
  assert.ok(item);
  assert.deepEqual(others, []);
  return item;
}

/** Reads only the keywords that the schema uses. Any other keyword fails the test, so no rule is skipped. */
function admits(schema: WireSchema, value: unknown): boolean {
  const { type, properties, required = [], additionalProperties, items: each, oneOf, anyOf, enum: allowed, const: _, ...rest } = schema;
  assert.deepEqual(rest, {});
  if (Object.hasOwn(schema, "const") && value !== schema.const) return false;
  if (allowed !== undefined && !allowed.includes(value as string)) return false;
  if (oneOf !== undefined && oneOf.filter(option => admits(option, value)).length !== 1) return false;
  if (anyOf !== undefined && !anyOf.some(option => admits(option, value))) return false;
  if (type === "array") return Array.isArray(value) && value.every(item => admits(each!, item));
  if (type === "object") {
    assert.equal(additionalProperties, false);
    return typeof value === "object" && value !== null && !Array.isArray(value) && required.every(key => Object.hasOwn(value, key)) &&
      Object.entries(value).every(([key, item]) => Object.hasOwn(properties!, key) && admits(properties![key]!, item));
  }
  assert.ok(type === undefined || type === "string" || type === "null");
  return type === undefined || (type === "null" ? value === null : typeof value === "string");
}

test("launch and graduation stages appear through the existing discovery route", async () => {
  const route = matchRoute("GET", "/launchpad/discovery")!.route;
  assert.deepEqual([route.path, route.auth, route.launchpadScope], ["/launchpad/discovery", "key", "launchpad:read"]);
  const pool = { poolId: seen({ chain: "solana-devnet", address: mint(99) }), migrationTime: seen(iso(5)) };
  const stages = [["published", "new"], ["curve-trading", "new"], ["graduation-pending", "near-graduation"],
    ["migrating", "near-graduation"], ["graduated", "graduated"], ["direct-pool-created", "unknown"]] as const;
  const list = source(() => reading(stages.map(([stage], n) => launch(n, { stage: seen(stage), ...pool }))));
  const sent = await body(list);
  assert.deepEqual(items(sent).map(({ facts, interpretation }) => [facts.stage.value, interpretation.group]), stages);
  assert.deepEqual(items(sent).map(({ status }) => status), stages.map(() => "live"));
  assert.deepEqual({ ...sent, evidence: null }, { mode: "demo", synthetic: false, network: "solana-devnet", commitment: "confirmed",
    status: "live", staleReasons: [], asOf: "2026-12-30T12:00:00.000Z", evidence: null });
  assert.equal(sent.evidence.coverage, "observed");
  assert.deepEqual(items(sent)[0], { synthetic: false, id: "project-0", commitment: "confirmed", status: "live",
    facts: { stage: seen("published"), tokenId: token(0), launchedAt: seen(iso(100)), curveId: UNKNOWN, curveProgramId: UNKNOWN,
      ...pool, poolProgramId: UNKNOWN, lastObservedActivity: UNKNOWN }, interpretation: { group: "new" } });
  assert.deepEqual(ids(await body(list, { group: ["near-graduation", "graduated"] })), ["project-2", "project-3", "project-4"]);
});

test("the live form leaves the plain JSON contract of the route alone and answers no other route", async () => {
  assert.deepEqual(WIRE_ROUTES["/launchpad/discovery"]!.response, { $ref: "#/components/schemas/LaunchpadDiscovery" });
  assert.equal(Object.values(WIRE_SCHEMAS).includes(LIVE_LAUNCHES_SCHEMA), false);
  const feed = createLaunchFeed(source(() => assert.fail("another route must not read the source")));
  for (const path of ["/launches", "/market/discovery", "/v1/views/r1/discovery", "/launchpad/projects/discovery"]) {
    const url = new URL("https://bark.invalid" + path + "?mode=demo&commitment=confirmed");
    assert.equal(await feed(matchRoute("GET", path)!, url, NOW, "request-1"), null, path);
  }
});

test("a new token moves through the stages while its row keeps its place", async () => {
  let stage = "curve-trading";
  const list = source(() => reading([launch(1), launch(2, { stage: seen(stage) }), launch(3)]));
  for (const [next, group] of [["curve-trading", "new"], ["migrating", "near-graduation"], ["graduated", "graduated"]] as const) {
    stage = next;
    const row = items(await body(list))[1]!;
    assert.deepEqual([row.id, row.facts.stage.value, row.interpretation.group], ["project-2", next, group]);
  }
});

async function walk(from: LaunchFeedSource, query: Record<string, string>, between: (page: number) => void = () => {}): Promise<string[]> {
  const found: string[] = [];
  let cursor: string | undefined;
  for (let page = 1; page < 100; page += 1) {
    const sent = await body(from, { ...query, ...(cursor === undefined ? {} : { cursor }) });
    found.push(...ids(sent));
    cursor = sent.evidence.value!.nextCursor;
    if (cursor === undefined) return found;
    between(page);
  }
  return assert.fail("the pages do not end");
}

test("tokens that share a timestamp are paged once each, in one order, whatever order the source gives", async () => {
  const same = Array.from({ length: 9 }, (_, n) => launch(n, { launchedAt: seen(iso(50)) }));
  const list = [launch(20, { launchedAt: seen(iso(10)) }), ...same, launch(21, { launchedAt: seen(iso(90)) }),
    launch(22, { launchedAt: UNKNOWN }), launch(23, { launchedAt: UNKNOWN }),
    // Time zero is a known time, so it still comes before an unknown one.
    launch(24, { launchedAt: seen("1970-01-01T00:00:00Z") })];
  const expected = ["project-20", ...same.map(({ id }) => id), "project-21", "project-24", "project-22", "project-23"];
  for (const limit of ["1", "2", "3", "5", "14", "200"]) {
    assert.deepEqual(await walk(source(() => reading(list)), { limit }), expected, limit);
    assert.deepEqual(await walk(source(() => reading([...list].reverse())), { limit }), expected, limit + " reversed");
  }
  assert.deepEqual(ids(await body(source(() => reading(list)), { limit: "0" })), ["project-20"], "a limit of zero counts as one");
  for (const [limit, more] of [["13", true], ["14", false], ["15", false]] as const) {
    const { nextCursor } = (await body(source(() => reading(list)), { limit })).evidence.value!;
    assert.equal(nextCursor !== undefined, more, "a next cursor only when a token follows: " + limit);
  }
});

test("no page repeats or skips a token while others launch or are removed", async () => {
  const sorts = [undefined, "lastObservedActivity", "migrationTime", "stageObservedAt", "projectId"];
  await fc.assert(fc.asyncProperty(
    fc.array(fc.option(fc.integer({ min: 0, max: 3 })), { minLength: 1, maxLength: 14 }), fc.integer({ min: 1, max: 4 }),
    fc.constantFrom(...sorts), fc.array(fc.record({ drop: fc.nat(13), add: fc.option(fc.integer({ min: 0, max: 3 })) }), { maxLength: 8 }),
    async (ages, limit, sort, changes) => {
      const make = (n: number, age: number | null) => {
        const time = age === null ? UNKNOWN : seen(iso(age));
        return launch(n, { launchedAt: time, lastObservedActivity: time, migrationTime: time,
          stage: age === null ? UNKNOWN : seen("migrating", "observed", age) });
      };
      let now = ages.map((age, n) => make(n, age));
      const all = now.map(({ id }) => id);
      const removed: string[] = [];
      const found = await walk(source(() => reading(now)), { limit: String(limit), ...(sort === undefined ? {} : { sort }) }, page => {
        const change = changes[page - 1];
        if (change === undefined) return;
        const id = "project-" + change.drop;
        removed.push(id);
        now = [make(100 + page, change.add), ...now.filter(item => item.id !== id)];
      });
      assert.equal(new Set(found).size, found.length, "no token twice");
      assert.deepEqual(all.filter(id => !removed.includes(id) && !found.includes(id)), [], "no token skipped");
    }), { seed: 6206, numRuns: 150 });
});

test("a cursor still works after an outage and in a new process, and only for its own list", async () => {
  const list = [launch(1), launch(2), launch(3)];
  const cursor = (await body(source(() => reading(list)), { limit: "1" })).evidence.value!.nextCursor!;
  assert.equal((await body(source(() => { throw new Error("down"); }), { limit: "1", cursor })).status, "unavailable");
  assert.deepEqual(ids(await body(source(() => reading(list)), { limit: "1", cursor })), ["project-2"]);
  const localnet = source(() => reading([]), { network: "solana-localnet" });
  const position = (text: string) => encodeCursor(text, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE + ":live:solana-devnet:confirmed:launchedAt");
  assert.deepEqual(ids(await body(source(() => reading(list)), { cursor: position((NOW - 102) * 1000 + ":project-2") })), ["project-3"]);
  for (const [from, query] of [
    [source(() => reading(list)), { cursor, sort: "projectId" }], [source(() => reading(list)), { cursor, commitment: "finalized" }],
    [localnet, { cursor }], [source(() => reading(list)), { cursor: "" }], [source(() => reading(list)), { cursor: cursor + "A" }],
    [source(() => reading(list)), { cursor: encodeCursor("project-1", LAUNCHPAD_DISCOVERY_CURSOR_SCOPE) }],
    [source(() => reading(list)), { cursor: position("project-1") }], [source(() => reading(list)), { cursor: position("5:") }],
    [source(() => reading(list)), { cursor: position("9".repeat(400) + ":project-1") }],
  ] as const) {
    const reply = await get(from, query);
    assert.equal(reply.status, 400);
    assert.ok("error" in reply.body);
    assert.deepEqual([reply.body.mode, reply.body.error.code, reply.body.error.requestId], ["demo", "invalid_cursor", "request-1"]);
  }
});

test("private drafts, removed tokens and tokens of other networks leave no trace", async () => {
  const shown = [launch(1), launch(2)];
  const plain = await body(source(() => reading(shown)));
  const hidden: readonly LaunchRecord[] = [
    launch(3, {}, { publication: "private" }), launch(4, {}, { publication: "removed" }),
    launch(5, { stage: seen("draft") }), launch(6, { stage: seen("validated") }), launch(7, { stage: seen("funding") }),
    launch(8, { tokenId: UNKNOWN, stage: UNKNOWN, launchedAt: UNKNOWN }, { publication: "private" }),
    launch(9, { tokenId: token(9, "solana-mainnet") }), launch(10, { tokenId: token(10, "solana-localnet") }),
    launch(11, { tokenId: seen({ chain: "bsc-mainnet", address: "0x" + "ab".repeat(20) }) }), launch(12, { tokenId: token(12, "solana-testnet") }),
    // Whatever name its network has, a private or removed one is not even counted as missing.
    launch(13, { tokenId: token(13, "solana-unverified") }, { publication: "private" }),
    launch(14, { tokenId: token(14, "solana:devnet") }, { publication: "removed" }),
    // The same project and even the same address on another chain do not touch the devnet token.
    launch(1, { tokenId: token(1, "solana-mainnet") }),
  ];
  for (const record of hidden) {
    const sent = await body(source(() => reading([record, ...shown])));
    assert.deepEqual(sent, plain, record.id);
    // Not in a cursor either.
    const first = await body(source(() => reading([record, ...shown])), { limit: "1" });
    assert.deepEqual(first, await body(source(() => reading(shown)), { limit: "1" }), record.id);
  }
  assert.deepEqual(await body(source(() => reading([...hidden, ...shown]))), plain);
  const alone = await body(source(() => reading(hidden.slice(0, -1))));
  assert.deepEqual([items(alone), alone.evidence.coverage], [[], "observed"]);
});

test("a source can name devnet or localnet only", async () => {
  for (const network of ["solana-mainnet", "mainnet-beta", "devnet", "", undefined, null]) {
    assert.throws(() => createLaunchFeed(source(() => reading([]), { network: network as "solana-devnet" })), RangeError, String(network));
  }
  for (const maxAgeSeconds of [0, -1, 1.5, NaN, Infinity, "30" as unknown as number]) {
    assert.throws(() => createLaunchFeed(source(() => reading([]), { maxAgeSeconds })), RangeError, String(maxAgeSeconds));
  }
  const local = await body(source(() => reading([launch(1, { tokenId: token(1, "solana-localnet") }), launch(2)]), { network: "solana-localnet" }));
  assert.deepEqual([local.network, ids(local)], ["solana-localnet", ["project-1"]]);
});

test("a removed token never comes back through a second record", async () => {
  const other = launch(3);
  for (const pair of [
    [launch(1), launch(1, {}, { publication: "removed" })],
    [launch(1), launch(2, { tokenId: token(1) }, { publication: "removed" })],
    [launch(1), launch(2, { tokenId: token(1), stage: seen("graduated") })],
    [launch(1), launch(1, { tokenId: token(2) })],
    [launch(1), launch(2, { tokenId: token(1, "solana:devnet") }, { publication: "removed" })],
  ]) for (const list of [[...pair, other], [other, ...pair.reverse()]]) {
    const sent = await body(source(() => reading(list)));
    assert.deepEqual([ids(sent), sent.status, sent.evidence.coverage], [["project-3"], "partial", "partial"]);
  }
});

test("a stale list keeps its facts and is never called live", async () => {
  const at = (secondsAgo: number, status: "live" | "stale" = "live") =>
    source(() => reading([launch(1), launch(2, { stage: UNKNOWN })], { status, launches: seen([launch(1), launch(2, { stage: UNKNOWN })], "observed", secondsAgo) }));
  for (const [from, reasons] of [
    [at(30), []], [at(31), ["expired"]], [at(-5), []], [at(-6), ["clock-mismatch"]], [at(1, "stale"), ["feed-stale"]],
    [at(31, "stale"), ["feed-stale", "expired"]],
  ] as const) {
    const sent = await body(from);
    const status = reasons.length === 0 ? "live" : "stale";
    assert.deepEqual([sent.status, sent.staleReasons], [status, reasons]);
    assert.deepEqual(items(sent).map(item => item.status), [status, "unknown"]);
    assert.equal(items(sent)[0]!.facts.stage.value, "curve-trading");
  }
  // Nothing new is needed for a list to turn stale: time alone does it.
  assert.deepEqual([(await body(at(0), {}, NOW + 30)).status, (await body(at(0), {}, NOW + 31)).status], ["live", "stale"]);
});

test("a list with partial, truncated or unknown coverage never calls itself or a row live", async () => {
  for (const coverage of ["partial", "truncated", "unknown"] as const) {
    for (const list of [[launch(1)], []]) {
      const sent = await body(source(() => reading(list, { launches: seen(list, coverage) })));
      assert.deepEqual([sent.status, sent.evidence.coverage, items(sent).map(item => item.status)], ["partial", coverage, list.map(() => "partial")]);
    }
  }
});

test("each missing or partial fact keeps its label, and the row says so", async () => {
  const graduated = { stage: seen("graduated"), poolId: seen({ chain: "solana-devnet", address: mint(7) }), migrationTime: seen(iso(9)) };
  const cases: readonly (readonly [Partial<LaunchFacts>, string])[] = [
    [{}, "live"], [graduated, "live"],
    [{ stage: UNKNOWN }, "unknown"], [{ stage: UNAVAILABLE }, "unavailable"], [{ stage: seen("curve-trading", "partial") }, "partial"],
    [{ stage: seen("curve-trading", "unknown") }, "partial"], [{ launchedAt: UNKNOWN }, "partial"], [{ launchedAt: UNAVAILABLE }, "partial"],
    [{ launchedAt: seen(iso(9), "truncated") }, "partial"], [{ tokenId: seen(token(1).value!, "partial") }, "partial"],
    [{ ...graduated, poolId: UNKNOWN }, "partial"], [{ ...graduated, migrationTime: UNAVAILABLE }, "partial"],
    // A token on its curve has no pool yet, and an old last trade is no doubt about the stage.
    [{ poolId: UNKNOWN, migrationTime: UNKNOWN, lastObservedActivity: seen(iso(9000), "partial") }, "live"],
  ];
  for (const [facts, status] of cases) {
    const item = await only(launch(1, facts));
    assert.equal(item.status, status, JSON.stringify(facts));
    for (const [name, value] of Object.entries(facts)) assert.deepEqual(item.facts[name as keyof LaunchFacts], value, name);
    assert.equal(item.interpretation.group === "unknown", item.facts.stage.state !== "observed");
  }
  const { stage: _, ...rest } = launch(1).facts;
  const absent = await only({ ...launch(1), facts: rest });
  assert.deepEqual([absent.status, absent.facts.stage, absent.interpretation.group], ["unknown", UNKNOWN, "unknown"]);
});

test("a fact with a bad value, source or time is unavailable, never repaired or shown", async () => {
  const good = seen("curve-trading");
  const bad: readonly (readonly [keyof LaunchFacts, unknown])[] = [
    ...["failed", "Graduated", "", "constructor", 5, null, undefined, ["graduated"]].map(value => ["stage", { ...good, value }] as const),
    ...[{ source: "" }, { source: null }, { observedAt: null }, { observedAt: "yesterday" }, { observedAt: iso(-61) },
      { coverage: "complete" }, { state: "live" }, { state: undefined }].map(change => ["stage", { ...good, ...change }] as const),
    ...[null, "graduated", 1, []].map(value => ["stage", value] as const),
    ...["2026-02-30T00:00:00Z", "2026-12-30", "2026-12-30T11:00:00+01:00", 1_798_632_000, "", iso(-61), "9999-01-01T00:00:00Z"]
      .map(value => ["launchedAt", seen(value)] as const),
    ["poolId", seen({ chain: "solana-mainnet", address: mint(5) })], ["poolId", seen({ chain: "solana-devnet", address: "pool" })],
    ["curveId", seen(" ")], ["curveId", seen("c".repeat(257))], ["curveId", seen("\ud800")],
  ];
  for (const [name, value] of bad) {
    const item = await only(launch(1, { [name]: value }));
    assert.deepEqual([item.facts[name].state, item.facts[name].value, item.facts[name].coverage], ["unavailable", null, "unknown"], name + " " + JSON.stringify(value));
    assert.equal(item.status, name === "stage" ? "unavailable" : name === "launchedAt" ? "partial" : "live");
  }
  // Block time may run a little ahead. A launch from the far future does not get the first place for good.
  assert.equal((await only(launch(1, { launchedAt: seen(iso(-60)) }))).facts.launchedAt.state, "observed");
  assert.deepEqual(ids(await body(source(() => reading([launch(1, { launchedAt: seen(iso(-3600)) }), launch(2)])))), ["project-2", "project-1"]);
});

test("a record that cannot be read is left out, and the list says that it is partial", async () => {
  const thrower = Object.defineProperty({ ...launch(1) }, "facts", { enumerable: true, get() { throw new Error("private detail"); } });
  const { publication: _, ...unmarked } = launch(1);
  const unread: readonly unknown[] = [
    null, undefined, 7, "launch", [], {}, thrower, unmarked, { ...launch(1), publication: "Public" }, { ...launch(1), synthetic: true },
    { ...launch(1), synthetic: "false" }, { ...launch(1), commitment: "finalized" }, { ...launch(1), commitment: "processed" },
    { ...launch(1), id: "" }, { ...launch(1), id: 1 }, { ...launch(1), id: "\udc00" }, { ...launch(1), id: "i".repeat(257) },
    { ...launch(1), facts: null }, launch(1, { tokenId: UNKNOWN }), launch(1, { tokenId: UNAVAILABLE }),
    launch(1, { tokenId: seen({ chain: "solana-devnet", address: "0".repeat(40) }) }),
    launch(1, { tokenId: seen({ chain: undefined as unknown as string, address: mint(1) }) }),
    // A name that tells no network may well stand for this one.
    ...["solana-unverified", "solana:devnet", "solana", "devnet", "Solana-Devnet", " solana-devnet", "constructor"]
      .map(chain => launch(1, { tokenId: token(1, chain) })),
  ];
  for (const record of unread) {
    const sent = await body(source(() => reading([record as LaunchRecord, launch(2)])));
    assert.deepEqual([ids(sent), sent.status, sent.evidence.coverage, items(sent)[0]!.status], [["project-2"], "partial", "partial", "live"]);
    assert.doesNotMatch(JSON.stringify(sent), /private detail/u);
  }
  const alone = await body(source(() => reading([unmarked as LaunchRecord])));
  assert.deepEqual([items(alone), alone.status], [[], "partial"]);
});

test("a source that is down, empty or breaks its contract gives no list at all", async () => {
  const unknown = await body(source(() => reading([], { launches: UNKNOWN })));
  assert.deepEqual([unknown.status, unknown.evidence], ["unknown", UNKNOWN]);
  const failures: readonly (() => unknown)[] = [
    () => { throw new Error("private detail"); }, () => Promise.reject(new Error("private detail")), () => undefined, () => null, () => [],
    () => reading([launch(1)], { synthetic: true as unknown as false }), () => ({ status: "live", launches: seen([launch(1)]) }),
    () => reading([launch(1)], { status: "ok" as "live" }), () => reading([launch(1)], { launches: UNAVAILABLE }),
    () => reading([launch(1)], { launches: { ...seen([launch(1)]), observedAt: "now" } as LaunchReading["launches"] }),
    () => reading([launch(1)], { launches: undefined as unknown as LaunchReading["launches"] }),
    () => reading([launch(1)], { launches: seen({ length: 1, 0: launch(1) } as unknown as LaunchRecord[]) }),
    () => reading([launch(1)], { launches: seen(Array<LaunchRecord>(MAX_LAUNCH_RECORDS + 1)) }),
    () => reading([launch(1)], { launches: seen(Array<LaunchRecord>(2 ** 32 - 1)) }),
  ];
  for (const read of failures) {
    const sent = await body(source(read));
    assert.deepEqual([sent.status, sent.staleReasons, sent.evidence.state, sent.evidence.value], ["unavailable", [], "unavailable", null], String(read));
    assert.doesNotMatch(JSON.stringify(sent), /private detail|project-1/u);
  }
  const empty = await body(source(() => Promise.resolve(reading([]))));
  assert.deepEqual([empty.status, empty.evidence.coverage, items(empty)], ["live", "observed", []], "an observed empty list is not a missing one");
});

test("a filter on a fact that is unknown for some launch does not claim a complete list", async () => {
  const program = (name: string) => ({ curveProgramId: seen(name) });
  const known = [launch(1, program("curve-a")), launch(2, { ...program("curve-a"), stage: seen("graduated"), poolProgramId: seen("pool-b") })];
  const list = (...more: LaunchRecord[]) => source(() => reading([...known, ...more]));
  const cases: readonly (readonly [LaunchFeedSource, Record<string, string>, readonly string[], string])[] = [
    [list(), { group: "graduated" }, ["project-2"], "observed"],
    [list(launch(3, { stage: UNKNOWN })), { group: "graduated" }, ["project-2"], "partial"],
    [list(launch(3, { stage: UNKNOWN })), { group: "unknown" }, ["project-3"], "observed"],
    [list(), { programId: "curve-a" }, ["project-1", "project-2"], "observed"],
    [list(), { programId: "pool-b" }, ["project-2"], "observed"],
    [list(launch(3)), { programId: "pool-b" }, ["project-2"], "partial"],
    [list(launch(3, { ...program("curve-c"), stage: seen("graduated") })), { programId: "pool-b" }, ["project-2"], "partial"],
    [list(launch(3)), { programId: "pool-b", group: "graduated" }, ["project-2"], "observed"],
    [list(launch(3, { ...program("curve-c"), stage: UNKNOWN })), { programId: "pool-b", group: "graduated" }, ["project-2"], "partial"],
    [list(), { chain: "solana-devnet", programId: "curve-z" }, [], "observed"],
  ];
  for (const [from, query, expected, coverage] of cases) {
    const sent = await body(from, query);
    assert.deepEqual([ids(sent), sent.evidence.coverage], [expected, coverage], JSON.stringify(query));
    assert.equal(sent.status, coverage === "observed" ? "live" : "partial");
  }
  const other = await body(source(() => assert.fail("not asked")), { chain: "solana-mainnet" });
  assert.deepEqual([other.status, other.evidence, other.network], ["unknown", UNKNOWN, "solana-devnet"], "no list is no claim about another chain");
});

test("the route takes its declared query and nothing else", async () => {
  const from = source(() => assert.fail("a refused request must not read the source"));
  const refused: readonly Record<string, string | readonly string[]>[] = [
    { mode: "mainnet" }, { mode: [] }, { mode: ["demo", "demo"] }, { commitment: "processed" }, { commitment: [] }, { sort: "price" },
    { sort: ["projectId", "projectId"] }, { group: ["new", "safe"] }, { programId: " " }, { chain: "" }, { limit: "-1" }, { limit: "1.5" },
    { limit: "" }, { limit: "9".repeat(20) }, { limit: ["1", "2"] }, { owner: "someone" }, { constructor: "x" },
  ];
  for (const query of refused) {
    const reply = await get(from, query);
    assert.equal(reply.status, 400, JSON.stringify(query));
    assert.equal(reply.headers["content-type"], "application/json; charset=utf-8");
    assert.ok("error" in reply.body);
    assert.deepEqual([reply.body.error.code, reply.body.error.requestId], ["bad_request", "request-1"]);
  }
  const many = source(() => reading(Array.from({ length: 230 }, (_, n) => launch(n))));
  assert.deepEqual([(await body(many)), (await body(many, { limit: "999" }))].map(sent => items(sent).length), [50, 200]);
  let asked: unknown;
  await body(source(() => reading([]), { read: commitment => { asked = commitment; return reading([]); } }), { commitment: "finalized" });
  assert.equal(asked, "finalized");
});

test("every field of the source is read once, so it cannot change between the check and the answer", async () => {
  const counts: Record<string, number> = {};
  const watch = <T extends object>(value: T, path: string): T => {
    const copy = Array.isArray(value) ? [] : {};
    for (const [key, item] of Object.entries(value)) {
      const name = path + "." + key;
      const inner: unknown = typeof item === "object" && item !== null ? watch(item as object, name) : item;
      Object.defineProperty(copy, key, { enumerable: true, get: () => {
        counts[name] = (counts[name] ?? 0) + 1;
        return counts[name] === 1 ? inner : "changed";
      } });
    }
    return copy as T;
  };
  const full = launch(1, { stage: seen("graduated"), curveId: seen("curve"), curveProgramId: seen("curve-a"), poolId: seen({ chain: "solana-devnet", address: mint(9) }),
    poolProgramId: seen("pool-b"), migrationTime: seen(iso(8)), lastObservedActivity: seen(iso(7)) });
  const query = { programId: "pool-b", group: "graduated", sort: "migrationTime" };
  assert.deepEqual(await body(source(() => watch(reading([full]), "reading")), query), await body(source(() => reading([full])), query));
  assert.ok(Object.keys(counts).length > 50);
  assert.deepEqual(Object.entries(counts).filter(([, count]) => count !== 1), []);
});
