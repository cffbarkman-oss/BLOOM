/**
 * From the live model to search: one observation for each token that the live feed changed.
 *
 *   live.subscribe((model, { changed }) => {
 *     const { observations } = observeLiveModel(model, changed, lookups, confirmedAt);
 *     index.observeLiveAssets(observations);
 *   });
 *
 * The model of @bark/projection says which tokens have a final trade. The host's lookups say everything else.
 * This module joins the two. It has no network, clock or kept state, and it changes no index itself.
 *
 * Rules:
 * - A token is withheld until the host has decided who may see it. No answer, a failed lookup and an answer that
 *   cannot be used all count as no decision. Its row then holds no text and no fact, and it withdraws the token
 *   from an index that shows it.
 * - A trade proves that a token traded, not that its market is open. So the trading state comes from the trading
 *   lookup alone, with the time of that reading. Trades, stage and venue programs of the model never become one.
 * - A failed lookup costs only its own fact. A name, a symbol and an origin then read `unknown`. Trading, liquidity
 *   and risk read `unavailable`, their word for a failed read. No older value takes the place of either.
 *   Search can still withhold a token for what is not known, for example for its origin: that rule stays its own.
 * - Only a final trade that could be read makes a token findable. A confirmed one can still be rolled back.
 *
 * A row carries the slot and the time of the finalized view, not those of the token's last trade. So a decision that
 * comes after the trade shows the token as soon as the view has moved on, without waiting for another trade. For that,
 * the host passes the finalized slots of the cluster to `LiveProjectionFeed.finalizedThrough`. When the feed stops,
 * slot and time stop as well: its tokens turn stale, and no older view replaces a newer one.
 *
 * Decisions and facts also change without a trade. So the host calls this again with the ids concerned, or with all
 * keys of `model.projects`, whenever a decision changes and as often as it wants fresh facts.
 */
import { isObservationTime, type LiveProject, type LiveReadModel } from "@bark/projection";
import { isMintAddress } from "./paste-resolve.js";
import {
  LIVE_ASSET_CHAINS, MAX_LIVE_ASSET_BATCH, readLiveAsset, type LiveAssetChain, type LiveAssetObservation,
} from "./search-live-assets.js";

/** The `source` of every row: slot and time are those of the live model, not of a venue or an RPC read. */
export const LIVE_MODEL_SOURCE = "live-projection";

const FACTS = ["name", "symbol", "origin", "trading", "liquidity", "risk"] as const;
/** The facts of a row that have a lookup of their own. */
export type LiveAssetFact = typeof FACTS[number];
type Facts = Required<Pick<LiveAssetObservation, LiveAssetFact>>;

const NOT_READ = Object.freeze({ state: "unknown" } as const);
const READ_FAILED = Object.freeze({ state: "unavailable" } as const);
/** Nobody looked, or the host does not know. */
const UNKNOWN: Facts = { name: null, symbol: null, origin: "unknown", trading: NOT_READ, liquidity: NOT_READ, risk: NOT_READ };
const FAILED: Facts = { ...UNKNOWN, trading: READ_FAILED, liquidity: READ_FAILED, risk: READ_FAILED };

/** The token a lookup is asked about. The mint is its only identity on this chain. */
export interface LiveAssetToken {
  /** Chain and mint, as in the live model and in the search index. */
  readonly id: string;
  readonly chain: LiveAssetChain;
  readonly mint: string;
}

/** The host's current decision on one token. All three fields are required: `ownerId` is null only when the
 * host knows of no Bark subject behind the token. */
export type LiveAssetDecision = Pick<LiveAssetObservation, "visibility" | "state" | "ownerId">;

/**
 * What the host knows about a token. Each lookup answers at once, from what the host already holds, with the newest
 * reading of exactly this token. Null means that the host does not know, and so does a missing lookup.
 *
 * Answers are plain data. A thrown error, `undefined`, a promise or a malformed answer is a failed lookup.
 * No fact is asked for while the token is withheld or has no final trade.
 */
export type LiveAssetLookups = {
  readonly decision: (token: LiveAssetToken) => LiveAssetDecision | null;
} & {
  readonly [Fact in LiveAssetFact]?: (token: LiveAssetToken) => Facts[Fact] | null;
};

export interface LiveModelObservations {
  /** One batch for `SearchIndex.observeLiveAssets`, in the order of the given ids. */
  readonly observations: readonly LiveAssetObservation[];
  /** Tokens without a usable decision. They are withheld. */
  readonly undecided: readonly string[];
  /** Tokens that may be shown, but have no final trade in the model that could be read. A public one gets no row,
   * so if search knows it from before, it turns stale there. Any other one is withdrawn. */
  readonly waiting: readonly string[];
  /** Lookups that failed. `id`: this is no token of the model's chain, so nothing was looked up. */
  readonly failed: readonly { readonly id: string; readonly fact: LiveAssetFact | "decision" | "id" }[];
}

/**
 * What one lookup adds to a row. Null: the host does not know. Undefined: the lookup failed.
 *
 * The answer is copied once, so a getter runs once and the host can go on using its object. Search itself then
 * says if it accepts the answer: a row that it refuses would cost the token all its other facts too.
 */
function supplied(bare: LiveAssetObservation, ask: () => unknown, place: (answer: unknown) => Partial<LiveAssetObservation>) {
  try {
    const answer: unknown = structuredClone(ask());
    if (answer === null || answer === undefined) return answer;
    const part = place(answer);
    return readLiveAsset({ ...bare, ...part }).asset === null ? undefined : part;
  } catch { return undefined; }
}

function decided(answer: unknown): LiveAssetDecision {
  const { visibility, state, ownerId } = answer as LiveAssetDecision;
  return { visibility, state, ownerId };
}

/** The finalized track names exactly this token, and holds a trade of it that could be read. */
function hasFinalTrade(project: LiveProject | undefined, { chain, mint }: LiveAssetToken, finalizedSlot: number | null): boolean {
  if (project === undefined || finalizedSlot === null) return false;
  const { tokenId, tradeHistory } = project.finalized;
  return tokenId.status === "observed" && tokenId.commitment === "finalized" && tokenId.slot <= finalizedSlot &&
    tokenId.value.chain === chain && tokenId.value.address === mint && tradeHistory.status === "observed";
}

/**
 * The search observations for `ids`, which are project ids of the model. An id that has left the model is still
 * worth passing: its token can be withdrawn, and otherwise it is `waiting`.
 *
 * `confirmedAt` is the ISO time at which the feed last confirmed its finalized view, also if nothing had changed.
 * It is the age that search shows. Never pass the current time for a feed that has lost touch with the cluster.
 *
 * It throws when the model is not a live one, or when the time or the list of ids is not usable. One bad id, lookup
 * or token never stops the others.
 */
export function observeLiveModel(
  model: LiveReadModel, ids: readonly string[], lookups: LiveAssetLookups, confirmedAt: string,
): LiveModelObservations {
  const { synthetic, network, chain, finalizedSlot, projects } = model;
  if (synthetic !== false || !LIVE_ASSET_CHAINS.includes(chain) || chain !== "solana-" + network ||
      !(finalizedSlot === null || (Number.isSafeInteger(finalizedSlot) && finalizedSlot >= 0)))
    throw new TypeError("only a live devnet or localnet model can be observed");
  if (!isObservationTime(confirmedAt) || Date.parse(confirmedAt) < 0) throw new RangeError("invalid live model time");
  const count = Array.isArray(ids) ? ids.length : Infinity;
  if (count > MAX_LIVE_ASSET_BATCH) throw new RangeError("invalid live token list");

  const observations: LiveAssetObservation[] = [];
  const undecided: string[] = [], waiting: string[] = [];
  const failed: LiveModelObservations["failed"][number][] = [];
  for (let at = 0; at < count; at++) {
    const id = ids[at]!;
    const mint = typeof id === "string" && id.startsWith(chain + ":") ? id.slice(chain.length + 1) : "";
    if (!isMintAddress(mint)) { failed.push({ id, fact: "id" }); continue; }
    const token: LiveAssetToken = Object.freeze({ id, chain, mint });
    const bare: LiveAssetObservation = {
      synthetic: false, source: LIVE_MODEL_SOURCE, chain, commitment: "finalized", slot: finalizedSlot ?? 0, observedAt: confirmedAt,
      mint, ...UNKNOWN, ownerId: null, visibility: "unknown", state: "unknown",
    };

    const decision = supplied(bare, () => lookups.decision(token), decided);
    if (decision === undefined) failed.push({ id, fact: "decision" });
    if (!decision) {
      undecided.push(id);
      observations.push(bare);
      continue;
    }
    let row: LiveAssetObservation = { ...bare, ...decision };
    if (row.state !== "visible" || row.visibility === "private" || row.visibility === "unknown") {
      observations.push(row);
      continue;
    }
    if (!hasFinalTrade(projects.get(id), token, finalizedSlot)) {
      waiting.push(id);
      // Search may still know the token as public, from before the decision was narrowed.
      if (row.visibility !== "public") observations.push(bare);
      continue;
    }

    for (const fact of FACTS) {
      const found = supplied(bare, () => {
        const lookup: ((token: LiveAssetToken) => unknown) | undefined = lookups[fact];
        return lookup === undefined ? null : lookup.call(lookups, token);
      }, answer => ({ [fact]: answer }));
      if (found === undefined) failed.push({ id, fact });
      row = { ...row, ...(found === undefined ? { [fact]: FAILED[fact] } : found) };
    }
    observations.push(row);
  }
  return { observations, undecided, waiting, failed };
}
