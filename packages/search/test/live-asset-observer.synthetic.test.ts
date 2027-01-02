import assert from "node:assert/strict";
import test from "node:test";
import { createProgramRegistry, LiveProjectionFeed, type LiveObservation, type LiveProject, type LiveReadModel } from "@bark/projection";
import {
  MAX_LIVE_ASSET_BATCH, SearchIndex, type LiveAssetHit, type LiveAssetObservation, type LiveTradingObservation,
} from "../src/index.js";
import {
  LIVE_MODEL_SOURCE, observeLiveModel, type LiveAssetDecision, type LiveAssetFact, type LiveAssetLookups, type LiveAssetToken,
} from "../src/live-asset-observer.js";

// Every trade, address and lookup here is made up. The feed and the search index are the real ones.
const NOW = 1_800_000_000;
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Distinct base58 text for a small number, padded with zero bytes to the length of an address or a signature. */
function base58(zeroBytes: number, n: number): string {
  const value = 65_536 + n;
  return "1".repeat(zeroBytes) + DIGITS[Math.floor(value / 3364)]! + DIGITS[Math.floor(value / 58) % 58]! + DIGITS[value % 58]!;
}
const mint = (n: number): string => base58(29, n);
const idOf = (n: number): string => "solana-devnet:" + mint(n);
const iso = (at: number): string => new Date(at * 1000).toISOString();
const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;

interface Trade { readonly token: number; readonly tx: number; readonly slot: number; readonly payload?: Record<string, unknown> }
function trades(commitment: LiveObservation["commitment"], ...list: readonly Trade[]): LiveObservation {
  return { commitment, programId: PUMP, events: list.map(({ token, tx, slot, payload = {} }) => {
    const signature = base58(61, tx);
    return { id: signature + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot, index: 0, blockTime: NOW - 1_000 + slot, signature,
      mint: mint(token), payload: { price: 0.5, baseSize: 10n, quoteSize: 5n, side: "buy", ...payload } };
  }) };
}
const feedOf = (...list: readonly Trade[]): LiveProjectionFeed => {
  const live = new LiveProjectionFeed({ network: "devnet", now: () => NOW * 1000 });
  if (list.length > 0) live.observe(trades("finalized", ...list));
  return live;
};

const PUBLIC: LiveAssetDecision = { visibility: "public", state: "visible", ownerId: null };
const trading = (value: "open" | "paused" | "closed", at = NOW): LiveTradingObservation =>
  ({ state: "observed", value, venue: "pumpfun", observedAt: iso(at) });
/** A host that knows everything. */
const healthy = {
  decision: () => PUBLIC, name: () => "Cedar Coin", symbol: () => "CEDAR", origin: () => "external", trading: () => trading("open"),
  liquidity: () => ({ state: "observed", venue: "pumpfun", quoteMint: mint(9_000), quoteUnits: 18_446_744_073_709_551_615n, observedAt: iso(NOW), role: "curve" }),
  risk: () => ({ state: "observed", level: "high", coverage: { observed: 3, total: 5 }, transfersChecked: true, observedAt: iso(NOW) }),
} satisfies LiveAssetLookups;

const find = (index: SearchIndex, query: string, now = NOW) =>
  index.searchLiveAssets(query, { viewerId: null, canView: () => true }, { now, freshnessLimitSeconds: 60 });
const found = (index: SearchIndex, query: string, now = NOW): string[] => find(index, query, now).items.map(item => item.id);
/** Observe the current model and hand the batch to the index, as a host does. */
function pass(live: LiveProjectionFeed, index: SearchIndex, lookups: LiveAssetLookups, ids: readonly string[], at = NOW) {
  const seen = observeLiveModel(live.read(), ids, lookups, iso(at));
  return { ...seen, intake: index.observeLiveAssets(seen.observations) };
}
function only(index: SearchIndex, query: string, now = NOW): LiveAssetHit {
  const { items } = find(index, query, now);
  assert.equal(items.length, 1);
  return items[0]!;
}

test("a new token is found right after its first final trade", () => {
  const live = feedOf(), index = new SearchIndex();
  const asked: string[] = [];
  live.subscribe((model, { changed }) => {
    const seen = observeLiveModel(model, changed, { ...healthy, name: ({ id }) => { asked.push(id); return "Cedar Coin"; } }, iso(NOW));
    assert.deepEqual([seen.failed, seen.undecided], [[], []]);
    const { refused } = index.observeLiveAssets(seen.observations);
    assert.deepEqual(refused, []);
  });
  // A confirmed trade can still be rolled back, so it makes nothing findable and no fact is looked up.
  live.observe(trades("confirmed", { token: 1, tx: 1, slot: 100 }));
  assert.equal(live.read().projects.size, 1);
  assert.deepEqual([found(index, mint(1)), find(index, mint(1)).loaded, asked], [[], false, []]);
  assert.deepEqual(observeLiveModel(live.read(), [idOf(1)], healthy, iso(NOW)), { observations: [], undecided: [], waiting: [idOf(1)], failed: [] });

  // The final trade of another token says nothing about this one.
  live.observe(trades("finalized", { token: 2, tx: 2, slot: 100 }));
  assert.deepEqual(observeLiveModel(live.read(), [idOf(1), idOf(2)], healthy, iso(NOW)).waiting, [idOf(1)]);
  assert.deepEqual([found(index, mint(1)), found(index, "cedar"), asked], [[], [idOf(2)], [idOf(2)]]);
  index.observeLiveAssets(observeLiveModel(live.read(), [idOf(2)], { decision: () => null }, iso(NOW)).observations);

  live.observe(trades("finalized", { token: 1, tx: 1, slot: 100 }));
  assert.equal(live.status().counts.subscriberFailures, 0);
  for (const query of ["cedar coin", "CEDAR", mint(1)]) assert.deepEqual(found(index, query), [idOf(1)], query);
  assert.deepEqual(asked, [idOf(2), idOf(1)]);
  const hit = only(index, "cedar", NOW + 7);
  assert.deepEqual([hit.synthetic, hit.source, hit.chain, hit.slot, hit.age.ageSeconds, hit.age.freshness, hit.origin],
    [false, LIVE_MODEL_SOURCE, "solana-devnet", 100, 7, "fresh", "external"]);
  // The other facts arrive in full as well, the largest amount included.
  const market = index.searchLiveMarket({}, { viewerId: null, canView: () => true }, { now: NOW, freshnessLimitSeconds: 60 });
  assert.ok(market.state === "page" && market.items.length === 1);
  const { availability, liquidity, risk } = market.items[0]!;
  assert.deepEqual([availability.state, liquidity.lastObserved?.quoteUnits, risk.lastObserved?.level], ["tradable", 18_446_744_073_709_551_615n, "high"]);
});

test("a token without a visibility decision is withheld", () => {
  const none: [string, unknown, boolean][] = [
    ["no answer", () => null, false],
    ["an error", () => { throw new Error("synthetic"); }, true],
    ["undefined", () => undefined, true],
    ["a promise", () => Promise.resolve(PUBLIC), true],
    ["a word", () => "public", true],
    ["true", () => true, true],
    ["another visibility", () => ({ ...PUBLIC, visibility: "Public" }), true],
    ["no visibility", () => ({ state: "visible", ownerId: null }), true],
    ["no state", () => ({ visibility: "public", ownerId: null }), true],
    ["no owner field", () => ({ visibility: "public", state: "visible" }), true],
    ["a malformed owner", () => ({ ...PUBLIC, ownerId: "not an id" }), true],
    ["a decision in the prototype", () => Object.create(PUBLIC), true],
    ["no lookup at all", undefined, true],
  ];
  for (const [label, decision, fails] of none) {
    const live = feedOf({ token: 1, tx: 1, slot: 100 }, { token: 2, tx: 2, slot: 100 });
    const index = new SearchIndex();
    let asked = 0;
    const count = () => { asked++; return null; };
    const undecided = { decision, name: count, symbol: count, origin: count, trading: count, liquidity: count, risk: count } as unknown as LiveAssetLookups;

    const first = pass(live, index, undecided, [idOf(1)]);
    assert.deepEqual([first.undecided, first.waiting, first.failed], [[idOf(1)], [], fails ? [{ id: idOf(1), fact: "decision" }] : []], label);
    assert.deepEqual([first.intake.withheld, first.intake.indexed, first.intake.refused], [1, 0, []], label);
    assert.deepEqual(found(index, mint(1)), [], label);
    assert.equal(asked, 0, label + ": no fact of a withheld token is looked up");

    // A token that is on show already is withdrawn, and only that one.
    live.finalizedThrough(101);
    pass(live, index, healthy, [idOf(1), idOf(2)]);
    assert.deepEqual(found(index, "cedar"), [idOf(1), idOf(2)], label);
    const again = pass(live, index, undecided, [idOf(1)]);
    assert.deepEqual(again.observations.map(({ name, symbol, ownerId, trading: { state } }) => [name, symbol, ownerId, state]), [[null, null, null, "unknown"]], label);
    assert.deepEqual([found(index, "cedar"), found(index, mint(1))], [[idOf(2)], []], label);
  }
  assert.deepEqual(observeLiveModel(feedOf({ token: 1, tx: 1, slot: 100 }).read(), [idOf(1)], null as unknown as LiveAssetLookups, iso(NOW)).undecided, [idOf(1)]);
});

test("a decision against showing a token withholds it without asking for facts", () => {
  const against: Partial<LiveAssetDecision>[] = [{ state: "hidden" }, { state: "removed" }, { state: "unknown" }, { visibility: "private" }, { visibility: "unknown" }];
  for (const part of against) {
    const live = feedOf({ token: 1, tx: 1, slot: 100 }), index = new SearchIndex();
    pass(live, index, healthy, [idOf(1)]);
    assert.deepEqual(found(index, "cedar"), [idOf(1)]);
    const refuse = (): never => assert.fail("a withheld token has no facts to look up");
    const seen = pass(live, index, { ...healthy, decision: () => ({ ...PUBLIC, ...part }), name: refuse, trading: refuse }, [idOf(1)]);
    // The host did decide, so this token is not waiting for a decision.
    assert.deepEqual([seen.undecided, seen.failed, seen.intake.withheld], [[], [], 1]);
    assert.deepEqual([found(index, "cedar"), found(index, mint(1))], [[], []]);
  }
  // A narrower audience stays with the row, and an anonymous viewer finds nothing.
  const live = feedOf({ token: 1, tx: 1, slot: 100 }), index = new SearchIndex();
  const [row] = pass(live, index, { ...healthy, decision: () => ({ ...PUBLIC, visibility: "followers", ownerId: "alice" }) }, [idOf(1)]).observations;
  assert.deepEqual([row!.visibility, row!.ownerId, found(index, "cedar")], ["followers", "alice", []]);
});

test("a decision made later shows the token without another trade", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 }), index = new SearchIndex();
  let decision: LiveAssetDecision | null = null;
  const lookups: LiveAssetLookups = { ...healthy, decision: () => decision };
  pass(live, index, lookups, [idOf(1)]);
  decision = PUBLIC;
  // Search lets a withdrawn token back only at a newer slot, and here the finalized view has not moved.
  assert.equal(pass(live, index, lookups, [idOf(1)]).intake.superseded, 1);
  assert.deepEqual(found(index, "cedar"), []);
  live.finalizedThrough(101);
  assert.equal(pass(live, index, lookups, [idOf(1)], NOW + 1).intake.indexed, 1);
  assert.equal(only(index, "cedar", NOW + 1).slot, 101);
});

test("one failed lookup costs only that fact", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 }, { token: 2, tx: 2, slot: 100 });
  const ids = [idOf(1), idOf(2)];
  const good = observeLiveModel(live.read(), ids, healthy, iso(NOW)).observations;
  assert.equal(good.length, 2);
  const lost = { state: "unavailable" };
  const cases: Record<LiveAssetFact, { readonly after: unknown; readonly malformed: readonly unknown[] }> = {
    name: { after: null, malformed: [7, {}, ["Cedar"]] },
    symbol: { after: null, malformed: [7n, true] },
    origin: { after: "unknown", malformed: ["bark", "", 0] },
    trading: { after: lost, malformed: ["open", {}, { state: "open" }, { ...trading("open"), value: "safe" }, { ...trading("open"), observedAt: "today" }, { ...trading("open"), venue: "" }] },
    liquidity: { after: lost, malformed: [5n, { ...healthy.liquidity(), quoteUnits: 5 }, { ...healthy.liquidity(), quoteUnits: -1n },
      { ...healthy.liquidity(), quoteUnits: 18_446_744_073_709_551_616n }, { ...healthy.liquidity(), quoteMint: mint(1) }, { ...healthy.liquidity(), role: "vault" }] },
    risk: { after: lost, malformed: ["low", { ...healthy.risk(), level: "none" }, { ...healthy.risk(), coverage: { observed: 6, total: 5 } }, { ...healthy.risk(), coverage: null },
      { ...healthy.risk(), transfersChecked: "yes" }] },
  };
  for (const [fact, { after, malformed }] of Object.entries(cases) as [LiveAssetFact, typeof cases[LiveAssetFact]][]) {
    const answers: ((token: LiveAssetToken) => unknown)[] = [() => { throw new Error("synthetic"); }, () => undefined, () => Promise.resolve(null),
      () => ({ state: "unknown", check: () => true }), ...malformed.map(value => () => value)];
    for (const [i, answer] of answers.entries()) {
      const label = fact + " failure " + i;
      // Only the lookup for the first token fails.
      const broken = { ...healthy, [fact]: (token: LiveAssetToken) => token.id === idOf(1) ? answer(token) : healthy[fact]() } as LiveAssetLookups;
      const index = new SearchIndex();
      const seen = pass(live, index, broken, ids);
      assert.deepEqual(seen.observations, [{ ...good[0]!, [fact]: after }, good[1]], label);
      assert.deepEqual([seen.failed, seen.undecided, seen.waiting], [[{ id: idOf(1), fact }], [], []], label);
      assert.deepEqual([seen.intake.indexed, seen.intake.refused], [2, []], label);
      assert.deepEqual(found(index, mint(1)), [idOf(1)], label);
    }
    // A host that does not know, or never looks, has not failed.
    for (const lookup of [() => null, undefined]) {
      const seen = observeLiveModel(live.read(), ids, { ...healthy, [fact]: lookup } as LiveAssetLookups, iso(NOW));
      const unknown = typeof after === "object" && after !== null ? { state: "unknown" } : after;
      assert.deepEqual([seen.observations, seen.failed], [good.map(row => ({ ...row, [fact]: unknown })), []], fact);
    }
  }
  // All six at once still leave a token that its mint finds.
  const index = new SearchIndex();
  const fail = (): never => { throw new Error("synthetic"); };
  const seen = pass(live, index, { decision: () => PUBLIC, name: fail, symbol: fail, origin: fail, trading: fail, liquidity: fail, risk: fail }, [idOf(1)]);
  assert.deepEqual(seen.failed.map(({ fact }) => fact), Object.keys(cases));
  assert.deepEqual([only(index, mint(1)).trading.state, only(index, mint(1)).name.state, only(index, mint(1)).origin], ["unavailable", "unknown", "unknown"]);
});

test("a trade alone does not mark a market open", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 });
  // The model itself says that the token traded on its curve. That is about then, not about now.
  const track = live.read().projects.get(idOf(1))!.finalized;
  assert.ok(track.stage.status === "observed" && track.stage.value === "curve-trading" && track.lastObservedActivity.status === "observed");
  const tradingWith = (lookup: LiveAssetLookups["trading"] | undefined) => {
    const index = new SearchIndex();
    pass(live, index, { ...healthy, trading: lookup } as LiveAssetLookups, [idOf(1)]);
    const { state, lastObserved, venue } = only(index, "cedar").trading;
    return [state, lastObserved, venue];
  };
  assert.deepEqual(tradingWith(undefined), ["unknown", null, null]);
  assert.deepEqual(tradingWith(() => null), ["unknown", null, null]);
  assert.deepEqual(tradingWith(() => { throw new Error("synthetic"); }), ["unavailable", null, null]);
  for (const value of ["open", "paused", "closed"] as const) assert.deepEqual(tradingWith(() => trading(value)), [value, value, "pumpfun"]);

  // Another trade neither refreshes an old reading nor opens a market that was seen paused.
  for (const value of ["open", "paused"] as const) {
    const later = feedOf({ token: 1, tx: 1, slot: 100 }), index = new SearchIndex();
    const lookups = { ...healthy, trading: () => trading(value) };
    pass(later, index, lookups, [idOf(1)]);
    later.observe(trades("finalized", { token: 1, tx: 2, slot: 200 }));
    pass(later, index, lookups, [idOf(1)], NOW + 61);
    const hit = only(index, "cedar", NOW + 61);
    assert.deepEqual([hit.slot, hit.age.freshness, hit.trading.state, hit.trading.lastObserved, hit.trading.freshness], [200, "fresh", "unknown", value, "stale"]);
  }
});

test("a feed that stopped makes its tokens stale, not fresh", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 }), index = new SearchIndex();
  pass(live, index, healthy, [idOf(1)]);
  // The host still asks, but the feed has confirmed nothing since.
  assert.equal(pass(live, index, healthy, [idOf(1)]).intake.indexed, 1);
  const hit = only(index, "cedar", NOW + 61);
  assert.deepEqual([hit.slot, hit.age.ageSeconds, hit.age.freshness, hit.trading.state], [100, 61, "stale", "unknown"]);
});

test("an older view neither brings a token back nor moves it back", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 }, { token: 2, tx: 2, slot: 100 });
  const index = new SearchIndex(), ids = [idOf(1), idOf(2)];
  const late = observeLiveModel(live.read(), ids, { ...healthy, name: () => "Old Name" }, iso(NOW));
  live.observe(trades("finalized", { token: 2, tx: 3, slot: 110 }));
  pass(live, index, { ...healthy, decision: ({ id }) => id === idOf(1) ? null : PUBLIC }, ids, NOW + 4);
  const settled = () => {
    assert.deepEqual([found(index, mint(1)), found(index, "old name")], [[], []]);
    assert.deepEqual([only(index, "cedar").id, only(index, "cedar").slot], [idOf(2), 110]);
  };
  settled();
  assert.deepEqual(index.observeLiveAssets(late.observations), { indexed: 0, withheld: 0, superseded: 2, refused: [] });
  settled();
  // The same after a restart, when a new feed has replayed only the beginning.
  assert.equal(pass(feedOf({ token: 1, tx: 1, slot: 100 }, { token: 2, tx: 2, slot: 100 }), index, healthy, ids).intake.superseded, 2);
  settled();
  // An empty feed proves nothing. It names no slot, and nothing becomes findable or fresher.
  const empty = pass(feedOf(), index, healthy, ids);
  assert.deepEqual([empty.waiting, empty.observations], [ids, []]);
  settled();
});

test("a token that left the model turns stale and can still be withdrawn", () => {
  const live = new LiveProjectionFeed({ network: "devnet", now: () => NOW * 1000, limits: { maxTokens: 1 } });
  live.observe(trades("finalized", { token: 1, tx: 1, slot: 100 }));
  const evicted = () => {
    const index = new SearchIndex();
    index.observeLiveAssets(shown);
    assert.deepEqual(found(index, "cedar"), [idOf(1)]);
    return index;
  };
  const shown = observeLiveModel(live.read(), [idOf(1)], healthy, iso(NOW)).observations;
  live.observe(trades("finalized", { token: 2, tx: 2, slot: 150 }));
  assert.deepEqual([...live.read().projects.keys()], [idOf(2)]);

  const index = evicted();
  const again = pass(live, index, healthy, [idOf(1)], NOW + 61);
  assert.deepEqual([again.waiting, again.observations], [[idOf(1)], []]);
  assert.deepEqual([only(index, "cedar", NOW + 61).slot, only(index, "cedar", NOW + 61).age.freshness], [100, "stale"]);
  // Any decision but a public one removes it, also without its trades.
  const decisions: (LiveAssetDecision | null)[] = [null, { ...PUBLIC, state: "removed" }, { ...PUBLIC, visibility: "followers" }];
  for (const decision of decisions) {
    const other = evicted();
    assert.equal(pass(live, other, { ...healthy, decision: () => decision }, [idOf(1)]).intake.withheld, 1);
    const viewer = other.searchLiveAssets("cedar", { viewerId: "viewer", canView: () => true }, { now: NOW, freshnessLimitSeconds: 60 });
    assert.equal(viewer.total, 0);
  }
});

test("a model that contradicts itself makes no token findable", () => {
  const model = feedOf({ token: 1, tx: 1, slot: 100 }, { token: 2, tx: 2, slot: 100 }).read();
  const one = model.projects.get(idOf(1))!, two = model.projects.get(idOf(2))!;
  const { tokenId } = one.finalized;
  assert.ok(tokenId.status === "observed");
  const withTrack = (part: object): LiveProject => ({ ...one, finalized: { ...one.finalized, ...part } });
  const cases: [string, Partial<LiveReadModel>, LiveProject][] = [
    ["the track of another token", {}, two],
    ["another chain", {}, withTrack({ tokenId: { ...tokenId, value: { chain: "solana-localnet", address: mint(1) } } })],
    ["a confirmed token", {}, withTrack({ tokenId: { ...tokenId, commitment: "confirmed" } })],
    ["a trade after the finalized slot", { finalizedSlot: 99 }, one],
    ["no finalized slot", { finalizedSlot: null }, one],
    ["no finalized slot, for the first slot of a localnet", { finalizedSlot: null }, withTrack({ tokenId: { ...tokenId, slot: 0 } })],
  ];
  for (const [label, part, project] of cases) {
    const seen = observeLiveModel({ ...model, ...part, projects: new Map([[idOf(1), project]]) }, [idOf(1)], healthy, iso(NOW));
    assert.deepEqual([seen.waiting, seen.observations], [[idOf(1)], []], label);
  }
  assert.equal(observeLiveModel(model, [idOf(1)], healthy, iso(NOW)).observations.length, 1);

  // The real feed: a trade whose amounts cannot be read names a token, but shows no trade.
  const unread = feedOf({ token: 1, tx: 1, slot: 100, payload: { baseSize: -1n } });
  assert.equal(unread.read().projects.get(idOf(1))!.finalized.tokenId.status, "observed");
  assert.deepEqual(observeLiveModel(unread.read(), [idOf(1)], healthy, iso(NOW)).waiting, [idOf(1)]);
  unread.observe(trades("finalized", { token: 1, tx: 2, slot: 101 }));
  assert.equal(observeLiveModel(unread.read(), [idOf(1)], healthy, iso(NOW)).observations.length, 1);
});

test("an id of another chain or shape is reported and stops no other id", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 });
  const bad = ["solana-localnet:" + mint(1), "solana-DEVNET:" + mint(1), mint(1), "solana-devnet:", "solana-devnet:" + mint(1) + " ", "solana-devnet:not-a-mint", "", null, 7] as string[];
  const seen = observeLiveModel(live.read(), [...bad, idOf(1)], healthy, iso(NOW));
  assert.deepEqual(seen.failed, bad.map(id => ({ id, fact: "id" })));
  assert.deepEqual(seen.observations.map(row => row.mint), [mint(1)]);
  assert.deepEqual([seen.undecided, seen.waiting], [[], []]);
});

test("only a live devnet or localnet model is observed", () => {
  const model = feedOf({ token: 1, tx: 1, slot: 100 }).read();
  const bad: object[] = [{ synthetic: true }, { synthetic: undefined }, { network: "mainnet", chain: "solana-mainnet" }, { network: "mainnet" },
    { chain: "solana-localnet" }, { finalizedSlot: -1 }, { finalizedSlot: 1.5 }, { finalizedSlot: undefined }];
  for (const part of bad) assert.throws(() => observeLiveModel({ ...model, ...part } as LiveReadModel, [idOf(1)], healthy, iso(NOW)), TypeError);
  for (const time of ["", "today", "2027-01-15", iso(-1), NOW, null])
    assert.throws(() => observeLiveModel(model, [idOf(1)], healthy, time as string), RangeError);
  const full = Array.from({ length: MAX_LIVE_ASSET_BATCH }, () => "");
  assert.equal(observeLiveModel(model, full, healthy, iso(NOW)).failed.length, MAX_LIVE_ASSET_BATCH);
  for (const ids of [[...full, idOf(1)], idOf(1), null, { length: 1, 0: idOf(1) }])
    assert.throws(() => observeLiveModel(model, ids as string[], healthy, iso(NOW)), RangeError);

  const localnet = new LiveProjectionFeed({ network: "localnet", now: () => NOW * 1000 });
  localnet.observe(trades("finalized", { token: 1, tx: 1, slot: 5 }));
  const [row] = observeLiveModel(localnet.read(), ["solana-localnet:" + mint(1)], healthy, iso(NOW)).observations;
  assert.deepEqual([row!.chain, row!.slot], ["solana-localnet", 5]);
});

test("each answer is read once and copied", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 });
  const reads: string[] = [];
  /** An answer whose fields count their reads and turn into something else after the first one. */
  const flipping = (label: string, first: object, second: object): object => Object.defineProperties({}, Object.fromEntries(Object.keys(first).map(key =>
    [key, { enumerable: true, get: () => { reads.push(label + "." + key); return Reflect.get(reads.filter(read => read === label + "." + key).length === 1 ? first : second, key); } }])));
  const kept = { ...trading("paused") };
  class Host {
    readonly #name = "Cedar Coin";
    asked = 0;
    decision(token: LiveAssetToken) {
      this.asked++;
      assert.ok(Object.isFrozen(token));
      assert.deepEqual({ ...token }, { id: idOf(1), chain: "solana-devnet", mint: mint(1) });
      return flipping("decision", { visibility: "public", state: "visible", ownerId: "alice" }, { visibility: "private", state: "hidden", ownerId: "bob" }) as LiveAssetDecision;
    }
    name() { this.asked++; return this.#name; }
    trading() { this.asked++; return kept; }
    risk() { this.asked++; return flipping("risk", healthy.risk(), { state: "observed", level: "low" }) as ReturnType<typeof healthy.risk>; }
  }
  const host = new Host();
  const { observations: [row], failed } = observeLiveModel(live.read(), [idOf(1)], host as LiveAssetLookups, iso(NOW));
  assert.deepEqual([failed, host.asked], [[], 4]);
  assert.deepEqual(reads, ["decision.visibility", "decision.state", "decision.ownerId", "risk.state", "risk.level", "risk.coverage", "risk.transfersChecked", "risk.observedAt"]);
  assert.deepEqual([row!.visibility, row!.state, row!.ownerId, row!.name, row!.symbol], ["public", "visible", "alice", "Cedar Coin", null]);
  assert.deepEqual(row!.risk, healthy.risk());
  // The host goes on using its own object. The row keeps what was read.
  Object.assign(kept, { value: "open" });
  assert.deepEqual(row!.trading, trading("paused"));
});

test("hostile text of one token changes no other token", () => {
  const live = feedOf({ token: 1, tx: 1, slot: 100 }, { token: 2, tx: 2, slot: 100 }), index = new SearchIndex();
  const names: Record<string, string> = { [idOf(1)]: "Cedar\u202Enioc", [idOf(2)]: "Real " + mint(1) };
  const seen = pass(live, index, { ...healthy, name: ({ id }) => names[id]!, symbol: () => "SAME" }, [idOf(1), idOf(2)]);
  assert.deepEqual([seen.failed, seen.intake.indexed], [[], 2]);
  // The mint finds its own token only. Search withholds the reordering text.
  assert.deepEqual([only(index, mint(1)).id, only(index, mint(1)).name], [idOf(1), { state: "withheld", value: null }]);
  assert.deepEqual(find(index, "same").items.map(item => [item.id, item.sharedSymbol]), [[idOf(1), true], [idOf(2), true]]);
});

test("the rows keep the order of the ids, and a repeated id changes nothing", () => {
  const live = feedOf(...Array.from({ length: 40 }, (_, i) => ({ token: i, tx: i, slot: 100 + i })));
  const index = new SearchIndex();
  const ids = [...live.read().projects.keys()].reverse();
  const first = pass(live, index, healthy, ids);
  assert.deepEqual(first.observations.map((row: LiveAssetObservation) => row.chain + ":" + row.mint), ids);
  assert.ok(first.observations.every(row => row.slot === 139 && row.observedAt === iso(NOW)));
  const before = find(index, "cedar");
  assert.equal(before.total, 40);
  assert.deepEqual(pass(live, index, healthy, [ids[0]!, ids[0]!]).intake, { indexed: 2, withheld: 0, superseded: 0, refused: [] });
  assert.deepEqual(find(index, "cedar"), before);
});
