/**
 * Read-only freshness audit of one user's wallet activity feed. It answers four questions for
 * each address that the host expects on that user's private list:
 *
 * 1. Address: is it a well-formed address (isWalletAddress), named once, and on the list?
 * 2. Feed: how old is its newest trade in walletActivityFeed at the time `asOf`?
 * 3. Statistics: do the supplied fills pass walletStats, and do they reach as far as the feed?
 * 4. Release: does walletTrackingReleaseStatus still hold the whole feature back?
 *
 * A quiet wallet and a lagging feed look the same from the feed alone. The fills are the
 * second witness: whichever side stops earlier is reported as the one behind.
 *
 * Every finding has one kind, and the kinds stay apart in the status:
 * - "contradiction": an input is malformed, ambiguous, or disagrees with another input;
 * - "gap": evidence needed for the answer was not seen;
 * - "stale": everything was seen, and it is too old;
 * - "release": the feature itself is not released.
 *
 * Absent evidence is a gap, never a pass and never proof that a wallet is inactive. Malformed
 * addresses are counted and located by position, but never echoed: a pasted secret must not
 * travel into a report. The caller supplies the clock. Nothing is fetched, kept, signed or sent.
 *
 * The report covers one user's private list, so it is exactly as private as the feed. The host binds
 * the principal, as it does for walletActivityFeed. "fresh" describes observed evidence only;
 * it is not a signal, rating or recommendation.
 */
import type { EventSource, FixtureEvent } from "@bark/projection";
import { walletActivityFeed, type WalletActivityFeedItem, type WalletActivityFeedPage } from "./activity-feed.js";
import { isWalletAddress, walletTrackingReleaseStatus, WalletTrackingInputError, type WalletTrackingStore } from "./store.js";
import type { TrackingChain } from "./types.js";
import { walletStats, type WalletStats, type WalletStatsFill } from "./wallet-stats.js";

export type WalletFeedFindingKind = "contradiction" | "gap" | "stale" | "release";

/** Findings about one supplied address, with their kinds. The key order is the report order. */
export const WALLET_FEED_PROBLEM_KINDS = Object.freeze({
  /** Not a canonical 32-byte base58 address. */
  "invalid-address": "contradiction",
  /** The same address was supplied more than once. */
  "duplicate-address": "contradiction",
  /** Well formed, but not on this user's list. The feed cannot cover it, and its fills are not read. */
  "not-tracked": "gap",
  /** Tracked, with no trade in the audited part of the feed. This is not evidence of inactivity. */
  "no-observed-trade": "gap",
  /** A trade is stamped, or was first observed, after `asOf`. */
  "future-trade": "contradiction",
  /** The newest trade is older than `maxAgeSeconds`. */
  "stale-feed": "stale",
  /** walletStats refused this wallet's fills, so it has no statistics. */
  "fills-refused": "contradiction",
  /** The newest fill is stamped after `asOf`. */
  "future-fill": "contradiction",
  /** The newest fill is later than the newest trade in the audited part of the feed. */
  "feed-behind-fills": "gap",
  /** The feed has a trade later than every fill, so the statistics miss it. */
  "stats-behind-feed": "gap",
} as const satisfies Record<string, WalletFeedFindingKind>);
export type WalletFeedProblem = keyof typeof WALLET_FEED_PROBLEM_KINDS;

/** Every finding, in the order of `flags`: address findings first, then those of the whole feed. */
export const WALLET_FEED_FLAG_KINDS = Object.freeze({
  ...WALLET_FEED_PROBLEM_KINDS,
  /** The user tracks a wallet that no supplied address names. */
  "unaudited-wallet": "gap",
  /** A fill belongs to no supplied address on this user's list. */
  "unmatched-fill": "contradiction",
  /** Block times run against slot order, or differ inside one slot. */
  "block-time-contradiction": "contradiction",
  /** A trade has no bound mint. Either the source is not the snapshot the store was refreshed
   * from, or the recorded mint is not an address. */
  "unbound-trade": "gap",
  /** The feed holds more trades than `maxTrades`. The newest ones were audited. */
  "feed-truncated": "gap",
  /** The store reports no observation window at all. */
  "coverage-unknown": "gap",
  /** Slots inside the window were not observed. */
  "slot-gaps": "gap",
  "release-unavailable": "release",
} as const satisfies Record<string, WalletFeedFindingKind>);
export type WalletFeedFlag = keyof typeof WALLET_FEED_FLAG_KINDS;

const PROBLEMS = Object.keys(WALLET_FEED_PROBLEM_KINDS) as readonly WalletFeedProblem[];
const FLAGS = Object.keys(WALLET_FEED_FLAG_KINDS) as readonly WalletFeedFlag[];

export interface WalletTrackingFeedAuditInput {
  readonly tracking: WalletTrackingStore;
  /** The trusted principal the host has bound. */
  readonly userId: string;
  /** The accepted synthetic snapshot the store was refreshed from. It is read once. */
  readonly source: EventSource;
  /** The addresses that the host expects on the user's list, in any order. */
  readonly addresses: readonly string[];
  /** Observed fills of those wallets, in any order, for walletStats. */
  readonly fills: readonly WalletStatsFill[];
  /** The one denomination walletStats reports in. */
  readonly quoteMint: string;
  /** The audit clock, in integer Unix seconds. */
  readonly asOf: number;
  /** How old a wallet's newest trade may be. A trade of exactly this age is still fresh. */
  readonly maxAgeSeconds: number;
  /** How many of the newest trades to audit, from 1 to 10000. The default is 1000. */
  readonly maxTrades?: number;
}

/** "future" wins over the others, since two clocks that disagree cannot date anything. "unknown" means
 * that no trade was observed. */
export type WalletFeedFreshness = "fresh" | "stale" | "future" | "unknown";

/** What the audited trades say about time:
 * - unknown: there are no trades;
 * - contradicted: some block times run against slot order, or differ inside one slot;
 * - shared-slots: some trades share a slot, and their order inside it is not chronological;
 * - chronological: every trade has its own slot, and block times agree with slot order. */
export type WalletFeedOrder = "unknown" | "contradicted" | "shared-slots" | "chronological";

/** Worst finding first: "flagged" (contradiction), "incomplete" (gap), "stale". "fresh" means
 * that none of these was found; it says nothing about release. "empty" means that no address
 * and no fill was supplied and the user tracks nothing, so nothing was audited. */
export type WalletTrackingFeedAuditStatus = "empty" | "flagged" | "incomplete" | "stale" | "fresh";

export interface WalletFeedAuditRow {
  /** Position in the supplied addresses. */
  readonly position: number;
  /** Null for a malformed address, whose value is not repeated here. */
  readonly address: string | null;
  readonly tracked: boolean;
  readonly freshness: WalletFeedFreshness;
  /** This wallet's trades in the audited part of the feed. */
  readonly trades: number;
  /** Latest block time among those trades, which need not be the highest slot. */
  readonly newestTradeAt: number | null;
  /** `asOf - newestTradeAt`, so negative for a trade stamped after `asOf`. */
  readonly ageSeconds: number | null;
  /** Null for a malformed or untracked address, and when the fills were refused. */
  readonly stats: WalletStats | null;
  /** In WALLET_FEED_PROBLEM_KINDS order. */
  readonly problems: readonly WalletFeedProblem[];
}

export interface WalletFeedAuditTotals
  extends Pick<WalletActivityFeedPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> {
  /** Audited trades of every wallet on the list. `fresh`, `stale` and `future` add up to it. */
  readonly trades: number;
  readonly fresh: number;
  readonly stale: number;
  readonly future: number;
  /** More trades exist than were audited. */
  readonly truncated: boolean;
  readonly newestTradeAt: number | null;
  readonly oldestTradeAt: number | null;
  readonly order: WalletFeedOrder;
  /** Neighbouring trades whose block times contradict their slots. */
  readonly blockTimeContradictions: number;
  /** Trades without an observed direction. Counted only: a trade can be dated without one. */
  readonly unknownSides: number;
  readonly unboundTrades: number;
}

export interface WalletTrackingFeedAudit {
  readonly synthetic: true;
  readonly status: WalletTrackingFeedAuditStatus;
  /** True exactly when `flags` is empty. The release gate alone keeps it false today. */
  readonly releasable: boolean;
  readonly release: ReturnType<typeof walletTrackingReleaseStatus>;
  /** Each finding once, in WALLET_FEED_FLAG_KINDS order. */
  readonly flags: readonly WalletFeedFlag[];
  readonly chain: TrackingChain;
  readonly asOf: number;
  readonly maxAgeSeconds: number;
  readonly addresses: {
    readonly supplied: number;
    readonly malformed: number;
    /** Well-formed addresses, each counted once. */
    readonly distinct: number;
    /** Distinct addresses on the user's list. */
    readonly tracked: number;
  };
  readonly feed: WalletFeedAuditTotals;
  /** One row per supplied address, in input order. */
  readonly wallets: readonly WalletFeedAuditRow[];
  /** Tracked addresses that no supplied address names, sorted. */
  readonly unaudited: readonly string[];
  readonly unmatchedFills: number;
}

type ByAddress<T> = Record<string, T | undefined>;
type Held<Code extends string> = Partial<Record<Code, boolean>>;
/** A row without its place in the input, so a repeated address is worked out once. */
type Assessment = Omit<WalletFeedAuditRow, "position" | "problems"> & { readonly held: Held<WalletFeedProblem> };

const MAX_TIME = 253402041599;
const MAX_PAGE = 200;
/** The tracking store's own maximum size, applied to both supplied lists. */
const MAX_SUPPLIED = 100000;
const DEFAULT_TRADES = 1000;
/** Every page of the feed walks it from the top again, so the audit is bounded. */
const MAX_TRADES = 10000;
const requiredKeys = ["tracking", "userId", "source", "addresses", "fills", "quoteMint", "asOf", "maxAgeSeconds"] as const;
const inputKeys: readonly string[] = [...requiredKeys, "maxTrades"];
/** Keyed by every state the gate can report, so a new state does not compile until it is judged here. */
const RELEASE_HELD: Readonly<Record<ReturnType<typeof walletTrackingReleaseStatus>["state"], boolean>> = { unavailable: true };

function fail(message: string): never {
  throw new WalletTrackingInputError("bad_request", message);
}
function seconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIME;
}
function byAddress<T>(): ByAddress<T> {
  return Object.create(null) as ByAddress<T>;
}

/** Reads each field once and refuses an unknown key, so a misspelled limit is not ignored. */
function checkedInput(input: WalletTrackingFeedAuditInput): Required<WalletTrackingFeedAuditInput> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
      !Reflect.ownKeys(input).every(key => typeof key === "string" && inputKeys.includes(key))) {
    fail("Invalid wallet feed audit input");
  }
  const { tracking, userId, source, addresses, fills, quoteMint, asOf, maxAgeSeconds, maxTrades = DEFAULT_TRADES } = input;
  if (!source || source.synthetic !== true || typeof source.read !== "function") fail("Expected synthetic wallet tracking source");
  if (!Array.isArray(addresses) || addresses.length > MAX_SUPPLIED) fail("Invalid wallet feed audit addresses");
  if (!Array.isArray(fills) || fills.length > MAX_SUPPLIED) fail("Invalid wallet feed audit fills");
  if (!isWalletAddress(quoteMint)) fail("Invalid wallet feed audit quote mint");
  if (!seconds(asOf) || !seconds(maxAgeSeconds)) fail("Invalid wallet feed audit time");
  if (!Number.isSafeInteger(maxTrades) || maxTrades < 1 || maxTrades > MAX_TRADES) fail("Invalid wallet feed audit limit");
  // Array.from visits holes too, so an absent entry counts as a malformed one.
  return { tracking, userId, source, addresses: Array.from(addresses), fills: Array.from(fills), quoteMint, asOf, maxAgeSeconds, maxTrades };
}

/** The newest trades of the feed, across its pages, from a single read of the source. The feed
 * checks the store, the enable flag and the principal before that read. */
function newestTrades(tracking: WalletTrackingStore, userId: string, source: EventSource, maxTrades: number): {
  readonly first: WalletActivityFeedPage; readonly trades: readonly WalletActivityFeedItem[]; readonly truncated: boolean;
} {
  let snapshot: readonly FixtureEvent[] | undefined;
  const pinned: EventSource = { synthetic: true, read: () => snapshot ??= source.read() };
  const first = walletActivityFeed(tracking, userId, pinned, { limit: Math.min(MAX_PAGE, maxTrades) });
  const trades = [...first.items];
  let cursor = first.nextCursor;
  while (cursor !== undefined && trades.length < maxTrades) {
    const page = walletActivityFeed(tracking, userId, pinned, { limit: Math.min(MAX_PAGE, maxTrades - trades.length), cursor });
    trades.push(...page.items);
    cursor = page.nextCursor;
  }
  return { first, trades, truncated: cursor !== undefined };
}

/** Every address on the user's own list, sorted. The store allows each address once per user. */
function trackedAddresses(tracking: WalletTrackingStore, userId: string): readonly string[] {
  const found: string[] = [];
  let cursor: string | undefined;
  do {
    const page = tracking.list(userId, { limit: MAX_PAGE, ...(cursor === undefined ? {} : { cursor }) });
    found.push(...page.items.map(wallet => wallet.address));
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return found.sort();
}

/** One trade against the clock. It is dated by its block; a first observation after `asOf`
 * still makes it a future trade, because one of the two clocks is wrong. */
function tradeFreshness(trade: WalletActivityFeedItem, asOf: number, maxAgeSeconds: number): Exclude<WalletFeedFreshness, "unknown"> {
  if (trade.blockTime > asOf || Math.floor(Date.parse(trade.provenance.observedAt) / 1000) > asOf) return "future";
  return asOf - trade.blockTime > maxAgeSeconds ? "stale" : "fresh";
}
function newestOf(trades: readonly WalletActivityFeedItem[]): number | null {
  return trades.reduce<number | null>((at, { blockTime }) => at === null || blockTime > at ? blockTime : at, null);
}
function oldestOf(trades: readonly WalletActivityFeedItem[]): number | null {
  return trades.reduce<number | null>((at, { blockTime }) => at === null || blockTime < at ? blockTime : at, null);
}

function checkedStats(address: string, fills: readonly WalletStatsFill[], chain: TrackingChain, quoteMint: string): WalletStats | null {
  try {
    return walletStats(address, fills, { chain, quoteMint });
  } catch (error) {
    if (error instanceof WalletTrackingInputError) return null;
    throw error;
  }
}

/** Audit one user's wallet activity feed for freshness, address validity and release status.
 *
 * Throws where the feed itself would: for a disabled store, a bad principal or a conflicting
 * snapshot there is nothing to report on. Bad clocks, limits and list shapes are refused as
 * `bad_request`. Bad entries inside a list are findings instead, so one of them hides nothing. */
export function summarizeWalletTrackingFeedAudit(input: WalletTrackingFeedAuditInput): WalletTrackingFeedAudit {
  const { tracking, userId, source, addresses, fills, quoteMint, asOf, maxAgeSeconds, maxTrades } = checkedInput(input);
  const { first, trades, truncated } = newestTrades(tracking, userId, source, maxTrades);
  const chain = tracking.chain;
  const listed = trackedAddresses(tracking, userId);
  const isListed = byAddress<true>();
  for (const address of listed) isListed[address] = true;

  const named = addresses.map(value => isWalletAddress(value) ? value : null);
  const timesNamed = byAddress<number>();
  for (const address of named) if (address !== null) timesNamed[address] = (timesNamed[address] ?? 0) + 1;
  const distinct = Object.keys(timesNamed);
  const unaudited = listed.filter(address => timesNamed[address] === undefined);

  const tradesOf = byAddress<WalletActivityFeedItem[]>();
  for (const trade of trades) (tradesOf[trade.address] ??= []).push(trade);
  const fillsOf = byAddress<WalletStatsFill[]>();
  let unmatchedFills = 0;
  for (const fill of fills) {
    const owner: unknown = (fill as Partial<WalletStatsFill> | null | undefined)?.address;
    // Fills of a wallet the user does not track are left unread, not summarized.
    if (typeof owner === "string" && timesNamed[owner] !== undefined && isListed[owner] === true) (fillsOf[owner] ??= []).push(fill);
    else unmatchedFills++;
  }

  function assess(address: string): Assessment {
    const tracked = isListed[address] === true;
    const own = tradesOf[address] ?? [];
    const newestTradeAt = newestOf(own);
    const ages = own.map(trade => tradeFreshness(trade, asOf, maxAgeSeconds));
    const freshness = ages.includes("future") ? "future" : ages.includes("fresh") ? "fresh" : own.length > 0 ? "stale" : "unknown";
    const stats = tracked ? checkedStats(address, fillsOf[address] ?? [], chain, quoteMint) : null;
    const lastFillAt = stats?.span?.last ?? null;
    return {
      address, tracked, freshness, trades: own.length, newestTradeAt,
      ageSeconds: newestTradeAt === null ? null : asOf - newestTradeAt, stats,
      held: {
        "duplicate-address": timesNamed[address] !== 1,
        "not-tracked": !tracked,
        "no-observed-trade": tracked && own.length === 0,
        "future-trade": freshness === "future",
        "stale-feed": freshness === "stale",
        "fills-refused": tracked && stats === null,
        "future-fill": lastFillAt !== null && lastFillAt > asOf,
        "feed-behind-fills": lastFillAt !== null && (newestTradeAt === null || newestTradeAt < lastFillAt),
        "stats-behind-feed": stats !== null && newestTradeAt !== null && (lastFillAt === null || lastFillAt < newestTradeAt),
      },
    };
  }
  const malformed: Assessment = {
    address: null, tracked: false, freshness: "unknown", trades: 0, newestTradeAt: null, ageSeconds: null, stats: null,
    held: { "invalid-address": true },
  };
  const assessed = byAddress<Assessment>();
  const wallets = named.map((address, position): WalletFeedAuditRow => {
    const { held, ...figures } = address === null ? malformed : assessed[address] ??= assess(address);
    return { position, ...figures, problems: PROBLEMS.filter(code => held[code] === true) };
  });

  // The feed lists the newest slot first, so each trade is compared with the next, older one.
  let sharedSlots = 0;
  let blockTimeContradictions = 0;
  for (let i = 1; i < trades.length; i++) {
    const newer = trades[i - 1]!;
    const older = trades[i]!;
    const sameSlot = newer.provenance.slot === older.provenance.slot;
    if (sameSlot) sharedSlots++;
    if (sameSlot ? newer.blockTime !== older.blockTime : newer.blockTime < older.blockTime) blockTimeContradictions++;
  }
  const ages = trades.map(trade => tradeFreshness(trade, asOf, maxAgeSeconds));
  const countOf = (freshness: WalletFeedFreshness) => ages.filter(age => age === freshness).length;
  const { coverage, window, gaps, gapsTruncated, attributionCoverage } = first;
  const feed: WalletFeedAuditTotals = {
    coverage, window, gaps, gapsTruncated, attributionCoverage,
    trades: trades.length, fresh: countOf("fresh"), stale: countOf("stale"), future: countOf("future"), truncated,
    newestTradeAt: newestOf(trades), oldestTradeAt: oldestOf(trades),
    order: trades.length === 0 ? "unknown" : blockTimeContradictions > 0 ? "contradicted"
      : sharedSlots > 0 ? "shared-slots" : "chronological",
    blockTimeContradictions,
    unknownSides: trades.filter(trade => trade.side === "unknown").length,
    unboundTrades: trades.filter(trade => trade.mint === "unknown").length,
  };

  const release = walletTrackingReleaseStatus();
  const held: Held<WalletFeedFlag> = {
    // A future trade counts even when its wallet has no row of its own.
    "future-trade": feed.future > 0,
    "unaudited-wallet": unaudited.length > 0,
    "unmatched-fill": unmatchedFills > 0,
    "block-time-contradiction": blockTimeContradictions > 0,
    "unbound-trade": feed.unboundTrades > 0,
    "feed-truncated": truncated,
    "coverage-unknown": coverage === "unknown",
    "slot-gaps": gaps.length > 0,
    "release-unavailable": RELEASE_HELD[release.state],
  };
  for (const { problems } of wallets) for (const code of problems) held[code] = true;
  const flags = FLAGS.filter(code => held[code] === true);
  const found = (kind: WalletFeedFindingKind) => flags.some(code => WALLET_FEED_FLAG_KINDS[code] === kind);
  const status: WalletTrackingFeedAuditStatus =
    addresses.length + fills.length + listed.length === 0 ? "empty"
      : found("contradiction") ? "flagged"
        : found("gap") ? "incomplete"
          : found("stale") ? "stale" : "fresh";

  return {
    synthetic: true, status, releasable: flags.length === 0, release, flags, chain, asOf, maxAgeSeconds,
    addresses: {
      supplied: addresses.length, malformed: named.filter(address => address === null).length,
      distinct: distinct.length, tracked: distinct.filter(address => isListed[address] === true).length,
    },
    feed, wallets, unaudited, unmatchedFills,
  };
}
