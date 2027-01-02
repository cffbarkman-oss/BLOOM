/**
 * Live facts of chosen tokens, for example of a saved watchlist.
 *
 *   liveTokenFacts(feed.read(), list.projectIds, { commitment: "finalized", asOf, maxAgeSeconds })
 *
 * A discovery page holds at most 200 tokens, so a saved token can be missing from it. This lookup reads each id straight
 * from the live model of @bark/projection. The place of the token in any list makes no difference.
 *
 * - Every id gets an answer, in the order given. An id that the model does not hold is `not-observed`. That is no proof that
 *   the token never traded: the feed reads chosen programs from some point on, and lets old tokens go.
 * - Old facts keep their value and say `stale`. Their age counts from the block time of the trade behind them, so a feed that
 *   stops or replays old trades does not make them look new.
 * - Only token accounts seen in trades are known, so their number reads "at least".
 * - One commitment for all: a finalized answer holds no fact that is only confirmed.
 *
 * It does not decide who may see a token. As with `liveMarketRows`, that is up to the caller, who knows the listings and the
 * compliance rules. This module has no network, clock or kept state.
 */
import type { Commitment, LaunchStage, LiveNetwork, LiveProject, LiveReadModel, Observation, ProjectId } from "@bark/projection";
import { marketAge, type MarketAge } from "./discovery.js";

/** One full watchlist. A longer list of ids is refused, never cut off. */
export const MAX_LIVE_TOKEN_IDS = 50;

/** A block time may be this many seconds ahead of the caller's clock. Further ahead, the age is unknown. */
const CLOCK_TOLERANCE_SECONDS = 5;

export interface LiveTokenFactsOptions {
  readonly commitment: Commitment;
  /** The caller's clock in Unix seconds. */
  readonly asOf: number;
  /** A fact older than this is stale. The host's policy, so there is no default. */
  readonly maxAgeSeconds: number;
}

/** The newest trade that could be read. Null means that the source did not say. */
export interface LiveTokenTrade {
  readonly id: string;
  /** Of this trade. A confirmed answer also holds finalized trades. */
  readonly commitment: Commitment;
  /** The venue program. */
  readonly programId: string;
  readonly slot: number;
  /** Unix seconds. */
  readonly blockTime: number;
  /** Exact amounts in base units. */
  readonly baseSize: bigint;
  readonly quoteSize: bigint | null;
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  /** The decoder's rounded number, for display. Calculate with the two sizes. */
  readonly price: number | null;
  readonly side: "buy" | "sell" | null;
  /** The decoder met bytes after the layout it knows, so the venue program may have changed. */
  readonly layout: "extended-unknown" | null;
  readonly age: MarketAge;
  /** Another trade may be newer. One in this slot or later could not be read, or the feed reports that it may have missed
   * one there, or nothing proves in which order this and another trade of the same slot happened. */
  readonly mayNotBeLast: boolean;
}

export interface ObservedLiveToken {
  readonly id: ProjectId;
  readonly commitment: Commitment;
  readonly status: "observed";
  readonly network: LiveNetwork;
  /** Null when no trade of this token could be read. */
  readonly lastTrade: LiveTokenTrade | null;
  /** The stage in the model. Null, which is unknown, when the last trade is not fresh, when a newer one may be missing, or
   * when it may have been on another venue: the token can have moved on since. */
  readonly stage: LaunchStage | null;
  /** Token accounts, not people. Each held a balance after its last trade that was read. Null when no balance was read.
   * It says nothing about later transfers. */
  readonly accountsSeen: { readonly atLeast: number; readonly slot: number; readonly age: MarketAge } | null;
  /** Decimals of the token. Null when unknown. */
  readonly decimals: number | null;
}

export type LiveTokenFacts =
  | ObservedLiveToken
  /** `not-observed`: the model has no observation of this id at this commitment.
   * `unavailable`: there was no model to look in. */
  | { readonly id: ProjectId; readonly commitment: Commitment; readonly status: "not-observed" | "unavailable" };

function inconsistent(): never { throw new Error("Inconsistent live read model"); }

/** The ids as given. Each is read once. */
function chosen(ids: readonly ProjectId[]): readonly ProjectId[] {
  const count = Array.isArray(ids) ? ids.length : Infinity;
  if (!(count <= MAX_LIVE_TOKEN_IDS)) throw new RangeError("A live token lookup takes a list of at most " + MAX_LIVE_TOKEN_IDS + " ids");
  const found: ProjectId[] = [];
  for (let at = 0; at < count; at++) {
    const id: unknown = ids[at];
    if (typeof id !== "string") throw new TypeError("A live token id must be text");
    found.push(id);
  }
  return found;
}

/**
 * The facts of `ids`, which are project ids: the chain plus the mint. The answer has the same length and order.
 *
 * Pass null when the feed failed and there is no model. Each token then reads `unavailable` and has no values.
 *
 * It throws when the ids or options are not usable, when the model is not a live one of devnet or localnet, and when a
 * token in it has facts of another token or commitment.
 */
export function liveTokenFacts(
  model: LiveReadModel | null, ids: readonly ProjectId[], options: LiveTokenFactsOptions,
): readonly LiveTokenFacts[] {
  const { commitment, asOf, maxAgeSeconds } = options;
  if (commitment !== "confirmed" && commitment !== "finalized") throw new TypeError("Explicit commitment required");
  marketAge(null, asOf, maxAgeSeconds); // Refuses an unusable clock or limit, whatever is found.
  const wanted = chosen(ids);
  if (model === null) return wanted.map(id => ({ id, commitment, status: "unavailable" }));

  const { synthetic, network, chain, projects, streamCoverage } = model;
  if (synthetic !== false || (network !== "devnet" && network !== "localnet") || chain !== "solana-" + network)
    throw new TypeError("Live token facts need a live devnet or localnet model");
  // The newest slot in which the feed may have missed something. Without coverage, that can be any slot.
  const newestGap = streamCoverage.find(stream => stream.commitment === commitment)
    ?.gaps.reduce((newest, { to }) => Math.max(newest, to), -1) ?? Infinity;

  const ageOf = (blockTime: number | null): MarketAge => {
    const ahead = blockTime !== null && blockTime > asOf && blockTime - asOf <= CLOCK_TOLERANCE_SECONDS;
    return { ...marketAge(blockTime, ahead ? blockTime : asOf, maxAgeSeconds), asOf };
  };
  /** The observed form of a fact, or null. A finalized answer refuses a fact that is only confirmed. */
  const seen = <T>(fact: Observation<T>) => {
    if (fact.commitment !== commitment && fact.commitment !== "finalized") return inconsistent();
    return fact.status === "observed" ? fact : null;
  };

  const read = (id: ProjectId, project: LiveProject): LiveTokenFacts => {
    if (!Object.isFrozen(project) || project.synthetic !== false || project.id !== id || project.network !== network) return inconsistent();
    const { tokenId, stage, tradeHistory, holderSnapshot, unavailableEvents } = project[commitment];
    const token = seen(tokenId);
    if (token === null) return { id, commitment, status: "not-observed" };
    if (token.value.chain !== chain || chain + ":" + token.value.address !== id) return inconsistent();

    const trades = seen(tradeHistory)?.value ?? [];
    const last = trades.at(-1), holders = seen(holderSnapshot), observedStage = seen(stage);
    let lastTrade: LiveTokenTrade | null = null, stageHolds = false;
    if (last !== undefined) {
      const { value: trade, slot, programId, source } = seen(last) ?? inconsistent();
      const { blockTime, baseSize, transactionIndex } = trade, age = ageOf(blockTime);
      const missing = newestGap >= slot || unavailableEvents.some(event => event.slot === null || event.slot >= slot);
      // Without block positions, the model's order inside a slot is fixed but proves nothing. Inside one transaction, each
      // decoder counts its own trades from zero, so only trades of one program and source have a proven order.
      const tied = trades.filter(({ slot: at, programId: venue, source: decoder, value: other }) => at === slot &&
        (other.signature === trade.signature ? venue !== programId || decoder !== source
          : transactionIndex === undefined || other.transactionIndex === transactionIndex));
      stageHolds = age.freshness === "fresh" && !missing && tied.every(other => other.programId === programId);
      lastTrade = {
        id: trade.id, commitment: last.commitment, programId, slot, blockTime, baseSize,
        quoteSize: seen(trade.quoteSize)?.value ?? null, quoteMint: trade.quoteMint ?? null, quoteDecimals: trade.quoteDecimals ?? null,
        price: seen(trade.price)?.value ?? null, side: seen(trade.side)?.value ?? null, layout: trade.layout ?? null,
        age, mayNotBeLast: missing || tied.length > 0,
      };
    }
    // All transactions of a slot have its block time. If no trade of that slot could be read, the age is unknown.
    const holderTime = trades.find(trade => trade.slot === holders?.slot)?.value.blockTime ?? null;
    return {
      id, commitment, status: "observed", network, lastTrade,
      stage: stageHolds ? observedStage?.value ?? null : null,
      accountsSeen: holders && { atLeast: holders.value.accounts.length, slot: holders.slot, age: ageOf(holderTime) },
      decimals: holders?.value.decimals ?? null,
    };
  };
  return wanted.map(id => {
    const project = projects.get(id);
    return project === undefined ? { id, commitment, status: "not-observed" } : read(id, project);
  });
}
