/**
 * Search over a signed-in user's own bridge transfers, by whether the funds can still come back out of escrow.
 *
 *   searchEscrowRecovery(index, "mayan usdc recoverable", principalId, () => listFor(principalId),
 *     { now, freshnessLimitSeconds: 60 });
 *
 * `searchOwnBridgeTransfers` answers where a transfer is. This search adds what that means for the funds:
 *
 * | Status of the timeline      | Recovery                                            |
 * | --------------------------- | --------------------------------------------------- |
 * | in-transit, expired         | recoverable, if the user can recover the escrow     |
 * | refunding                   | refunding                                           |
 * | refunded                    | refunded                                            |
 * | completed                   | delivered                                           |
 * | awaiting-source, delivering | unknown                                             |
 * | unknown                     | unknown                                             |
 *
 * - These are the words of `bridgeStatusEmbedView` in @bark/embed. A result and its page agree, unless their age
 *   limits differ.
 * - Old, partial, undated or contradictory evidence gives `unknown`. So does a provider that Bark does not know.
 * - `SearchIndex` checks who asks, and the privacy record of that user. Without permission nothing is read.
 * - Of another user's record only the owner is read. It changes no result, count or label.
 * - The transfer search checks each record and picks the fields that may be shown. Its rules apply here too.
 *   Only test networks count, and no result holds an account, transaction or evidence text.
 * - An empty answer means "no such transfer" only with `coverage: "complete"` and `unknownExcluded: 0`.
 *
 * It has no network, clock or stored data. It cannot cancel, sign, send or refund anything. Not checked here:
 * whether a reading is true, and whether `escrow` is right. Both are the host's findings.
 * Showing this to users waits for the legal answer on provider terms (BRIDGE2, 24 Dec 2026).
 */
import {
  MAX_OWN_BRIDGE_TRANSFERS, ownBridgeTransferAnswer,
  type OwnBridgeStatusWord, type OwnBridgeTimeline, type OwnBridgeTransferHit, type OwnBridgeTransferList,
  type OwnBridgeTransferRecord, type OwnBridgeTransferResponse, type OwnBridgeTransferStatus,
} from "./own-bridge-transfer-search.js";
import { resolveAssetQuery, type AssetQuery } from "./paste-resolve.js";
import { liveAssetOptions, type LiveAssetSearchOptions } from "./search-live-assets.js";
import type { SearchIndex } from "./search.js";
import { confusableSkeleton, tokenize } from "./tokenizer.js";

/**
 * - recoverable: paid, no delivery or refund seen, and the user can recover the escrow. It does not say
 *   that a refund is due yet. `status` tells whether the time limit has passed. A later delivery ends it.
 * - refunding: a refund was seen, but it is not confirmed.
 * - refunded: a refund to the paying account is confirmed.
 * - delivered: the delivery is confirmed, so nothing is left to recover.
 * - unknown: the evidence settles nothing, or it is not proven that the user can recover the escrow.
 */
export type EscrowRecovery = "recoverable" | "refunding" | "refunded" | "delivered" | "unknown";

/** One transfer from the host's own records. `searchOwnBridgeTransfers` accepts the same record. */
export interface EscrowRecoveryRecord extends OwnBridgeTransferRecord {
  /** The `BridgeTimeline` of @bark/lifecycle, unchanged. */
  readonly timeline: OwnBridgeTimeline & { readonly reason: string };
  /**
   * Who can take the funds back out of the escrow, as the host found out itself. Only "user-recoverable" counts.
   * BRIDGE1 (24 Dec 2026) leaves open whether escrow counts that needs validator signatures. So report such
   * escrow as "unknown" until the owner decides.
   */
  readonly escrow: "user-recoverable" | "bark" | "unknown";
}

/** The host's answer for one user, as for `searchOwnBridgeTransfers`. */
export type EscrowRecoveryList =
  | Omit<Extract<OwnBridgeTransferList, { state: "observed" }>, "transfers"> & { readonly transfers: readonly EscrowRecoveryRecord[] }
  | Exclude<OwnBridgeTransferList, { state: "observed" }>;

export interface EscrowRecoveryHit extends OwnBridgeTransferHit {
  readonly recovery: EscrowRecovery;
  /** Show it with an unknown recovery, so that nobody sends the transfer again. */
  readonly notice: OwnBridgeTransferStatus["notice"];
}

export interface EscrowRecoveryResponse extends Omit<OwnBridgeTransferResponse, "items"> {
  /** Exact matches first, then the newest start. `unknownExcluded` also counts an unknown recovery that may be meant. */
  readonly items: readonly EscrowRecoveryHit[];
}

/** What each settled status means. A new status stops this build until it has an entry. */
const RECOVERIES: Readonly<Record<OwnBridgeStatusWord, EscrowRecovery>> = {
  "awaiting-source": "unknown", "in-transit": "recoverable", "delivering": "unknown", "completed": "delivered",
  "expired": "recoverable", "refunding": "refunding", "refunded": "refunded",
};
/** The status behind each reason of the timeline. Its three evidence reasons settle nothing and have no entry. */
const REASONS: Readonly<Record<string, OwnBridgeStatusWord>> = {
  "source-not-seen": "awaiting-source", "source-unconfirmed": "awaiting-source", "in-transit": "in-transit",
  "time-limit-passed": "expired", "delivery-unconfirmed": "delivering", "delivered": "completed",
  "delivered-final": "completed", "refund-unconfirmed": "refunding", "refunded": "refunded", "refunded-final": "refunded",
};
/** The statuses that show neither a delivery nor a refund. */
const NOT_ENDED: readonly string[] = ["awaiting-source", "in-transit", "expired"] satisfies OwnBridgeStatusWord[];
const OUTCOME_UNKNOWN: NonNullable<OwnBridgeTransferStatus["notice"]> = "Outcome unknown. Don't retry.";

const PROVIDER_WORDS = tokenize("Mayan Swift deBridge DLN");
const STATUS_WORDS = tokenize(Object.keys(RECOVERIES).join(" "));
const RECOVERY_WORDS = tokenize(Object.values(RECOVERIES).join(" "));
const MATCH_ORDER: readonly string[] = ["exact-asset", "words", "prefix"] satisfies OwnBridgeTransferHit["match"][];
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** One readable record of the user. */
interface Own {
  readonly transfer: OwnBridgeTransferHit;
  /** As recorded. It only tells two unknown providers apart and is never shown. */
  readonly recordedProvider: string;
  /** The user can recover the escrow, and no reading of this record speaks against it, not even an old one. */
  readonly open: boolean;
}

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const newestFirst = (a: number | null, b: number | null): number => (b ?? -1) - (a ?? -1);
const anyStartsWith = (terms: readonly string[], start: string): boolean => terms.some(term => term.startsWith(start));

/** Reads every field once. Throws for a record that cannot be shown. */
function ownOf(raw: EscrowRecoveryRecord, viewerId: string, options: Required<LiveAssetSearchOptions>): Own {
  const { synthetic, startedAt, sentSymbol, receivedSymbol, escrow, timeline } = raw;
  const { transfer: { provider, transferId, sent: { asset, units }, minimumReceived }, status, reason, final, steps } = timeline;
  const { chain, assetId, decimals } = asset;
  // A status that contradicts its own reason proves nothing.
  const agrees = typeof reason === "string" && Object.hasOwn(REASONS, reason) && REASONS[reason] === status &&
    final === reason.endsWith("-final");
  const shown = agrees ? status : "unknown";
  const copy: OwnBridgeTransferRecord = {
    ownerId: viewerId, synthetic, startedAt, sentSymbol, receivedSymbol,
    timeline: {
      transfer: { provider, transferId, sent: { asset: { chain, assetId, decimals }, units }, minimumReceived },
      status: shown, final: agrees && final, steps,
    },
  };
  // The asset that it sent always finds a readable transfer. The list around it is not judged here.
  const { items: [transfer] } = ownBridgeTransferAnswer(resolveAssetQuery(assetId), viewerId,
    () => ({ state: "observed", observedAt: "", complete: true, transfers: [copy] }), options);
  if (transfer === undefined) throw new TypeError("invalid escrow recovery record");
  // An unknown status also speaks against it, because its readings may include a delivery. Without any reading it does not.
  const unread = shown === "unknown" && transfer.status.observedAt === null;
  return {
    transfer, recordedProvider: typeof provider === "string" ? provider : "",
    open: escrow === "user-recoverable" && (unread || NOT_ENDED.includes(shown)),
  };
}

const compareIdentity = (a: Own, b: Own): number =>
  compare(a.transfer.transferId, b.transfer.transferId) || compare(a.recordedProvider, b.recordedProvider);

/** The transfer search ranks evidence in the same way: final, then whole, then partial or missing. */
const evidenceRank = ({ transfer: { status: { reading, observedAt } } }: Own): number =>
  reading === "final" ? 2 : observedAt !== null && reading !== "partial" ? 1 : 0;

/** One entry per transfer, with its best evidence. One closed record of a transfer closes it. */
function mergeOwn(own: Own[]): Own[] {
  own.sort((a, b) => compareIdentity(a, b) || evidenceRank(b) - evidenceRank(a) ||
    newestFirst(a.transfer.status.observedAt, b.transfer.status.observedAt));
  const merged: Own[] = [];
  for (const next of own) {
    const last = merged.at(-1);
    if (last === undefined || compareIdentity(last, next) !== 0) merged.push(next);
    else if (!next.open) merged[merged.length - 1] = { ...last, open: false };
  }
  return merged;
}

function hitOf({ transfer, open }: Own): EscrowRecoveryHit {
  const { provider, status: { value } } = transfer;
  const settled = value === "unknown" || provider.id === "unknown" ? "unknown" : RECOVERIES[value];
  const recovery = settled === "recoverable" && !open ? "unknown" : settled;
  return { ...transfer, recovery, notice: recovery === "unknown" ? OUTCOME_UNKNOWN : null };
}

/**
 * How a result matches the query. The rules are those of the transfer search. The recovery word is added.
 * `unknown`: it does not, but a fact that is not known may be what the user means.
 */
function matcherFor(query: AssetQuery): (hit: EscrowRecoveryHit) => OwnBridgeTransferHit["match"] | "unknown" | null {
  const address = query.kind === "mint" ? query.mint : query.kind === "pair-or-mint" ? query.address
    : query.kind === "text" && EVM_ADDRESS.test(query.text) ? query.text.toLowerCase() : null;
  if (address !== null) return ({ sent, receives }) => sent.assetId === address || receives.assetId === address ? "exact-asset" : null;
  // A link without an address finds nothing.
  if (query.kind !== "text") return () => null;
  const words = tokenize(query.text).map(word => ({ word, skeleton: confusableSkeleton(word) }));
  return ({ provider, sent, receives, status, recovery }) => {
    const symbols = [sent, receives].flatMap(({ symbol }) => symbol.value ?? []);
    const terms = [provider.name, sent.network, receives.network, ...symbols,
      recovery, status.value, status.reading, status.lastObserved ?? ""].flatMap(tokenize);
    if (words.every(({ word }) => terms.includes(word))) return "words";
    const lookalikes = symbols.flatMap(symbol => confusableSkeleton(symbol).split(" "));
    const matches = ({ word, skeleton }: typeof words[number]) =>
      anyStartsWith(terms, word) || (skeleton !== "" && anyStartsWith(lookalikes, skeleton));
    if (words.every(matches)) return "prefix";
    // With fewer than two symbols, one of them is not known.
    return words.every(entry => matches(entry) || symbols.length < 2 ||
      (provider.id === "unknown" && anyStartsWith(PROVIDER_WORDS, entry.word)) ||
      (status.value === "unknown" && anyStartsWith(STATUS_WORDS, entry.word)) ||
      (recovery === "unknown" && anyStartsWith(RECOVERY_WORDS, entry.word))) ? "unknown" : null;
  };
}

/**
 * Search the own transfers of one signed-in user. `viewerId` comes from the session and never from the request.
 * `index` is the host's shared index, because the privacy record is bound to it. Only once it permits the user
 * is `read` called, one time, for the current list of exactly this user. A bad query or option throws a
 * RangeError before that.
 */
export function searchEscrowRecovery(
  index: SearchIndex, query: string, viewerId: string | null, read: () => EscrowRecoveryList, options: LiveAssetSearchOptions,
): EscrowRecoveryResponse {
  const checked = liveAssetOptions(options);
  let transfers: readonly EscrowRecoveryRecord[] = [], length = 0;
  // The index judges the user and the list. The records stay here, so it gets none of them.
  const answer = index.searchOwnBridgeTransfers(query, viewerId, () => {
    const list = read(), { state } = list;
    if (state !== "observed") return { state };
    const { observedAt, complete, transfers: given } = list;
    if (!Array.isArray(given)) return { state: "unavailable" };
    transfers = given;
    length = given.length;
    return { state, observedAt, complete: complete === true && length <= MAX_OWN_BRIDGE_TRANSFERS, transfers: [] };
  }, checked);

  let whole = true;
  const own: Own[] = [];
  for (let at = 0; at < length && at < MAX_OWN_BRIDGE_TRANSFERS; at += 1) {
    try {
      const raw = transfers[at]!, { ownerId } = raw;
      if (ownerId === viewerId) own.push(ownOf(raw, ownerId, checked));
      // A record without an owner may be the user's own. One that names another user says nothing here.
      else if (typeof ownerId !== "string" || ownerId === "") whole = false;
    } catch { whole = false; }
  }
  const matchOf = matcherFor(answer.query);
  const judged = mergeOwn(own).map(hitOf).map(hit => ({ hit, match: matchOf(hit) }));
  const found = judged.flatMap(({ hit, match }) => match === null || match === "unknown" ? [] : [{ ...hit, match }])
    .sort((a, b) => MATCH_ORDER.indexOf(a.match) - MATCH_ORDER.indexOf(b.match) || newestFirst(a.startedAt, b.startedAt));
  return {
    ...answer, coverage: whole ? answer.coverage : "partial", total: found.length,
    unknownExcluded: judged.filter(({ match }) => match === "unknown").length, items: found.slice(0, checked.limit),
  };
}
