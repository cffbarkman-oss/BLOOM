import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { decodeCursor, encodeCursor } from "@bark/api";
import {
  assertFixtureEvent, createProgramRegistry, prepareReplay, projectEvents,
  type EventSource, type FixtureEvent, type FixturePayload,
} from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import {
  isWalletAddress, walletActivityFeed, WalletTrackingInputError, WalletTrackingStore,
  type TrackedWallet, type TrackingChain, type TrackingPage, type TrackingPageOptions, type WalletActivity,
  type WalletActivityFeedItem, type WalletActivityFeedPage, type WalletFeedSide,
} from "../src/index.js";

// Offline synthetic checks only: no keys, no signing, no network, no real funds.

// ---------------------------------------------------------------------------
// Oracle. The listing and evidence steps are copied from origin/main 41bfb4db.
// Wallets are paged through list(), and the whole snapshot is replayed. The
// checks around them are copied too. Only the ordering between them differs.
// It sorts every store page at once instead of merging.
// ---------------------------------------------------------------------------
interface TradeEvidence {
  readonly event: FixtureEvent;
  readonly side: WalletFeedSide;
  readonly trader: string | undefined;
}
interface Observed {
  readonly trackingId: string;
  readonly activity: WalletActivity;
}

const MAX_PAGE = 200;
const DEFAULT_PAGE = 50;
const MAX_SOURCE_EVENTS = 100000;

function fail(code: WalletTrackingInputError["code"], message: string): never {
  throw new WalletTrackingInputError(code, message);
}
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function compareOccurrence(a: FixtureEvent, b: FixtureEvent): number {
  return byText(a.signature, b.signature) || byText(a.source, b.source) || byText(a.kind, b.kind) || a.index - b.index;
}
function sameFinalizedFact(a: FixtureEvent, b: FixtureEvent): boolean {
  return a.slot === b.slot && a.blockTime === b.blockTime && a.projectId === b.projectId &&
    a.mint === b.mint && a.programId === b.programId && a.pool === b.pool &&
    (a.transactionIndex === undefined || b.transactionIndex === undefined || a.transactionIndex === b.transactionIndex) &&
    isDeepStrictEqual(a.payload, b.payload);
}
function pageRequest(options: TrackingPageOptions): { readonly limit: number; readonly cursor: string | undefined } {
  if (options === null || typeof options !== "object" || Array.isArray(options) ||
      (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null) ||
      !Reflect.ownKeys(options).every(key => key === "limit" || key === "cursor")) {
    fail("bad_request", "Invalid wallet activity feed request");
  }
  const limit = options.limit ?? DEFAULT_PAGE;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) fail("bad_request", "Invalid page limit");
  if (options.cursor !== undefined && typeof options.cursor !== "string") {
    fail("invalid_cursor", "Invalid or unavailable cursor");
  }
  return { limit, cursor: options.cursor };
}
function oracleOwnWallets(tracking: WalletTrackingStore, userId: string): readonly TrackedWallet[] {
  const wallets: TrackedWallet[] = [];
  let listed = tracking.list(userId, { limit: MAX_PAGE });
  wallets.push(...listed.items);
  while (listed.nextCursor !== undefined) {
    listed = tracking.list(userId, { limit: MAX_PAGE, cursor: listed.nextCursor });
    wallets.push(...listed.items);
  }
  return wallets;
}
function tradeEvidence(event: FixtureEvent): TradeEvidence | null {
  try {
    for (const { finalized } of projectEvents({ synthetic: true, read: () => [event] }).projects.values()) {
      if (finalized.tradeHistory.status !== "observed") continue;
      for (const trade of finalized.tradeHistory.value) {
        if (trade.evidence.id !== event.id) continue;
        const side = trade.value.side.status === "observed" ? trade.value.side.value : "unknown";
        return { event, side, trader: trade.value.trader };
      }
    }
  } catch {
    // Unsupported or undecodable source evidence stays unknown.
  }
  return null;
}
function feedItem(trackingId: string, activity: WalletActivity, evidence: TradeEvidence | undefined): WalletActivityFeedItem {
  const event = evidence?.event;
  const bound = evidence !== undefined && event !== undefined && evidence.trader === activity.address &&
    event.slot === activity.provenance.slot && event.blockTime === activity.blockTime &&
    event.programId === activity.provenance.programId && event.source === activity.provenance.source &&
    event.projectId === activity.projectId;
  return Object.freeze({
    synthetic: true, id: activity.id, trackingId, address: activity.address,
    side: bound ? evidence.side : "unknown", projectId: activity.projectId,
    mint: bound && isWalletAddress(event.mint) ? event.mint : "unknown",
    blockTime: activity.blockTime, provenance: activity.provenance, coverage: "observed",
  });
}
/** The original predates the freshness and conflict reports. */
type ListedPage = Omit<WalletActivityFeedPage, "freshness" | "conflicts" | "conflictsTruncated">;
function oracleFeed(tracking: WalletTrackingStore, userId: string, source: EventSource,
  options: TrackingPageOptions = {}): ListedPage {
  const wallets = oracleOwnWallets(tracking, userId);
  const { limit, cursor } = pageRequest(options);
  if (!source || source.synthetic !== true || typeof source.read !== "function") {
    throw new Error("Expected synthetic wallet tracking source");
  }
  const snapshot = source.read();
  if (!Array.isArray(snapshot)) throw new Error("Expected synthetic projection events");
  if (snapshot.length > MAX_SOURCE_EVENTS) fail("conflict", "Synthetic wallet tracking capacity reached");
  const detached: FixtureEvent[] = structuredClone(snapshot);
  for (const event of detached) assertFixtureEvent(event);
  const scoped = detached.filter(event => event.chain === tracking.chain && event.commitment === "finalized")
    .sort(compareOccurrence);
  for (let start = 0, end = 1; start < scoped.length; start = end, end = start + 1) {
    while (end < scoped.length && compareOccurrence(scoped[start]!, scoped[end]!) === 0) end++;
    for (let i = start; i < end; i++) {
      for (let j = i + 1; j < end; j++) {
        if (!sameFinalizedFact(scoped[i]!, scoped[j]!)) throw new Error("Conflicting finalized wallet trade occurrence");
      }
    }
  }

  // Ordering: every store page of every wallet, sorted at once.
  let coverage: Pick<WalletActivityFeedPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> =
    { coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown" };
  const all: Observed[] = [];
  for (const wallet of wallets) {
    let read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE });
    assert.ok(read);
    coverage = { coverage: read.coverage, window: read.window, gaps: read.gaps, gapsTruncated: read.gapsTruncated,
      attributionCoverage: read.attributionCoverage };
    for (;;) {
      for (const activity of read.items) if (activity.category === "trade") all.push({ trackingId: wallet.id, activity });
      if (read.nextCursor === undefined) break;
      read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE, cursor: read.nextCursor });
      assert.ok(read);
    }
  }
  all.sort((a, b) => b.activity.provenance.slot - a.activity.provenance.slot || byText(a.activity.id, b.activity.id));
  const scope = createHash("sha256").update("wallet-activity-feed\u0000" + tracking.chain + "\u0000" + userId).digest("hex");
  let from = 0;
  if (cursor !== undefined) {
    const position = decodeCursor(cursor, scope);
    from = position === null ? 0 : all.findIndex(({ activity }) => activity.id === position) + 1;
    if (from === 0) fail("invalid_cursor", "Invalid or unavailable cursor");
  }
  const shown = all.slice(from, from + limit);

  // The original evidence step: the whole snapshot is replayed.
  const wanted: Record<string, true | undefined> = Object.create(null);
  for (const { activity } of shown) wanted[activity.provenance.eventId] = true;
  const evidenceById: Record<string, TradeEvidence | undefined> = Object.create(null);
  if (shown.length > 0) {
    for (const event of prepareReplay(detached).events) {
      if (event.chain !== tracking.chain || event.commitment !== "finalized" || wanted[event.id] !== true ||
          (event.payload.type !== "trade" && event.payload.type !== "pump-trade")) continue;
      const evidence = tradeEvidence(event);
      if (evidence !== null) evidenceById[event.id] = evidence;
    }
  }
  const listed = shown.map(({ trackingId, activity }) =>
    feedItem(trackingId, activity, evidenceById[activity.provenance.eventId]));
  return {
    synthetic: true, ...coverage, items: listed,
    ...(listed.length && from + listed.length < all.length ? { nextCursor: encodeCursor(listed.at(-1)!.id, scope) } : {}),
  };
}
// ---------------------------------------------------------------------------

const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;
const epoch = 1_800_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const LOCAL = "solana-localnet";
const DEVNET = "solana-devnet";

/** A fixed 32-byte address from two small numbers. Not key material, no ownership claim. */
function address(tag: number, n: number): string {
  const bytes = new Uint8Array(32).fill(6);
  bytes[0] = tag;
  bytes[1] = n & 0xff;
  bytes[2] = n >> 8;
  return encodeBase58(bytes);
}
const OWNER = address(1, 0);
const OTHER = address(1, 1);
const STRANGER = address(1, 2);
const MINT = address(2, 0);

function trade(trader: string, side?: "buy" | "sell"): FixturePayload {
  return { type: "trade", baseSize: 17n, quoteSize: 23n, trader, ...(side === undefined ? {} : { side }) };
}
function fixture(signature: string, slot: number, payload: FixturePayload,
  overrides: Partial<Omit<FixtureEvent, "payload" | "id">> = {}): FixtureEvent {
  const base = {
    synthetic: true as const, signature, kind: "trade" as const, source: "pumpfun" as const, slot, index: 0,
    blockTime: epoch + slot, observedAt: iso(epoch + slot + 1), commitment: "finalized" as const,
    chain: LOCAL, projectId: "project-parity", mint: MINT, programId: PUMP, ...overrides,
  };
  return { ...base, id: `${base.signature}:${base.source}:${base.kind}:${base.index}`, payload };
}
/** The same occurrence under its legacy identifier. */
function legacy(event: FixtureEvent): FixtureEvent {
  return { ...event, id: event.signature + ":" + event.index };
}
/** The same occurrence, first seen at another time. */
function seenAt(event: FixtureEvent, seconds: number): FixtureEvent {
  return { ...event, observedAt: iso(seconds) };
}
/** Hands over the events as given. FixtureReplaySource would check them first. */
function raw(events: unknown): EventSource {
  return { synthetic: true, read: () => events as readonly FixtureEvent[] };
}
function track(store: WalletTrackingStore, user: string, owner: string, createdAt = epoch): TrackedWallet {
  const record = store.add(user, { address: owner, label: "Watch" }, createdAt, "track-" + owner);
  assert.ok(record);
  return record;
}
/** A store that tracks both owners for alice, refreshed from `events`. */
function refreshed(events: readonly FixtureEvent[], chain: TrackingChain = LOCAL): WalletTrackingStore {
  const store = new WalletTrackingStore({ enabled: true, chain });
  track(store, "alice", OWNER);
  track(store, "alice", OTHER, epoch + 1);
  store.refresh(raw(events));
  return store;
}

function described(error: unknown): string {
  if (error instanceof WalletTrackingInputError) return `${error.name} ${error.code}: ${error.message}`;
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function outcome<T>(read: () => T): { readonly value?: T; readonly error?: string } {
  try {
    return { value: read() };
  } catch (error) {
    return { error: described(error) };
  }
}
/** The listing alone. A source without contradictions reports none. */
function listing({ freshness, conflicts, conflictsTruncated, ...page }: WalletActivityFeedPage): ListedPage {
  assert.deepEqual([conflicts, conflictsTruncated], [[], false]);
  assert.ok(freshness.reasons.includes("clock-missing"));
  return page;
}
/** One request to both feeds. The page and cursor, or the refusal, must be the same. */
function parity(store: WalletTrackingStore, user: string, source: EventSource, options?: TrackingPageOptions) {
  const want = outcome(() => oracleFeed(store, user, source, options));
  const got = outcome(() => listing(walletActivityFeed(store, user, source, options)));
  assert.deepStrictEqual(got, want);
  assert.equal(JSON.stringify(got), JSON.stringify(want), "same key order");
  for (const item of got.value?.items ?? []) assert.ok(Object.isFrozen(item));
  return got;
}
function pageOf(store: WalletTrackingStore, source: EventSource, options?: TrackingPageOptions): ListedPage {
  const { value, error } = parity(store, "alice", source, options);
  assert.ok(value, error);
  return value;
}
/** Every page in turn, each checked against the oracle. */
function walk(store: WalletTrackingStore, source: EventSource, limit: number): {
  readonly items: readonly WalletActivityFeedItem[]; readonly pages: number;
} {
  const items: WalletActivityFeedItem[] = [];
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = pageOf(store, source, { limit, ...(cursor === undefined ? {} : { cursor }) });
    items.push(...page.items);
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== undefined);
  return { items, pages };
}
const sides = (page: { readonly items: readonly WalletActivityFeedItem[] }) =>
  page.items.map(item => [item.provenance.slot, item.side, item.mint]);

/** xorshift32: each seeded world is reproducible from its start value alone. */
function draws(start: number): (bound: number) => number {
  let x = start >>> 0 || 1;
  return bound => {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    return x % bound;
  };
}
function shuffled<T>(items: readonly T[], draw: (bound: number) => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = draw(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Counts how the feed reads the user's list. */
class ListingStore extends WalletTrackingStore {
  lists = 0;
  wholes = 0;
  override list(userId: string, options?: TrackingPageOptions): TrackingPage {
    this.lists += 1;
    return super.list(userId, options);
  }
  override owned(userId: string): readonly TrackedWallet[] {
    this.wholes += 1;
    return super.owned(userId);
  }
}

describe("wallet feed page parity", () => {
  test("legacy and canonical duplicates list one item in either order", () => {
    const first = fixture("parity-dup", 5, trade(OWNER, "buy"));
    const later = seenAt(first, epoch + 900);
    const neighbour = fixture("parity-dup", 6, trade(OTHER, "sell"), { index: 1 });
    const copies = [
      [first], [legacy(first)], [first, legacy(later)], [legacy(first), later], [legacy(first), legacy(later)],
      [first, later, legacy(first)], [{ ...first, transactionIndex: 3 }, legacy(later)],
    ];
    for (const copy of copies) {
      for (const events of [[...copy, neighbour], [neighbour, ...copy].reverse()]) {
        for (const refreshedFrom of [events, [...events].reverse()]) {
          const page = pageOf(refreshed(refreshedFrom), raw(events));
          assert.deepEqual(sides(page), [[6, "sell", MINT], [5, "buy", MINT]]);
          assert.equal(page.items[1]!.provenance.eventId, "parity-dup:pumpfun:trade:0");
          assert.equal(page.items[1]!.provenance.observedAt, first.observedAt, "earliest observation");
        }
      }
    }
  });

  test("the first observation in source order is the one projected", t => {
    const early = fixture("parity-first", 5, trade(OWNER, "buy"));
    const late = legacy(seenAt(early, epoch + 900));
    const latest = seenAt(early, epoch + 901);
    // Unlisted trades on both sides of the duplicates in source and sort order.
    const around = ["parity-a", "parity-z"].map((name, i) => fixture(name, 1 + i, trade(STRANGER, "sell")));
    const parsed: string[] = [];
    const parse = Date.parse;
    t.mock.method(Date, "parse", (text: string) => { parsed.push(text); return parse(text); });
    for (const copies of [[early, late, latest], [late, early, latest], [latest, late, early]]) {
      const events = [around[1]!, copies[0]!, around[0]!, copies[1]!, copies[2]!];
      const store = refreshed(events);
      for (const read of [oracleFeed, walletActivityFeed]) {
        parsed.length = 0;
        assert.equal(read(store, "alice", raw(events)).items.length, 1);
        // Evidence is the last step, and it checks only the event it projects.
        assert.equal(parsed.at(-1), copies[0]!.observedAt, read.name);
      }
    }
  });

  test("chains and commitments sharing one signature stay apart", () => {
    // One signature and index in four partitions. The sides differ.
    const events = [
      fixture("parity-shared", 5, trade(OWNER, "sell"), { chain: DEVNET, commitment: "confirmed" }),
      fixture("parity-shared", 5, trade(OWNER, "sell"), { chain: DEVNET }),
      fixture("parity-shared", 5, trade(OWNER), { commitment: "confirmed" }),
      fixture("parity-shared", 5, trade(OWNER, "buy")),
      fixture("parity-shared", 5, trade(OTHER, "sell"), { index: 1 }),
      fixture("parity-shared", 5, { type: "launch", creatorAddress: OWNER }, { kind: "launch" }),
    ];
    for (const order of [events, [...events].reverse(), events.map(legacy)]) {
      const local = pageOf(refreshed(order), raw(order));
      assert.deepEqual(local.items.map(item => [item.address, item.side]).sort(),
        [[OWNER, "buy"], [OTHER, "sell"]].sort());
      const devnet = pageOf(refreshed(order, DEVNET), raw(order));
      assert.deepEqual(devnet.items.map(item => [item.address, item.side]), [[OWNER, "sell"]]);
    }
    // Without the finalized local event, the other partitions lend nothing.
    const store = refreshed(events);
    const page = pageOf(store, raw(events.filter((_, i) => i !== 3)));
    assert.deepEqual(page.items.find(item => item.address === OWNER)?.side, "unknown");
  });

  test("undecodable events next to listed ones change nothing", () => {
    const good = fixture("parity-raw", 5, trade(OWNER, "buy"));
    const events = [
      fixture("parity-raw", 5, { type: "pump-trade", dataHex: "00" }, { index: 1 }),
      good,
      fixture("parity-raw", 5, { type: "stage", stage: "curve-trading" }, { index: 2 }),
      fixture("parity-raw", 5, trade(OTHER, "sell"), { index: 3, programId: "unknown-program" }),
      fixture("parity-raw-2", 6, trade(OTHER, "sell")),
    ];
    const store = refreshed(events);
    assert.deepEqual(sides(pageOf(store, raw(events))), [[6, "sell", MINT], [5, "buy", MINT]]);
    // The listed occurrence itself cannot be read, so its side and mint are unknown.
    for (const payload of [{ type: "pump-trade", dataHex: "00" }, { type: "stage", stage: "curve-trading" }] as const) {
      const damaged = events.map(event => event === good ? { ...good, payload } : event);
      assert.deepEqual(sides(pageOf(store, raw(damaged))), [[6, "sell", MINT], [5, "unknown", "unknown"]]);
    }
    // Missing, moved to another slot, or another trader: also unknown.
    for (const other of [[], [{ ...good, slot: 7 }], [{ ...good, payload: trade(STRANGER, "buy") }]]) {
      const changed = [...events.filter(event => event !== good), ...other];
      assert.deepEqual(sides(pageOf(store, raw(changed))), [[6, "sell", MINT], [5, "unknown", "unknown"]]);
    }
  });

  test("every page of a long feed matches, as do empty feeds", () => {
    const draw = draws(11);
    const events: FixtureEvent[] = [];
    for (let i = 0; i < 230; i++) {
      const event = fixture("parity-long-" + i, 1 + draw(90), trade(i % 3 === 0 ? OTHER : OWNER, i % 2 === 0 ? "buy" : "sell"));
      events.push(i % 5 === 0 ? legacy(event) : event);
      if (i % 4 === 0) events.push(seenAt(event, epoch + 500 + i));
      events.push(fixture("parity-noise-" + i, 1 + draw(90), trade(STRANGER, "buy")));
    }
    const store = refreshed(events);
    const source = raw(shuffled(events, draw));
    const whole = walk(store, source, 200);
    assert.deepEqual([whole.pages, whole.items.length], [2, 230]);
    assert.equal(new Set(whole.items.map(item => item.id)).size, 230);
    assert.ok(whole.items.every(item => item.side !== "unknown" && item.mint === MINT));
    for (const [limit, pages] of [[115, 2], [50, 5], [23, 10]] as const) {
      assert.deepEqual(walk(store, source, limit), { items: whole.items, pages });
    }
    assert.equal(pageOf(store, source).items.length, 50, "default page");
    // No wallet, no trade by a tracked wallet, and no event at all.
    assert.deepEqual(parity(store, "carol", source).value?.items, []);
    assert.deepEqual(pageOf(refreshed(events.filter(event => event.signature.startsWith("parity-noise"))), source).items, []);
    const blank = pageOf(refreshed([]), raw([]));
    assert.deepEqual([blank.items, blank.coverage, blank.nextCursor], [[], "unknown", undefined]);
  });

  test("seeded worlds match on every page", () => {
    let listed = 0;
    let unknown = 0;
    for (let start = 1; start <= 40; start++) {
      const draw = draws(start);
      const events: FixtureEvent[] = [];
      for (let i = 0; i < 24; i++) {
        // Few signatures, so partitions and occurrences share them.
        const signature = `parity-seed-${start}-${draw(12)}`;
        for (const [chain, commitment] of [[LOCAL, "finalized"], [LOCAL, "confirmed"], [DEVNET, "finalized"]] as const) {
          if (chain !== LOCAL || commitment !== "finalized") if (draw(3) > 0) continue;
          const payload: FixturePayload = draw(8) === 0 ? { type: "pump-trade", dataHex: "00" }
            : trade([OWNER, OTHER, STRANGER][draw(3)]!, (["buy", "sell", undefined] as const)[draw(3)]);
          const event = fixture(signature, 1 + draw(12), payload, { chain, commitment, index: i });
          for (let copies = 1 + draw(3); copies > 0; copies--) {
            const copy = seenAt(event, event.blockTime + 1 + draw(400));
            events.push(draw(2) === 0 ? legacy(copy) : copy);
          }
        }
      }
      const store = refreshed(shuffled(events, draw));
      // Some events are missing from the feed's snapshot, so some evidence is unknown.
      const partial = shuffled(events, draw).filter(() => draw(10) > 0);
      for (const source of [raw(events), raw(partial)]) {
        const { items } = walk(store, source, 1 + draw(9));
        listed += items.length;
        unknown += items.filter(item => item.mint === "unknown").length;
      }
    }
    assert.ok(unknown > 0 && listed > 10 * unknown, `${unknown} unknown of ${listed}`);
  });

  test("the whole snapshot is still checked before a page is built", () => {
    const good = [fixture("parity-check-1", 5, trade(OWNER, "buy")), fixture("parity-check-2", 6, trade(OWNER, "sell"))];
    const store = refreshed(good);
    const stranger = fixture("parity-check-3", 1, trade(STRANGER, "buy"));
    const refusals: readonly (readonly [unknown, RegExp])[] = [
      [[...good, { ...stranger, payload: { type: "trade", baseSize: 1, quoteSize: 1n } }], /Invalid fixture payload/],
      [[...good, { ...stranger, commitment: "confirmed", id: "parity-other" }], /id-mismatch/],
      [[...good, { ...stranger, chain: DEVNET, projectId: "" }], /project/],
      [[...good, null], /explicit project identity/],
      [Object.assign([...good], { length: 3 }), /explicit project identity/],
      [[...good, { ...stranger, payload: { ...stranger.payload, note: () => 1 } }], /DataCloneError/],
      [new Array(MAX_SOURCE_EVENTS + 1).fill(null), /conflict: Synthetic wallet tracking capacity reached/],
      [null, /Expected synthetic projection events/],
    ];
    for (const [events, message] of refusals) {
      // The fault is never on the page asked for, and one user lists nothing at all.
      for (const [user, options] of [["alice", { limit: 1 }], ["carol", {}]] as const) {
        assert.match(parity(store, user, raw(events), options).error ?? "", message);
      }
    }
    // A contradiction about a stranger's trade costs neither user anything and is not named to them.
    for (const copies of [[stranger, { ...stranger, slot: 2 }], [{ ...stranger, blockTime: epoch }, legacy(stranger)]]) {
      for (const [user, items] of [["alice", 2], ["carol", 0]] as const) {
        const page = walletActivityFeed(store, user, raw([...good, ...copies]));
        assert.deepEqual([page.items.length, page.conflicts, page.conflictsTruncated], [items, [], false]);
        assert.deepEqual(listing(page), listing(walletActivityFeed(store, user, raw(good))));
      }
    }
    // A conflict outside the store's own finalized chain is not this feed's to report.
    const elsewhere = { ...stranger, commitment: "confirmed" as const };
    assert.equal(pageOf(store, raw([...good, elsewhere, { ...elsewhere, slot: 2 }])).items.length, 2);
    assert.match(parity(store, "alice", { synthetic: false, read: () => good } as never).error ?? "", /synthetic wallet tracking source/);
  });

  test("request and cursor refusals are unchanged", () => {
    const events = [1, 2, 3].map(slot => fixture("parity-cursor-" + slot, slot, trade(OWNER, "buy")));
    const store = refreshed(events);
    const next = pageOf(store, raw(events), { limit: 1 }).nextCursor!;
    for (const cursor of ["", "not-a-cursor", next + "A", next.slice(0, -1), 7, null]) {
      assert.match(parity(store, "alice", raw(events), { cursor: cursor as string }).error ?? "", /^WalletTrackingInputError invalid_cursor/);
    }
    track(store, "bob", OWNER);
    assert.match(parity(store, "bob", raw(events), { cursor: next }).error ?? "", /invalid_cursor/);
    for (const options of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { address: OWNER }, []]) {
      assert.match(parity(store, "alice", raw(events), options as TrackingPageOptions).error ?? "", /bad_request/);
    }
  });

  test("only events of listed items are replayed", t => {
    // Each event has its own observation time. That makes its checks countable.
    const events = Array.from({ length: 60 }, (_, i) =>
      fixture("parity-count-" + i, 1 + i, trade(i % 2 === 0 ? OWNER : STRANGER, "buy"), { observedAt: iso(epoch + 1000 + i) }));
    const store = refreshed(events);
    const checks = new Map<string, number>();
    const parse = Date.parse;
    t.mock.method(Date, "parse", (text: string) => { checks.set(text, (checks.get(text) ?? 0) + 1); return parse(text); });
    const page = walletActivityFeed(store, "alice", raw(events), { limit: 5 });
    const shown = new Set(page.items.map(item => item.provenance.slot));
    assert.deepEqual([...shown], [59, 57, 55, 53, 51]);
    for (const event of events) {
      const count = checks.get(event.observedAt)!;
      // Once for the snapshot check. Replaying an event checks it again.
      if (shown.has(event.slot)) assert.ok(count > 1, `slot ${event.slot} was replayed`);
      else assert.equal(count, 1, `slot ${event.slot} was checked once and not replayed`);
    }
  });

  test("owned() equals every page of list() at each size", () => {
    for (const size of [0, 1, 200, 201, 450]) {
      const store = new ListingStore({ enabled: true });
      // Equal creation times, so only the generation id orders the list.
      for (let i = 0; i < size; i++) track(store, "alice", address(3, i));
      for (let i = 0; i < 3; i++) track(store, "bob", address(3, i));
      const paged = oracleOwnWallets(store, "alice");
      const owned = store.owned("alice");
      assert.equal(owned.length, size);
      assert.deepStrictEqual(owned, paged);
      assert.ok(owned.every((wallet, i) => wallet === paged[i]), "the same frozen records");
      assert.deepEqual(owned.map(wallet => wallet.id), owned.map(wallet => wallet.id).sort());

      // One trade for every fourth wallet, across the old page boundaries.
      const events = Array.from({ length: Math.ceil(size / 4) }, (_, i) =>
        fixture("parity-size-" + i, 1 + (i % 7), trade(address(3, 4 * i), "buy")));
      store.refresh(raw(events));
      assert.equal(walk(store, raw(events), 60).items.length, events.length);
      store.lists = 0;
      store.wholes = 0;
      walletActivityFeed(store, "alice", raw(events));
      assert.deepEqual([store.lists, store.wholes], [0, 1], "the feed lists the wallets once");
    }
    // Different creation times come newest first, and a retired wallet leaves.
    const store = new WalletTrackingStore({ enabled: true });
    const draw = draws(7);
    const tracked = Array.from({ length: 230 }, (_, i) => track(store, "alice", address(4, i), epoch + draw(20)));
    for (let i = 0; i < 230; i += 9) assert.ok(store.remove("alice", tracked[i]!.id));
    const owned = store.owned("alice");
    assert.deepStrictEqual(owned, oracleOwnWallets(store, "alice"));
    assert.equal(owned.length, 204);
    assert.ok(owned.every((wallet, i) => i === 0 || wallet.createdAt <= owned[i - 1]!.createdAt));
  });

  test("owned() returns a copy that cannot change the store", () => {
    const store = new WalletTrackingStore({ enabled: true });
    track(store, "alice", OWNER);
    track(store, "alice", OTHER);
    const before = [...store.owned("alice")];
    const copy = store.owned("alice") as TrackedWallet[];
    assert.notEqual(copy, store.owned("alice"));
    copy.reverse().pop();
    assert.deepStrictEqual(store.owned("alice"), before);
    assert.deepStrictEqual(store.list("alice").items, before);
    assert.ok(before.every(wallet => Object.isFrozen(wallet)));
    // An edit shows on the next call. Nothing is held between calls.
    assert.ok(store.add("alice", { address: OWNER, label: "Renamed" }, epoch + 9, "rename"));
    assert.deepEqual(store.owned("alice").map(wallet => wallet.label).sort(), ["Renamed", "Watch"]);
  });

  test("owned() keeps each list private and refuses as list() does", () => {
    const store = new WalletTrackingStore({ enabled: true });
    const shared = track(store, "alice", OWNER);
    const alone = track(store, "alice", OTHER);
    const theirs = track(store, "bob", OWNER);
    assert.deepEqual(new Set(store.owned("alice")), new Set([shared, alone]));
    assert.deepEqual(store.owned("bob"), [theirs]);
    // A user with no list, an address and a tracking id all find nothing.
    for (const principal of ["carol", OWNER, shared.id]) assert.deepEqual(store.owned(principal), []);
    assert.equal(store.owned.length, 1, "a principal is the only argument");
    assert.ok(store.remove("bob", theirs.id));
    assert.deepEqual(store.owned("bob"), []);

    const disabled = new WalletTrackingStore({ enabled: false });
    const refused = [[disabled, "alice"], [disabled, ""],
      ...["", " alice", "a b", "x".repeat(201), null, undefined, 7, {}, ["alice"]].map(user => [store, user] as const)] as const;
    for (const [target, user] of refused) {
      const want = outcome(() => target.list(user as string));
      assert.equal(want.error, target === disabled ? "WalletTrackingInputError not_implemented: Wallet tracking is disabled"
        : "WalletTrackingInputError bad_request: Invalid tracking principal");
      assert.deepEqual(outcome(() => target.owned(user as string)), want);
      assert.deepEqual(parity(target, user as string, raw([])), want);
    }
  });
});
