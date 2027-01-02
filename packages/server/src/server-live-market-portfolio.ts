/**
 * Live devnet reads for trading clients: marketplace discovery, and one wallet of the user's own portfolio.
 *
 * Each is a second representation of a route that exists already. A client asks for it with the Accept header:
 *
 *   GET /market/discovery                          application/vnd.bark.live-market+json
 *   GET /v1/wallet-tracking/:trackingId/portfolio  application/vnd.bark.live-portfolio+json
 *
 * So a live read passes the same key, scope, ownership, compliance and rate-limit checks as the route's plain JSON,
 * and shutdown drains it like any other request. The host injects the data (LiveMarketSource, LivePortfolioSource).
 * Nothing here asks a chain or a provider. A source that is missing, down or old is never replaced by other data.
 *
 * How a client follows the marketplace:
 *
 *   ?sort=volume&limit=50        a "snapshot": its first page, with `resume` and maybe `nextCursor`
 *   ...&cursor=<nextCursor>      the next page of the same snapshot, whatever changed in between
 *   ?sort=volume&resume=<resume> the "updates" since that snapshot, with the `resume` for the next call
 *
 * To apply updates: put each row of `set` in place by id, drop the ids in `removed`, and when `order` is not null,
 * put the rows in that order. The result is exactly the newest list. Read every page before the first resume.
 * The server holds a bounded number of snapshots. Once one is gone, `cursor` answers 400 invalid_cursor.
 * `resume` then answers with a new snapshot marked `resync: true`. Start over with it.
 *
 * The portfolio works the same way, but the server keeps nothing between requests. So a `cursor` holds only
 * while the balances are unchanged, and is a 400 invalid_cursor after that. `resume` answers "unchanged", or
 * gives a complete new snapshot.
 *
 * Every answer has a `status`. With "stale" it shows the last good facts and the reasons for doubt.
 * With "unavailable" it has no facts at all. No client can mistake that for an empty market or wallet.
 */

import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeCursor, encodeCursor, MAX_LIMIT } from "@bark/api";
import { CompliancePendingError, publicView, type PublicBody } from "@bark/compliance";
import type { MarketService, MarketSort } from "@bark/market";
import type { TrackedWallet, TrackingChain } from "@bark/wallet-tracking";
import { fingerprint } from "./routes/launchpad/idempotency.js";
import { LaunchpadInputError } from "./routes/launchpad/ports.js";

export const LIVE_MARKET_TYPE = "application/vnd.bark.live-market+json";
export const LIVE_PORTFOLIO_TYPE = "application/vnd.bark.live-portfolio+json";

/** The only networks a live source can name. There is no way to name mainnet. */
export type LiveNetwork = "solana-devnet" | "solana-localnet";
const NETWORKS: readonly unknown[] = ["solana-devnet", "solana-localnet"] satisfies LiveNetwork[];

/** Marketplace snapshots held for all sorts together. The oldest goes first. */
export const MAX_LIVE_MARKET_VERSIONS = 32;
/** Two clocks may differ by this much before an observation from the future counts as a contradiction. */
const CLOCK_TOLERANCE_SECONDS = 5;
const U64_MAX = 2n ** 64n - 1n;

/** - `feed-stale`: the source says that it lost touch with the network.
 * - `expired`: the last confirmation is older than the source's `maxAgeSeconds`.
 * - `clock-mismatch`: the confirmation is from the future, so its age is unknown.
 * - `refresh-failed`: the newest wallet refresh failed. The facts are from an earlier one.
 * - `bank-behind`: the node was already behind the network when it was read. */
export type LiveStaleReason = "feed-stale" | "expired" | "clock-mismatch" | "refresh-failed" | "bank-behind";

interface LiveFacts {
  readonly synthetic: false;
  readonly network: LiveNetwork;
  readonly status: "live" | "stale";
  /** Empty exactly when the status is "live". */
  readonly staleReasons: readonly LiveStaleReason[];
  /** Unix second at which the source last confirmed these facts. */
  readonly observedAt: number;
  /** The server's clock for this answer, in Unix seconds. */
  readonly asOf: number;
}

interface LiveUnavailable<Reason> {
  readonly kind: "unavailable";
  readonly synthetic: false;
  readonly network: LiveNetwork;
  readonly status: "unavailable";
  readonly reason: Reason;
  readonly asOf: number;
}

/** Where a client wants to read: from the start, at a page of a snapshot, or after a snapshot. Never both cursors. */
export interface LivePosition {
  readonly limit: number;
  readonly cursor?: string;
  readonly resume?: string;
}

/** What the feed behind the marketplace knows about itself. The server checks the age as well. */
export type LiveFeedReport =
  | { readonly status: "live" | "stale";
      /** Always false. A feed that replays fixtures must not be served as live. */
      readonly synthetic: false;
      /** Unix second at which the feed last confirmed its view, even if nothing changed. */
      readonly observedAt: number }
  | { readonly status: "unavailable" };

export interface LiveMarketSource {
  readonly network: LiveNetwork;
  /** Without a newer confirmation, the list turns stale after this many whole seconds. */
  readonly maxAgeSeconds: number;
  /** A marketplace over the live projection. It must share its listing decisions with the market routes.
   * A delisted project then leaves the live list as well. */
  readonly service: Pick<MarketService, "discovery"> & Partial<Pick<MarketService, "listingWorkflow">>;
  /** Called for each read, so it must be cheap and local. */
  readonly feed: () => LiveFeedReport;
}

type PublicHit = PublicBody<"marketplace">["results"][number];

/** The public discovery row without its clock-dependent ages. Every fact still has its own `observedAt`. */
export interface LiveMarketRow
  extends Pick<PublicHit, "id" | "name" | "symbol" | "address" | "rankingInputs" | "listing" | "commitment" | "stage" | "group"> {
  /** Unix time that the chain gives for the last trade, from `rankingInputs.recency`. Null when that is unknown: the time
   * at which Bark read a trade never stands in. It is sent as it is, so it can be a little ahead of `asOf`. */
  readonly observedAt: number | null;
}

interface LiveMarketFacts {
  readonly sort: MarketSort;
  /** All listed projects, also those beyond the list. */
  readonly total: number;
  /** True when the list ends before the total. It holds at most 200 rows. */
  readonly truncated: boolean;
  /** Which slots the source has seen, with their known gaps. Null when no row says. */
  readonly streamCoverage: PublicHit["streamCoverage"] | null;
}

export type LiveMarketBody =
  | LiveFacts & LiveMarketFacts & {
      readonly kind: "snapshot";
      /** True when the given `resume` is no longer held. Replace everything shown so far. */
      readonly resync: boolean;
      /** Best first. Projects that left the list since the snapshot are left out, so a page can be short.
       * If one is listed again later, the updates send it. */
      readonly items: readonly LiveMarketRow[];
      readonly nextCursor?: string;
      readonly resume: string;
    }
  | LiveFacts & LiveMarketFacts & {
      readonly kind: "updates";
      readonly set: readonly LiveMarketRow[];
      readonly removed: readonly string[];
      /** Every id of the newest list, best first. Null when the order did not change. */
      readonly order: readonly string[] | null;
      readonly resume: string;
    }
  /** `nothing-observed`: the source runs, but has not seen a project yet. That is no proof of an empty market. */
  | LiveUnavailable<"feed-unavailable" | "read-failed" | "nothing-observed">;

interface HeldRow {
  readonly digest: string;
  readonly item: LiveMarketRow;
}
/** One marketplace list that clients may still be paging through. Public rows only. */
export interface LiveMarketVersion {
  /** Random, so a list that was dropped and comes back is a new version. What its pages left out is forgotten by then. */
  readonly id: string;
  /** The hash of the facts and rows. */
  readonly digest: string;
  readonly observedAt: number;
  readonly facts: LiveMarketFacts;
  readonly rows: readonly HeldRow[];
  /** Ids of rows that a page left out. A client may lack them, so the updates since this version send them again. */
  readonly leftOut: string[];
}

/** Whether an Accept header asks for the live type by name. The rule is that of `orderRepresentation`:
 * the highest weight wins, then the first one named. Anything else gets the plain JSON. */
export function asksForLive(accept: string | undefined, liveType: string): boolean {
  let live = false;
  let best = 0;
  for (const range of (accept ?? "").split(",")) {
    const [type, ...parameters] = range.split(";").map(part => part.trim().toLowerCase());
    if (type !== liveType && type !== "application/json") continue;
    const quality = parameters.find(parameter => parameter.startsWith("q="));
    const weight = quality === undefined ? 1 : Number(quality.slice(2));
    if (weight > best) { live = type === liveType; best = weight; }
  }
  return live;
}

/** A source that breaks its contract is a server fault: the caller gets a plain 500 and none of its data. */
function broken(what: string): never {
  throw new Error("live source refused: " + what);
}

function admitted({ network, maxAgeSeconds }: { readonly network: LiveNetwork; readonly maxAgeSeconds: number }): void {
  if (!NETWORKS.includes(network)) broken("only devnet and localnet are served");
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1) broken("an age limit in whole seconds is required");
}

function liveFacts(source: { readonly network: LiveNetwork; readonly maxAgeSeconds: number }, observedAt: number, asOf: number,
  reported: readonly LiveStaleReason[]): LiveFacts {
  if (!Number.isSafeInteger(observedAt) || observedAt < 0) return broken("invalid observation time");
  const age = asOf - observedAt;
  const own: readonly LiveStaleReason[] = age > source.maxAgeSeconds ? ["expired"]
    : age < -CLOCK_TOLERANCE_SECONDS ? ["clock-mismatch"] : [];
  const staleReasons = [...reported, ...own.filter(reason => !reported.includes(reason))];
  return { synthetic: false, network: source.network, status: staleReasons.length === 0 ? "live" : "stale", staleReasons, observedAt, asOf };
}

function unavailable<Reason>(network: LiveNetwork, reason: Reason, asOf: number): LiveUnavailable<Reason> {
  return { kind: "unavailable", synthetic: false, network, status: "unavailable", reason, asOf };
}

function invalidCursor(): never {
  throw new LaunchpadInputError("invalid_cursor", "invalid live cursor");
}

/** Cursors name a version by its id. The scope ties them to one list or wallet and to one use. */
function readPosition({ cursor, resume }: LivePosition, scope: string) {
  const page = cursor === undefined ? null : /^([0-9a-f]{64}):([1-9][0-9]{0,8})$/u.exec(decodeCursor(cursor, scope + ":page") ?? "");
  const since = resume === undefined ? null : /^[0-9a-f]{64}$/u.exec(decodeCursor(resume, scope + ":resume") ?? "");
  if ((cursor !== undefined && page === null) || (resume !== undefined && since === null)) return invalidCursor();
  return { page: page === null ? null : { version: page[1]!, from: Number(page[2]) }, since: since?.[0] ?? null };
}
function pageOf<T>(rows: readonly T[], from: number, limit: number, version: string, scope: string) {
  const to = from + limit;
  return { shown: rows.slice(from, to),
    cursors: { ...(to < rows.length ? { nextCursor: encodeCursor(version + ":" + to, scope + ":page") } : {}),
      resume: encodeCursor(version, scope + ":resume") } };
}

function marketRow(hit: PublicHit, network: LiveNetwork): LiveMarketRow {
  const { id, name, symbol, address, rankingInputs, listing, commitment, stage, group } = hit;
  // An unknown chain stays visible as unknown. Another chain contradicts the network this answer names.
  if (address.state === "observed" && address.value.chain !== network) return broken("a project on another chain");
  const { recency } = rankingInputs;
  return { id, name, symbol, address, rankingInputs, listing, commitment, stage, group,
    observedAt: recency.state === "observed" ? recency.value : null };
}

/** All rows come from one stream, so its coverage stands once. Otherwise each new slot would change every row. */
function sharedCoverage(hits: readonly PublicHit[], network: LiveNetwork): LiveMarketFacts["streamCoverage"] {
  const [first = null, ...others] = hits.flatMap(({ streamCoverage }) => streamCoverage.state === "observed" ? [streamCoverage] : []);
  if (first !== null && (first.value.chain !== network || !others.every(other => isDeepStrictEqual(other, first))))
    return broken("projects from more than one stream");
  return first;
}

/** Rows by id. It has no prototype, because an id is text from outside. */
function byId(rows: readonly HeldRow[]): Readonly<Record<string, HeldRow | undefined>> {
  const found: Record<string, HeldRow | undefined> = Object.create(null);
  for (const row of rows) found[row.item.id] = row;
  return found;
}

/** Reads the live marketplace. `versions` is the caller's store: the snapshots that clients can still continue from,
 * by version id, oldest first. It holds public rows only. Versions share their equal rows. */
export function createLiveMarket(source: LiveMarketSource, versions: Map<string, LiveMarketVersion>) {
  admitted(source);
  const { network } = source;

  const hold = (sort: MarketSort, found: PublicBody<"marketplace">, observedAt: number): LiveMarketVersion => {
    const known = byId([...versions.values()].filter(version => version.facts.sort === sort).at(-1)?.rows ?? []);
    const rows = found.results.map((hit): HeldRow => {
      const item = marketRow(hit, network);
      const digest = fingerprint("live-market:row", item.id, item);
      const same = known[item.id];
      return same?.digest === digest ? same : { digest, item };
    });
    if (rows.length > MAX_LIMIT || Object.keys(byId(rows)).length !== rows.length) return broken("a list that is too long or repeats a project");
    const facts = { sort, total: found.total, truncated: found.total > rows.length, streamCoverage: sharedCoverage(found.results, network) };
    const digest = fingerprint("live-market:version", network, { facts, rows: rows.map(row => row.digest) });
    // The same list keeps its id, unless its pages left out a row. The updates then lead to a new id, so they send the row once.
    const id = [...versions.values()].find(held => held.digest === digest && held.leftOut.length === 0)?.id ?? randomBytes(32).toString("hex");
    const version = { id, digest, observedAt, facts, rows, leftOut: [] };
    // A Map keeps insertion order. Insert again, so that a current list goes last.
    versions.delete(id);
    versions.set(id, version);
    for (const oldest of versions.keys()) {
      if (versions.size <= MAX_LIVE_MARKET_VERSIONS) break;
      versions.delete(oldest);
    }
    return version;
  };

  return ({ sort, ...position }: LivePosition & { readonly sort: MarketSort }, now: number): LiveMarketBody => {
    const asOf = Math.floor(now);
    const scope = "live-market:" + network + ":" + sort;
    const { page, since } = readPosition(position, scope);
    let report: LiveFeedReport;
    let found: ReturnType<MarketService["discovery"]>;
    try {
      report = source.feed();
      if (report.status === "unavailable") return unavailable(network, "feed-unavailable", asOf);
      found = source.service.discovery(sort, MAX_LIMIT);
    } catch (cause) {
      if (cause instanceof CompliancePendingError) throw cause;
      return unavailable(network, "read-failed", asOf);
    }
    if (report.synthetic !== false || (report.status !== "live" && report.status !== "stale")) return broken("not a live feed");
    const reported: readonly LiveStaleReason[] = report.status === "stale" ? ["feed-stale"] : [];
    // Refuses the whole answer when one record says that it is not public, or a field does not fit.
    const { body } = publicView("marketplace", found);
    if (body.state !== "observed") return unavailable(network, "nothing-observed", asOf);
    // Checked before the version is held.
    liveFacts(source, report.observedAt, asOf, reported);
    const newest = hold(sort, body, report.observedAt);

    const snapshot = (version: LiveMarketVersion, from: number, resync = false): LiveMarketBody => {
      const { shown, cursors } = pageOf(version.rows, from, position.limit, version.id, scope);
      // Never show a project again that has left the list, for example because it was delisted.
      const listed = byId(newest.rows);
      for (const { item } of shown)
        if (listed[item.id] === undefined && !version.leftOut.includes(item.id)) version.leftOut.push(item.id);
      return { kind: "snapshot", ...liveFacts(source, version.observedAt, asOf, reported), ...version.facts, resync,
        items: shown.filter(({ item }) => listed[item.id] !== undefined).map(({ item }) => item), ...cursors };
    };
    if (page !== null) {
      const version = versions.get(page.version);
      return version === undefined || page.from >= version.rows.length ? invalidCursor() : snapshot(version, page.from);
    }
    if (since === null) return snapshot(newest, 0);
    const base = versions.get(since);
    if (base === undefined) return snapshot(newest, 0, true);
    const [before, after] = [byId(base.rows), byId(newest.rows)];
    const order = newest.rows.map(({ item }) => item.id);
    return { kind: "updates", ...liveFacts(source, newest.observedAt, asOf, reported), ...newest.facts,
      set: newest.rows.filter(({ item, digest }) => before[item.id]?.digest !== digest || base.leftOut.includes(item.id)).map(({ item }) => item),
      removed: base.rows.flatMap(({ item }) => after[item.id] === undefined ? [item.id] : []),
      order: base.leftOut.length === 0 && isDeepStrictEqual(order, base.rows.map(({ item }) => item.id)) ? null : order,
      resume: encodeCursor(newest.id, scope + ":resume") };
  };
}

/** A read that the balances lack. `BalanceGap` of @bark/projection satisfies it. */
export interface LiveWalletGap {
  readonly scope: string;
  readonly method: string;
  readonly reason: string;
  /** How many accounts the gap covers, when that is known. */
  readonly accounts: number | null;
}

export type LiveWalletToken = {
  readonly account: string;
  readonly program: string;
  readonly slot: number;
} & (
  | { readonly status: "observed"; readonly mint: string; readonly amount: bigint; readonly frozen: boolean;
      readonly mintFacts:
        | { readonly status: "observed"; readonly decimals: number; readonly slot: number; readonly extensions: readonly string[] }
        | { readonly status: "unavailable"; readonly reason: string };
      /** What can get in the way of trading this balance. No warning does not mean that the token is safe. */
      readonly warnings: readonly { readonly code: string; readonly effect: "blocked" | "restricted" | "unknown" }[] }
  | { readonly status: "missing" | "unreadable"; readonly reason: string });

/** `LiveBalanceSnapshot` of @bark/projection satisfies it. Amounts are exact base units. */
export interface LiveWalletSnapshot {
  readonly synthetic: false;
  readonly address: string;
  readonly chain: LiveNetwork;
  readonly genesisHash: string;
  readonly commitment: "confirmed" | "finalized";
  /** ISO time just before the balances were asked for. */
  readonly observedAt: string;
  readonly bankTime: string | null;
  readonly slots: { readonly from: number; readonly to: number };
  readonly coherent: boolean;
  readonly coverage: "complete" | "partial";
  readonly sol:
    | { readonly status: "observed"; readonly lamports: bigint; readonly decimals: 9; readonly slot: number }
    | { readonly status: "missing"; readonly slot: number }
    | { readonly status: "unavailable"; readonly reason: string };
  /** One row per token account. */
  readonly tokens: readonly LiveWalletToken[];
  readonly gaps: readonly LiveWalletGap[];
}

/** `LiveBalanceView` of @bark/projection satisfies it. */
export type LiveWalletView =
  | { readonly status: "idle"; readonly address: null }
  | { readonly status: "loading"; readonly address: string }
  | { readonly status: "unavailable"; readonly address: string; readonly failure: LiveWalletGap }
  | { readonly status: "live"; readonly address: string; readonly snapshot: LiveWalletSnapshot }
  | { readonly status: "stale"; readonly address: string; readonly snapshot: LiveWalletSnapshot;
      readonly reasons: readonly ("expired" | "refresh-failed" | "bank-behind")[]; readonly failure: LiveWalletGap | null };

export interface LivePortfolioSource {
  /** It must be the chain of the tracking store. */
  readonly network: LiveNetwork;
  readonly maxAgeSeconds: number;
  /** The last balances read for one public address. Null when no feed follows it. It is asked only for a wallet
   * on the caller's own list, and it never learns whose list that is. It must be a cheap local answer. */
  readonly read: (address: string) => LiveWalletView | null;
}

/** The JSON form: every exact amount is decimal text. */
type Wire<T> = T extends bigint ? string : T extends object ? { readonly [K in keyof T]: Wire<T[K]> } : T;

interface LiveWallet {
  readonly trackingId: string;
  readonly address: string;
}
/** The time and the slots of the read. They move on while the balances stay the same. */
type LiveWalletRead = Pick<LiveWalletSnapshot, "bankTime" | "slots">;

export type LivePortfolioBody =
  | LiveFacts & LiveWallet & LiveWalletRead & Wire<Pick<LiveWalletSnapshot, "genesisHash" | "commitment" | "coherent" | "coverage" | "sol" | "gaps">> & {
      readonly kind: "snapshot";
      /** Why the newest refresh failed. Null when it did not. */
      readonly failure: LiveWalletGap | null;
      /** Token accounts of the whole wallet, on every page. */
      readonly total: number;
      readonly tokens: readonly Wire<LiveWalletToken>[];
      readonly nextCursor?: string;
      readonly resume: string;
    }
  /** The balances are those of the snapshot that `resume` names. */
  | LiveFacts & LiveWallet & LiveWalletRead & { readonly kind: "unchanged"; readonly failure: LiveWalletGap | null; readonly resume: string }
  /** `not-followed`: no feed reads this wallet. `loading`: the first read is still running. */
  | LiveUnavailable<"not-followed" | "loading" | "read-failed"> & LiveWallet & { readonly failure: LiveWalletGap | null };

/** A copy for JSON, without the fields named `omit`. */
function wire<T>(value: T, omit?: string): Wire<T>;
function wire(value: unknown, omit?: string): unknown {
  if (typeof value === "bigint") return value >= 0n && value <= U64_MAX ? value.toString() : broken("an amount outside its range");
  if (Array.isArray(value)) return value.map(item => wire(item, omit));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== omit).map(([key, item]) => [key, wire(item, omit)]));
}

/** The provider's host and error code stay on the server. */
function wireGap(gap: LiveWalletGap | null): LiveWalletGap | null {
  return gap === null ? null : { scope: gap.scope, method: gap.method, reason: gap.reason, accounts: gap.accounts };
}

/** Reads the live balances of one tracked wallet. The caller has already checked who may read it. */
export function createLivePortfolio(source: LivePortfolioSource, chain: TrackingChain) {
  admitted(source);
  const { network } = source;
  if (network !== chain) return broken("the portfolio and the tracking store are on different chains");

  return (tracked: TrackedWallet, position: LivePosition, now: number): LivePortfolioBody => {
    const asOf = Math.floor(now);
    const wallet: LiveWallet = { trackingId: tracked.id, address: tracked.address };
    const scope = "live-portfolio:" + tracked.id;
    const { page, since } = readPosition(position, scope);
    let view: LiveWalletView | null;
    try {
      view = source.read(tracked.address);
    } catch {
      return { ...unavailable(network, "read-failed", asOf), ...wallet, failure: null };
    }
    if (view === null || view.status === "idle") return { ...unavailable(network, "not-followed", asOf), ...wallet, failure: null };
    if (view.address !== tracked.address) return broken("balances of another wallet");
    if (view.status === "loading") return { ...unavailable(network, "loading", asOf), ...wallet, failure: null };
    if (view.status === "unavailable") return { ...unavailable(network, "read-failed", asOf), ...wallet, failure: wireGap(view.failure) };
    if (view.status !== "live" && view.status !== "stale") return broken("unknown balance state");

    const { snapshot } = view;
    if (snapshot.synthetic !== false || snapshot.address !== tracked.address || snapshot.chain !== network)
      return broken("balances that are not live, or of another wallet or chain");
    const exact = (amount: unknown): boolean => typeof amount === "bigint";
    if ((snapshot.sol.status === "observed" && !exact(snapshot.sol.lamports)) ||
        !snapshot.tokens.every(token => token.status !== "observed" || exact(token.amount))) return broken("an inexact amount");
    const { genesisHash, commitment, coherent, coverage, bankTime, slots } = snapshot;
    // A stale view that gives no reason is still stale.
    const reported = view.status === "live" ? [] : view.reasons.length > 0 ? view.reasons : ["feed-stale" as const];
    const facts = { ...liveFacts(source, Math.floor(Date.parse(snapshot.observedAt) / 1000), asOf, reported), ...wallet,
      bankTime, slots: { from: slots.from, to: slots.to }, failure: view.status === "stale" ? wireGap(view.failure) : null };
    const balances = { genesisHash, commitment, coherent, coverage, sol: snapshot.sol, gaps: snapshot.gaps.map(gap => wireGap(gap)!) };
    // A refresh that finds the same balances at a newer slot is no change.
    const version = fingerprint("live-portfolio:version", tracked.id, wire({ ...balances, tokens: snapshot.tokens }, "slot"));
    if (since === version) return { kind: "unchanged", ...facts, resume: encodeCursor(version, scope + ":resume") };
    if (page !== null && (page.version !== version || page.from >= snapshot.tokens.length)) return invalidCursor();
    const { shown, cursors } = pageOf(snapshot.tokens, page?.from ?? 0, position.limit, version, scope);
    return { kind: "snapshot", ...facts, ...wire(balances), total: snapshot.tokens.length, tokens: wire(shown), ...cursors };
  };
}
