/**
 * What support sees of a devnet trade that failed, or whose outcome is unknown.
 *
 * The host takes four words from its own record: where the trade was made, its cluster label, its
 * side and its outcome. This module checks them and returns fixed wording for support.
 *
 * - Devnet only. A mainnet label is refused, and so is any other label.
 * - `unknown` stays unknown. It never becomes failed, filled or zero (6 Dec #7).
 * - Nothing is guessed. A missing or unfamiliar word is refused with a reason.
 * - A record with any other field is refused, so no signature, key, amount or payment detail gets in.
 *   The case's own `subjectId` says which trade it is about.
 *
 * The label is the host's claim. This module cannot prove which cluster the trade ran on. It keeps
 * nothing. It cannot approve, execute, refund or retry anything.
 */
import { isProxy } from "node:util/types";
import { OUTCOME_UNKNOWN } from "./b2-states.js";

/** The label that every devnet record shows (alerts spec H9). */
export const DEVNET_TRADE_LABEL = "Devnet test. Not real funds.";

const ORIGINS = ["marketplace", "rehearsal"] as const;
const SIDES = ["buy", "sell"] as const;
const OUTCOMES = ["failed", "unknown"] as const;

/** Exactly these four fields. */
export interface DevnetTradeRecord {
  readonly origin: typeof ORIGINS[number];
  readonly cluster: "devnet";
  readonly side: typeof SIDES[number];
  /** An order held as `unknown-pending-reconciliation` is `unknown` here. */
  readonly outcome: typeof OUTCOMES[number];
}

export interface DevnetTradeCaseSummary extends DevnetTradeRecord {
  readonly label: typeof DEVNET_TRADE_LABEL;
  /** Fixed wording that fits a case summary or a note. */
  readonly text: string;
}

export type DevnetTradeRefusal =
  /** Not a plain object, or it has a field that is not listed. */
  | "invalid-record"
  /** Labelled mainnet or another cluster, or not labelled. */
  | "not-devnet"
  /** Neither marketplace nor rehearsal is recorded. */
  | "no-origin"
  /** Neither buy nor sell is recorded. */
  | "no-side"
  /** Any word except `failed` and `unknown`, or none. */
  | "unsupported-outcome";

export type DevnetTradeCase =
  | { readonly status: "summarized"; readonly summary: DevnetTradeCaseSummary }
  | { readonly status: "refused"; readonly reason: DevnetTradeRefusal };

/** Copies a plain object's own data fields. No getter or proxy trap runs, and nothing is inherited. */
function ownFields(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (value === null || typeof value !== "object" || isProxy(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !property || !Object.hasOwn(property, "value")) return undefined;
    fields[key] = property.value;
  }
  return fields;
}

function refused(reason: DevnetTradeRefusal): DevnetTradeCase {
  return Object.freeze({ status: "refused", reason });
}

/** Summarizes one trade for support, or says why it cannot. Malformed input is refused, never thrown. */
export function summarizeDevnetTrade(record: DevnetTradeRecord): DevnetTradeCase {
  const fields = ownFields(record);
  if (fields === undefined) return refused("invalid-record");
  const { cluster, origin: madeAt, side: direction, outcome: result, ...unlisted } = fields;
  // The cluster comes first, so a full mainnet record is refused for being mainnet.
  if (cluster !== "devnet") return refused("not-devnet");
  if (Object.keys(unlisted).length > 0) return refused("invalid-record");
  const origin = ORIGINS.find(word => word === madeAt);
  if (origin === undefined) return refused("no-origin");
  const side = SIDES.find(word => word === direction);
  if (side === undefined) return refused("no-side");
  const outcome = OUTCOMES.find(word => word === result);
  if (outcome === undefined) return refused("unsupported-outcome");
  const text = `${DEVNET_TRADE_LABEL} Trade: ${origin} ${side}. ` +
    `${outcome === "unknown" ? OUTCOME_UNKNOWN : "Outcome failed."} This summary is no approval, payment or refund.`;
  return Object.freeze({ status: "summarized",
    summary: Object.freeze({ label: DEVNET_TRADE_LABEL, cluster, origin, side, outcome, text }) });
}
