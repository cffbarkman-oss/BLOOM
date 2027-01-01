/**
 * Whether the marketplace may offer one account a sell preview.
 *
 * This is asked before there is an amount to judge. `gateTradeEligibility` still judges each preview
 * itself. Both ask `evaluate` about the same sell service, so an offer never rests on a second policy.
 *
 * The host records facts about an account, never a verdict. Only the newest record of this very account
 * counts, and the order of arrival does not matter. The states:
 * - "eligible": the account is active, and the current policy permits its sells.
 * - "blocked": the account itself is blocked. No policy row can lift that.
 * - "denied": the policy has a row for these facts, and the row says no.
 * - "unknown": there is no answer. A record or the policy is missing, unreadable, contradictory or out of
 *   date, or the policy is still in review. An older record never fills that gap.
 * Only "eligible" offers a preview.
 *
 * Pure: no key, port, network access or kept state. An answer describes one moment, so ask again each
 * time. `evaluate` accepts synthetic contexts only, so a real account always gets a refusal.
 * An offer is no legal clearance and no permission to sign. A refusal closes only Bark's own path. The
 * tokens stay under the control of their owner.
 */
import { types } from "node:util";
import { evaluate } from "./evaluate.js";
import { exactRecord, syntheticRef } from "./policy.js";
import { MARKETPLACE_TRADE_SERVICES } from "./trade-eligibility-gate.js";
import type { DenialReason, EligibilityContext, Ref, UnixSeconds } from "./types.js";

/** One recorded reading of one account. A fact that the host could not establish reads "unknown". */
export interface SellEligibilityRecord extends Omit<EligibilityContext, "service"> {
  readonly account: Ref;
  /** Rises with each new record of this account. It decides which record is newest, not the clock. */
  readonly revision: bigint;
  readonly standing: "active" | "blocked" | "unknown";
  readonly recordedAt: UnixSeconds;
  /** First Unix second at which this reading no longer holds. */
  readonly validUntil: UnixSeconds;
}

export interface SellEligibilityInput {
  /** The signed-in account, from the session. Never take it from a record. */
  readonly account: Ref;
  /**
   * Every record the host has of this account, in any order. Leaving out a newer one can hide a block.
   * Null when they could not be read, which is not an empty list.
   */
  readonly records: readonly SellEligibilityRecord[] | null;
}

export type SellRefusalReason =
  | DenialReason
  /** No account was given, or its form is wrong. */
  | "account-unknown"
  | "account-blocked"
  /** The newest record does not say if the account is active or blocked. */
  | "standing-unknown"
  | "records-unavailable"
  /** The records were read, and none is about this account. */
  | "record-missing"
  /** A record is malformed, and it may be the newest one of this account. */
  | "record-unreadable"
  /** Two different records of this account share the newest revision. */
  | "record-conflict"
  /** The newest record carries a time after `now`. */
  | "record-from-future"
  | "record-expired";

interface SellEligibilityCommon {
  readonly kind: "marketplace-sell-eligibility";
  readonly message: string;
}

export interface OfferedSellPreview extends SellEligibilityCommon {
  readonly ok: true;
  readonly state: "eligible";
  readonly reason: "synthetic-match";
  readonly synthetic: true;
  /** The only account this answer is about. */
  readonly account: Ref;
  readonly matrixId: Ref;
  readonly generation: bigint;
  /** First Unix second at which this answer no longer holds: the end of the record or of the policy. */
  readonly validUntil: UnixSeconds;
}

/** It repeats no recorded fact. */
export interface RefusedSellPreview extends SellEligibilityCommon {
  readonly ok: false;
  readonly state: "blocked" | "denied" | "unknown";
  readonly reason: SellRefusalReason;
  /** The only account this answer is about. Null when none could be identified. */
  readonly account: Ref | null;
}

export type MarketplaceSellEligibility = OfferedSellPreview | RefusedSellPreview;

const MESSAGES = Object.freeze({
  eligible: "The test policy lets this account preview a sell. It is not legal clearance, and nothing was signed or sent.",
  blocked: "This account is blocked, so Bark offers it no sell preview. Nothing was signed or sent.",
  denied: "The test policy does not let this account sell here. Nothing was signed or sent.",
  unknown: "Bark does not know if this account may sell here, so it offers no sell preview. Nothing was signed or sent.",
});

const FIELDS = [
  "synthetic", "deployment", "account", "revision", "standing", "country", "ageTier", "verificationLevel",
  "recordedAt", "validUntil",
] as const satisfies readonly (keyof SellEligibilityRecord)[];

function refuse(account: Ref | null, reason: SellRefusalReason): RefusedSellPreview {
  // Only these two say no. Any other reason, even a future one, means no answer.
  const state = reason === "account-blocked" ? "blocked" : reason === "row-refused" ? "denied" : "unknown";
  return Object.freeze({ ok: false, kind: "marketplace-sell-eligibility", state, reason, message: MESSAGES[state], account });
}

/** An own data property. Accessors, inherited values and proxies count as missing. */
function ownValue(from: unknown, name: PropertyKey): unknown {
  if (typeof from !== "object" || from === null || types.isProxy(from)) return undefined;
  const field = Object.getOwnPropertyDescriptor(from, name);
  return field && Object.hasOwn(field, "value") ? field.value : undefined;
}

const natural = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n;

/** Checks everything except the facts for the policy. `evaluate` checks those. */
function isReading(value: unknown): value is SellEligibilityRecord {
  return exactRecord(value, FIELDS) && syntheticRef(value.account) && natural(value.revision)
    && (value.standing === "active" || value.standing === "blocked" || value.standing === "unknown")
    && natural(value.recordedAt) && natural(value.validUntil) && value.recordedAt < value.validUntil;
}

/** The newest record of `account`, or why there is none to rely on. */
function newestOf(records: unknown, account: Ref): SellEligibilityRecord | SellRefusalReason {
  if (types.isProxy(records) || !Array.isArray(records)) return "records-unavailable";
  let newest: SellEligibilityRecord | undefined;
  let conflict = false;
  for (let at = 0; at < records.length; at++) {
    const record = ownValue(records, at);
    const owner = ownValue(record, "account");
    // Without a readable owner this may be a block of `account`, so it cannot be skipped.
    if (!syntheticRef(owner)) return "record-unreadable";
    if (owner !== account) continue;
    if (!isReading(record)) return "record-unreadable";
    const last = newest;
    if (last === undefined || record.revision > last.revision) {
      newest = record;
      conflict = false;
    } else if (record.revision === last.revision && FIELDS.some(name => record[name] !== last[name])) {
      conflict = true;
    }
  }
  if (newest === undefined) return "record-missing";
  return conflict ? "record-conflict" : newest;
}

/**
 * Says whether `input.account` may be offered a sell preview at `now`, and why not. Bad input never throws.
 *
 * @param matrix The current result of `loadEligibilityMatrix`. Pass null when it could not be read.
 * @param input A `SellEligibilityInput`. A missing, extra or unreadable field refuses the preview.
 * @param now The caller's clock, a bigint of whole Unix seconds.
 */
export function marketplaceSellEligibility(matrix: unknown, input: unknown, now: unknown): MarketplaceSellEligibility {
  if (!exactRecord(input, ["account", "records"]) || !syntheticRef(input.account)) return refuse(null, "account-unknown");
  const { account } = input;
  const record = newestOf(input.records, account);
  if (typeof record === "string") return refuse(account, record);
  if (!natural(now)) return refuse(account, "clock-unavailable");
  if (now < record.recordedAt) return refuse(account, "record-from-future");
  if (now >= record.validUntil) return refuse(account, "record-expired");
  if (record.standing === "blocked") return refuse(account, "account-blocked");
  if (record.standing !== "active") return refuse(account, "standing-unknown");
  const { synthetic, deployment, country, ageTier, verificationLevel } = record;
  const decision = evaluate(matrix, {
    synthetic, deployment, service: MARKETPLACE_TRADE_SERVICES.sell, country, ageTier, verificationLevel,
  }, now);
  if (decision.state !== "allow") return refuse(account, decision.reason);
  return Object.freeze({
    ok: true, kind: "marketplace-sell-eligibility", state: "eligible", reason: decision.reason,
    synthetic: decision.synthetic, message: MESSAGES.eligible, account,
    matrixId: decision.matrixId, generation: decision.generation,
    validUntil: record.validUntil < decision.validUntil ? record.validUntil : decision.validUntil,
  });
}
