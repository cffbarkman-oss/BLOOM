/** Buyer search over live assets. Every asset, listing and amount here is synthetic.
 * The marketplace is the real MarketService and SellListingService. Nothing is signed or sent. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import {
  ListingService, MarketService, SellListingService, type EvidenceTools, type ListingRecord, type MarketProjectInputs, type SellListing,
  type SellListingSnapshot,
} from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import { createVenueRegistry, discover, FixtureReplaySource, projectEvents, type FixtureEvent, type PrivacyVisibility } from "@bark/projection";
import {
  LIVE_MARKET_SORTS, LIVE_RISK_LEVELS, MAX_LIVE_ASSET_LIMIT, MAX_LIVE_UNITS, SearchIndex, type LiveAssetAudience, type LiveAssetObservation,
  type LiveLiquidityObservation, type LiveMarketHit, type LiveMarketOptions, type LiveMarketRequest, type LiveMarketResponse,
  type LiveRiskObservation, type LiveTradingObservation,
} from "../src/index.js";

const NOW = 1_800_000_000;
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Distinct synthetic mints. A smaller number sorts first. */
function mint(n: number): string {
  const value = 65_536 + n;
  return "1".repeat(29) + DIGITS[Math.floor(value / 3364)]! + DIGITS[Math.floor(value / 58) % 58]! + DIGITS[value % 58]!;
}
const id = (n: number): string => "solana-devnet:" + mint(n);
const SOL = mint(60_000), USD = mint(60_001), SELLER = mint(60_002);
const iso = (at: number): string => new Date(at * 1000).toISOString();

const market = (value: "open" | "paused" | "closed" = "open", age = 5, venue = "pumpswap"): LiveTradingObservation =>
  ({ state: "observed", value, venue, observedAt: iso(NOW - age) });
const heldBy = (role?: "curve" | "pool") => (quoteUnits: bigint, age = 5, quoteMint = SOL, venue = "pumpswap"): LiveLiquidityObservation =>
  ({ state: "observed", venue, quoteMint, quoteUnits, observedAt: iso(NOW - age), role });
const pool = heldBy("pool"), curve = heldBy("curve");
const scored = (level: "low" | "medium" | "high" | "critical" | "unknown", age = 5, observed = 6, transfersChecked = true): LiveRiskObservation =>
  ({ state: "observed", level, coverage: { observed, total: 6 }, transfersChecked, observedAt: iso(NOW - age) });
/** A tradable asset with known liquidity and risk, unless a field says otherwise. */
const asset = (n: number, fields: Partial<LiveAssetObservation> = {}): LiveAssetObservation => ({
  synthetic: true, source: "rpc", chain: "solana-devnet", commitment: "finalized", slot: 100, observedAt: iso(NOW - 5),
  mint: mint(n), name: "Cedar Coin", symbol: "CED" + n, origin: "external", ownerId: null, visibility: "public", state: "visible",
  trading: market(), liquidity: pool(1_000n), risk: scored("low"), ...fields,
});

const everyone: LiveAssetAudience = { viewerId: null, canView: () => true };
const options: LiveMarketOptions = { now: NOW, freshnessLimitSeconds: 60 };
function indexOf(...batch: LiveAssetObservation[]): SearchIndex {
  const index = new SearchIndex();
  assert.deepEqual(index.observeLiveAssets(batch).refused, []);
  return index;
}
type Page = Extract<LiveMarketResponse, { state: "page" }>;
function pageOf(response: LiveMarketResponse): Page {
  assert.equal(response.state, "page");
  return response as Page;
}
const ask = (index: SearchIndex, request: LiveMarketRequest = {}, extra: Partial<LiveMarketOptions> = {}, audience = everyone) =>
  index.searchLiveMarket(request, audience, { ...options, ...extra });
const find = (...args: Parameters<typeof ask>): Page => pageOf(ask(...args));
const ids = (page: Page): string[] => page.items.map(item => item.id);
const only = (...args: Parameters<typeof ask>): LiveMarketHit => {
  const page = find(...args);
  assert.equal(page.items.length, 1);
  return page.items[0]!;
};

const tools = {
  evidence: (kind: string, method: string, input: { state: string; value?: unknown }, context: object = {}) => ({
    source: null, observedAt: null, coverage: { examined: null, total: null }, confidence: null, ...context, modelCard: null, kind, method,
    state: input.state, value: input.state === "observed" ? input.value : null,
  }),
  createEvidenceBundle: () => { throw new Error("not used"); },
} as unknown as EvidenceTools;

/** A real marketplace that lists the numbered assets, with a last read that the test can change. */
function marketplace(listed: readonly number[]) {
  const at = iso(NOW - 100);
  const events = listed.map((n, i): FixtureEvent => ({
    synthetic: true, id: "synthetic-event-" + n + ":0", signature: "synthetic-event-" + n, index: 0, slot: i + 1, blockTime: NOW - 100,
    kind: "launch", source: "bark", projectId: "project-" + n, mint: mint(n), chain: "solana-devnet", programId: "synthetic-program",
    commitment: "confirmed", observedAt: at, payload: { type: "stage", stage: "published" },
  }));
  const service = new MarketService({
    projection: projectEvents(new FixtureReplaySource(events),
      createVenueRegistry([{ programId: "synthetic-program", name: "fixture", role: "curve", accounts: {} }])),
    discover, commitment: "confirmed", tools, listings: new ListingService(new InMemoryRepository<ListingRecord>(() => at)),
    inputs: new Map(listed.map((n): [string, MarketProjectInputs] => ["project-" + n,
      { origin: { status: "observed", value: "bark-launched", evidence: { id: "synthetic-origin", source: "synthetic-registry", observedAt: at } } }])),
  });
  for (const n of listed) service.review("project-" + n, "synthetic-reviewer", at);
  const host = { searches: [] as string[], snapshot: null as SellListingSnapshot | null };
  const sales = new SellListingService({
    network: "devnet", snapshot: () => host.snapshot, quoteMints: [SOL, USD], clock: () => NOW, freshnessLimitSeconds: 60,
    market: { search: (query, sort, limit) => { host.searches.push(query); return service.search(query, sort, limit); } },
  });
  const show = (listings: readonly SellListing[], age = 5): void => {
    host.snapshot = { network: "devnet", slot: 500, observedAt: NOW - age, listings };
  };
  show([]);
  return { host, sales, show };
}
const listing = (n: number, name: string, priceUnits: bigint, fields: Partial<SellListing> = {}): SellListing => ({
  id: name, seller: SELLER, projectId: "project-" + n, tokenMint: mint(n), quoteMint: SOL,
  terms: { kind: "fixed-price", quantityUnits: 10n, priceUnits }, soldUnits: 0n, removed: false, expiresAt: NOW + 3_600, barkFeeBps: 0, ...fields,
});

test("a buyer filters, sorts, pages and opens the current listing or the asset", () => {
  const { sales, show } = marketplace([1, 2, 3]);
  show([listing(1, "dear", 900n), listing(1, "cheap", 700n), listing(1, "dollars", 5n, { quoteMint: USD }),
    listing(2, "gone", 100n, { soldUnits: 10n }), listing(3, "ended", 100n, { expiresAt: NOW })]);
  const index = indexOf(
    asset(1, { liquidity: pool(9_007_199_254_740_993n) }), asset(2, { liquidity: pool(9_007_199_254_740_992n), risk: scored("medium") }),
    asset(3, { liquidity: pool(5_000n) }), asset(4, { liquidity: pool(6_000n) }),
    asset(5, { trading: market("paused") }), asset(6, { liquidity: pool(4_999n) }), asset(7, { risk: scored("high") }),
  );
  const request: LiveMarketRequest = { query: "cedar", tradableOnly: true, quoteMint: SOL, minimumLiquidityUnits: 5_000n, maximumRisk: "medium",
    sort: "liquidity", limit: 3 };
  const first = find(index, request, { listings: sales });
  assert.deepEqual([ids(first), first.total, first.unknownExcluded], [[id(1), id(2), id(4)], 4, 0]);
  const second = find(index, { ...request, cursor: first.nextCursor! }, { listings: sales });
  assert.deepEqual([ids(second), second.total, second.nextCursor], [[id(3)], 4, null]);

  const [listed, sold, outside] = first.items as [LiveMarketHit, LiveMarketHit, LiveMarketHit];
  assert.deepEqual([listed.open, listed.sale.state, listed.sale.available], [{ kind: "listing", id: "cheap" }, "available", 3]);
  assert.deepEqual(listed.sale.offers.map(offer => [offer.id, offer.price.totalUnits, offer.price.barkFeeBps]), [["cheap", 700n, 0], ["dear", 900n, 0], ["dollars", 5n, 0]]);
  const opened = sales.listing(listed.open.id);
  assert.ok(opened.state === "available" && opened.tokenMint === listed.mint);
  // A sold, ended or absent listing never opens. The asset does.
  for (const hit of [sold, outside, second.items[0]!]) {
    assert.deepEqual([hit.open, hit.sale], [{ kind: "asset", id: hit.id }, { state: "none", available: 0, offers: [] }]);
    assert.deepEqual(index.searchLiveAssets(hit.mint, everyone, options).items.map(item => item.id), [hit.open.id]);
  }
  // A buyer who counts in another payment asset gets the offer in that one.
  assert.deepEqual(only(index, { query: mint(1), quoteMint: USD }, { listings: sales }).open, { kind: "listing", id: "dollars" });
  assert.deepEqual([listed.availability, listed.liquidity.lastObserved, listed.risk.lastObserved?.level, listed.match],
    [{ state: "tradable", reason: null }, { venue: "pumpswap", quoteMint: SOL, quoteUnits: 9_007_199_254_740_993n }, "low", "words"]);
});

test("an asset whose tradability or liquidity is unknown is not listed as tradable", () => {
  const cases: [string, Partial<LiveAssetObservation>, string | null][] = [
    ["no trading read", { trading: { state: "unknown" } }, "trading-unknown"],
    ["failed trading read", { trading: { state: "unavailable" } }, "trading-unknown"],
    ["stale trading read", { trading: market("open", 61) }, "trading-unknown"],
    ["trading read from the future", { trading: market("open", -1) }, "trading-unknown"],
    ["stale pause", { trading: market("paused", 61) }, "trading-unknown"],
    ["absent liquidity", { liquidity: undefined }, "liquidity-unknown"],
    ["no liquidity read", { liquidity: { state: "unknown" } }, "liquidity-unknown"],
    ["failed liquidity read", { liquidity: { state: "unavailable" } }, "liquidity-unknown"],
    ["stale liquidity read", { liquidity: pool(10n ** 18n, 61) }, "liquidity-unknown"],
    ["liquidity of another market", { liquidity: pool(10n ** 18n, 5, SOL, "raydium") }, "liquidity-unknown"],
    ["nothing held by a market of unknown kind", { liquidity: heldBy()(0n) }, "liquidity-unknown"],
  ];
  for (const [name, fields, reason] of cases) {
    const index = indexOf(asset(1, fields), asset(2));
    const page = find(index, { tradableOnly: true });
    assert.deepEqual([ids(page), page.total, page.unknownExcluded], [[id(2)], 1, 1], name);
    // Without the filter the asset is shown, and says that it is unknown.
    assert.deepEqual(only(index, { query: mint(1) }).availability, { state: "unknown", reason }, name);
  }
  const closed: [Partial<LiveAssetObservation>, string][] = [[{ trading: market("paused") }, "paused"], [{ trading: market("closed") }, "closed"],
    [{ trading: market("closed"), liquidity: { state: "unknown" } }, "closed"], [{ liquidity: pool(0n) }, "no-liquidity"]];
  for (const [fields, reason] of closed) {
    const index = indexOf(asset(1, fields));
    const page = find(index, { tradableOnly: true });
    // These are known to fail, so they are not counted as unknown ones.
    assert.deepEqual([page.total, page.unknownExcluded], [0, 0], reason);
    assert.deepEqual(only(index).availability, { state: "not-tradable", reason });
  }
  // Without a freshness limit nothing is known to be fresh.
  assert.equal(find(indexOf(asset(1)), { tradableOnly: true }, { freshnessLimitSeconds: null }).total, 0);
});

test("an open curve with nothing raised is tradable and an empty pool is not", () => {
  const onCurve = (value: "open" | "paused" | "closed" = "open", age = 5) => market(value, age, "pumpfun");
  const nothingRaised = (age = 5, venue = "pumpfun") => curve(0n, age, SOL, venue);
  const index = indexOf(asset(1, { trading: onCurve(), liquidity: nothingRaised() }), asset(2, { liquidity: pool(0n) }));
  const page = find(index, { tradableOnly: true });
  assert.deepEqual([ids(page), page.total, page.unknownExcluded], [[id(1)], 1, 0]);
  const [fresh, empty] = find(index).items as [LiveMarketHit, LiveMarketHit];
  assert.deepEqual([fresh.availability, empty.availability], [{ state: "tradable", reason: null }, { state: "not-tradable", reason: "no-liquidity" }]);
  // The amount stays zero, so a buyer who asks for a minimum does not get it.
  assert.deepEqual(fresh.liquidity.lastObserved, { venue: "pumpfun", quoteMint: SOL, quoteUnits: 0n });
  assert.deepEqual(ids(find(index, { tradableOnly: true, quoteMint: SOL, minimumLiquidityUnits: 1n })), []);
  // Every other rule holds for a curve too.
  const others: [Partial<LiveAssetObservation>, string][] = [[{ trading: onCurve("paused") }, "paused"], [{ trading: onCurve("closed") }, "closed"],
    [{ trading: onCurve("open", 61) }, "trading-unknown"], [{ liquidity: nothingRaised(61) }, "liquidity-unknown"],
    [{ liquidity: nothingRaised(5, "launchlab") }, "liquidity-unknown"]];
  for (const [fields, reason] of others) {
    const other = indexOf(asset(1, { trading: onCurve(), liquidity: nothingRaised(), ...fields }));
    assert.deepEqual([find(other, { tradableOnly: true }).total, only(other).availability.reason], [0, reason]);
  }
});

test("the liquidity minimum is exact and needs a known amount in that asset", () => {
  const above = 9_007_199_254_740_993n; // One more than a double can hold apart.
  const index = indexOf(asset(1, { liquidity: pool(above) }), asset(2, { liquidity: pool(above - 1n) }), asset(3, { liquidity: pool(MAX_LIVE_UNITS) }),
    asset(4, { liquidity: pool(MAX_LIVE_UNITS, 5, USD) }), asset(5, { liquidity: pool(MAX_LIVE_UNITS, 61) }), asset(6, { liquidity: undefined }),
    asset(7, { liquidity: { state: "unavailable" } }), asset(8, { liquidity: pool(0n) }), asset(9, { liquidity: pool(above, 60) }));
  const least = (minimumLiquidityUnits: bigint, quoteMint = SOL) => {
    const page = find(index, { quoteMint, minimumLiquidityUnits });
    return [ids(page), page.unknownExcluded];
  };
  assert.deepEqual(least(above), [[id(1), id(3), id(9)], 4]);
  assert.deepEqual(least(above - 1n), [[id(1), id(2), id(3), id(9)], 4]);
  assert.deepEqual(least(MAX_LIVE_UNITS), [[id(3)], 4]);
  assert.deepEqual(least(1n, USD), [[id(4)], 8]);
  // A minimum of zero still needs a known amount.
  assert.deepEqual(least(0n), [[id(1), id(2), id(3), id(8), id(9)], 4]);
});

test("a risk filter passes only a fresh level with evidence for every check", () => {
  const index = indexOf(asset(1, { risk: scored("low") }), asset(2, { risk: scored("medium") }), asset(3, { risk: scored("high") }),
    asset(4, { risk: scored("critical") }), asset(5, { risk: undefined }), asset(6, { risk: { state: "unavailable" } }), asset(7, { risk: scored("low", 61) }),
    asset(8, { risk: scored("low", 5, 5) }), asset(9, { risk: scored("low", 5, 6, false) }), asset(10, { risk: scored("low", 5, 0) }),
    asset(11, { risk: scored("unknown") }), asset(12, { risk: scored("low", -1) }));
  LIVE_RISK_LEVELS.forEach((maximumRisk, i) => {
    const page = find(index, { maximumRisk });
    assert.deepEqual([ids(page), page.unknownExcluded], [[id(1), id(2), id(3), id(4)].slice(0, i + 1), 8], maximumRisk);
  });
  const shown = find(index).items.map(({ risk }) => [risk.state, risk.lastObserved?.level ?? null]);
  assert.deepEqual(shown, [["known", "low"], ["known", "medium"], ["known", "high"], ["known", "critical"], ["unknown", null], ["unavailable", null],
    ["unknown", "low"], ["partial", "low"], ["partial", "low"], ["unknown", null], ["unknown", null], ["unknown", "low"]]);
});

test("each sort puts unknown values last and ties in relevance order", () => {
  const index = indexOf(asset(1, { liquidity: undefined, risk: scored("high") }), asset(2, { liquidity: pool(5n), risk: undefined }),
    asset(3, { liquidity: pool(10n ** 19n), risk: scored("low", 61) }), asset(4, { liquidity: pool(10n ** 19n, 5, USD), risk: scored("medium") }),
    asset(5, { liquidity: pool(5n), risk: scored("low") }), asset(6, { liquidity: pool(10n ** 19n + 1n), risk: scored("critical") }),
    asset(7, { liquidity: pool(0n), risk: scored("low"), origin: "bark-launched" }));
  assert.deepEqual(ids(find(index, { sort: "liquidity", quoteMint: SOL })), [6, 3, 2, 5, 7, 1, 4].map(id));
  assert.deepEqual(ids(find(index, { sort: "risk" })), [7, 5, 4, 1, 6, 2, 3].map(id));
  assert.deepEqual(ids(find(index)), [7, 1, 2, 3, 4, 5, 6].map(id));
  assert.deepEqual(ids(find(index, { query: "ced5" })), [id(5)]);
  assert.deepEqual([...LIVE_MARKET_SORTS], ["relevance", "liquidity", "risk"]);
});

test("a cursor goes on while the shown assets come first, else it resets", () => {
  const start = () => {
    const index = indexOf(...[1, 2, 3, 4, 5].map(n => asset(n, { liquidity: pool(BigInt(100 - n * 10)) })));
    const request: LiveMarketRequest = { tradableOnly: true, quoteMint: SOL, sort: "liquidity", limit: 2 };
    const first = find(index, request);
    assert.deepEqual([ids(first), first.total], [[id(1), id(2)], 5]);
    const move = (n: number, fields: Partial<LiveAssetObservation>) => index.observeLiveAssets([asset(n, { slot: 101, ...fields })]);
    return { index, move, next: (extra: Partial<LiveMarketOptions> = {}) => ask(index, { ...request, cursor: first.nextCursor! }, extra) };
  };
  const goesOn: [string, (move: ReturnType<typeof start>["move"]) => unknown, number[]][] = [
    ["nothing changed", () => 0, [3, 4]],
    ["shown assets swap places", move => move(2, { liquidity: pool(99n) }), [3, 4]],
    ["a later asset moves", move => move(5, { liquidity: pool(75n) }), [5, 3]],
    ["a new asset comes later", move => move(6, { liquidity: pool(65n) }), [3, 6]],
    ["a later asset leaves", move => move(3, { state: "removed" }), [4, 5]],
  ];
  for (const [name, change, expected] of goesOn) {
    const { move, next } = start();
    change(move);
    assert.deepEqual(ids(pageOf(next())), expected.map(id), name);
  }
  const resets: [string, (move: ReturnType<typeof start>["move"]) => unknown][] = [
    ["a new asset comes first", move => move(6, { liquidity: pool(1_000n) })], ["a shown asset leaves", move => move(1, { state: "hidden" })],
    ["a shown asset drops", move => move(1, { liquidity: pool(1n) })], ["a shown asset pauses", move => move(2, { trading: market("paused") })],
    ["a shown amount is now unknown", move => move(2, { liquidity: { state: "unavailable" } })],
    ["all is gone", move => [1, 2, 3, 4, 5].forEach(n => move(n, { state: "removed" }))],
  ];
  for (const [name, change] of resets) {
    const { move, next } = start();
    change(move);
    // No items, count or cursor. A caller cannot take it for a page.
    assert.deepEqual(next(), { state: "reset", reason: "results-changed" }, name);
  }
  // Time alone can end a page too: the shown assets are now too old to be known.
  assert.equal(start().next({ now: NOW + 56 }).state, "reset");
  assert.equal(start().next({ now: NOW + 55 }).state, "page");
});

test("under random changes the pages repeat nothing and skip nothing", () => {
  let state = 7;
  const random = (below: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % below;
  };
  let resets = 0, finished = 0;
  for (let round = 0; round < 250; round++) {
    const index = indexOf(...Array.from({ length: 10 }, (_, n) => asset(n, { liquidity: pool(BigInt(random(30))) })));
    const request: LiveMarketRequest = { tradableOnly: true, quoteMint: SOL, minimumLiquidityUnits: 3n, sort: (["liquidity", "risk", "relevance"] as const)[random(3)]! };
    const shown: string[] = [];
    let cursor: string | null = null, slot = 100, changes = 0;
    for (;;) {
      const response = ask(index, { ...request, limit: 1 + random(4), ...(cursor === null ? {} : { cursor }) });
      if (response.state === "reset") { resets++; break; }
      const all = find(index, { ...request, limit: MAX_LIVE_ASSET_LIMIT });
      assert.equal(response.total, all.total);
      shown.push(...ids(response));
      assert.equal(new Set(shown).size, shown.length, "an asset was shown twice");
      cursor = response.nextCursor;
      if (cursor === null) {
        assert.deepEqual([...shown].sort(), ids(all).sort(), "a result was skipped or is no longer one");
        if (changes > 0) finished++;
        break;
      }
      if (random(2) === 0) {
        changes++;
        index.observeLiveAssets([asset(random(13), { slot: ++slot, liquidity: pool(BigInt(random(30))), risk: scored(LIVE_RISK_LEVELS[random(4)]!),
          state: random(6) === 0 ? "removed" : "visible", trading: market(random(6) === 0 ? "paused" : "open") })]);
      }
    }
  }
  assert.ok(resets > 20 && finished > 20, "both outcomes were exercised: " + resets + ", " + finished);
});

test("a cursor belongs to one viewer, query, filter set and sort", () => {
  const index = indexOf(...[1, 2, 3].map(n => asset(n)));
  const request: LiveMarketRequest = { query: "cedar", quoteMint: SOL, minimumLiquidityUnits: 1n, maximumRisk: "high", sort: "risk", limit: 1 };
  const cursor = find(index, request).nextCursor!;
  assert.deepEqual(ids(find(index, { ...request, limit: 2, cursor })), [id(2), id(3)], "the page size may change");
  assert.ok(!cursor.includes("cedar") && !cursor.includes(mint(1)));
  const others: LiveMarketRequest[] = [{ ...request, query: "coin" }, { ...request, query: undefined }, { ...request, tradableOnly: true }, { ...request, quoteMint: USD },
    { ...request, minimumLiquidityUnits: 2n }, { ...request, minimumLiquidityUnits: undefined }, { ...request, maximumRisk: "low" },
    { ...request, maximumRisk: undefined }, { ...request, sort: "liquidity" }];
  for (const other of others) assert.throws(() => ask(index, { ...other, cursor }), RangeError);
  assert.throws(() => ask(index, { ...request, cursor }, {}, { viewerId: "viewer", canView: () => true }), RangeError);
  const [tag, , scope, prefix] = cursor.split(".");
  for (const bad of ["", "x", cursor + "0", cursor + "\n", [tag, "0", scope, prefix].join("."), [tag, "-1", scope, prefix].join("."), [tag, "1e3", scope, prefix].join("."), 7, null])
    assert.throws(() => ask(index, { ...request, cursor: bad as string }), RangeError);
  // A made-up position is never read as a page.
  for (const place of ["2", "99999"]) assert.equal(ask(index, { ...request, cursor: [tag, place, scope, prefix].join(".") }).state, "reset");
});

test("an asset the viewer may not see changes no result, count, flag or cursor", () => {
  const visible = [asset(2, { symbol: "CED" }), asset(4), asset(6)];
  const twin = { symbol: "CED", liquidity: pool(MAX_LIVE_UNITS) };
  const request: LiveMarketRequest = { tradableOnly: true, quoteMint: SOL, minimumLiquidityUnits: 1n, maximumRisk: "low", sort: "liquidity", limit: 2 };
  const expected = find(indexOf(...visible), request);
  assert.deepEqual([ids(expected), expected.total, expected.items[0]!.sharedSymbol], [[id(2), id(4)], 3, false]);
  const guarded: LiveAssetAudience = { viewerId: null, canView: item => { if (item.mint === mint(1)) throw new Error("synthetic"); return item.mint !== mint(3); } };
  assert.deepEqual(ask(indexOf(...visible, asset(1, twin), asset(3, { ...twin, liquidity: undefined })), request, {}, guarded), expected);
  for (const fields of [{ state: "hidden" }, { state: "unknown" }, { visibility: "private" }, { visibility: "unknown" }, { visibility: "followers" }] as const)
    assert.deepEqual(ask(indexOf(...visible, asset(1, { ...twin, ...fields })), request), expected, JSON.stringify(fields));

  const denied: unknown[] = [null, undefined, { viewerId: null }, { viewerId: null, canView: () => 1 }, { viewerId: "not an id", canView: () => true }];
  for (const audience of denied) for (const query of [undefined, "cedar", mint(2)]) {
    const page = pageOf(indexOf(...visible).searchLiveMarket(query === undefined ? {} : { query }, audience as LiveAssetAudience, options));
    assert.deepEqual([page.total, page.unknownExcluded, page.items, page.nextCursor], [0, 0, [], null]);
  }
});

test("a deleted owner's asset leaves the buyer search at once", () => {
  const states: Record<string, "active" | "tombstoned"> = { alice: "active", bob: "active" };
  const privacy: PrivacyVisibility = { synthetic: true, state: subject => states[subject] ?? "unknown" };
  const index = new SearchIndex();
  index.bindPrivacy(privacy);
  index.observeLiveAssets([asset(1, { ownerId: "alice" }), asset(2, { ownerId: "bob" }), asset(3)]);
  assert.deepEqual(ids(find(index)), [id(1), id(2)]);
  assert.ok(find(index).items.every(item => !("ownerId" in item) && !("visibility" in item)));
  const cursor = find(index, { limit: 1 }).nextCursor!;
  states.alice = "tombstoned";
  assert.deepEqual(ids(find(index)), [id(2)]);
  assert.equal(ask(index, { limit: 1, cursor }).state, "reset");
  index.removeOwner("alice");
  assert.deepEqual(ids(find(index)), [id(2)]);
});

test("outside the test profile buyers see only known external assets", async () => {
  const script = `
    const { SearchIndex } = await import(process.argv[1]);
    const index = new SearchIndex();
    index.observeLiveAssets(JSON.parse(process.argv[2]));
    const page = index.searchLiveMarket({}, { viewerId: "viewer", canView: () => true }, { now: ${NOW}, freshnessLimitSeconds: 60 });
    console.log(JSON.stringify([page.total, page.unknownExcluded, page.items.map(item => item.id)]));
  `;
  const rows = [asset(1), asset(2, { origin: "unknown" }), asset(3, { origin: "bark-launched" }), asset(4, { visibility: "followers" })]
    .map(({ liquidity: _liquidity, ...row }) => row);
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script,
    new URL("../src/index.js", import.meta.url).href, JSON.stringify(rows)], { encoding: "utf8", env: {} });
  assert.deepEqual(JSON.parse(stdout), [1, 0, [id(1)]]);
  assert.equal(find(indexOf(...rows)).total, 3);
});

test("an unread, failed or stale marketplace leaves the sale unknown and opens the asset", () => {
  const index = indexOf(...[1, 2, 3].map(n => asset(n)));
  const unknown = { state: "unknown", available: null, offers: [] };
  const check = (listings: LiveMarketOptions["listings"] | undefined, name: string) => {
    for (const hit of find(index, {}, listings === undefined ? {} : { listings }).items) assert.deepEqual([hit.sale, hit.open], [unknown, { kind: "asset", id: hit.id }], name);
  };
  check(undefined, "no marketplace");
  check(marketplace([]).sales, "nothing read yet");
  const { host, sales, show } = marketplace([1, 2, 3]);
  show([1, 2, 3].map(n => listing(n, "listing-" + n, 5n)));
  assert.deepEqual(find(index, {}, { listings: sales }).items.map(hit => hit.open.id), ["listing-1", "listing-2", "listing-3"]);
  show([1, 2, 3].map(n => listing(n, "listing-" + n, 5n)), 61);
  check(sales, "stale");
  host.snapshot = null;
  check(sales, "failed");
  let calls = 0;
  check({ search: () => { calls++; throw new Error("synthetic"); } }, "throws");
  assert.equal(calls, 1, "an outage costs one call, not one per result");
});

test("one page reads a small marketplace once and asks a large one per asset", () => {
  const index = indexOf(...[1, 2, 900].map(n => asset(n)));
  const small = marketplace([1, 2]);
  small.show([listing(2, "small", 5n)]);
  assert.deepEqual(find(index, {}, { listings: small.sales }).items.map(hit => hit.open.kind), ["asset", "listing", "asset"]);
  assert.deepEqual(small.host.searches, [""]);
  // One answer holds the newest 200 results. Asset 1 is not among them.
  const large = marketplace(Array.from({ length: 203 }, (_, n) => n));
  large.show([listing(1, "large", 5n)]);
  assert.deepEqual(find(index, {}, { listings: large.sales }).items.map(hit => [hit.open.kind, hit.sale.state]),
    [["listing", "available"], ["asset", "none"], ["asset", "none"]]);
  assert.deepEqual(large.host.searches, ["", mint(1), mint(2), mint(900)]);
  // An empty page and a refused request ask nothing.
  large.host.searches.length = 0;
  assert.equal(find(index, { query: "maple" }, { listings: large.sales }).total, 0);
  assert.throws(() => ask(index, { limit: 0 }, { listings: large.sales }), RangeError);
  assert.deepEqual(large.host.searches, []);
});

test("an older reading does not reopen a market, and a failed one ends it", () => {
  const index = indexOf(asset(1, { slot: 100, trading: market("paused", 10), liquidity: pool(7n, 10), risk: scored("critical", 10) }));
  const now = () => {
    const { availability, liquidity, risk, slot } = only(index);
    return [slot, availability.reason, liquidity.lastObserved?.quoteUnits ?? null, risk.lastObserved?.level ?? null];
  };
  // The slot is newer. Its facts come from an older cache.
  index.observeLiveAssets([asset(1, { slot: 101, trading: market("open", 11), liquidity: pool(9_999n, 11), risk: scored("low", 11) })]);
  assert.deepEqual(now(), [101, "paused", 7n, "critical"]);
  // An older slot changes nothing at all, even with newer facts.
  assert.equal(index.observeLiveAssets([asset(1, { slot: 99, trading: market("open", 1) })]).superseded, 1);
  assert.deepEqual(now(), [101, "paused", 7n, "critical"]);
  index.observeLiveAssets([asset(1, { slot: 102, trading: market("open", 9), liquidity: pool(8n, 9), risk: scored("low", 9) })]);
  assert.deepEqual(now(), [102, null, 8n, "low"]);
  index.observeLiveAssets([asset(1, { slot: 103, liquidity: { state: "unavailable" }, risk: { state: "unavailable" } })]);
  assert.deepEqual(now(), [103, "liquidity-unknown", null, null]);
});

test("a fact dated in the future never blocks the correct readings after it", () => {
  const ahead = { trading: market("open", -3_600), liquidity: pool(9_999n, -3_600), risk: scored("low", -3_600) };
  // Only the facts have a wrong clock, or the whole row has.
  for (const observedAt of [iso(NOW - 5), iso(NOW + 3_600)]) {
    const index = indexOf(asset(1, { observedAt, ...ahead }));
    assert.equal(only(index).availability.reason, "trading-unknown");
    index.observeLiveAssets([asset(1, { slot: 101, observedAt: iso(NOW - 4), trading: market("paused", 4), liquidity: pool(7n, 4), risk: scored("critical", 4) })]);
    const { availability, liquidity, risk } = only(index);
    assert.deepEqual([availability, liquidity.state, liquidity.lastObserved?.quoteUnits, risk.state, risk.lastObserved?.level],
      [{ state: "not-tradable", reason: "paused" }, "known", 7n, "known", "critical"]);
    assert.equal(index.searchLiveAssets(mint(1), everyone, options).items[0]!.trading.state, "paused");
    // When the future time arrives, the market does not look open.
    const then = { now: NOW + 3_600 };
    assert.equal(find(index, { tradableOnly: true }, then).total, 0);
    assert.deepEqual([only(index, {}, then).trading.state, only(index, {}, then).trading.lastObserved], ["unknown", "paused"]);
    // A correct reading still outlasts an older cached one, also in a row read in the same second.
    index.observeLiveAssets([asset(1, { slot: 102, observedAt: iso(NOW - 4), trading: market("open", 9), liquidity: pool(8n, 9), risk: scored("low", 9) })]);
    assert.deepEqual([only(index).availability.reason, only(index).liquidity.lastObserved?.quoteUnits, only(index).risk.lastObserved?.level], ["paused", 7n, "critical"]);
  }
});

test("a malformed liquidity or risk fact refuses the row and withdraws the asset", () => {
  const bad: Record<string, unknown>[] = [
    { liquidity: null }, { liquidity: { state: "safe" } }, { liquidity: pool(-1n) }, { liquidity: pool(MAX_LIVE_UNITS + 1n) }, { liquidity: { ...pool(1n), quoteUnits: 1 } },
    { liquidity: { ...pool(1n), quoteUnits: "1" } }, { liquidity: pool(1n, 5, mint(1)) }, { liquidity: pool(1n, 5, "SOL") }, { liquidity: pool(1n, 5, SOL, "a b") },
    { liquidity: { ...pool(1n), observedAt: "now" } }, { liquidity: { ...pool(1n), role: "amm" } }, { liquidity: { ...pool(1n), role: null } }, { risk: null }, { risk: { state: "ok" } }, { risk: { ...scored("low"), level: "none" } },
    { risk: { ...scored("low"), coverage: { observed: 7, total: 6 } } }, { risk: { ...scored("low"), coverage: { observed: 0, total: 0 } } },
    { risk: { ...scored("low"), coverage: { observed: 1.5, total: 6 } } }, { risk: { ...scored("low"), coverage: undefined } },
    { risk: { ...scored("low"), transfersChecked: "yes" } }, { risk: { ...scored("low"), observedAt: null } },
  ];
  for (const [i, fields] of bad.entries()) {
    const index = indexOf(asset(1), asset(2));
    assert.deepEqual(index.observeLiveAssets([asset(1, { slot: 101, ...fields } as Partial<LiveAssetObservation>)]).refused, [{ index: 0, reason: "invalid" }], "row " + i);
    assert.deepEqual(ids(find(index)), [id(2)], "row " + i);
  }
});

test("a bad request is refused before any lookup and each field is read once", () => {
  const index = indexOf(asset(1));
  const silent: LiveAssetAudience = { viewerId: null, canView: () => assert.fail("no asset may be looked at") };
  const bad: unknown[] = [null, "cedar", { maxRisk: "low" }, { tradableOnly: 1 }, { tradableOnly: null }, { query: 7 }, { query: null }, { query: "$" }, { query: " ".repeat(5_000) },
    { query: "c".repeat(5_000) }, { sort: "price" }, { sort: "liquidity" }, { minimumLiquidityUnits: 1n }, { quoteMint: "SOL" }, { quoteMint: SOL, minimumLiquidityUnits: 1 },
    { quoteMint: SOL, minimumLiquidityUnits: -1n }, { quoteMint: SOL, minimumLiquidityUnits: MAX_LIVE_UNITS + 1n }, { maximumRisk: "safe" }, { maximumRisk: null },
    { limit: 0 }, { limit: MAX_LIVE_ASSET_LIMIT + 1 }, { limit: 1.5 }, { limit: "5" }];
  bad.forEach((request, i) => assert.throws(() => ask(index, request as LiveMarketRequest, {}, silent), RangeError, "request " + i));
  for (const extra of [{ now: -1 }, { now: NaN }, { freshnessLimitSeconds: -1 }]) assert.throws(() => ask(index, {}, extra, silent), RangeError);

  const reads: Record<string, number> = {};
  const once = (values: object) => Object.defineProperties({}, Object.fromEntries(Object.entries(values).map(([field, value]) =>
    [field, { enumerable: true, get: () => { reads[field] = (reads[field] ?? 0) + 1; return value as unknown; } }])));
  const request: LiveMarketRequest = { query: "cedar", tradableOnly: true, quoteMint: SOL, minimumLiquidityUnits: 1n, maximumRisk: "low", sort: "risk", limit: 1 };
  const page = pageOf(index.searchLiveMarket(once(request) as LiveMarketRequest, once(everyone) as LiveAssetAudience, once(options) as LiveMarketOptions));
  assert.deepEqual(ids(page), [id(1)]);
  assert.deepEqual(reads, Object.fromEntries([request, everyone, options].flatMap(Object.keys).map(field => [field, 1])));
});

test("a blank query browses, a mint or link finds one asset, and nothing loaded says so", () => {
  const index = indexOf(asset(1, { symbol: "CED" }), asset(2, { symbol: "CED", trading: market("closed") }), asset(3, { name: null, symbol: null }));
  for (const query of [undefined, "", " \n"]) {
    const page = find(index, query === undefined ? {} : { query });
    assert.deepEqual([page.query, page.total, page.loaded, page.items.map(item => item.match)], [null, 3, true, ["browse", "browse", "browse"]]);
  }
  for (const query of [mint(1), "https://pump.fun/coin/" + mint(1)]) assert.deepEqual([only(index, { query }).id, only(index, { query }).match], [id(1), "exact-mint"]);
  assert.deepEqual(find(index, { query: "https://pump.fun/board" }).query, { kind: "not-recognised", reason: "invalid-address", source: "pump.fun" });
  // A filter does not hide that another asset has the same symbol too.
  const hit = only(index, { query: "ced", tradableOnly: true });
  assert.deepEqual([hit.id, hit.sharedSymbol], [id(1), true]);
  assert.deepEqual(find(new SearchIndex()), { state: "page", query: null, loaded: false, total: 0, unknownExcluded: 0, items: [], nextCursor: null });
});
