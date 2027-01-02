/**
 * Marketplace activity in a portfolio: one tracked wallet's devnet buys and sells of a single token.
 *
 * A row needs two sources to agree.
 * - The host's record says that a transaction was a marketplace buy or sell, and that Bark took no fee.
 * - The tracking store says what happened: finalized trades of this wallet, with their exact token amounts.
 *
 * A record alone never proves a trade. Its row stays "unknown", without an amount, until the store lists the trade
 * and every trade of the token in that transaction is accounted for. The amount is then their exact sum.
 *
 * A source numbers all trades (legs) of a transaction from zero. It does not matter who made them or in which token.
 * So a number that is missing below another one is a lost leg, and nobody can say whose it was. The whole transaction
 * is unknown then.
 *
 * A lost last leg cannot be detected: legs 0 and 1 of three look like a whole trade of two. The same goes for a leg that
 * was dropped before the legs were numbered. So a host must never skip a leg silently that it refused or could not read.
 * It must pass that leg on with its number and its token, and leave the payload undecoded. If it cannot name the token,
 * it must leave out the whole transaction. The trade then reads as unknown, either way.
 *
 * Read-only: nothing is fetched, kept, signed or sent. The portfolio store decides who may read. It has the privacy
 * gate, the ownership check and the deletion of a subject.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeCursor, encodeCursor } from "@bark/api";
import type { EventSource, FixtureEvent } from "@bark/projection";
import { chainEvents, pageRequest, plainObject, replayedId, replayedTrades, seconds, statesActivity,
  walletTradesFreshness, type WalletFeedClock, type WalletFeedSide } from "./activity-feed.js";
import { PortfolioStore } from "./portfolio.js";
import { conflictingCopies, isWalletAddress, WalletTrackingInputError, type WalletTrackingStore } from "./store.js";
import type { TrackedWallet, TrackingPageOptions, WalletActivity, WalletActivityPage } from "./types.js";

/** What the host recorded when a wallet traded through the marketplace. All fields are required. No other is allowed. */
export interface MarketTradeRecord {
  readonly synthetic: true;
  /** Only "devnet" records are listed. */
  readonly network: string;
  /** The transaction that carried the trade. */
  readonly signature: string;
  readonly address: string;
  /** The token that was bought or sold, never the asset that paid for it. */
  readonly mint: string;
  readonly side: "buy" | "sell";
  /** Unix second at which the host recorded the trade. */
  readonly recordedAt: number;
  /** Exactly zero. Any other value, or none, refuses the whole request. */
  readonly barkFeeBps: 0 | 0n;
}

export interface PortfolioMarketActivityOptions extends TrackingPageOptions {
  readonly mint: string;
  /** The host's records in any order. Those of another wallet, token or network are left out. An exact
   * repeat counts once. Leave out an order that is known to have failed: here it would read as unknown. */
  readonly records: readonly MarketTradeRecord[];
  /** The reader's clock and age limit. A trade above that age is stale, no longer completed. */
  readonly freshness: WalletFeedClock;
}

/** - `completed`: finalized evidence shows the trade, within the age limit.
 * - `stale`: the same evidence, but older than that limit. The row still shows the observed facts.
 * - `unknown`: the evidence is missing, incomplete or contradicted, or the clocks do not agree.
 *   The trade may still have happened. This is neither a failure nor a zero. */
export type PortfolioMarketTradeStatus = "completed" | "stale" | "unknown";

/** One recorded marketplace trade. */
export interface PortfolioMarketTrade {
  readonly synthetic: true;
  readonly network: "devnet";
  readonly signature: string;
  /** As recorded. The chain confirms it only when the status is not "unknown". */
  readonly side: "buy" | "sell";
  readonly mint: string;
  /** Exact token amount in base units, as decimal text. It is never zero. */
  readonly amountBaseUnits: string | "unknown";
  readonly status: PortfolioMarketTradeStatus;
  readonly recordedAt: number;
  /** Unix second of the block. The age of the trade counts from here. */
  readonly blockTime: number | "unknown";
  /** Unix second at which the source had observed the whole trade. */
  readonly observedAt: number | "unknown";
  readonly barkFeeBps: 0;
}

/** One page, latest record first. The store's coverage is carried unchanged: it is never complete, so an
 * empty page does not prove that the wallet made no trade. */
export interface PortfolioMarketActivity
  extends Pick<WalletActivityPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage"> {
  readonly synthetic: true;
  readonly network: "devnet";
  readonly trackingId: string;
  readonly address: string;
  readonly mint: string;
  readonly asOf: number;
  readonly maxAgeSeconds: number;
  readonly items: readonly PortfolioMarketTrade[];
  readonly nextCursor?: string;
}

/** One finalized trade of the wallet in a recorded transaction. */
interface Fill {
  readonly activity: WalletActivity;
  /** The source event that states it. */
  readonly event: FixtureEvent;
  readonly side: WalletFeedSide;
  readonly units: bigint;
}
/** What the evidence says about one token in one recorded transaction. */
interface Execution {
  readonly fills: Fill[];
  /** False once a trade of the token in it cannot be accounted for. Its total would then be a guess. */
  accounted: boolean;
}
/** By transaction, then by token. */
type Executions = Readonly<Record<string, Readonly<Record<string, Execution | undefined>> | undefined>>;
/** One recorded trade that finalized evidence shows whole. The positions view shares it. The package does not export it. */
export interface ProvenTrade {
  readonly record: MarketTradeRecord;
  /** The wallet's trades of the token in that transaction. There is at least one. All are in one block and on the recorded side. */
  readonly fills: readonly Fill[];
  /** Their exact sum in token base units, never zero. */
  readonly units: bigint;
  readonly blockTime: number;
  readonly slot: number;
  readonly age: "fresh" | "stale";
}

const MAX_PAGE = 200;
/** As many as the tracking store takes events. */
const MAX_RECORDS = 100000;
/** A token amount is a u64 on chain. */
export const MAX_UNITS = 2n ** 64n - 1n;
const OPTION_KEYS: readonly PropertyKey[] = ["mint", "records", "freshness", "limit", "cursor"];
const RECORD_KEYS = ["synthetic", "network", "signature", "address", "mint", "side", "recordedAt", "barkFeeBps"] as const;

function fail(message: string, code: WalletTrackingInputError["code"] = "bad_request"): never {
  throw new WalletTrackingInputError(code, message);
}

/** The wallet that a user may read marketplace trades of. Null when it is not on the user's own list. */
export function marketWallet(portfolio: PortfolioStore, userId: string, trackingId: string): TrackedWallet | null {
  if (!(portfolio instanceof PortfolioStore)) throw new TypeError("Expected a portfolio store");
  const { tracking } = portfolio;
  // history() applies the portfolio's privacy gate, and answers null for another user's or a deleted subject's wallet.
  const wallet = portfolio.history(userId, trackingId) === null ? null : tracking.get(userId, trackingId);
  if (wallet !== null && tracking.chain !== "solana-devnet") fail("Marketplace activity is devnet only");
  return wallet;
}

/** The wallet's records in one token, or in every token when none is given. The latest is first. Every record is
 * checked, even one that is left out, so that no damaged record or Bark fee goes unnoticed. */
export function ownRecords(records: unknown, address: string, mint?: string): readonly MarketTradeRecord[] {
  if (!Array.isArray(records) || records.length > MAX_RECORDS) fail("Invalid marketplace trade records");
  // One transaction can trade two tokens. A signature has no space, so each key means one trade.
  // A repeat of that trade must agree with it.
  const byTrade: Record<string, MarketTradeRecord> = Object.create(null);
  // A hole in the array is visited too, and refused.
  for (const value of records as readonly unknown[]) {
    if (!plainObject(value) || Reflect.ownKeys(value).length !== RECORD_KEYS.length ||
        !RECORD_KEYS.every(key => Object.hasOwn(value, key))) fail("Invalid marketplace trade record");
    // One read per field: what is checked is what is shown.
    const { synthetic, network, signature, address: trader, mint: token, side, recordedAt, barkFeeBps } = value;
    if (barkFeeBps !== 0 && barkFeeBps !== 0n) fail("A marketplace trade must have a Bark fee of exactly zero");
    if (synthetic !== true || typeof network !== "string" || typeof signature !== "string" ||
        !/^[\x21-\x7e]{1,128}$/.test(signature) || (trader !== address && !isWalletAddress(trader)) ||
        typeof token !== "string" || (token !== mint && !isWalletAddress(token)) ||
        (side !== "buy" && side !== "sell") || !seconds(recordedAt)) {
      fail("Invalid marketplace trade record");
    }
    if (network !== "devnet" || trader !== address || (mint !== undefined && token !== mint)) continue;
    const record: MarketTradeRecord = { synthetic, network, signature, address, mint: token, side, recordedAt, barkFeeBps: 0 };
    const trade = signature + " " + token;
    const known = byTrade[trade];
    if (known !== undefined && !isDeepStrictEqual(known, record)) fail("Conflicting marketplace trade records");
    byTrade[trade] = record;
  }
  const order = ({ signature, mint: token }: MarketTradeRecord) => signature + " " + token;
  return Object.values(byTrade).sort((a, b) => b.recordedAt - a.recordedAt || (order(a) < order(b) ? -1 : 1));
}

/** The transaction of a trade, from its canonical identifier: signature, source, kind and index. Other
 * activity, such as a launch, has none. */
function signatureOf(eventId: string): string {
  return /^(.*):[a-z]+:trade:\d+$/s.exec(eventId)?.[1] ?? "";
}

/** The wallet's activity as the store lists it, page by page. */
function* listedActivity(tracking: WalletTrackingStore, userId: string, trackingId: string,
  first: WalletActivityPage): Generator<WalletActivity> {
  for (let page: WalletActivityPage | null = first; page !== null;) {
    yield* page.items;
    page = page.nextCursor === undefined ? null
      : tracking.activity(userId, trackingId, { limit: MAX_PAGE, cursor: page.nextCursor });
  }
}

/** Reads the recorded transactions from the evidence. The store decides which trades exist and whose they are.
 * The source states their token, side and amount. A trade that only one of the two knows leaves a transaction
 * unaccounted for, unless it is about another token or was made by another wallet. The same goes for a trade
 * that the source has only confirmed so far. A finalized trade replaces its confirmed copies. A lost leg leaves
 * every token of its transaction unaccounted for. */
function executions(tracking: WalletTrackingStore, userId: string, wallet: TrackedWallet, first: WalletActivityPage,
  observed: ReturnType<typeof chainEvents>, records: readonly MarketTradeRecord[]): Executions {
  const bySignature: Record<string, Record<string, Execution | undefined> | undefined> = Object.create(null);
  for (const { signature, mint } of records) {
    (bySignature[signature] ??= Object.create(null) as Record<string, Execution | undefined>)[mint] = { fills: [], accounted: true };
  }
  // A trade that states no token could be about any token that is recorded for its transaction.
  const doubt = (tokens: Readonly<Record<string, Execution | undefined>>) => {
    for (const execution of Object.values(tokens)) execution!.accounted = false;
  };
  const trades = observed.filter(event => event.kind === "trade" && bySignature[event.signature] !== undefined);
  const finalized: Record<string, true | undefined> = Object.create(null);
  for (const event of trades) if (event.commitment === "finalized") finalized[replayedId(event)] = true;
  const events = trades.filter(event => event.commitment === "finalized" || finalized[replayedId(event)] !== true);
  // Every leg that was seen, including those of other wallets and other tokens. A repeat has the same identifier.
  const seen: Record<string, true | undefined> = Object.create(null);
  for (const event of events) seen[replayedId(event)] = true;
  const disputed = conflictingCopies(events);
  const stated = replayedTrades(events.filter(event => !disputed.has(replayedId(event))));

  const matched: Record<string, true | undefined> = Object.create(null);
  for (const activity of listedActivity(tracking, userId, wallet.id, first)) {
    const { eventId } = activity.provenance;
    const tokens = bySignature[signatureOf(eventId)];
    if (tokens === undefined) continue;
    const trade = stated[eventId];
    if (trade === undefined || !statesActivity(trade, activity)) {
      doubt(tokens);
      continue;
    }
    matched[eventId] = true;
    tokens[trade.event.mint]?.fills.push({ activity, event: trade.event, side: trade.side, units: trade.baseSize });
  }
  for (const { kind, eventId } of first.conflicts) {
    const tokens = kind === "trade" ? bySignature[signatureOf(eventId)] : undefined;
    if (tokens !== undefined) doubt(tokens);
  }
  for (const event of events) {
    // The highest number is one less than the count of legs exactly when each leg above zero has the one before it.
    if (event.index > 0 && seen[replayedId({ ...event, index: event.index - 1 })] !== true) doubt(bySignature[event.signature]!);
    const id = replayedId(event);
    const trader = stated[id]?.trader;
    const execution = bySignature[event.signature]![event.mint];
    const otherWallet = isWalletAddress(trader) && trader !== wallet.address;
    if (matched[id] !== true && execution !== undefined && !otherWallet) execution.accounted = false;
  }
  return bySignature;
}

/** The trade behind one record. Null when its evidence is missing, incomplete or contradicted, or when the clocks
 * do not agree. */
function provenTrade(record: MarketTradeRecord, { fills, accounted }: Execution, clock: WalletFeedClock): ProvenTrade | null {
  const [first] = fills;
  if (first === undefined || !accounted || record.recordedAt > clock.asOf) return null;
  const { blockTime, provenance: { slot } } = first.activity;
  const units = fills.reduce((sum, fill) => sum + fill.units, 0n);
  // One transaction lands in one block. Two blocks are a contradiction.
  if (units <= 0n || units > MAX_UNITS || !fills.every(({ side, activity }) =>
    side === record.side && activity.blockTime === blockTime && activity.provenance.slot === slot)) return null;
  const age = walletTradesFreshness(fills.map(({ activity }) => activity), clock);
  return age === "fresh" || age === "stale" ? { record, fills, units, blockTime, slot, age } : null;
}

/** The evidence for some of the wallet's records, in their order: each proven trade, or null. Pass what chainEvents()
 * gave as `observed`. Pass the store's first page of the wallet's activity as `first`. */
export function provenTrades(tracking: WalletTrackingStore, userId: string, wallet: TrackedWallet, first: WalletActivityPage,
  observed: ReturnType<typeof chainEvents>, records: readonly MarketTradeRecord[], clock: WalletFeedClock,
): readonly (ProvenTrade | null)[] {
  const bySignature = executions(tracking, userId, wallet, first, observed, records);
  return records.map(record => provenTrade(record, bySignature[record.signature]![record.mint]!, clock));
}

function marketTrade({ signature, side, mint, recordedAt }: MarketTradeRecord, proven: ProvenTrade | null): PortfolioMarketTrade {
  const labels = { synthetic: true, network: "devnet", signature, side, mint, recordedAt, barkFeeBps: 0 } as const;
  if (proven === null) {
    return Object.freeze({ ...labels, status: "unknown", amountBaseUnits: "unknown", blockTime: "unknown", observedAt: "unknown" });
  }
  const { fills, units, blockTime, age } = proven;
  return Object.freeze({ ...labels, status: age === "fresh" ? "completed" : "stale", amountBaseUnits: units.toString(), blockTime,
    observedAt: fills.reduce((latest, { activity }) =>
      Math.max(latest, Math.floor(Date.parse(activity.provenance.observedAt) / 1000)), 0) });
}

/** The recorded devnet marketplace buys and sells of one token by one wallet on the user's own list, latest first.
 * Null when that wallet is not on the list, like every other portfolio read. Pass the source that the
 * tracking store was refreshed from. One malformed record, or one Bark fee above or below zero, refuses the request. */
export function portfolioMarketActivity(portfolio: PortfolioStore, userId: string, trackingId: string, source: EventSource,
  options: PortfolioMarketActivityOptions): PortfolioMarketActivity | null {
  const wallet = marketWallet(portfolio, userId, trackingId);
  if (wallet === null) return null;
  const { tracking } = portfolio;
  if (!plainObject(options as unknown) || !Reflect.ownKeys(options).every(key => OPTION_KEYS.includes(key))) {
    fail("Invalid marketplace activity request");
  }
  const { mint, records, freshness, limit: size, cursor: after } = options;
  if (!isWalletAddress(mint)) fail("Invalid marketplace token");
  const { limit, cursor, clock } = pageRequest({ limit: size, cursor: after, freshness });
  if (clock === null) fail("Marketplace activity needs the reader's clock");

  const own = ownRecords(records, wallet.address, mint);
  // A tracking generation belongs to one user, so a cursor fits this user, wallet and token only.
  const scope = createHash("sha256").update(["portfolio-market-activity", trackingId, mint].join("\u0000")).digest("hex");
  let from = 0;
  if (cursor !== undefined) {
    const position = decodeCursor(cursor, scope);
    from = own.map(({ signature }) => signature).indexOf(position ?? "") + 1;
    if (from === 0) fail("Invalid or unavailable cursor", "invalid_cursor");
  }
  const shown = own.slice(from, from + limit);

  const observed = chainEvents(tracking.chain, source);
  const first = tracking.activity(userId, trackingId, { limit: MAX_PAGE });
  if (first === null) return null;
  const proven = provenTrades(tracking, userId, wallet, first, observed, shown, clock);
  return Object.freeze({
    synthetic: true, network: "devnet", trackingId, address: wallet.address, mint,
    asOf: clock.asOf, maxAgeSeconds: clock.maxAgeSeconds,
    items: Object.freeze(shown.map((record, at) => marketTrade(record, proven[at]!))),
    coverage: first.coverage, window: first.window, gaps: first.gaps, gapsTruncated: first.gapsTruncated,
    attributionCoverage: first.attributionCoverage,
    ...(from + shown.length < own.length ? { nextCursor: encodeCursor(shown.at(-1)!.signature, scope) } : {}),
  });
}
