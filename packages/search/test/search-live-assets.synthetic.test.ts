import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import { RpcEventSource, type PrivacyVisibility } from "@bark/projection";
import {
  DEFAULT_LIVE_ASSET_LIMIT, MAX_LIVE_ASSET_BATCH, MAX_LIVE_ASSET_LIMIT, MAX_LIVE_ASSETS, MAX_PASTE_LENGTH, MAX_QUERY_LENGTH,
  SearchIndex, isMintAddress, resolveAssetQuery, type LiveAsset, type LiveAssetAudience, type LiveAssetObservation, type LiveAssetResponse,
  type LiveAssetSearchOptions, type SearchDocument,
} from "../src/index.js";

const NOW = 1_800_000_000;
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Distinct synthetic mints with the same first 29 characters. */
function mint(n: number): string {
  const value = 65_536 + n;
  return "1".repeat(29) + DIGITS[Math.floor(value / 3364)]! + DIGITS[Math.floor(value / 58) % 58]! + DIGITS[value % 58]!;
}
const iso = (at: number): string => new Date(at * 1000).toISOString();
const asset = (n: number, fields: Partial<LiveAssetObservation> = {}): LiveAssetObservation => ({
  synthetic: true, source: "rpc", chain: "solana-devnet", commitment: "finalized", slot: 100, observedAt: iso(NOW - 5),
  mint: mint(n), name: "Cedar Coin", symbol: "CEDAR", origin: "external", ownerId: null, visibility: "public",
  state: "visible", trading: { state: "observed", value: "open", venue: "pumpswap", observedAt: iso(NOW - 5) }, ...fields,
});
const everyone: LiveAssetAudience = { viewerId: null, canView: () => true };
const options: LiveAssetSearchOptions = { now: NOW, freshnessLimitSeconds: 60 };
function indexOf(...batch: LiveAssetObservation[]): SearchIndex {
  const index = new SearchIndex();
  assert.deepEqual(index.observeLiveAssets(batch).refused, []);
  return index;
}
const find = (index: SearchIndex, query: string, extra: Partial<LiveAssetSearchOptions> = {}, audience = everyone) =>
  index.searchLiveAssets(query, audience, { ...options, ...extra });
const mints = (response: LiveAssetResponse): string[] => response.items.map(item => item.mint);

test("devnet RPC reads become assets found by name, symbol, mint or venue link", async () => {
  const account = { owner: "synthetic-token-program", executable: false, data: ["", "base64"] };
  const answers: Record<string, unknown> = { getSlot: 412, getSignaturesForAddress: [], getAccountInfo: { context: { slot: 411 }, value: account } };
  const source = new RpcEventSource({
    address: mint(1), accounts: [mint(1), mint(2)], minIntervalMs: 0, maxAttempts: 1,
    env: { BARK_RPC_URL: "https://api.devnet.solana.com" },
    fetchImpl: async (_url, init) => ({ ok: true, status: 200, text: async () =>
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: answers[(JSON.parse(init.body) as { method: string }).method] }) }),
  });
  await source.refresh();
  // The read's own metadata goes in unchanged. Only the label and trading facts are supplied here.
  const batch = source.read().flatMap(event => event.kind !== "account" || event.chain !== "solana-devnet" ? [] : [asset(0, {
    synthetic: event.synthetic, source: event.source, chain: event.chain, commitment: event.commitment, slot: event.slot,
    observedAt: event.observedAt, mint: event.address, name: event.address === mint(1) ? "Cedar Coin" : "Maple Coin",
    symbol: event.address === mint(1) ? "CEDAR" : "MAPLE", trading: { state: "unknown" },
  })]);
  const index = new SearchIndex();
  assert.deepEqual(index.observeLiveAssets(batch), { indexed: 2, withheld: 0, superseded: 0, refused: [] });
  const now = Math.floor(Date.parse(batch[0]!.observedAt) / 1000) + 3;
  for (const query of ["cedar coin", "CEDAR", "ced", mint(1), "  " + mint(1) + "\n", "https://pump.fun/coin/" + mint(1),
    "dexscreener.com/solana/" + mint(1)]) {
    const result = find(index, query, { now });
    assert.deepEqual(mints(result), [mint(1)], query);
    const hit = result.items[0]!;
    assert.deepEqual([hit.synthetic, hit.source, hit.chain, hit.slot, hit.age.ageSeconds, hit.age.freshness],
      [false, "rpc", "solana-devnet", 411, 3, "fresh"]);
    assert.equal(hit.trading.state, "unknown");
  }
  assert.deepEqual(mints(find(index, "coin", { now })), [mint(1), mint(2)]);
});

test("a pasted mint finds that asset only, not one that carries the mint in its name", () => {
  const index = indexOf(asset(1, { name: "Maple", symbol: "MAPLE" }), asset(2, { name: "Real " + mint(1), symbol: "MAPLE" }));
  const exact = find(index, mint(1));
  assert.deepEqual([mints(exact), exact.total, exact.items[0]!.match], [[mint(1)], 1, "exact-mint"]);
  assert.deepEqual(exact.query, { kind: "mint", mint: mint(1), source: "raw" });
  // With the real asset gone, the impostor does not replace it.
  index.observeLiveAssets([asset(1, { state: "removed" })]);
  assert.equal(find(index, mint(1)).total, 0);
  assert.deepEqual(mints(find(index, "maple")), [mint(2)]);
  // Address lookup is case-sensitive and never a prefix match.
  assert.equal(find(indexOf(asset(1)), mint(1).slice(0, 31)).total, 0);
  assert.equal(find(indexOf(asset(1)), mint(1).toLowerCase()).total, 0);
});

test("assets with one symbol stay apart by mint, homoglyph and chain", () => {
  const index = indexOf(
    asset(3, { name: "Cedar" }), asset(1), asset(2, { symbol: "\u0421EDAR", name: "Other" }),
    asset(1, { chain: "solana-localnet", symbol: null }), asset(4, { name: "Cedar Tree", symbol: "TREE" }),
  );
  const result = find(index, "CEDAR");
  assert.equal(result.total, 5);
  assert.deepEqual(result.items.map(({ id, match, sharedSymbol }) => [id, match, sharedSymbol]), [
    ["solana-devnet:" + mint(1), "exact-name", true],
    ["solana-devnet:" + mint(3), "exact-name", true],
    ["solana-devnet:" + mint(4), "words", false],
    ["solana-localnet:" + mint(1), "words", false],
    ["solana-devnet:" + mint(2), "prefix", true],
  ]);
  // The flag covers matches past the page, and a pasted mint finds one row per chain.
  assert.equal(find(index, "CEDAR", { limit: 1 }).items[0]!.sharedSymbol, true);
  assert.deepEqual(find(index, mint(1)).items.map(item => item.chain), ["solana-devnet", "solana-localnet"]);
  const emoji = find(indexOf(asset(1, { symbol: "\u{1F332}" }), asset(2, { symbol: "\u{1F332}" }), asset(3, { symbol: "\u{1F333}" })), "cedar");
  assert.deepEqual(emoji.items.map(item => item.sharedSymbol), [true, true, false]);
});

test("a poll with new times but the same text does not reorder results", () => {
  const index = indexOf(asset(1), asset(2), asset(3));
  index.observeLiveAssets([asset(3, { slot: 101, observedAt: iso(NOW) })]);
  const result = find(index, "cedar");
  assert.deepEqual(mints(result), [mint(1), mint(2), mint(3)]);
  assert.deepEqual(result.items.map(item => [item.slot, item.age.ageSeconds]), [[100, 5], [100, 5], [101, 0]]);
});

test("hidden, removed, private and unknown assets look absent", () => {
  const absent = find(indexOf(asset(9, { name: "Willow", symbol: "WIL" })), "cedar");
  const cases: Partial<LiveAssetObservation>[] = [{ state: "hidden" }, { state: "removed" }, { state: "unknown" },
    { visibility: "private" }, { visibility: "unknown" }];
  for (const fields of cases) {
    const index = indexOf(asset(1), asset(9, { name: "Willow", symbol: "WIL" }));
    assert.equal(find(index, "cedar").total, 1);
    assert.equal(index.observeLiveAssets([asset(1, fields)]).withheld, 1);
    assert.deepEqual(find(index, "cedar"), absent);
    assert.equal(find(index, mint(1)).total, 0);
  }
});

test("a withdrawn asset needs a newer slot to come back", () => {
  const index = indexOf(asset(1, { slot: 100 }));
  // The withdrawal itself counts, even when it is the older read.
  index.observeLiveAssets([asset(1, { slot: 90, state: "hidden" })]);
  assert.deepEqual(index.observeLiveAssets([asset(1, { slot: 99 }), asset(1, { slot: 100 })]),
    { indexed: 0, withheld: 0, superseded: 2, refused: [] });
  assert.equal(find(index, "cedar").total, 0);
  assert.equal(index.observeLiveAssets([asset(1, { slot: 101 })]).indexed, 1);
  assert.equal(find(index, "cedar").total, 1);
  // Also when the withdrawal arrives before any visible read.
  const late = indexOf(asset(2, { slot: 7, state: "removed" }));
  assert.equal(late.observeLiveAssets([asset(2, { slot: 6 })]).superseded, 1);
  assert.equal(find(late, mint(2)).total, 0);
});

test("the newest slot wins and a rename withdraws the old words", () => {
  const index = indexOf(asset(1, { slot: 100 }));
  assert.equal(index.observeLiveAssets([asset(1, { slot: 105, name: "Maple", symbol: "MAPLE" }), asset(1, { slot: 104 })]).superseded, 1);
  assert.equal(find(index, "cedar").total, 0);
  assert.deepEqual(find(index, "maple").items.map(item => [item.name.value, item.slot]), [["Maple", 105]]);
  // Each label is compared by itself.
  index.observeLiveAssets([asset(1, { slot: 106, name: "Birch", symbol: "MAPLE" })]);
  assert.equal(find(index, "birch").total, 1);
  index.observeLiveAssets([asset(1, { slot: 107, name: "Birch", symbol: "BIR" })]);
  assert.equal(find(index, "maple").total, 0);
});

test("viewer checks run before totals and flags, and deny on failure", () => {
  const index = indexOf(asset(1), asset(2), asset(3, { visibility: "followers" }));
  const seen: Readonly<LiveAsset>[] = [];
  const only = find(index, "cedar", {}, { viewerId: "viewer", canView: item => { seen.push(item); return item.mint === mint(1); } });
  assert.deepEqual([only.total, only.items[0]!.sharedSymbol], [1, false]);
  assert.deepEqual(seen.map(item => item.mint).sort(), [mint(1), mint(2), mint(3)]);
  assert.ok(seen.every(item => Object.isFrozen(item) && Object.isFrozen(item.trading) && Object.isFrozen(item.name)));
  // An anonymous viewer is never asked about a non-public asset.
  assert.deepEqual(mints(find(index, "cedar")), [mint(1), mint(2)]);
  const denied: unknown[] = [{ viewerId: null, canView: () => { throw new Error("synthetic"); } }, { viewerId: null, canView: () => 1 },
    { viewerId: null }, { viewerId: "not an id", canView: () => true }, null, undefined];
  for (const audience of denied) assert.equal(index.searchLiveAssets("cedar", audience as LiveAssetAudience, options).total, 0);
});

test("results are labelled fresh, stale or unknown at the exact limit", () => {
  const index = indexOf(asset(1, { observedAt: iso(NOW - 60), trading: { state: "observed", value: "open", venue: "pumpswap", observedAt: iso(NOW - 60) } }));
  const at = (extra: Partial<LiveAssetSearchOptions>) => {
    const { age, trading } = find(index, "cedar", extra).items[0]!;
    return [age.freshness, age.ageSeconds, trading.state, trading.lastObserved, trading.freshness];
  };
  assert.deepEqual(at({}), ["fresh", 60, "open", "open", "fresh"]);
  assert.deepEqual(at({ now: NOW + 1 }), ["stale", 61, "unknown", "open", "stale"]);
  assert.deepEqual(at({ freshnessLimitSeconds: null }), ["unknown", 60, "unknown", "open", "unknown"]);
  // A read from the future has no known age.
  assert.deepEqual(at({ now: NOW - 61 }), ["unknown", null, "unknown", "open", "unknown"]);
});

test("trading keeps open, paused, closed, unknown and unavailable apart", () => {
  const observed = (value: "open" | "paused" | "closed", age = 5) => ({ state: "observed", value, venue: "pumpswap", observedAt: iso(NOW - age) }) as const;
  const index = indexOf(asset(1, { trading: observed("open") }), asset(2, { trading: observed("paused") }), asset(3, { trading: observed("closed") }),
    asset(4, { trading: { state: "unknown" } }), asset(5, { trading: { state: "unavailable" } }), asset(6, { trading: observed("open", 61) }));
  const result = find(index, "cedar");
  assert.deepEqual(result.items.map(({ trading }) => [trading.state, trading.lastObserved, trading.venue]), [
    ["open", "open", "pumpswap"], ["paused", "paused", "pumpswap"], ["closed", "closed", "pumpswap"],
    ["unknown", null, null], ["unavailable", null, null], ["unknown", "open", "pumpswap"],
  ]);
  // The asset read is fresh here. Only the old trading fact is not.
  assert.equal(result.items[5]!.age.freshness, "fresh");
});

test("hostile labels are withheld and the mint still finds the asset", () => {
  const cases: [Partial<LiveAssetObservation>, "withheld" | "unknown"][] = [
    [{ name: "Cedar\u202Enioc" }, "withheld"], [{ name: "Cedar\nCoin" }, "withheld"], [{ name: "Cedar\u2028Coin" }, "withheld"],
    [{ name: "\u200B\u200D" }, "withheld"], [{ name: mint(2) }, "withheld"], [{ name: "Cedar\uD800" }, "withheld"], [{ name: "c".repeat(513) }, "withheld"],
    // 500 characters that fold to 9,000, over the text bound. No part is indexed.
    [{ name: "\uFDFA".repeat(500) }, "withheld"], [{ name: null }, "unknown"], [{ name: "\0\0\0" }, "unknown"], [{ name: "  " }, "unknown"],
  ];
  for (const [fields, state] of cases) {
    const index = indexOf(asset(1, { symbol: null, ...fields }), asset(2, { name: "Maple", symbol: "MAPLE" }));
    const [hit] = find(index, mint(1)).items;
    assert.deepEqual([hit!.name, hit!.symbol.state], [{ state, value: null }, "unknown"], JSON.stringify(fields).slice(0, 40));
    assert.equal(find(index, "cedar").total, 0);
    assert.equal(find(index, "maple").total, 1);
  }
  const padded = find(indexOf(asset(1, { name: "Cedar Coin\0\0\0\0", symbol: "CEDAR\0\0" })), "cedar coin").items[0]!;
  assert.deepEqual([padded.name.value, padded.symbol.value, padded.match], ["Cedar Coin", "CEDAR", "exact-name"]);
  assert.equal(find(indexOf(asset(1, { symbol: "S".repeat(65) })), "cedar").items[0]!.symbol.state, "withheld");
});

test("a bad row is refused by position and withdraws only its own asset", () => {
  const index = indexOf(asset(1), asset(2, { name: "Maple", symbol: "MAPLE" }));
  const bad = [null, asset(3, { mint: "not-a-mint" }), asset(3, { chain: "solana-mainnet" as "solana-devnet" }),
    asset(3, { commitment: "confirmed" }), asset(1, { slot: -1 }), asset(3, { observedAt: "yesterday" }),
    asset(3, { observedAt: iso(-1) }), asset(3, { synthetic: "no" as unknown as boolean }), asset(3, { source: "a b" }),
    asset(3, { ownerId: "" }), asset(3, { origin: "bark" as "external" }), asset(3, { name: 7 as unknown as string }),
    asset(3, { trading: { state: "observed", value: "safe" as "open", venue: "pumpswap", observedAt: iso(NOW) } }),
    { get mint(): string { throw new Error("synthetic"); } }] as LiveAssetObservation[];
  const intake = index.observeLiveAssets([...bad, asset(4, { name: "Pine", symbol: "PINE" })]);
  assert.deepEqual([intake.indexed, intake.withheld, intake.superseded], [1, 0, 0]);
  assert.deepEqual(intake.refused.map(row => row.index), bad.map((_, i) => i));
  assert.deepEqual(intake.refused.map(row => row.reason), bad.map((_, i) => i === 2 ? "chain" : i === 3 ? "commitment" : "invalid"));
  // Asset 1 was identifiable in a malformed row. Its old text is gone until a newer read.
  assert.equal(find(index, "cedar").total, 0);
  assert.equal(index.observeLiveAssets([asset(1)]).superseded, 1);
  assert.equal(index.observeLiveAssets([asset(1, { slot: 101 })]).indexed, 1);
  assert.equal(find(index, "maple").total, 1);
  assert.equal(find(index, "pine").total, 1);
  // An unconfirmed read of a known asset changes nothing.
  index.observeLiveAssets([asset(2, { slot: 500, commitment: "confirmed", name: "Oak" })]);
  assert.equal(find(index, "maple").items[0]!.slot, 100);
});

test("query, page and batch bounds hold", () => {
  const index = indexOf(...Array.from({ length: MAX_LIVE_ASSET_LIMIT + 5 }, (_, i) => asset(i)));
  const page = find(index, "cedar");
  assert.deepEqual([page.items.length, page.total], [DEFAULT_LIVE_ASSET_LIMIT, MAX_LIVE_ASSET_LIMIT + 5]);
  assert.equal(find(index, "cedar", { limit: MAX_LIVE_ASSET_LIMIT }).items.length, MAX_LIVE_ASSET_LIMIT);
  assert.equal(find(index, "c".repeat(MAX_QUERY_LENGTH)).total, 0);
  const link = "https://pump.fun/coin/" + mint(1) + "?x=";
  assert.equal(find(index, link + "y".repeat(MAX_PASTE_LENGTH - link.length)).total, 1);
  for (const query of ["", " ", "$", "c".repeat(MAX_QUERY_LENGTH + 1), link + "y".repeat(MAX_PASTE_LENGTH - link.length + 1), "\uD800", 7])
    assert.throws(() => find(index, query as string), RangeError);
  assert.throws(() => resolveAssetQuery("c".repeat(MAX_QUERY_LENGTH + 1)), RangeError);
  for (const extra of [{ limit: 0 }, { limit: MAX_LIVE_ASSET_LIMIT + 1 }, { limit: 1.5 }, { now: -1 }, { now: Number.NaN },
    { freshnessLimitSeconds: -1 }, { freshnessLimitSeconds: Infinity }]) assert.throws(() => find(index, "cedar", extra), RangeError);
  assert.throws(() => index.observeLiveAssets(Array.from({ length: MAX_LIVE_ASSET_BATCH + 1 }, () => asset(1))), RangeError);
  assert.throws(() => index.observeLiveAssets("rows" as unknown as LiveAssetObservation[]), RangeError);
});

test("a full index refuses new assets and still updates known ones", () => {
  const index = new SearchIndex();
  for (let start = 0; start < MAX_LIVE_ASSETS; start += MAX_LIVE_ASSET_BATCH)
    index.observeLiveAssets(Array.from({ length: MAX_LIVE_ASSET_BATCH }, (_, i) => asset(start + i, { name: null, symbol: null })));
  assert.deepEqual(index.observeLiveAssets([asset(MAX_LIVE_ASSETS), asset(0, { slot: 101 })]),
    { indexed: 1, withheld: 0, superseded: 0, refused: [{ index: 0, reason: "full" }] });
  assert.deepEqual(mints(find(index, "cedar")), [mint(0)]);
  assert.equal(find(index, mint(MAX_LIVE_ASSETS - 1)).total, 1);
});

test("a link without an address keeps its refusal, and odd names stay text", () => {
  const index = indexOf(asset(1, { name: "pump.fun", symbol: "AC/DC" }));
  const refused = find(index, "https://pump.fun/board");
  assert.deepEqual([refused.query, refused.total, refused.items], [{ kind: "not-recognised", reason: "invalid-address", source: "pump.fun" }, 0, []]);
  assert.deepEqual(find(index, "https://pump.fun.example/coin/" + mint(1)).query, { kind: "not-recognised", reason: "unsupported-host" });
  for (const query of ["pump.fun", "AC/DC"]) {
    const result = find(index, query);
    assert.deepEqual([result.query, result.total], [{ kind: "text", text: query }, 1]);
  }
  // A DexScreener address may be a pool, so an empty result keeps that reading.
  const pair = find(index, "https://dexscreener.com/solana/" + mint(8));
  assert.deepEqual([pair.query.kind, pair.total], ["pair-or-mint", 0]);
});

test("an empty index says not loaded instead of absent", () => {
  const index = new SearchIndex();
  assert.deepEqual(find(index, "cedar"), { query: { kind: "text", text: "cedar" }, loaded: false, total: 0, items: [] });
  index.observeLiveAssets([asset(1, { commitment: "confirmed" })]);
  assert.equal(find(index, "cedar").loaded, false);
  index.observeLiveAssets([asset(1)]);
  assert.equal(find(index, "maple").loaded, true);
});

test("live assets never enter the synthetic search or change its results", () => {
  const doc: SearchDocument = { synthetic: true, kind: "token", id: "solana-devnet:" + mint(1), title: "Cedar", ticker: "CEDAR", text: "",
    address: mint(1), ownerId: null, visibility: "public", state: "visible", observedAt: 1, barkLaunched: false, verifiedProject: null };
  const plain = new SearchIndex(), mixed = new SearchIndex();
  plain.upsert(doc); mixed.upsert(doc);
  mixed.observeLiveAssets([asset(1), asset(2)]);
  const all = { viewerId: null, canView: () => true };
  for (const query of ["cedar", mint(1), mint(2)])
    assert.deepEqual(mixed.search(query, all, { facets: true }), plain.search(query, all, { facets: true }));
  mixed.observeLiveAssets([asset(1, { state: "removed" })]);
  assert.equal(mixed.search("cedar", all).total, 1);
  mixed.remove("token", doc.id);
  assert.deepEqual(mints(find(mixed, "cedar")), [mint(2)]);
});

test("a deleted owner's live assets leave search, export and memory", () => {
  for (const bindFirst of [true, false]) {
    const states: Record<string, "active" | "tombstoned"> = { alice: "active", bob: "active" };
    const privacy: PrivacyVisibility = { synthetic: true, state: subject => states[subject] ?? "unknown" };
    const index = new SearchIndex();
    if (bindFirst) index.bindPrivacy(privacy);
    index.observeLiveAssets([asset(1, { ownerId: "alice" }), asset(2, { ownerId: "bob" })]);
    if (!bindFirst) index.bindPrivacy(privacy);
    assert.equal(index.privacyRows("alice").length, 1);
    assert.equal(find(index, "cedar").total, 2);
    states.alice = "tombstoned";
    // The sidecar hides the asset at once, before the physical removal.
    assert.deepEqual(mints(find(index, "cedar")), [mint(2)]);
    assert.deepEqual(index.removeOwner("alice"), [{ kind: "token", id: "solana-devnet:" + mint(1) }]);
    assert.deepEqual(index.removeOwner("alice"), []);
    assert.equal(index.observeLiveAssets([asset(1, { ownerId: "alice", slot: 200 })]).withheld, 1);
    assert.equal(index.observeLiveAssets([asset(3)]).withheld, 1);
    assert.deepEqual(mints(find(index, "cedar")), [mint(2)]);
  }
});

test("an owner removal without a sidecar leaves nothing behind", () => {
  const index = indexOf(asset(1, { ownerId: "alice" }));
  assert.equal(index.removeOwner("alice").length, 1);
  assert.equal(find(index, "cedar").loaded, false);
  // The host decides whether the owner may return. The same read is then indexed in full.
  assert.equal(index.observeLiveAssets([asset(1, { ownerId: "alice" })]).indexed, 1);
  assert.equal(find(index, "cedar").total, 1);
});

test("outside the test profile only assets with a known external origin are found", async () => {
  const script = `
    const { SearchIndex } = await import(process.argv[1]);
    const index = new SearchIndex();
    const { withheld } = index.observeLiveAssets(JSON.parse(process.argv[2]));
    const found = index.searchLiveAssets("cedar", { viewerId: "viewer", canView: () => true }, { now: ${NOW}, freshnessLimitSeconds: 60 });
    console.log(JSON.stringify([withheld, found.items.map(item => item.mint)]));
  `;
  const rows = [asset(1), asset(2, { origin: "unknown" }), asset(3, { origin: "bark-launched" }), asset(4, { visibility: "followers" })];
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script,
    new URL("../src/index.js", import.meta.url).href, JSON.stringify(rows)], { encoding: "utf8", env: {} });
  assert.deepEqual(JSON.parse(stdout), [3, [mint(1)]]);
  assert.deepEqual(mints(find(indexOf(...rows), "cedar")), [mint(3), mint(1), mint(2)]);
});

test("the synthetic mints are valid and distinct", () => {
  const all = Array.from({ length: 200 }, (_, i) => mint(i * 250));
  assert.ok(all.every(isMintAddress));
  assert.equal(new Set(all).size, all.length);
});
