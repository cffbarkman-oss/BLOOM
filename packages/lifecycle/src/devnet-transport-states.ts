/**
 * Shows how far one devnet transaction of a launch step is: prepared, submitted, confirmed, failed or unknown.
 *
 * The host writes down one record per fact, and this file only reads them:
 *
 *   prepared           bindDevnetSignerTransport of the frontier wallet package answered "bound"
 *   submitted          written just before the signed bytes go to the transport. A crash during the send then
 *                      never leaves a "prepared" record alone for bytes that may be on their way
 *   confirmed, failed  confirmDevnetSend of the frontier settlement package gave this outcome. It reads a
 *                      finalized receipt. A processed or confirmed block is not enough
 *   unknown            confirmDevnetSend answered "unknown"
 *
 * The first rule that applies decides:
 *
 *   unknown    record-unreadable    a record cannot be read, so it could be about this transaction
 *   unknown    network-refused      a record of this transaction names another network, such as a mainnet
 *   unknown    records-conflicting  two signatures, outcomes or slots, or synthetic next to observed records
 *   unknown    record-missing       there is no record at all, or an earlier one is missing
 *   confirmed  finalized-success    a finalized receipt without an error
 *   failed     finalized-error      a finalized receipt with an error
 *   unknown    check-unanswered     a check gave no answer. Only a finalized receipt settles it
 *   unknown    not-current          a prepared or submitted record, but over 60 seconds old or from the future
 *   submitted  submitted
 *   prepared   prepared
 *
 * - The set of records decides, not their order. A repeated record changes nothing. A status dates from its first
 *   record, so the same fact written down again later does not look recent.
 * - Records of another launch, step or message are skipped. The event names the launch and the step. Its own
 *   `confirmation` is not used, because it names no transaction.
 *
 * Read-only and pure: no network, clock, key or stored value. Nothing is signed, sent or permitted. Bad records are
 * data and give "unknown". A bad event or digest is a caller error and throws a TypeError. Whether a record is true
 * is not checked, and amounts are not compared.
 */
import type { EvidenceReference, ProjectId } from "@bark/project";
import { decodeEvent, elements, exactCopy, record, timestamp } from "./codec.js";
import type { LifecycleEvent, LifecycleEventType } from "./events.js";
import type { ReconciliationVerdict } from "./reconciliation.js";
import type { ReviewAction } from "./states.js";

/**
 * A prepared or submitted record of exactly this age still counts as current. A blockhash is good for 150 blocks, or
 * about a minute. An older record says nothing about now. It does not show that the transaction expired.
 */
export const DEVNET_TRANSPORT_MAX_AGE_MS = 60_000;

interface RecordFacts {
  readonly launchId: ProjectId;
  readonly stepId: string;
  readonly network: "devnet";
  /** SHA-256 of the message that is signed, in lower-case hex. It tells one transaction of a step from the next. */
  readonly messageDigest: string;
  /** A label for the reader or signer, such as "helius-devnet". Never a URL: a URL can hold an API key. */
  readonly source: string;
  /** ISO-8601 date-time with offset: when the fact was seen. */
  readonly observedAt: string;
  readonly synthetic?: true;
}

export type DevnetTransportRecord = RecordFacts & (
  | { readonly status: "prepared" }
  | { readonly status: "submitted" | "unknown"; readonly signature: string }
  | {
    readonly status: "confirmed" | "failed"; readonly signature: string; readonly slot: number;
    readonly commitment: "finalized";
  }
);
export type DevnetTransportStatus = DevnetTransportRecord["status"];

export interface DevnetTransportRequest {
  /** The lifecycle event of the step that the transaction belongs to. */
  readonly event: LifecycleEvent;
  readonly messageDigest: string;
  readonly records: readonly DevnetTransportRecord[];
  /** The time of the view in Unix milliseconds, by the clock that also dates the records. */
  readonly atMs: number;
}

interface Outcome {
  readonly status: DevnetTransportStatus;
  readonly nextActions: readonly ReviewAction[];
  readonly message: string;
}

const unknown = (why: string): Outcome => ({
  status: "unknown", nextActions: ["inspect-evidence", "request-reconciliation"],
  message: "Outcome unknown. Don't retry. " + why,
});
const OUTCOMES = {
  "record-unreadable": unknown("A record of the transaction can't be read."),
  "network-refused": unknown("A record names another network than Solana devnet."),
  "records-conflicting": unknown("The records of the transaction contradict each other."),
  "record-missing": unknown("Part of the record of the transaction is missing."),
  "check-unanswered": unknown("The transaction was submitted, but a check of its result gave no answer."),
  "not-current": unknown("The last known progress is not recent."),
  "finalized-success": {
    status: "confirmed", nextActions: ["inspect-record"],
    message: "Confirmed. The transaction succeeded on Solana devnet and is final. Its amounts are not checked here.",
  },
  "finalized-error": {
    status: "failed", nextActions: ["inspect-record", "review-recovery"],
    message: "Failed. The transaction reported an error on Solana devnet and is final. A fee may still have been charged.",
  },
  "submitted": {
    status: "submitted", nextActions: ["inspect-evidence"],
    message: "Submitted to Solana devnet. No result is recorded yet. Don't send it again.",
  },
  "prepared": {
    status: "prepared", nextActions: ["inspect-record"],
    message: "Prepared for Solana devnet. There is no record that it was sent.",
  },
} as const satisfies Readonly<Record<string, Outcome>>;
/** The stable code to switch on or to translate. `message` is its English text. */
export type DevnetTransportReason = keyof typeof OUTCOMES;

export interface DevnetTransportView {
  readonly launchId: ProjectId;
  readonly stepId: string;
  readonly eventType: LifecycleEventType;
  readonly network: "devnet";
  readonly messageDigest: string;
  readonly status: DevnetTransportStatus;
  readonly reason: DevnetTransportReason;
  readonly message: string;
  /** The three facts below are those of the record that decided. Null when no single record did. */
  readonly signature: string | null;
  /** The finalized slot. Null unless the status is "confirmed" or "failed". */
  readonly slot: number | null;
  readonly evidence: EvidenceReference | null;
  /** The earlier records that should be there and are not. */
  readonly missing: readonly ("prepared" | "submitted")[];
  /** Always unresolved. A confirmed transaction does not show that the amounts of the step are right. */
  readonly reconciliation: Extract<ReconciliationVerdict, "unresolved">;
  /** Bark never repeats a transaction by itself, whatever the status is. */
  readonly retry: false;
  /** Things to look at. None of them signs or sends. */
  readonly nextActions: readonly ReviewAction[];
  /** Present when the event is synthetic. The message then says so too. */
  readonly synthetic?: true;
}

const DIGEST = /^[0-9a-f]{64}$/;
/** Base58 of 64 bytes. All ones is the empty signature of a transaction that nobody has signed. */
const SIGNATURE = /^(?!1+$)[1-9A-HJ-NP-Za-km-z]{64,88}$/;
/** Printable ASCII without a URL. A page that shows this text still has to escape it. */
const SOURCE = /^(?!.*:\/\/)[\x20-\x7e]{1,200}$/;

const FACTS = Object.freeze(["launchId", "stepId", "network", "messageDigest", "source", "observedAt", "status"]);
/** The other fields of each status. A record with more or fewer fields is not read. */
const OWN_FACTS: Readonly<Record<DevnetTransportStatus, readonly string[]>> = Object.freeze({
  prepared: [],
  submitted: ["signature"],
  unknown: ["signature"],
  confirmed: ["signature", "slot", "commitment"],
  failed: ["signature", "slot", "commitment"],
});

function refuse(): never {
  throw new TypeError("refused");
}

function matching(value: unknown, pattern: RegExp): string {
  return typeof value === "string" && pattern.test(value) ? value : refuse();
}

/** A checked copy of one record of the transaction. */
interface Fact {
  readonly status: DevnetTransportStatus;
  readonly signature: string | null;
  readonly slot: number | null;
  readonly synthetic: boolean;
  readonly evidence: EvidenceReference;
  readonly seenMs: number;
}
type Reading = Fact | "unreadable" | "refused" | "other";

/** `own` holds the launch, the step and the message digest of the view. Every field is read once. */
function read(value: unknown, own: readonly string[]): Reading {
  try {
    const v = record(value, FACTS, ["signature", "slot", "commitment", "synthetic"]);
    const identity = [v.launchId, v.stepId, v.messageDigest];
    if (identity.some(part => typeof part !== "string" || part === "")) return "unreadable";
    if (identity.some((part, at) => part !== own[at])) return "other";
    if (v.network !== "devnet") return typeof v.network === "string" ? "refused" : "unreadable";

    const named = v.status;
    const status = (Object.keys(OWN_FACTS) as DevnetTransportStatus[]).find(known => known === named) ?? refuse();
    record(value, [...FACTS, ...OWN_FACTS[status]], ["synthetic"]);
    const synthetic = Object.hasOwn(v, "synthetic") && (v.synthetic === true || refuse());
    const signature = status === "prepared" ? null : matching(v.signature, SIGNATURE);
    let slot: number | null = null;
    if (status === "confirmed" || status === "failed") {
      const seen = v.slot;
      if (v.commitment !== "finalized" || typeof seen !== "number" || !Number.isSafeInteger(seen) || seen < 0) refuse();
      slot = seen;
    }
    const observedAt = timestamp(v.observedAt);
    const id = ["solana", "devnet", "transport", status, signature ?? own[2]].join(":");
    return {
      status, signature, slot, synthetic, seenMs: Date.parse(observedAt),
      evidence: { id, source: matching(v.source, SOURCE), observedAt },
    };
  } catch {
    return "unreadable"; // The caller's own object could throw an error that quotes anything.
  }
}

function readAll(records: unknown, own: readonly string[]): readonly Reading[] {
  try {
    return elements(records)?.map(value => read(value, own)) ?? ["unreadable"];
  } catch {
    return ["unreadable"];
  }
}

interface Decision {
  readonly reason: DevnetTransportReason;
  readonly by?: Fact;
  readonly missing?: DevnetTransportView["missing"];
}

/** Applies the rules at the top of this file, in the same order. */
function decide(readings: readonly Reading[], synthetic: boolean, atMs: unknown): Decision {
  if (readings.includes("unreadable")) return { reason: "record-unreadable" };
  if (readings.includes("refused")) return { reason: "network-refused" };
  const facts = readings.filter((reading): reading is Fact => typeof reading === "object");
  const differ = (values: readonly unknown[]) => values.some(value => value !== values[0]);
  const sent = facts.filter(fact => fact.signature !== null);
  const settled = facts.filter(fact => fact.slot !== null);
  if (differ(sent.map(fact => fact.signature)) || differ(settled.map(fact => fact.status)) ||
      differ(settled.map(fact => fact.slot)) || facts.some(fact => fact.synthetic !== synthetic)) {
    return { reason: "records-conflicting" };
  }

  const first = (status: DevnetTransportStatus) =>
    facts.filter(fact => fact.status === status).sort((a, b) => a.seenMs - b.seenMs)[0];
  const [prepared, submitted, unanswered] = [first("prepared"), first("submitted"), first("unknown")];
  const missing: ("prepared" | "submitted")[] = [];
  if (prepared === undefined) missing.push("prepared");
  if (submitted === undefined && sent.length > 0) missing.push("submitted");
  if (missing.length > 0) return { reason: "record-missing", missing };

  const [confirmed, failed] = [first("confirmed"), first("failed")];
  if (confirmed !== undefined) return { reason: "finalized-success", by: confirmed };
  if (failed !== undefined) return { reason: "finalized-error", by: failed };
  if (unanswered !== undefined) return { reason: "check-unanswered", by: unanswered };
  const newest = submitted ?? prepared!;
  const age = typeof atMs === "number" ? atMs - newest.seenMs : Number.NaN;
  // A record from the future is not current either, nor is a view without a usable time.
  if (!(age >= 0 && age <= DEVNET_TRANSPORT_MAX_AGE_MS)) return { reason: "not-current", by: newest };
  return { reason: submitted === undefined ? "prepared" : "submitted", by: newest };
}

/** See the top of this file for the rules. */
export function viewDevnetTransport({ event, messageDigest, records, atMs }: DevnetTransportRequest): DevnetTransportView {
  let known: LifecycleEvent;
  try {
    known = exactCopy(event, "event", decodeEvent);
  } catch {
    throw new TypeError("invalid lifecycle event for a devnet transport view");
  }
  if (typeof messageDigest !== "string" || !DIGEST.test(messageDigest)) {
    throw new TypeError("invalid message digest for a devnet transport view");
  }
  const { launchId, type, synthetic, step: { stepId } } = known;
  const { reason, by, missing = [] } = decide(readAll(records, [launchId, stepId, messageDigest]), synthetic === true, atMs);
  const { status, message, nextActions } = OUTCOMES[reason];
  return {
    launchId, stepId, eventType: type, network: "devnet", messageDigest,
    status, reason, message: (synthetic === true ? "Synthetic example. " : "") + message,
    signature: by?.signature ?? null, slot: by?.slot ?? null, evidence: by?.evidence ?? null,
    missing, reconciliation: "unresolved", retry: false, nextActions: [...nextActions],
    ...(synthetic === true ? { synthetic } : {}),
  };
}
