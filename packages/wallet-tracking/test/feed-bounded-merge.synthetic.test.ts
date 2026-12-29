import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { decodeCursor, encodeCursor } from "@bark/api";
import {
  assertFixtureEvent, createProgramRegistry, FixtureReplaySource, prepareReplay, projectEvents,
  type EventSource, type FixtureEvent, type FixturePayload,
} from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import {
  isWalletAddress, walletActivityFeed, WalletTrackingInputError, WalletTrackingStore,
  type TrackedWallet, type TrackingPageOptions, type WalletActivity, type WalletActivityFeedItem,
  type WalletActivityFeedPage, type WalletActivityPage, type WalletFeedSide,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// Oracle. The feed before the bounded merge, copied byte for byte from
// origin/main 8525982e. Only its name changed (walletActivityFeed is
// oracleFeed here). It reads every page of every tracked wallet, then sorts.
// It predates the freshness and conflict reports, so its page type omits them.
// ---------------------------------------------------------------------------
type ListedPage = Omit<WalletActivityFeedPage, "freshness" | "conflicts" | "conflictsTruncated">;
interface TradeEvidence {
  readonly event: FixtureEvent;
  readonly side: WalletFeedSide;
  readonly trader: string | undefined;
}

const MAX_PAGE = 200;
const DEFAULT_PAGE = 50;
/** The tracking store's own maximum snapshot size. */
const MAX_SOURCE_EVENTS = 100000;

function fail(code: WalletTrackingInputError["code"], message: string): never {
  throw new WalletTrackingInputError(code, message);
}
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The store's occurrence identity within one chain: signature, source, kind and index. */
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
    // No user, address or visibility selector: the host binds the principal.
    fail("bad_request", "Invalid wallet activity feed request");
  }
  const limit = options.limit ?? DEFAULT_PAGE;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) fail("bad_request", "Invalid page limit");
  if (options.cursor !== undefined && typeof options.cursor !== "string") {
    fail("invalid_cursor", "Invalid or unavailable cursor");
  }
  return { limit, cursor: options.cursor };
}

/** Every current generation on the caller's own list, through the store's
 * owner-scoped listing. There is no reverse lookup from an address. */
function ownWallets(tracking: WalletTrackingStore, userId: string): readonly TrackedWallet[] {
  const wallets: TrackedWallet[] = [];
  let listed = tracking.list(userId, { limit: MAX_PAGE });
  wallets.push(...listed.items);
  while (listed.nextCursor !== undefined) {
    listed = tracking.list(userId, { limit: MAX_PAGE, cursor: listed.nextCursor });
    wallets.push(...listed.items);
  }
  return wallets;
}

/** Project one admitted event alone, as the store does for attribution, so
 * a malformed neighbour cannot change it. Failure is unknown evidence. */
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

/** The store's activity is the authority for existence and attribution. A
 * source event lends its side and mint only when it is the same finalized
 * occurrence with the same participant; otherwise both stay unknown. */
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

/** Read-only buy/sell feed across the host-bound user's own private tracking
 * list. The host supplies the trusted principal and the accepted synthetic
 * snapshot the store was refreshed from; nothing is fetched, retained,
 * signed, sent or copied. Launch and migration activity is not a trade and
 * is left out. Ordering is slot descending, then occurrence identifier, so
 * the result does not depend on source or list order; one occurrence appears
 * once. Order inside one slot is not a chronological claim. A snapshot with
 * conflicting finalized duplicates is refused, as the store refuses it. */
function oracleFeed(tracking: WalletTrackingStore, userId: string, source: EventSource,
  options: TrackingPageOptions = {}): ListedPage {
  if (!(tracking instanceof WalletTrackingStore)) throw new TypeError("Expected a wallet tracking store");
  // The store checks the enable flag and the principal before any read.
  const wallets = ownWallets(tracking, userId);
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
    // Every pair, so the verdict cannot depend on which duplicate arrived first.
    for (let i = start; i < end; i++) {
      for (let j = i + 1; j < end; j++) {
        if (!sameFinalizedFact(scoped[i]!, scoped[j]!)) throw new Error("Conflicting finalized wallet trade occurrence");
      }
    }
  }

  let coverage: Pick<WalletActivityFeedPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> =
    { coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown" };
  const observed: { readonly trackingId: string; readonly activity: WalletActivity }[] = [];
  const wanted: Record<string, true | undefined> = Object.create(null);
  for (const wallet of wallets) {
    let read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE });
    if (read === null) continue;
    coverage = { coverage: read.coverage, window: read.window, gaps: read.gaps, gapsTruncated: read.gapsTruncated,
      attributionCoverage: read.attributionCoverage };
    for (;;) {
      for (const activity of read.items) {
        if (activity.category !== "trade" || activity.address !== wallet.address) continue;
        observed.push({ trackingId: wallet.id, activity });
        wanted[activity.provenance.eventId] = true;
      }
      if (read.nextCursor === undefined) break;
      read = tracking.activity(userId, wallet.id, { limit: MAX_PAGE, cursor: read.nextCursor });
      if (read === null) break;
    }
  }

  const evidenceById: Record<string, TradeEvidence | undefined> = Object.create(null);
  if (observed.length > 0) {
    // The same replay preparation as the store: canonical identifiers, one event per identifier.
    for (const event of prepareReplay(detached).events) {
      if (event.chain !== tracking.chain || event.commitment !== "finalized" || wanted[event.id] !== true ||
          (event.payload.type !== "trade" && event.payload.type !== "pump-trade")) continue;
      const evidence = tradeEvidence(event);
      if (evidence !== null) evidenceById[event.id] = evidence;
    }
  }

  const merged = observed.map(({ trackingId, activity }) =>
    feedItem(trackingId, activity, evidenceById[activity.provenance.eventId]))
    .sort((a, b) => b.provenance.slot - a.provenance.slot || byText(a.id, b.id) ||
      byText(a.provenance.eventId, b.provenance.eventId) || byText(a.trackingId, b.trackingId));
  // The store merges legacy and qualified retries; an occurrence is still listed once if repeated.
  const unique = merged.filter((item, i) => i === 0 || item.id !== merged[i - 1]!.id);

  const scope = createHash("sha256").update("wallet-activity-feed\u0000" + tracking.chain + "\u0000" + userId).digest("hex");
  let from = 0;
  if (cursor !== undefined) {
    const position = decodeCursor(cursor, scope);
    let found = -1;
    if (position !== null && /^[a-f0-9]{64}$/.test(position)) {
      for (let i = 0; i < unique.length; i++) {
        if (unique[i]!.id === position) {
          found = i;
          break;
        }
      }
    }
    if (found < 0) fail("invalid_cursor", "Invalid or unavailable cursor");
    from = found + 1;
  }
  const slice = unique.slice(from, from + limit);
  return {
    synthetic: true, ...coverage, items: slice,
    ...(slice.length && from + slice.length < unique.length ? { nextCursor: encodeCursor(slice.at(-1)!.id, scope) } : {}),
  };
}
// ---------------------------------------------------------------------------

const programs = [...createProgramRegistry().values()];
const PUMP = programs.find(p => p.venue === "pumpfun")!.programId;
const SWAP = programs.find(p => p.venue === "pumpswap")!.programId;
const epoch = 1_800_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/** The feed's own cursor scope, so a test can name any position. */
const scopeOf = (user: string) => sha("wallet-activity-feed\u0000solana-localnet\u0000" + user);
const EMPTY = new FixtureReplaySource([]);
const INVALID_CURSOR = "WalletTrackingInputError invalid_cursor: Invalid or unavailable cursor";

/** A fixed 32-byte address built from two small numbers. Not key material; no ownership claim. */
function address(tag: number, n: number): string {
  const bytes = new Uint8Array(32).fill(5);
  bytes[0] = tag;
  bytes[1] = n & 0xff;
  bytes[2] = n >> 8;
  return encodeBase58(bytes);
}
const MINT = address(9, 0);

function fixture(signature: string, slot: number, payload: FixturePayload,
  overrides: Partial<Omit<FixtureEvent, "payload">> = {}): FixtureEvent {
  const migration = payload.type === "migration";
  const kind: FixtureEvent["kind"] = migration ? "graduation" : payload.type === "trade" ? "trade" : "launch";
  const base = {
    synthetic: true as const, signature, kind, source: migration ? "pumpswap" as const : "pumpfun" as const, slot, index: 0,
    blockTime: epoch + slot, observedAt: iso(epoch + slot + 1), commitment: "finalized" as const,
    chain: "solana-localnet", projectId: "project-merge", mint: MINT, programId: migration ? SWAP : PUMP,
    ...(migration ? { pool: address(11, 0) } : {}), ...overrides,
  };
  return { ...base, id: `${base.signature}:${base.source}:${base.kind}:${base.index}`, payload };
}
function trade(trader: string | undefined, side: "buy" | "sell" | undefined): FixturePayload {
  return { type: "trade", baseSize: 17n, quoteSize: 23n, ...(trader === undefined ? {} : { trader }),
    ...(side === undefined ? {} : { side }) };
}

/** xorshift32: every seeded store is reproducible from its start value alone. */
function draws(start: number): (bound: number) => number {
  let x = start >>> 0 || 1;
  return bound => {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    return x % bound;
  };
}
function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => value ??= make();
}

/** The real store, counting its `activity()` reads. */
class CountingStore extends WalletTrackingStore {
  reads = 0;
  override activity(userId: string, id: string, options?: TrackingPageOptions): WalletActivityPage | null {
    this.reads += 1;
    return super.activity(userId, id, options);
  }
}
type Counted = WalletTrackingStore & { reads: number };

interface Plan {
  /** Start value of the draws, and the address tag for this store's wallets. */
  readonly start: number;
  readonly wallets: number;
  readonly trades: (draw: (bound: number) => number, wallet: number) => number;
  /** Trades land in slots 1 to `slots`; a narrow range forces same-slot ties. */
  readonly slots: number;
  /** Adds launches, migrations, legacy retries and events the store must not attribute. */
  readonly mixed?: true;
}
interface World {
  readonly store: CountingStore;
  readonly events: readonly FixtureEvent[];
  /** The snapshot the store was refreshed from. */
  readonly source: FixtureReplaySource;
  /** Alice's list, in the store's list order. */
  readonly wallets: readonly TrackedWallet[];
  /** Launch and migration occurrences on Alice's wallets, which the merge reads past. */
  readonly passedOver: ReadonlySet<string>;
}

function history(store: WalletTrackingStore, user: string, wallet: TrackedWallet): WalletActivity[] {
  const seen: WalletActivity[] = [];
  let page = store.activity(user, wallet.id, { limit: MAX_PAGE });
  while (page !== null) {
    seen.push(...page.items);
    if (page.nextCursor === undefined) break;
    page = store.activity(user, wallet.id, { limit: MAX_PAGE, cursor: page.nextCursor });
  }
  return seen;
}

function world(plan: Plan): World {
  const draw = draws(plan.start);
  const store = new CountingStore({ enabled: true });
  const events: FixtureEvent[] = [];
  let serial = 0;
  const signature = () => `synthetic-merge-${plan.start}-${serial++}`;
  const owners = Array.from({ length: plan.wallets }, (_, i) => address(plan.start, i));
  for (const [i, owner] of owners.entries()) {
    // Random creation times make list order differ from address order.
    assert.ok(store.add("alice", { address: owner, label: "Watch " + i }, epoch + draw(1000), "alice-" + i));
    if (i % 3 === 0) assert.ok(store.add("bob", { address: owner, label: "Bob " + i }, epoch, "bob-" + i));
    const count = plan.trades(draw, i);
    for (let k = 0; k < count; k++) {
      const side = (["buy", "sell", undefined] as const)[draw(3)];
      events.push(fixture(signature(), 1 + draw(plan.slots), trade(owner, side),
        draw(2) === 0 ? {} : { transactionIndex: draw(8) }));
    }
  }
  if (plan.mixed) {
    // The first wallet launched 450 projects, all in slots above its own trades.
    for (let k = 0; k < 450; k++) {
      events.push(fixture(signature(), plan.slots + 10 + k, { type: "launch", creatorAddress: owners[0]! },
        { projectId: "project-launch-" + k, mint: address(200, k) }));
    }
    // The second wallet's migrations sit between its trades.
    for (let k = 0; k < 12; k++) {
      events.push(fixture(signature(), 1 + draw(plan.slots),
        { type: "migration", fromCurve: address(12, 0), actorAddress: owners[1]! },
        { projectId: "project-migration-" + k, mint: address(201, k) }));
    }
    for (let k = 0; k < 40; k++) events.push(fixture(signature(), 1 + draw(plan.slots), trade(address(202, k), "buy")));
    for (let k = 0; k < 20; k++) events.push(fixture(signature(), 1 + draw(plan.slots), trade(undefined, "sell")));
    for (let k = 0; k < 20; k++) {
      events.push(fixture(signature(), 1 + draw(plan.slots), trade(owners[draw(plan.wallets)], "buy"), { chain: "solana-devnet" }));
      events.push(fixture(signature(), 1 + draw(plan.slots), trade(owners[draw(plan.wallets)], "sell"), { commitment: "confirmed" }));
    }
    // Legacy-identifier retries: the same finalized fact again, observed later.
    const attributed = events.filter(event => event.payload.type === "trade" && event.payload.trader !== undefined &&
      owners.includes(event.payload.trader) && event.chain === "solana-localnet" && event.commitment === "finalized");
    for (let k = 0; k < 15; k++) {
      const original = attributed[draw(attributed.length)]!;
      events.push({ ...original, id: original.signature + ":" + original.index, observedAt: iso(epoch + plan.slots + 900) });
    }
  }
  const source = new FixtureReplaySource(events);
  store.refresh(source);
  const wallets: TrackedWallet[] = [];
  let listed = store.list("alice", { limit: MAX_PAGE });
  wallets.push(...listed.items);
  while (listed.nextCursor !== undefined) {
    listed = store.list("alice", { limit: MAX_PAGE, cursor: listed.nextCursor });
    wallets.push(...listed.items);
  }
  assert.equal(wallets.length, plan.wallets);
  const passedOver = new Set<string>();
  for (const wallet of wallets) {
    for (const activity of history(store, "alice", wallet)) if (activity.category !== "trade") passedOver.add(activity.id);
  }
  store.reads = 0;
  return { store, events, source, wallets, passedOver };
}

/** One wallet with 2000 trades over a sparse window: ten store pages, same-slot ties and more than 200 gaps. */
const deep = once(() => world({ start: 1, wallets: 1, trades: () => 2000, slots: 6000 }));
/** 300 wallets with 0 to 10 trades each, packed into 400 slots so wallets share slots. */
const wide = once(() => world({ start: 2, wallets: 300, trades: draw => draw(11), slots: 400 }));
/** 17 wallets: every fourth one holds 300 to 699 trades and the rest hold 0 to 59. */
const skewed = once(() => world({ start: 3, wallets: 17, slots: 1000,
  trades: (draw, i) => i % 4 === 0 ? 300 + draw(400) : draw(60) }));
/** Nine wallets, with launches, migrations, legacy retries and events the store does not attribute to them. */
const mixed = once(() => world({ start: 4, wallets: 9, slots: 500, mixed: true,
  trades: (draw, i) => i === 2 ? 0 : 20 + draw(80) }));

interface Run {
  readonly outcome: string;
  readonly page: ListedPage | undefined;
  readonly reads: number;
}
function described(error: unknown): string {
  if (error instanceof WalletTrackingInputError) return `${error.name} ${error.code}: ${error.message}`;
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function run(store: Counted, read: () => ListedPage): Run {
  store.reads = 0;
  try {
    const page = read();
    return { outcome: JSON.stringify(page), page, reads: store.reads };
  } catch (error) {
    return { outcome: described(error), page: undefined, reads: store.reads };
  }
}
/** The listing alone. These worlds hold no contradiction, and none of them passes a clock at all. */
function listing({ freshness, conflicts, conflictsTruncated, ...page }: WalletActivityFeedPage): ListedPage {
  assert.deepEqual([conflicts, conflictsTruncated], [[], false]);
  assert.ok(freshness.reasons.includes("clock-missing") && freshness.level !== "current");
  return page;
}
/** One request to both feeds: a byte-identical listing, or the same refusal. */
function differential(store: Counted, user: string, source: EventSource, options: TrackingPageOptions = {}) {
  const want = run(store, () => oracleFeed(store, user, source, options));
  const got = run(store, () => listing(walletActivityFeed(store, user, source, options)));
  assert.equal(got.outcome, want.outcome);
  assert.deepStrictEqual(got.page, want.page);
  for (const item of got.page?.items ?? []) assert.ok(Object.isFrozen(item));
  return { ...got, oracleReads: want.reads };
}
/** Every page in turn, each checked against the oracle. Returns the listed identifiers. */
function walk(store: Counted, user: string, source: EventSource, limit: number): string[] {
  const listed: string[] = [];
  let cursor: string | undefined;
  do {
    const { page } = differential(store, user, source, { limit, ...(cursor === undefined ? {} : { cursor }) });
    assert.ok(page);
    listed.push(...page.items.map(item => item.id));
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return listed;
}
/** The item prompt's first-page bound on store reads. */
const promptBound = (wallets: number, limit: number) => wallets * Math.ceil((limit + 1) / MAX_PAGE) + wallets;
/** A merge that consumes `consumed` store items reads each wallet's first page, then one page per 200 consumed. */
const mergeBound = (wallets: number, consumed: number) => wallets + Math.floor(consumed / MAX_PAGE);

describe("wallet activity feed bounded merge", () => {
  test("page one matches the old feed within the read bound", () => {
    for (const make of [deep, wide, skewed]) {
      const { store, wallets } = make();
      for (const limit of [1, 2, 50, 198, 199, 200]) {
        const { page, reads, oracleReads } = differential(store, "alice", EMPTY, { limit });
        assert.equal(page?.items.length, limit);
        assert.ok(reads <= promptBound(wallets.length, limit), `${reads} reads for limit ${limit}`);
        assert.ok(reads <= mergeBound(wallets.length, limit + 1), `${reads} reads for limit ${limit}`);
        assert.ok(reads <= oracleReads);
      }
      const fallback = differential(store, "alice", EMPTY);
      assert.equal(fallback.page?.items.length, 50);
      assert.ok(fallback.reads <= promptBound(wallets.length, 50));
    }
    // The old feed read all ten deep-wallet pages, whatever the page size.
    const single = differential(deep().store, "alice", EMPTY, { limit: 50 });
    assert.deepEqual([single.reads, single.oracleReads], [1, 10]);
    const edge = differential(deep().store, "alice", EMPTY, { limit: 199 });
    assert.deepEqual([edge.reads, edge.oracleReads], [2, 10]);
    // Another principal sees only its own generations.
    const bob = differential(wide().store, "bob", EMPTY, { limit: 200 }).page!;
    const alice = new Set(wide().wallets.map(wallet => wallet.id));
    assert.ok(bob.items.length > 0 && bob.items.every(item => !alice.has(item.trackingId)));
  });

  test("page one with full evidence matches at scale", () => {
    for (const make of [deep, wide]) {
      const { store, wallets, source } = make();
      const { page, reads } = differential(store, "alice", source, { limit: 200 });
      const sides = new Set(page!.items.map(item => item.side));
      assert.deepEqual([...sides].sort(), ["buy", "sell", "unknown"]);
      assert.ok(page!.items.every(item => item.mint === MINT));
      assert.ok(reads <= promptBound(wallets.length, 200));
    }
  });

  test("later pages match the old feed at every depth", () => {
    const { store } = deep();
    const scope = scopeOf("alice");
    const full = walk(store, "alice", EMPTY, 200);
    assert.equal(full.length, 2000);
    assert.equal(new Set(full).size, 2000);
    assert.deepEqual(walk(store, "alice", EMPTY, 50), full);
    for (const position of [0, 1, 198, 199, 200, 201, 997, 1998, 1999]) {
      for (const limit of [1, 50, 200]) {
        const { page, reads } = differential(store, "alice", EMPTY, { limit, cursor: encodeCursor(full[position]!, scope) });
        assert.deepEqual(page!.items.map(item => item.id), full.slice(position + 1, position + 1 + limit));
        // A later page reads only to its own depth, never the whole history.
        assert.ok(reads <= mergeBound(1, position + 1 + limit + 1), `${reads} reads at ${position}`);
      }
    }
    for (const [make, limit] of [[wide, 0], [skewed, 97]] as const) {
      const { store: other, wallets } = make();
      const listed = walk(other, "alice", EMPTY, 200);
      if (limit > 0) assert.deepEqual(walk(other, "alice", EMPTY, limit), listed);
      for (let position = 0; position < listed.length; position += 211) {
        const { reads } = differential(other, "alice", EMPTY, { limit: 9, cursor: encodeCursor(listed[position]!, scope) });
        assert.ok(reads <= mergeBound(wallets.length, position + 1 + 9 + 1), `${reads} reads at ${position}`);
      }
    }
  });

  test("launches and migrations are read past and never listed", () => {
    const { store, wallets, source, passedOver } = mixed();
    assert.ok(passedOver.size === 462, `${passedOver.size} launch and migration occurrences`);
    for (const limit of [1, 10, 50, 200]) {
      const { page, reads } = differential(store, "alice", source, { limit });
      assert.ok(page!.items.length > 0 && page!.items.every(item => !passedOver.has(item.id)));
      assert.ok(reads <= mergeBound(wallets.length, limit + 1 + passedOver.size), `${reads} reads for limit ${limit}`);
    }
    // The creator's first trade follows 450 launches: two more pages for that wallet, none for the rest.
    assert.equal(differential(store, "alice", source, { limit: 1 }).reads, wallets.length + 2);
    const listed = walk(store, "alice", EMPTY, 50);
    assert.equal(new Set(listed).size, listed.length);
    assert.ok(listed.every(id => !passedOver.has(id)));
    differential(store, "bob", source, { limit: 200 });
  });

  test("unknown and unavailable evidence stay distinct and match", () => {
    const { store, events, source } = mixed();
    const full = differential(store, "alice", source, { limit: 200 }).page!;
    assert.deepEqual([...new Set(full.items.map(item => item.side))].sort(), ["buy", "sell", "unknown"]);
    assert.ok(full.items.every(item => item.mint === MINT));
    // No source event: side and mint are unknown for every item, never inferred.
    const bare = differential(store, "alice", EMPTY, { limit: 200 }).page!;
    assert.deepEqual(bare.items.map(item => item.id), full.items.map(item => item.id));
    assert.ok(bare.items.every(item => item.side === "unknown" && item.mint === "unknown"));
    // Source events that are missing, moved or reslotted leave only the affected items unknown.
    const retried = new Set(events.filter(event => event.id === event.signature + ":" + event.index).map(event => event.signature));
    const variants = [
      events.filter((_, i) => i % 2 === 0),
      events.map((event, i) => i % 3 === 0 && !retried.has(event.signature) ? { ...event, slot: event.slot + 1 } : event),
      events.map((event, i) => i % 4 === 0 ? { ...event, chain: "solana-devnet" } : event),
    ];
    for (const variant of variants) {
      const page = differential(store, "alice", new FixtureReplaySource(variant), { limit: 200 }).page!;
      assert.deepEqual(page.items.map(item => item.id), full.items.map(item => item.id));
      assert.ok(page.items.some(item => item.mint === "unknown") && page.items.some(item => item.mint === MINT));
      assert.ok(page.items.every(item => item.side === "unknown" || item.mint === MINT));
    }
    // Store coverage passes through unchanged: partial, attribution unknown, and gaps truncated past 200.
    assert.deepEqual([full.coverage, full.attributionCoverage], ["partial", "unknown"]);
    assert.equal(differential(deep().store, "alice", EMPTY, { limit: 1 }).page!.gapsTruncated, true);
    assert.equal(differential(wide().store, "alice", EMPTY, { limit: 1 }).page!.gapsTruncated, false);
    // A store with no observed window has unknown coverage. An empty feed is not inactivity.
    const fresh = new CountingStore({ enabled: true });
    assert.ok(fresh.add("alice", { address: address(5, 1), label: "Watch" }, epoch, "fresh"));
    const devnet = new CountingStore({ enabled: true });
    assert.ok(devnet.add("alice", { address: address(5, 1), label: "Watch" }, epoch, "devnet"));
    devnet.refresh(new FixtureReplaySource([fixture("synthetic-merge-devnet", 3, trade(address(5, 1), "buy"),
      { chain: "solana-devnet" })]));
    for (const unobserved of [fresh, devnet]) {
      const page = differential(unobserved, "alice", source).page!;
      assert.deepEqual(page, { synthetic: true, coverage: "unknown", window: null, gaps: [], gapsTruncated: false,
        attributionCoverage: "unknown", items: [] });
    }
  });

  test("refusals keep their codes and bad cursors read nothing", () => {
    const { store, wallets } = skewed();
    const scope = scopeOf("alice");
    const first = differential(store, "alice", EMPTY, { limit: 3 }).page!;
    const top = first.items[0]!.id;
    const malformed: unknown[] = ["", "not-a-cursor", first.nextCursor + "A", first.nextCursor!.slice(0, -1),
      "x".repeat(5000), encodeCursor(top.toUpperCase(), scope), encodeCursor("not-hex", scope),
      encodeCursor(top, scopeOf("bob")), encodeCursor(top, "list"), 7, null];
    for (const cursor of malformed) {
      const refused = differential(store, "alice", EMPTY, { limit: 3, cursor: cursor as string });
      assert.equal(refused.outcome, INVALID_CURSOR);
      assert.equal(refused.reads, 0);
      // The old feed read every wallet before refusing a cursor string.
      assert.ok(typeof cursor !== "string" || refused.oracleReads >= wallets.length);
    }
    // Well-formed positions that name no listed trade are refused after the walk, as before.
    const launch = [...mixed().passedOver][0]!;
    for (const [where, cursor] of [[store, encodeCursor("f".repeat(64), scope)],
      [mixed().store, encodeCursor(launch, scope)]] as const) {
      assert.equal(differential(where, "alice", EMPTY, { cursor }).outcome, INVALID_CURSOR);
    }
    for (const options of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { limit: Number.NaN }, { address: address(3, 0) },
      { userId: "bob" }, [], new Date(0), { [Symbol("limit")]: 1 }]) {
      const refused = differential(store, "alice", EMPTY, options as TrackingPageOptions);
      assert.equal(refused.outcome, "WalletTrackingInputError bad_request: " +
        (typeof (options as { limit?: unknown }).limit === "number" ? "Invalid page limit" : "Invalid wallet activity feed request"));
      assert.equal(refused.reads, 0);
    }
    for (const principal of ["", " alice", "x".repeat(201)]) {
      assert.match(differential(store, principal, EMPTY).outcome, /bad_request: Invalid tracking principal/);
    }
    const disabled = new CountingStore({ enabled: false });
    assert.match(differential(disabled, "alice", EMPTY).outcome, /not_implemented/);
    // A deleted generation's cursor is unavailable in both feeds.
    const small = new CountingStore({ enabled: true });
    const gone = small.add("alice", { address: address(6, 1), label: "Gone" }, epoch + 1, "gone")!;
    assert.ok(small.add("alice", { address: address(6, 2), label: "Kept" }, epoch, "kept"));
    const pair = [fixture("synthetic-merge-pair-1", 1, trade(address(6, 2), "buy")),
      fixture("synthetic-merge-pair-2", 2, trade(address(6, 1), "sell"))];
    small.refresh(new FixtureReplaySource(pair));
    const before = differential(small, "alice", EMPTY, { limit: 1 }).page!;
    assert.equal(before.items[0]?.trackingId, gone.id);
    assert.ok(small.remove("alice", gone.id));
    assert.equal(differential(small, "alice", EMPTY, { cursor: before.nextCursor }).outcome, INVALID_CURSOR);
  });

  test("scripted copies, slot repeats and lost pages match the old feed", () => {
    const { store, lanes } = scriptedWorld();
    const full = walk(store, "alice", EMPTY, 200);
    const x = sha("scripted:x");
    const y = sha("scripted:y");
    assert.equal(full.filter(id => id === x).length, 1);
    assert.equal(full.filter(id => id === y).length, 1);
    const scope = scopeOf("alice");
    const page = differential(store, "alice", EMPTY, { limit: 200 }).page!;
    const after = encodeCursor(full[full.indexOf(x) - 1]!, scope);
    const kept = differential(store, "alice", EMPTY, { limit: 1, cursor: after }).page!.items[0]!;
    assert.equal(kept.id, x);
    // Copies of one occurrence keep the lowest source event, then the lowest generation.
    assert.equal(kept.provenance.eventId, "synthetic-scripted-x-1:pumpfun:trade:0");
    assert.equal(kept.trackingId, [lanes.a.id, lanes.b.id].sort()[0]);
    // The third wallet's second page is lost, so its listed trades end with its first page.
    assert.equal(full.filter(id => cOwned.has(id)).length, 196);
    // The fourth wallet's first read is lost, so coverage is the third wallet's.
    assert.deepEqual(page.window, { from: 3, to: 998 });
    assert.equal(page.gapsTruncated, true);
    for (const limit of [3, 7]) assert.deepEqual(walk(store, "alice", EMPTY, limit), full);
    for (const id of full) differential(store, "alice", EMPTY, { limit: 1, cursor: encodeCursor(id, scope) });
  });

  test("a store page out of merge order fails closed", () => {
    for (const [items, limit] of [
      // Inside one page: slot 5 is listed before slot 9.
      [[scripted("late", 5, LANE_OWNER), scripted("early", 9, LANE_OWNER)], 1],
      // Across pages: the second page starts above the last slot of the first.
      [[...Array.from({ length: 200 }, (_, k) => scripted("run-" + k, 1000 - k, LANE_OWNER)), scripted("jump", 900, LANE_OWNER)], 200],
    ] as const) {
      const store = new ScriptedStore({ enabled: true });
      const tracked = store.add("alice", { address: LANE_OWNER, label: "Lane" }, epoch, "lane")!;
      store.scripts[tracked.id] = { items, coverage: PARTIAL };
      assert.throws(() => walletActivityFeed(store, "alice", EMPTY, { limit }), /Wallet activity is out of order/);
      // The old feed sorted such a page silently; the merge refuses it instead.
      assert.ok(oracleFeed(store, "alice", EMPTY, { limit }).items.length > 0);
    }
  });
});

// ---------------------------------------------------------------------------
// A store whose pages are scripted, for cases the real store never produces.
// ---------------------------------------------------------------------------
type Coverage = Pick<WalletActivityPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage" |
  "conflicts" | "conflictsTruncated">;
interface Script {
  readonly items: readonly WalletActivity[];
  readonly coverage: Coverage;
  /** This store page (from 0) answers null, as for a generation removed mid-read. */
  readonly lostPage?: number;
}
const PARTIAL: Coverage = { coverage: "partial", window: { from: 1, to: 1000 }, gaps: [], gapsTruncated: false,
  attributionCoverage: "unknown", conflicts: [], conflictsTruncated: false };
const LANE_OWNER = address(7, 7);

class ScriptedStore extends WalletTrackingStore {
  reads = 0;
  readonly scripts: Record<string, Script> = Object.create(null);
  override activity(userId: string, id: string, options: TrackingPageOptions = {}): WalletActivityPage | null {
    this.reads += 1;
    const script = this.get(userId, id) === null ? undefined : this.scripts[id];
    if (script === undefined) return null;
    const limit = options.limit ?? 50;
    const from = options.cursor === undefined ? 0 : Number(options.cursor.slice("scripted-".length));
    if (script.lostPage !== undefined && script.lostPage * limit === from) return null;
    return { synthetic: true, ...structuredClone(script.coverage), items: script.items.slice(from, from + limit),
      ...(from + limit < script.items.length ? { nextCursor: "scripted-" + (from + limit) } : {}) };
  }
}

function scripted(label: string, slot: number, owner: string,
  extra: { readonly eventId?: string; readonly category?: WalletActivity["category"] } = {}): WalletActivity {
  return Object.freeze({
    synthetic: true as const, id: sha("scripted:" + label), category: extra.category ?? "trade", projectId: "project-scripted",
    address: owner, blockTime: epoch + slot,
    provenance: Object.freeze({
      eventId: extra.eventId ?? `synthetic-scripted-${label}:pumpfun:trade:0`, source: "pumpfun", programId: PUMP,
      chain: "solana-localnet" as const, commitment: "finalized" as const, slot, observedAt: iso(epoch + slot + 1),
    }),
    coverage: "observed" as const,
  });
}
/** The store's own order inside one wallet; equal keys keep their scripted order. */
function stored(items: readonly WalletActivity[]): WalletActivity[] {
  return [...items].sort((a, b) => b.provenance.slot - a.provenance.slot || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
const cOwned = new Set(Array.from({ length: 230 }, (_, k) => sha("scripted:c" + k)));

function scriptedWorld() {
  const store = new ScriptedStore({ enabled: true });
  const A = address(8, 1);
  const B = address(8, 2);
  const C = address(8, 3);
  const D = address(8, 4);
  const add = (owner: string, created: number) => store.add("alice", { address: owner, label: "Scripted" }, created, owner)!;
  const lanes = { a: add(A, epoch + 4), b: add(B, epoch + 3), c: add(C, epoch + 2), d: add(D, epoch + 1) };
  const x = (owner: string, copy: number) => scripted("x", 801, owner, { eventId: `synthetic-scripted-x-${copy}:pumpfun:trade:0` });
  // Three copies of one occurrence straddle the first wallet's page boundary, with the highest source event first.
  const a = [...Array.from({ length: 260 }, (_, k) => k).filter(k => k < 198 || k > 200)
    .map(k => scripted("a" + k, 1000 - k, A)), x(A, 3), x(A, 1), x(A, 2)];
  // The second wallet repeats that occurrence. It also lists one at slot 700, which the third wallet repeats at 699.
  const b = [x(B, 1), scripted("y", 700, B), scripted("b650", 650, B), scripted("b640", 640, B),
    ...Array.from({ length: 21 }, (_, k) => scripted("b" + k, 900 - 7 * k, B))];
  const c = [scripted("y", 699, C), scripted("foreign", 698, B),
    scripted("launch", 697, C, { category: "launch" }), scripted("migration", 696, C, { category: "migration" }),
    ...Array.from({ length: 230 }, (_, k) => scripted("c" + k, 600 - k, C))];
  store.scripts[lanes.a.id] = { items: stored(a), coverage: PARTIAL };
  store.scripts[lanes.b.id] = { items: stored(b), coverage: { ...PARTIAL, window: { from: 2, to: 999 },
    gaps: [{ from: 5, to: 6, status: "unknown" }] } };
  store.scripts[lanes.c.id] = { items: stored(c), lostPage: 1, coverage: { ...PARTIAL, window: { from: 3, to: 998 },
    gaps: [{ from: 7, to: 9, status: "unknown" }], gapsTruncated: true } };
  store.scripts[lanes.d.id] = { items: [scripted("d", 10, D)], lostPage: 0, coverage: { ...PARTIAL, window: { from: 4, to: 997 } } };
  return { store, lanes };
}
