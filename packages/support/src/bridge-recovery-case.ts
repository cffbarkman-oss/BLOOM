/**
 * What support sees of a bridge transfer: can the user still recover the funds?
 *
 * The host takes six words from its own record. This module checks them and returns fixed wording:
 *
 *   const { transfer, status } = bridgeTransferTimeline(...); // @bark/lifecycle
 *   summarizeBridgeRecovery({
 *     bridge: transfer.provider, status,
 *     sourceNetwork: transfer.sent.asset.chain, destinationNetwork: transfer.minimumReceived.asset.chain,
 *     recipient: "user", escrow: "user-recoverable", // from the host's own review of both accounts
 *   });
 *
 * - Only escrow that the user can recover (BRIDGE1, 24 Dec 2026). A record is refused when it names Bark
 *   as the recipient or the escrow holder, and also when it does not say who that is.
 * - Test networks only. Any other network is refused, every mainnet included.
 * - `unknown` stays unknown. It never becomes recovered, delivered or lost (6 Dec #7).
 * - A bridge that Bark does not know is labelled unknown, and then recovery is unknown too.
 * - A record with any other field is refused. So no address, amount, order id or signature gets in.
 *   The case's own `subjectId` says which transfer it is about.
 *
 * The words are the host's claims and only as fresh as its last reading. This module cannot check them on a chain.
 * It keeps nothing. It cannot cancel, sign, send, refund or hold anything.
 *
 * The text is for support staff. Showing it to users waits for the legal answer on provider terms (BRIDGE2).
 */
import { isProxy } from "node:util/types";
import type { BridgeNetwork, BridgeProvider, BridgeStatus } from "@bark/lifecycle";
import { OUTCOME_UNKNOWN } from "./b2-states.js";

/** The label that every bridge summary shows. */
export const BRIDGE_TEST_LABEL = "Test networks only. Not real funds.";

/** Exactly these six fields. */
export interface BridgeRecoveryRecord {
  /** The provider as recorded. Any value except a `BridgeProvider` is labelled unknown. It is never repeated. */
  readonly bridge: string;
  readonly sourceNetwork: BridgeNetwork;
  readonly destinationNetwork: BridgeNetwork;
  /** The status of the transfer's timeline, unchanged. */
  readonly status: BridgeStatus;
  /** Who controls the account that is paid. */
  readonly recipient: "user" | "bark" | "unknown";
  /**
   * Who can take the funds back out of the bridge's escrow. BRIDGE1 leaves open whether escrow counts as
   * recoverable when it needs validator signatures. Until the owner decides, such escrow is `unknown`.
   */
  readonly escrow: "user-recoverable" | "bark" | "unknown";
}

/**
 * - recoverable: the user paid, and neither a delivery nor a confirmed refund was seen. A delivery that
 *   shows up later ends this.
 * - recovered: a refund to the user is confirmed.
 * - delivered: the delivery to the user is confirmed, so nothing is left to recover.
 * - unknown: the record does not settle it.
 */
export type BridgeRecovery = "recoverable" | "recovered" | "delivered" | "unknown";

export interface BridgeRecoverySummary {
  readonly label: typeof BRIDGE_TEST_LABEL;
  readonly bridge: BridgeProvider | "unknown";
  /** Bark's order of preference: Mayan Swift first, deBridge DLN second (BRIDGE2). Null for an unknown bridge. */
  readonly bridgeChoice: 1 | 2 | null;
  readonly sourceNetwork: BridgeNetwork;
  readonly destinationNetwork: BridgeNetwork;
  /** As recorded. The answer for support is `recovery`. */
  readonly status: BridgeStatus;
  readonly recovery: BridgeRecovery;
  /** Always false. A record that says otherwise, or does not say, is refused. */
  readonly barkHoldsEscrow: false;
  /** Fixed wording that fits a case summary or a note. */
  readonly text: string;
}

export type BridgeRecoveryRefusal =
  /** Not a plain object, or it has a field that is not listed. */
  | "invalid-record"
  /** Bark is recorded as the recipient or as the holder of the escrow. */
  | "bark-controlled"
  /** The recipient is not recorded as the user. */
  | "recipient-not-user"
  /** The escrow is not recorded as recoverable by the user. */
  | "escrow-not-user-recoverable"
  /** One of the networks is a mainnet, not listed, or missing. */
  | "not-test-network"
  /** Both networks are the same, so this is no bridge transfer. */
  | "same-network"
  /** Not a word of `BridgeStatus`, or none. */
  | "unsupported-status";

export type BridgeRecoveryCase =
  | { readonly status: "summarized"; readonly summary: BridgeRecoverySummary }
  | { readonly status: "refused"; readonly reason: BridgeRecoveryRefusal };

// Each table lists every word of its @bark/lifecycle type. A new word there stops this build until a row exists.

/** `refundRule` says what the refund of an undelivered order waits for. The bridges differ in this. */
const BRIDGES = {
  "mayan-swift": { choice: 1, name: "Mayan Swift, Bark's first choice",
    refundRule: "Mayan Swift refunds an undelivered order after its time limit." },
  "debridge-dln": { choice: 2, name: "deBridge DLN, Bark's second choice",
    refundRule: "deBridge DLN does not refund by itself. The user has to cancel the order there first." },
  "unknown": { choice: null, name: "unknown", refundRule: null },
} as const satisfies Readonly<Record<BridgeProvider | "unknown", object>>;

const NETWORKS: Readonly<Record<BridgeNetwork, string>> = {
  "solana:devnet": "Solana devnet",
  "solana:testnet": "Solana testnet",
  "solana:localnet": "Solana localnet",
  "eip155:11155111": "Ethereum Sepolia",
  "eip155:97": "BNB Smart Chain testnet",
  "eip155:421614": "Arbitrum Sepolia",
  "eip155:84532": "Base Sepolia",
  "eip155:998": "HyperEVM testnet",
};

/** What each status means for recovery, and the fact behind it. */
const STATUSES: Readonly<Record<BridgeStatus, readonly [BridgeRecovery, string]>> = {
  "awaiting-source": ["unknown", "The payment to the bridge is not confirmed yet."],
  "in-transit": ["recoverable", "The payment is confirmed and no delivery was seen yet."],
  "delivering": ["unknown", "A delivery was seen but is not confirmed yet."],
  "completed": ["delivered", "The delivery to the user is confirmed."],
  "expired": ["recoverable", "The time limit has passed and no delivery was seen."],
  "refunding": ["recoverable", "A refund was seen but is not confirmed yet."],
  "refunded": ["recovered", "The refund is confirmed. It can be less than was sent."],
  "unknown": ["unknown", "The evidence does not show where the funds are."],
};
const UNKNOWN_BRIDGE = ["unknown", "Bark has no reviewed recovery path for this bridge."] as const;

const ANSWERS: Readonly<Record<BridgeRecovery, string>> = {
  recoverable: "The user can still recover the funds. Don't send it again.",
  recovered: "The user has recovered the funds.",
  delivered: "Nothing is left to recover.",
  unknown: `It is unknown whether the user can recover the funds. ${OUTCOME_UNKNOWN}`,
};

const FIELDS: readonly unknown[] = [
  "bridge", "sourceNetwork", "destinationNetwork", "status", "recipient", "escrow",
] satisfies readonly (keyof BridgeRecoveryRecord)[];

/** Copies a plain object's own data fields. No getter or proxy trap runs, and nothing is inherited. */
function ownFields(value: unknown): Readonly<Partial<Record<keyof BridgeRecoveryRecord, unknown>>> | undefined {
  if (value === null || typeof value !== "object" || isProxy(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const fields: Record<PropertyKey, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!FIELDS.includes(key) || !property || !Object.hasOwn(property, "value")) return undefined;
    fields[key] = property.value;
  }
  return fields;
}

/** The word, when the table has a row for it. Nothing is turned into text, and nothing is inherited. */
function listed<T extends string>(table: Readonly<Record<T, unknown>>, word: unknown): T | undefined {
  return (Object.keys(table) as T[]).find(known => known === word);
}

function refused(reason: BridgeRecoveryRefusal): BridgeRecoveryCase {
  return Object.freeze({ status: "refused", reason });
}

/** Summarizes one bridge transfer for support, or says why it cannot. Malformed input is refused, never thrown. */
export function summarizeBridgeRecovery(record: BridgeRecoveryRecord): BridgeRecoveryCase {
  const fields = ownFields(record);
  if (fields === undefined) return refused("invalid-record");
  // Of the six fields, custody is judged first.
  if (fields.recipient === "bark" || fields.escrow === "bark") return refused("bark-controlled");
  if (fields.recipient !== "user") return refused("recipient-not-user");
  if (fields.escrow !== "user-recoverable") return refused("escrow-not-user-recoverable");
  const sourceNetwork = listed(NETWORKS, fields.sourceNetwork);
  const destinationNetwork = listed(NETWORKS, fields.destinationNetwork);
  if (sourceNetwork === undefined || destinationNetwork === undefined) return refused("not-test-network");
  if (sourceNetwork === destinationNetwork) return refused("same-network");
  const status = listed(STATUSES, fields.status);
  if (status === undefined) return refused("unsupported-status");

  const bridge = listed(BRIDGES, fields.bridge) ?? "unknown";
  const { choice: bridgeChoice, name, refundRule } = BRIDGES[bridge];
  const [recovery, fact] = bridge === "unknown" ? UNKNOWN_BRIDGE : STATUSES[status];
  // Paid, with neither a delivery nor a refund seen. Only then does the bridge's refund rule matter.
  const awaitsRefund = status === "in-transit" || status === "expired";
  const rule = awaitsRefund && refundRule !== null ? `${refundRule} ` : "";
  const text = `${BRIDGE_TEST_LABEL} Bridge: ${name}. ` +
    `From ${NETWORKS[sourceNetwork]} to ${NETWORKS[destinationNetwork]}. ${ANSWERS[recovery]} ${fact} ${rule}` +
    "Bark does not hold the escrow. This summary cancels, signs and sends nothing.";
  return Object.freeze({ status: "summarized", summary: Object.freeze({
    label: BRIDGE_TEST_LABEL, bridge, bridgeChoice, sourceNetwork, destinationNetwork, status, recovery,
    barkHoldsEscrow: false, text,
  }) });
}
