/**
 * All saved watchlists of one account, with the live facts of their tokens on devnet or localnet.
 *
 * It is a second representation of GET /v1/views/r2/watchlist. A client asks for it with the Accept header:
 *
 *   GET /v1/views/r2/watchlist?mode=live
 *   Accept: application/vnd.bark.live-watchlist+json
 *
 * So it passes the same key, scope, rate limit, feature flag and account binding as the plain JSON, and reads the
 * same store. `mode` is the account's mode. It says nothing about the facts. The key is checked a second time once the
 * request has arrived in full. The host injects the feed (LiveWatchlistSource). Nothing here asks a chain or a
 * provider, or keeps anything between two requests.
 *
 * The answer always holds every list and every saved token. It has one of two kinds:
 * - "lists": the feed answered. With `status: "stale"` it shows the facts last seen, with the reasons for doubt in
 *   `staleReasons`. No fact counts as fresh then, and every stage is null.
 * - "unavailable": the feed failed. The lists and tokens are all there, without any value.
 *
 * Each token has its own `status`, and the same one in every list:
 * - "observed": its last trade, launch stage and token accounts seen. Null means unknown. Exact amounts are decimal text.
 * - "not-observed": this feed has not seen it. It may still have traded, or be on another network.
 * - "withheld": the host does not show this token to this account.
 * - "unavailable": nothing could be read.
 *
 * Nothing here is a safety verdict, and nothing quotes or trades.
 */
import type { MarketAge, SavedWatchlist } from "@bark/market";
import type { AccountReference } from "@bark/project";
import type { Commitment, LaunchStage } from "@bark/projection";
import type { LiveFeedReport, LiveNetwork, LiveStaleReason } from "./server-live-market-portfolio.js";

export const LIVE_WATCHLIST_TYPE = "application/vnd.bark.live-watchlist+json";

const NETWORKS: readonly unknown[] = ["solana-devnet", "solana-localnet"] satisfies LiveNetwork[];
/** How far the feed's clock may be ahead of this one. Beyond it, the age of the answer is unknown. */
const CLOCK_TOLERANCE_SECONDS = 5;
/** `liveTokenFacts` takes one full list at a time. */
const IDS_PER_LOOKUP = 50;

/** An amount is a bigint in the source, and decimal text in the answer. */
interface WatchedTrade<Amount> {
  readonly id: string;
  /** Of this trade. A confirmed answer also holds finalized trades. */
  readonly commitment: Commitment;
  readonly programId: string;
  readonly slot: number;
  /** Unix seconds. */
  readonly blockTime: number;
  readonly baseSize: Amount;
  readonly quoteSize: Amount | null;
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  /** A rounded number for display. Calculate with the two sizes. */
  readonly price: number | null;
  readonly side: "buy" | "sell" | null;
  /** The venue program may have changed: its data was longer than the known layout. */
  readonly layout: "extended-unknown" | null;
  readonly age: MarketAge;
  /** Another trade may be newer. Always true while the answer is stale. */
  readonly mayNotBeLast: boolean;
}

interface WatchedFacts<Amount> {
  /** The project id: the chain plus the mint. */
  readonly id: string;
  readonly commitment: Commitment;
  readonly status: "observed";
  /** Null when no trade could be read. */
  readonly lastTrade: WatchedTrade<Amount> | null;
  /** Null when unknown. Always null without a fresh last trade: the token can have moved on since. */
  readonly stage: LaunchStage | null;
  /** Token accounts seen in trades, not people. Null when no balance was read. */
  readonly accountsSeen: { readonly atLeast: number; readonly slot: number; readonly age: MarketAge } | null;
  readonly decimals: number | null;
}

/** What the source knows about one token. `LiveTokenFacts` of @bark/market satisfies it. */
export type LiveWatchlistFacts =
  | WatchedFacts<bigint> & { readonly network: "devnet" | "localnet" }
  | { readonly id: string; readonly commitment: Commitment; readonly status: "not-observed" | "unavailable" };

export interface LiveWatchlistSource {
  readonly network: LiveNetwork;
  /** Host policy. After this many whole seconds without a new confirmation from the feed, the answer is stale. */
  readonly maxAgeSeconds: number;
  /** What the feed knows about itself. It is called for each read, so it must be cheap and local. */
  readonly feed: () => LiveFeedReport;
  /** `liveTokenFacts` over the model of that feed, with the host's commitment and its age limit for a single fact.
   * It gets at most 50 ids in one call, and it never learns who saved them. It must be cheap and local. */
  readonly facts: (ids: readonly string[], asOf: number) => readonly LiveWatchlistFacts[];
  /** The CURRENT decision for this account and token, with blocks and listing removals. Only `true` shows the facts.
   * It is asked before the source, so a withheld token reads the same whether or not the feed knows it. */
  readonly canView: (account: AccountReference, projectId: string) => boolean;
  /** The server's own clock (`ServerOptions.now`), in Unix seconds. It dates the second key check, the feed and the
   * facts. An unreadable clock refuses the key. */
  readonly clock: () => number;
}

/** A token without any value. */
interface ValuelessToken<Status> {
  readonly id: string;
  readonly status: Status;
}
export type LiveWatchedToken =
  | WatchedFacts<string>
  | ValuelessToken<"not-observed"> & { readonly commitment: Commitment }
  | ValuelessToken<"withheld">;

export interface LiveWatchedList<Token> extends Pick<SavedWatchlist, "id" | "name" | "version"> {
  /** In the order of the store. */
  readonly tokens: readonly Token[];
}

interface LiveWatchlistFrame {
  readonly synthetic: false;
  readonly network: LiveNetwork;
  /** The mode of the account that owns the lists. */
  readonly mode: AccountReference["mode"];
  /** The server's clock for this answer, in Unix seconds. */
  readonly asOf: number;
}

export type LiveWatchlistBody =
  | LiveWatchlistFrame & {
      readonly kind: "lists";
      readonly status: "live" | "stale";
      /** Empty exactly when the status is "live". */
      readonly staleReasons: readonly LiveStaleReason[];
      /** Unix second at which the feed last confirmed its view. Each fact has its own time as well. */
      readonly observedAt: number;
      readonly lists: readonly LiveWatchedList<LiveWatchedToken>[];
    }
  | LiveWatchlistFrame & {
      readonly kind: "unavailable";
      readonly status: "unavailable";
      /** `feed-unavailable`: the feed says so. `read-failed`: it gave an error, or an answer that cannot be right. */
      readonly reason: "feed-unavailable" | "read-failed";
      readonly lists: readonly LiveWatchedList<ValuelessToken<"unavailable">>[];
    };

function broken(what: string): never {
  throw new Error("live watchlist source refused: " + what);
}

/** Every list, each with what `token` says about its ids. */
function listsOf<Token>(saved: readonly SavedWatchlist[], token: (id: string) => Token): readonly LiveWatchedList<Token>[] {
  return saved.map(({ id, name, version, projectIds }) => ({ id, name, version, tokens: projectIds.map(token) }));
}

/** The public form of one fact. Only the fields named here leave the server. */
function tokenOf(fact: LiveWatchlistFacts, id: string, network: LiveNetwork, live: boolean): LiveWatchedToken {
  const { id: subject, commitment, status } = fact;
  if (subject !== id) return broken("facts of another token");
  if (commitment !== "confirmed" && commitment !== "finalized") return broken("no commitment");
  if (status === "not-observed") return { id, commitment, status };
  // "unavailable" says that there was no model, which contradicts a feed that reports facts.
  if (status !== "observed" || "solana-" + fact.network !== network || !id.startsWith(network + ":")) return broken("no facts of this network");

  const ageOf = ({ observedAt, asOf, ageSeconds, freshness, limitSeconds }: MarketAge): MarketAge =>
    ({ observedAt, asOf, ageSeconds, freshness: !live && freshness === "fresh" ? "stale" : freshness, limitSeconds });
  const exact = (units: bigint): string => typeof units === "bigint" && units >= 0n ? units.toString() : broken("an inexact amount");
  const { lastTrade: trade, stage, accountsSeen: seen, decimals } = fact;
  const quoteSize = trade?.quoteSize ?? null, age = trade && ageOf(trade.age);
  return {
    id, commitment, status,
    lastTrade: trade && age && {
      id: trade.id, commitment: trade.commitment, programId: trade.programId, slot: trade.slot, blockTime: trade.blockTime,
      baseSize: exact(trade.baseSize), quoteSize: quoteSize === null ? null : exact(quoteSize),
      quoteMint: trade.quoteMint, quoteDecimals: trade.quoteDecimals, price: trade.price, side: trade.side, layout: trade.layout,
      age, mayNotBeLast: !live || trade.mayNotBeLast,
    },
    // A stage is a claim about now. While the answer is stale, `ageOf` calls no trade fresh.
    stage: age?.freshness === "fresh" ? stage : null,
    accountsSeen: seen && { atLeast: seen.atLeast, slot: seen.slot, age: ageOf(seen.age) },
    decimals,
  };
}

/** Adds live facts to the saved lists of one account. The caller has already checked who asks. Whatever the feed does,
 * every saved list and token is in the answer. */
export function createLiveWatchlists(source: LiveWatchlistSource) {
  const { network, maxAgeSeconds } = source;
  if (!NETWORKS.includes(network)) return broken("only devnet and localnet are served");
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1) return broken("an age limit in whole seconds is required");

  /** Only `true` is a yes. A check that fails is a no. */
  const shown = (account: AccountReference, id: string): boolean => {
    try { return source.canView(account, id) === true; } catch { return false; }
  };

  const read = (saved: readonly SavedWatchlist[], account: AccountReference, frame: LiveWatchlistFrame): LiveWatchlistBody | null => {
    const { asOf } = frame;
    const report: { readonly status: string; readonly synthetic?: boolean; readonly observedAt?: number } = { ...source.feed() };
    const { status, synthetic, observedAt = NaN } = report;
    if (status === "unavailable") return null;
    if (synthetic !== false || (status !== "live" && status !== "stale")) return broken("not a live feed");
    if (!Number.isSafeInteger(observedAt) || observedAt < 0) return broken("invalid time");
    const age = asOf - observedAt;
    const staleReasons: readonly LiveStaleReason[] = [
      ...(status === "stale" ? ["feed-stale" as const] : []),
      ...(age > maxAgeSeconds ? ["expired" as const] : age < -CLOCK_TOLERANCE_SECONDS ? ["clock-mismatch" as const] : []),
    ];
    const live = staleReasons.length === 0;

    // Each token is looked up once, so two lists cannot disagree about it. No prototype, because an id is free text.
    const found: Record<string, LiveWatchedToken | undefined> = Object.create(null);
    for (const id of saved.flatMap(({ projectIds }) => projectIds)) found[id] ??= { id, status: "withheld" };
    const wanted = Object.keys(found).filter(id => shown(account, id));
    for (let from = 0; from < wanted.length; from += IDS_PER_LOOKUP) {
      const ids = wanted.slice(from, from + IDS_PER_LOOKUP);
      const facts = source.facts(ids, asOf);
      if (facts.length !== ids.length) return broken("not one answer for each token");
      for (const [at, id] of ids.entries()) found[id] = tokenOf(facts[at]!, id, network, live);
    }
    return { ...frame, kind: "lists", status: live ? "live" : "stale", staleReasons, observedAt, lists: listsOf(saved, id => found[id]!) };
  };

  return (saved: readonly SavedWatchlist[], account: AccountReference, asOf: number): LiveWatchlistBody => {
    const frame: LiveWatchlistFrame = { synthetic: false, network, mode: account.mode, asOf };
    let reason: "feed-unavailable" | "read-failed" = "feed-unavailable";
    try {
      const body = read(saved, account, frame);
      if (body !== null) return body;
    } catch {
      // A source that contradicts itself is not shown in part. Its error text stays on the server.
      reason = "read-failed";
    }
    return { ...frame, kind: "unavailable", status: "unavailable", reason, lists: listsOf(saved, id => ({ id, status: "unavailable" })) };
  };
}
