import { isDeepStrictEqual } from "node:util";
import type { AssetIdentity, Evidence, EvidenceReference } from "@bark/project";
import { amount, evidence, record } from "./codec.js";
import type { ReconciliationGap } from "./reconciliation.js";
import type { AmountReceipt, ReviewAction } from "./states.js";

/**
 * One plain status for one bridge transfer between two test networks.
 *
 * Four separate readings go in: the payment on the source chain, the delivery on the destination chain,
 * the time limit, and the refund on the source chain. All four are needed. The first rule that applies
 * decides:
 *
 *   unknown          evidence-mismatched     a reading names another transfer, asset or account
 *   unknown          evidence-conflicting    the readings cannot all be true, see BridgeConflict
 *   unknown          evidence-missing        a reading is absent, unknown, unavailable or malformed
 *   delivering       delivery-unconfirmed    a delivery was seen, but its block is not confirmed
 *   completed        delivered               the delivery is confirmed
 *   completed        delivered-final         the delivery and the payment are both finalized
 *   refunding        refund-unconfirmed      a refund was seen, but its block is not confirmed
 *   refunded         refunded                the refund is confirmed
 *   refunded         refunded-final          the refund and the payment are both finalized
 *   awaiting-source  source-not-seen         no payment was seen yet
 *   awaiting-source  source-unconfirmed      the payment was seen, but its block is not confirmed
 *   expired          time-limit-passed       paid and past the time limit, with no delivery or refund seen
 *   in-transit       in-transit              paid, with no delivery or refund seen
 *
 * "Not seen" is what a reader reports after it looked. It proves nothing: the reader can lag behind its
 * chain. Without a delivery or a refund that was seen, every status therefore still waits for one.
 *
 * Read-only and pure: no network, clock, key or stored state. Nothing here quotes, signs, cancels,
 * refunds or sends, and no status asks for a second payment. Bad evidence is data and gives "unknown".
 * A bad transfer is a caller error and throws a TypeError. Neither repeats the text that was refused.
 *
 * Not checked here:
 *   - Whether a reading is true. Its reader has to fill in the identity from the chain or the provider's
 *     answer. Copied from the transfer that was asked for, the identity would always match.
 *   - Whether a reading is recent. Each step shows when it was taken.
 *   - Whether a refund will come. BRIDGE1 (24 Dec 2026) leaves a refund in another token open, so such
 *     a refund is a mismatch.
 */

/** Test networks only. A chain that is not listed here, such as any mainnet, is refused. */
export const BRIDGE_NETWORKS = Object.freeze({
  "solana:devnet": "Solana devnet",
  "solana:testnet": "Solana testnet",
  "solana:localnet": "Solana localnet",
  "eip155:11155111": "Ethereum Sepolia",
  "eip155:97": "BNB Smart Chain testnet",
  "eip155:421614": "Arbitrum Sepolia",
  "eip155:84532": "Base Sepolia",
  "eip155:998": "HyperEVM testnet",
} as const);
export type BridgeNetwork = keyof typeof BRIDGE_NETWORKS;

/** The two providers in scope (BRIDGE2, 24 Dec 2026). */
export const BRIDGE_PROVIDERS = Object.freeze(["mayan-swift", "debridge-dln"] as const);
export type BridgeProvider = typeof BRIDGE_PROVIDERS[number];

/** `assetId` is the mint on Solana and the token contract on an EVM chain. */
export type BridgeAsset = Extract<AssetIdentity, { readonly kind: "chainAsset" }> & { readonly chain: BridgeNetwork };

export interface BridgeAmount {
  readonly asset: BridgeAsset;
  /** Base units, from 1 to the largest u256. */
  readonly units: bigint;
}

/** What tells one transfer from every other. The two chains are the chains of the two assets. */
export interface BridgeTransferIdentity {
  readonly provider: BridgeProvider;
  /** The provider's order id, compared exactly. */
  readonly transferId: string;
  readonly sourceAsset: BridgeAsset;
  readonly destinationAsset: BridgeAsset;
  /** The account that pays on the source chain. Only a refund to this account counts. */
  readonly sender: string;
  /** The account that is paid on the destination chain. */
  readonly recipient: string;
}

/** The transfer as Bark's own record states it. */
export interface BridgeTransfer extends Pick<BridgeTransferIdentity, "provider" | "transferId" | "sender" | "recipient"> {
  readonly sent: BridgeAmount;
  /** The least that the order promises to the recipient. */
  readonly minimumReceived: BridgeAmount;
  /** The last Unix second in which the order can be filled. Null when the order has no time limit. */
  readonly deadline: bigint | null;
}

/** The three levels of @bark/solana. On an EVM chain they are the tags latest, safe and finalized. */
export type BridgeCommitment = "processed" | "confirmed" | "finalized";

/**
 * `receiptId` is the transaction. `accountId` is the wallet that paid on the source chain, or that a delivery
 * or refund paid. On Solana it is the owner of the token account, not the token account.
 */
export interface BridgePayment extends AmountReceipt {
  readonly amount: BridgeAmount;
  readonly commitment: BridgeCommitment;
}

export interface BridgePaymentReading {
  readonly transfer: BridgeTransferIdentity;
  /** Null when the reader looked and has not seen a payment. */
  readonly payment: BridgePayment | null;
}

export interface BridgeExpiryReading {
  readonly transfer: BridgeTransferIdentity;
  /** The time limit as the order itself states it. */
  readonly deadline: bigint | null;
  /** The Unix second of a block on the chain that enforces the time limit. */
  readonly chainTime: bigint;
  readonly commitment: BridgeCommitment;
}

export interface BridgeObservations {
  readonly source: Evidence<BridgePaymentReading>;
  readonly destination: Evidence<BridgePaymentReading>;
  readonly expiry: Evidence<BridgeExpiryReading>;
  readonly refund: Evidence<BridgePaymentReading>;
}

/** In the order in which a timeline shows them. */
export const BRIDGE_STEPS = Object.freeze(["source", "destination", "expiry", "refund"] as const satisfies
  readonly (keyof BridgeObservations)[]);
export type BridgeStep = typeof BRIDGE_STEPS[number];

const STEP_TEXTS = {
  "not-seen": "not seen yet",
  "unconfirmed": "seen, but not confirmed yet",
  "confirmed": "confirmed, but not final yet",
  "finalized": "final",
  "open": "not reached yet",
  "reached-unconfirmed": "reached, but not confirmed yet",
  "passed": "passed",
  "no-deadline": "none for this transfer",
  "mismatched": "the evidence does not match this transfer",
  // The four ways in which a reading can be missing, as in ReconciliationGap.
  "absent": "not checked yet",
  "unknown": "not known",
  "unavailable": "could not be checked",
  "malformed": "the evidence could not be read",
} as const satisfies Readonly<Record<ReconciliationGap["status"], string>> & Readonly<Record<string, string>>;
export type BridgeStepStatus = keyof typeof STEP_TEXTS;

/** A field of a reading that names something else than the transfer does. */
export type BridgeMismatch =
  | "provider" | "transferId" | "sourceChain" | "sourceAsset" | "destinationChain" | "destinationAsset"
  | "sender" | "recipient" | "deadline" | "paymentAsset" | "paymentAccount";

export interface BridgeTimelineStep {
  readonly step: BridgeStep;
  readonly status: BridgeStepStatus;
  /** English text for the user. */
  readonly label: string;
  /** Null when none was seen. A payment of a reading that does not match is never shown. */
  readonly payment: BridgePayment | null;
  /** Empty unless the status is "mismatched". */
  readonly mismatches: readonly BridgeMismatch[];
  /** Where the reading comes from and when it was taken. Null without a reading that matches. */
  readonly evidence: EvidenceReference | null;
}

/**
 * Why the readings cannot all be true.
 * - delivered-and-refunded: a delivery and a refund were both seen, at any level.
 * - payment-not-seen: a delivery or refund was seen, but not the payment that must come before it.
 * - payment-amount: the payment is not the amount that was sent.
 * - below-minimum: the delivery is less than the order promises.
 * - refund-above-payment: the refund is more than the amount that was sent.
 * - refund-before-deadline: a refund was seen while the order can still be filled. A time reading from before
 *   the refund gives this too, until the next reading.
 * - transaction-reused: one transaction serves as evidence for two steps.
 */
export type BridgeConflict =
  | "delivered-and-refunded" | "payment-not-seen" | "payment-amount" | "below-minimum" | "refund-above-payment"
  | "refund-before-deadline" | "transaction-reused";

export type BridgeStatus =
  | "awaiting-source" | "in-transit" | "delivering" | "completed" | "expired" | "refunding" | "refunded" | "unknown";

const DO_NOT_RESEND = "Don't send it again.";
const NOT_FINAL = "The transfer is not final yet. ";
const UNKNOWN = "Outcome unknown. " + DO_NOT_RESEND;

interface Outcome {
  readonly status: BridgeStatus;
  readonly nextActions: readonly ReviewAction[];
  /** `from` and `to` are the names of the source and the destination network. */
  readonly message: (from: string, to: string) => string;
}

const OUTCOMES = {
  "evidence-mismatched": {
    status: "unknown", nextActions: ["inspect-evidence", "request-reconciliation"],
    message: () => UNKNOWN + " Some of the evidence does not match this transfer.",
  },
  "evidence-conflicting": {
    status: "unknown", nextActions: ["inspect-evidence", "request-reconciliation"],
    message: () => UNKNOWN + " The evidence for this transfer contradicts itself.",
  },
  "evidence-missing": {
    status: "unknown", nextActions: ["inspect-evidence", "request-reconciliation"],
    message: () => UNKNOWN + " Some of the evidence for this transfer is missing.",
  },
  "delivery-unconfirmed": {
    status: "delivering", nextActions: ["inspect-evidence"],
    message: (_, to) => "A delivery was seen on " + to + ", but it is not confirmed yet. " + DO_NOT_RESEND,
  },
  "delivered": {
    status: "completed", nextActions: ["inspect-evidence"],
    message: (_, to) => "Completed. The delivery is confirmed on " + to + ". " + NOT_FINAL + DO_NOT_RESEND,
  },
  "delivered-final": {
    status: "completed", nextActions: ["inspect-record"],
    message: (_, to) => "Completed. The delivery is final on " + to + ".",
  },
  "refund-unconfirmed": {
    status: "refunding", nextActions: ["inspect-evidence"],
    message: from => "A refund was seen on " + from + ", but it is not confirmed yet. " + DO_NOT_RESEND,
  },
  "refunded": {
    status: "refunded", nextActions: ["inspect-evidence"],
    message: from => "Refunded. The refund is confirmed on " + from + ". " + NOT_FINAL + DO_NOT_RESEND,
  },
  "refunded-final": {
    status: "refunded", nextActions: ["inspect-record"],
    message: from => "Refunded. The refund is final on " + from + ".",
  },
  "source-not-seen": {
    status: "awaiting-source", nextActions: ["inspect-evidence"],
    message: from => "Your payment was not seen on " + from + " yet. It may still arrive. " + DO_NOT_RESEND,
  },
  "source-unconfirmed": {
    status: "awaiting-source", nextActions: ["inspect-evidence"],
    message: from => "Your payment was seen on " + from + ", but it is not confirmed yet. " + DO_NOT_RESEND,
  },
  "time-limit-passed": {
    status: "expired", nextActions: ["inspect-evidence", "review-recovery"],
    message: () => "The time limit has passed. No delivery and no refund was seen yet. " + DO_NOT_RESEND,
  },
  "in-transit": {
    status: "in-transit", nextActions: ["inspect-evidence"],
    message: (from, to) =>
      "Your payment is confirmed on " + from + ". No delivery was seen on " + to + " yet. " + DO_NOT_RESEND,
  },
} as const satisfies Readonly<Record<string, Outcome>>;
/** The stable code to switch on or to translate. `message` is its English text. */
export type BridgeReason = keyof typeof OUTCOMES;

export interface BridgeTimeline {
  /** The checked copy, with every EVM address in lower case. */
  readonly transfer: BridgeTransfer;
  readonly status: BridgeStatus;
  readonly reason: BridgeReason;
  readonly message: string;
  /** True once the payment and the delivery or refund that answers it are both finalized. */
  readonly final: boolean;
  /** Bark never repeats a transfer by itself, whatever the status is. */
  readonly retry: false;
  /** Things to look at. None of them moves funds or repeats the transfer. */
  readonly nextActions: readonly ReviewAction[];
  /** Source base units that were sent and did not come back. Null unless the status is "refunded". */
  readonly refundShortfall: bigint | null;
  /** Empty unless the readings contradict each other. */
  readonly conflicts: readonly BridgeConflict[];
  /** All four steps, in the order of BRIDGE_STEPS. */
  readonly steps: readonly BridgeTimelineStep[];
}

const MAX_UNITS = 2n ** 256n - 1n;
/** The last second of the year 9999. A present-day time in milliseconds lies above it and is refused. */
const MAX_UNIX_SECONDS = 253_402_300_799n;

/** The letters of hex, base58 and plain order names. Nothing invisible, and nothing that is markup. */
const TRANSFER_ID = /^[0-9A-Za-z_.:-]{1,128}$/;
/** Printable ASCII. A page may show this text, and still has to escape it. */
const EVIDENCE_TEXT = /^[\x20-\x7e]{1,200}$/;
const ON_SOLANA = { account: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, transaction: /^[1-9A-HJ-NP-Za-km-z]{64,88}$/ } as const;
const ON_EVM = { account: /^0x[0-9a-fA-F]{40}$/, transaction: /^0x[0-9a-fA-F]{64}$/ } as const;

// The readers below return checked copies and throw for bad data.

function refuse(): never {
  throw new TypeError("refused");
}

/** Read one field of a transfer. The new error names the field only, because the old one could quote its value. */
function field<T>(name: string, read: () => T): T {
  try {
    return read();
  } catch {
    throw new TypeError("invalid bridge transfer: " + name);
  }
}

function matching(value: unknown, pattern: RegExp): string {
  return typeof value === "string" && pattern.test(value) ? value : refuse();
}

function upTo(max: bigint, value: unknown): bigint {
  return typeof value === "bigint" && value >= 1n && value <= max ? value : refuse();
}

/** The one spelling of an account, token or transaction. Letter case means nothing in EVM hex, and it does in base58. */
function onChain(chain: BridgeNetwork, kind: "account" | "transaction", value: unknown): string {
  return chain.startsWith("eip155:") ? matching(value, ON_EVM[kind]).toLowerCase() : matching(value, ON_SOLANA[kind]);
}

function isNetwork(chain: string): chain is BridgeNetwork {
  return Object.hasOwn(BRIDGE_NETWORKS, chain);
}

function readAsset(value: unknown): BridgeAsset {
  // The codec reads an asset as part of an amount, with the units as text.
  const { asset } = amount({ asset: value, units: "0" });
  if (asset.kind !== "chainAsset" || !isNetwork(asset.chain)) return refuse();
  return { ...asset, chain: asset.chain, assetId: onChain(asset.chain, "account", asset.assetId) };
}

function readAmount(value: unknown): BridgeAmount {
  const v = record(value, ["asset", "units"]);
  return { asset: readAsset(v.asset), units: upTo(MAX_UNITS, v.units) };
}

function readDeadline(value: unknown): bigint | null {
  return value === null ? null : upTo(MAX_UNIX_SECONDS, value);
}

/** The fields that a transfer and a reading share, once both chains are known. */
function readParties(v: Record<string, unknown>, source: BridgeNetwork, destination: BridgeNetwork) {
  return {
    provider: field("provider", () => BRIDGE_PROVIDERS.find(known => known === v.provider) ?? refuse()),
    transferId: field("transferId", () => matching(v.transferId, TRANSFER_ID)),
    sender: field("sender", () => onChain(source, "account", v.sender)),
    recipient: field("recipient", () => onChain(destination, "account", v.recipient)),
  };
}

function readTransfer(value: unknown): BridgeTransfer {
  const v = field("fields", () =>
    record(value, ["provider", "transferId", "sender", "recipient", "sent", "minimumReceived", "deadline"]));
  const sent = field("sent", () => readAmount(v.sent));
  const minimumReceived = field("minimumReceived", () => {
    const least = readAmount(v.minimumReceived);
    return least.asset.chain === sent.asset.chain ? refuse() : least; // A move within one chain is no bridge transfer.
  });
  return {
    ...readParties(v, sent.asset.chain, minimumReceived.asset.chain),
    sent, minimumReceived, deadline: field("deadline", () => readDeadline(v.deadline)),
  };
}

function readIdentity(value: unknown): BridgeTransferIdentity {
  const v = record(value, ["provider", "transferId", "sourceAsset", "destinationAsset", "sender", "recipient"]);
  const sourceAsset = readAsset(v.sourceAsset);
  const destinationAsset = readAsset(v.destinationAsset);
  return { ...readParties(v, sourceAsset.chain, destinationAsset.chain), sourceAsset, destinationAsset };
}

function readCommitment(value: unknown): BridgeCommitment {
  return (["processed", "confirmed", "finalized"] as const).find(level => level === value) ?? refuse();
}

function readPayment(value: unknown): BridgePaymentReading {
  const v = record(value, ["transfer", "payment"]);
  const transfer = readIdentity(v.transfer);
  if (v.payment === null) return { transfer, payment: null };
  const p = record(v.payment, ["receiptId", "accountId", "amount", "commitment"]);
  const paid = readAmount(p.amount);
  return {
    transfer,
    payment: {
      receiptId: onChain(paid.asset.chain, "transaction", p.receiptId),
      accountId: onChain(paid.asset.chain, "account", p.accountId),
      amount: paid,
      commitment: readCommitment(p.commitment),
    },
  };
}

function readExpiry(value: unknown): BridgeExpiryReading {
  const v = record(value, ["transfer", "deadline", "chainTime", "commitment"]);
  return {
    transfer: readIdentity(v.transfer),
    deadline: readDeadline(v.deadline),
    chainTime: upTo(MAX_UNIX_SECONDS, v.chainTime),
    commitment: readCommitment(v.commitment),
  };
}

type Reading<T> =
  | Extract<Evidence<T>, { readonly status: "observed" }>
  | { readonly status: ReconciliationGap["status"] };

/** A checked copy of one reading, or the way in which it is missing. The reason of an outage stays with the caller. */
function readEvidence<T>(value: unknown, read: (entry: unknown) => T): Reading<T> {
  if (value === undefined || value === null) return { status: "absent" };
  try {
    const found = evidence(value, read);
    if (found.status !== "observed") return { status: found.status };
    for (const shown of Object.values(found.evidence)) matching(shown, EVIDENCE_TEXT);
    return found;
  } catch {
    return { status: "malformed" }; // The error could come from the caller's own object and quote anything.
  }
}

function mismatchesOf(seen: BridgeTransferIdentity, own: BridgeTransferIdentity): BridgeMismatch[] {
  const facts = ({ sourceAsset, destinationAsset, ...rest }: BridgeTransferIdentity) => ({
    ...rest,
    sourceChain: sourceAsset.chain, sourceAsset: [sourceAsset.assetId, sourceAsset.decimals],
    destinationChain: destinationAsset.chain, destinationAsset: [destinationAsset.assetId, destinationAsset.decimals],
  });
  const theirs = facts(seen), ours = facts(own);
  return (Object.keys(ours) as (keyof typeof ours)[]).filter(name => !isDeepStrictEqual(theirs[name], ours[name]));
}

type StepFacts = Pick<BridgeTimelineStep, "status"> & Partial<BridgeTimelineStep>;

/** Compare one payment with the asset and the account that this step has to name. */
function paymentStep(value: unknown, own: BridgeTransferIdentity, asset: BridgeAsset, accountId: string): StepFacts {
  const reading = readEvidence(value, readPayment);
  if (reading.status !== "observed") return reading;
  const { transfer, payment } = reading.value;
  const mismatches = mismatchesOf(transfer, own);
  if (payment !== null && !isDeepStrictEqual(payment.amount.asset, asset)) mismatches.push("paymentAsset");
  if (payment !== null && payment.accountId !== accountId) mismatches.push("paymentAccount");
  if (mismatches.length > 0) return { status: "mismatched", mismatches };
  if (payment === null) return { status: "not-seen", evidence: reading.evidence };
  return {
    status: payment.commitment === "processed" ? "unconfirmed" : payment.commitment,
    payment, evidence: reading.evidence,
  };
}

function expiryStep(value: unknown, own: BridgeTransferIdentity, deadline: bigint | null): StepFacts {
  const reading = readEvidence(value, readExpiry);
  if (reading.status !== "observed") return reading;
  const { transfer, deadline: stated, chainTime, commitment } = reading.value;
  const mismatches = mismatchesOf(transfer, own);
  if (stated !== deadline) mismatches.push("deadline");
  if (mismatches.length > 0) return { status: "mismatched", mismatches };
  // The order can still be filled in the second of the deadline itself.
  const status = deadline === null ? "no-deadline" : chainTime <= deadline ? "open"
    : commitment === "processed" ? "reached-unconfirmed" : "passed";
  return { status, evidence: reading.evidence };
}

type Steps = Readonly<Record<BridgeStep, BridgeTimelineStep>>;

function conflictsOf(steps: Steps, { sent, minimumReceived }: BridgeTransfer): BridgeConflict[] {
  const { source: { payment: paid }, destination: { payment: delivered }, refund: { payment: refunded } } = steps;
  const transactions = [paid, delivered, refunded].flatMap(payment => payment === null ? [] : [payment.receiptId]);
  const rules: readonly (readonly [BridgeConflict, boolean])[] = [
    ["delivered-and-refunded", delivered !== null && refunded !== null],
    ["payment-not-seen", steps.source.status === "not-seen" && (delivered !== null || refunded !== null)],
    ["payment-amount", paid !== null && paid.amount.units !== sent.units],
    ["below-minimum", delivered !== null && delivered.amount.units < minimumReceived.units],
    ["refund-above-payment", refunded !== null && refunded.amount.units > sent.units],
    ["refund-before-deadline", refunded !== null && steps.expiry.status === "open"],
    ["transaction-reused", transactions.some((id, at) => transactions.indexOf(id) !== at)],
  ];
  return rules.filter(([, applies]) => applies).map(([conflict]) => conflict);
}

/** The table at the top of this file, from top to bottom. */
function reasonFor(steps: Steps, conflicts: readonly BridgeConflict[]): BridgeReason {
  const all = Object.values(steps);
  if (all.some(step => step.status === "mismatched")) return "evidence-mismatched";
  if (conflicts.length > 0) return "evidence-conflicting";
  if (all.some(step => step.evidence === null)) return "evidence-missing";
  const { source, destination, expiry, refund } = steps;
  const bothFinal = (step: BridgeTimelineStep) => step.status === "finalized" && source.status === "finalized";
  if (destination.payment !== null) {
    if (destination.status === "unconfirmed") return "delivery-unconfirmed";
    return bothFinal(destination) ? "delivered-final" : "delivered";
  }
  if (refund.payment !== null) {
    if (refund.status === "unconfirmed") return "refund-unconfirmed";
    return bothFinal(refund) ? "refunded-final" : "refunded";
  }
  if (source.payment === null) return "source-not-seen";
  if (source.status === "unconfirmed") return "source-unconfirmed";
  return expiry.status === "passed" ? "time-limit-passed" : "in-transit";
}

/** The readings by name. Null when the container itself is no plain object or holds a name that is no step. */
function supplied(observations: unknown): Partial<Record<string, unknown>> | null {
  if (observations === undefined || observations === null) return {};
  try {
    return { ...record(observations, [], BRIDGE_STEPS) };
  } catch {
    return null;
  }
}

/**
 * Combine the four readings of one transfer into the timeline that a user sees. The rules are at the top
 * of this file. A reading that is left out counts as missing, so the status is then "unknown".
 */
export function bridgeTransferTimeline(
  transfer: BridgeTransfer, observations: Partial<BridgeObservations> | null | undefined,
): BridgeTimeline {
  const own = readTransfer(transfer);
  const { provider, transferId, sender, recipient, sent, minimumReceived, deadline } = own;
  const sourceAsset = sent.asset;
  const destinationAsset = minimumReceived.asset;
  const identity = { provider, transferId, sender, recipient, sourceAsset, destinationAsset };
  const from = BRIDGE_NETWORKS[sourceAsset.chain];
  const to = BRIDGE_NETWORKS[destinationAsset.chain];

  const values = supplied(observations);
  const step = (name: BridgeStep, title: string, read: (value: unknown) => StepFacts): BridgeTimelineStep => {
    const facts = values === null ? { status: "malformed" } as const
      : read(Object.hasOwn(values, name) ? values[name] : undefined);
    const label = title + ": " + STEP_TEXTS[facts.status];
    return { step: name, label, payment: null, mismatches: [], evidence: null, ...facts };
  };
  const steps = {
    source: step("source", "Payment on " + from, value => paymentStep(value, identity, sourceAsset, sender)),
    destination: step("destination", "Delivery on " + to,
      value => paymentStep(value, identity, destinationAsset, recipient)),
    expiry: step("expiry", "Time limit", value => expiryStep(value, identity, deadline)),
    refund: step("refund", "Refund on " + from, value => paymentStep(value, identity, sourceAsset, sender)),
  };

  const conflicts = conflictsOf(steps, own);
  const reason = reasonFor(steps, conflicts);
  const { status, nextActions, message } = OUTCOMES[reason];
  const shortfall = status === "refunded" && steps.refund.payment !== null
    ? sent.units - steps.refund.payment.amount.units : null;
  return {
    transfer: own,
    status,
    reason,
    message: message(from, to) + (shortfall !== null && shortfall > 0n ? " It is less than you sent." : ""),
    final: reason === "delivered-final" || reason === "refunded-final",
    retry: false,
    nextActions: [...nextActions],
    refundShortfall: shortfall,
    conflicts,
    steps: BRIDGE_STEPS.map(name => steps[name]),
  };
}
