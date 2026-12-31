import { createHash } from "node:crypto";

/**
 * Decides if the receipt of a recorded devnet rehearsal could be delivered later, and lists why not.
 * Spec of the rehearsal and its records: docs/bark/backend/DEVNET-E2E-REHEARSAL.md.
 *
 * It only reads the two objects it is given. It has no network, clock, key or queue, so it cannot
 * deliver, retry, sign or send. No result says that anything was delivered.
 *
 * `eligible` is not permission to send. WebhookService refuses the intent: no webhook scope exists for
 * these receipts. At delivery time the service and the transport also check the publication fence (Q05).
 */

/** The facts of one receipt, copied from its evidence record. Any other field refuses the receipt, so
 * signatures, amounts and a second, conflicting network label never get this far. */
export interface RehearsalReceipt {
  /** Written when the step really ran. Plans, dry runs and fixtures do not have it. */
  readonly recorded: true;
  readonly synthetic: false;
  readonly cluster: "devnet";
  /** The genesis hash the run verified. A label alone could sit on a mainnet endpoint. */
  readonly genesis: string;
  /** For example devnet-e2e-20261229T0930Z. */
  readonly runId: string;
  /** Names this receipt within its run. */
  readonly receiptId: string;
  /** UTC, as `Date.prototype.toISOString` writes it. */
  readonly observedAt: string;
  /** The on-chain outcome, as in the receipt replay of @bark/solana. Leave it out, or pass null or
   * "unknown", unless the replay matched the operation. */
  readonly outcome?: RehearsalOutcome | null;
}

/** The synthetic audience that the trusted host already authorized for exactly this receipt, as in
 * sources.ts. This module never creates or widens an audience. */
export interface RehearsalAudience {
  readonly synthetic: true;
  readonly runId: string;
  readonly receiptId: string;
  readonly recipientIds: readonly string[];
}

export type RehearsalOutcome = "succeeded" | "failed" | "unknown";

export type RehearsalRefusal =
  /** Not readable, an unlisted field, or a malformed run ID, receipt ID or time. */
  | "invalid-receipt"
  | "not-recorded"
  /** Another cluster, no cluster, or a genesis hash other than devnet's. */
  | "not-devnet"
  /** A notice about an unproven outcome would read as a success. Check again once it is proven. */
  | "outcome-unknown"
  /** Not marked synthetic, malformed, or authorized for another receipt. */
  | "audience-not-authorized"
  | "no-recipients";

/** What a later, separately approved sender would need. Nothing in this package sends it. */
export interface RehearsalDeliveryIntent {
  /** Opaque and the same for every check of this receipt, so a sender can recognise a repeat. */
  readonly id: string;
  readonly cluster: "devnet";
  readonly label: typeof REHEARSAL_LABEL;
  readonly runId: string;
  readonly observedAt: string;
  readonly outcome: "succeeded" | "failed";
  /** Checked, sorted and without repeats. */
  readonly recipientIds: readonly string[];
}

export type RehearsalPreflight =
  | {
    readonly decision: "eligible";
    readonly reasons: readonly ["recorded-devnet-receipt"];
    readonly outcome: "succeeded" | "failed";
    readonly intent: RehearsalDeliveryIntent;
  }
  | {
    readonly decision: "refused";
    /** Every reason that applies, in the order of RehearsalRefusal. Never empty. */
    readonly reasons: readonly RehearsalRefusal[];
    readonly outcome: RehearsalOutcome;
    readonly intent: null;
  };

/** The label that the spec puts on every devnet record. */
const REHEARSAL_LABEL = "devnet rehearsal: not production, not qualification evidence";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const RECEIPT_FIELDS = ["recorded", "synthetic", "cluster", "genesis", "runId", "receiptId", "observedAt", "outcome"];
const AUDIENCE_FIELDS = ["synthetic", "runId", "receiptId", "recipientIds"];

/** One read of each own field, or null when the object is unreadable or has a field outside `allowed`.
 * The copy has no prototype, so an inherited value never fills in for a missing field. */
function ownFields(value: unknown, allowed: readonly string[]): Readonly<Record<string, unknown>> | null {
  try {
    if (value === null || typeof value !== "object") return null;
    const copy = Object.assign(Object.create(null), value) as Record<string, unknown>;
    return Reflect.ownKeys(copy).every(key => typeof key === "string" && allowed.includes(key)) ? copy : null;
  } catch { return null; } // A throwing getter or proxy is a malformed input. Its error text is dropped.
}

// The ID rule of sources.ts, which does not export it.
const validId = (value: unknown): value is string => typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value) && value !== "constructor" && value !== "prototype";
const validRunId = (value: unknown): value is string => typeof value === "string" && /^devnet-e2e-\d{8}T\d{4}Z$/.test(value);
function validInstant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

/** A checked copy, or null when any entry is not a valid ID. Read by index: a hole counts as an entry, and an
 * overridden iterator is never used. */
function readRecipients(value: unknown): readonly string[] | null {
  try {
    if (!Array.isArray(value)) return null;
    const count = value.length, copy: string[] = [];
    for (let index = 0; index < count; index++) {
      const id: unknown = value[index];
      if (!validId(id)) return null;
      copy.push(id);
    }
    return copy.sort().filter((id, index) => id !== copy[index - 1]);
  } catch { return null; }
}

/** Never throws: an input that cannot be read is refused. */
export function checkDevnetRehearsalPreflight(receipt: RehearsalReceipt, audience: RehearsalAudience): RehearsalPreflight {
  const facts = ownFields(receipt, RECEIPT_FIELDS);
  const target = ownFields(audience, AUDIENCE_FIELDS);
  const recipientIds = target?.synthetic === true ? readRecipients(target.recipientIds) : null;
  // Only the two proven words count. "delivered", "success" and anything else stay unknown.
  const outcome = facts?.outcome === "succeeded" || facts?.outcome === "failed" ? facts.outcome : "unknown";
  const identity = facts !== null && validRunId(facts.runId) && validId(facts.receiptId) && validInstant(facts.observedAt)
    ? { runId: facts.runId, receiptId: facts.receiptId, observedAt: facts.observedAt } : null;

  const reasons: RehearsalRefusal[] = [];
  if (identity === null) reasons.push("invalid-receipt");
  // Nothing is claimed about the content of a receipt that could not be read.
  if (facts !== null) {
    if (facts.recorded !== true || facts.synthetic !== false) reasons.push("not-recorded");
    if (facts.cluster !== "devnet" || facts.genesis !== DEVNET_GENESIS) reasons.push("not-devnet");
    if (outcome === "unknown") reasons.push("outcome-unknown");
  }
  if (recipientIds === null || (facts !== null && (target?.runId !== facts.runId || target?.receiptId !== facts.receiptId)))
    reasons.push("audience-not-authorized");
  else if (recipientIds.length === 0) reasons.push("no-recipients");

  // Each null or unknown below already has its reason above. Testing them again lets the compiler prove
  // that an eligible result cannot hold one.
  if (reasons.length > 0 || identity === null || recipientIds === null || outcome === "unknown")
    return Object.freeze({ decision: "refused", reasons: Object.freeze(reasons), outcome, intent: null });
  return Object.freeze({
    decision: "eligible",
    reasons: Object.freeze(["recorded-devnet-receipt"] as const),
    outcome,
    intent: Object.freeze({
      // Neither ID can hold a line break, so different receipts never share this text.
      id: "devnet-rehearsal:" + createHash("sha256").update(identity.runId + "\n" + identity.receiptId).digest("hex"),
      cluster: "devnet",
      label: REHEARSAL_LABEL,
      runId: identity.runId,
      observedAt: identity.observedAt,
      outcome,
      recipientIds: Object.freeze(recipientIds),
    }),
  });
}
