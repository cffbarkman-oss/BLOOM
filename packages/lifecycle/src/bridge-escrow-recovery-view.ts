import { isDeepStrictEqual, types } from "node:util";
import type { Evidence, EvidenceReference } from "@bark/project";
import { bridgeTransferTimeline } from "./bridge-progress.js";
import type {
  BridgeAmount, BridgeCommitment, BridgeNetwork, BridgeObservations, BridgeStatus, BridgeTransfer,
} from "./bridge-progress.js";
import { evidence, record } from "./codec.js";

/**
 * An independent reading of the escrow, including the order it secures.
 * The reader checks control against the escrow terms.
 * "user-recoverable" means the full source amount remains locked for the sender.
 * Only that sender can recover it, subject to the order's deadline.
 * Validator-dependent or cross-token returns stay unknown under BRIDGE1.
 * "pending" means recovery is blocked for now. "released" means the escrow was spent.
 */
export type BridgeEscrowReading = {
  readonly transfer: BridgeTransfer;
  readonly recipient: "user" | "bark" | "unknown";
  readonly commitment: BridgeCommitment;
} & (
  | {
    readonly state: "user-recoverable";
    /** Independently observed return address on the source chain. */
    readonly returnTo: string;
    readonly balance: BridgeAmount;
  }
  | { readonly state: "pending" | "released" | "bark" | "unknown" }
);

/** One current snapshot. The outer key comes from the host's own order record. */
export interface BridgeEscrowRecord extends Pick<BridgeTransfer, "provider" | "transferId"> {
  readonly observations: Partial<BridgeObservations> | null;
  readonly escrow: Evidence<BridgeEscrowReading> | null;
  readonly synthetic?: true;
}

export interface BridgeEscrowRecoveryRequest {
  readonly transfer: BridgeTransfer;
  /** Current records only. Never substitute an earlier success for a failed or evicted read. */
  readonly records: readonly BridgeEscrowRecord[];
  /** Trusted Unix milliseconds, using the same clock as observedAt. */
  readonly atMs: number;
}

type Problem = "missing" | "unavailable" | "unknown" | "invalid" | "conflicting" | "stale" | "unsupported-network";

export interface BridgeEscrowRecoveryView {
  /** The timeline's exact status, withheld when evidence is insufficient. */
  readonly status: BridgeStatus;
  /** "none" is reserved for final delivery or refund. */
  readonly recovery: "recoverable" | "wait" | "none" | "unknown";
  readonly reason: Problem | "user-escrow-proven" | "pending" | "settled";
  /** Discard on any change, or at this Unix millisecond. */
  readonly staleAtMs: number | null;
  readonly synthetic: boolean;
}

function unknown(reason: Problem, synthetic = false): BridgeEscrowRecoveryView {
  return Object.freeze({ status: "unknown", recovery: "unknown", reason, staleAtMs: null, synthetic });
}

function invalid(): never {
  throw new TypeError("invalid bridge evidence");
}

// Accept plain data only. No caller code runs during selection or validation.
function descriptors(value: unknown): PropertyDescriptorMap {
  if (!value || typeof value !== "object" || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    return invalid();
  }
  return Object.getOwnPropertyDescriptors(value);
}

function data(field: PropertyDescriptor | undefined): unknown {
  if (!field?.enumerable || !Object.hasOwn(field, "value")) return invalid();
  return field.value;
}

/** Detach before using the timeline codec. Bound cycles and repeated references. */
function copy(root: PropertyDescriptorMap): Record<string, unknown> {
  let remaining = 64; // A full snapshot with all three payments has 45 objects.
  function visit(fields: PropertyDescriptorMap): Record<string, unknown> {
    if (--remaining < 0) return invalid();
    return Object.fromEntries(Reflect.ownKeys(fields).map(key => {
      if (typeof key !== "string") return invalid();
      const value = data(fields[key]);
      if (typeof value === "function") return invalid();
      return [key, value !== null && typeof value === "object" ? visit(descriptors(value)) : value];
    }));
  }
  return visit(root);
}

type Selection = { problem: null; row: BridgeEscrowRecord }
  | { problem: "missing" | "conflicting" | "invalid"; synthetic: boolean };

/** Count own indices independently. A hole could hide a conflicting record. */
function select(list: unknown, transfer: BridgeTransfer): Selection {
  if (!Array.isArray(list) || types.isProxy(list) || Object.getPrototypeOf(list) !== Array.prototype) return invalid();
  const keys = Reflect.ownKeys(list);
  const count = keys.length - 1;
  if (Object.getOwnPropertyDescriptor(list, "length")?.value !== count) return invalid();
  let selected: BridgeEscrowRecord | undefined;
  let synthetic = false;
  let problem: "invalid" | "conflicting" | undefined;
  for (let i = 0; i < count; i++) {
    try {
      if (keys[i] !== String(i)) invalid();
      const fields = descriptors(data(Object.getOwnPropertyDescriptor(list, keys[i])));
      if (!Object.hasOwn(fields, "provider") || !Object.hasOwn(fields, "transferId")) invalid();
      const provider = data(fields.provider), id = data(fields.transferId);
      if (typeof provider !== "string" || !provider.trim() || typeof id !== "string" || !id.trim()) invalid();
      if (provider !== transfer.provider || id !== transfer.transferId) continue;

      // Keep matching markers even when another record invalidates the result.
      if (Object.hasOwn(fields, "synthetic")) {
        if (data(fields.synthetic) !== true) invalid();
        synthetic = true;
      }
      const row = record(copy(fields), ["provider", "transferId", "observations", "escrow"], ["synthetic"]);
      if (selected && !isDeepStrictEqual(selected, row)) problem ??= "conflicting";
      selected ??= row as unknown as BridgeEscrowRecord;
    } catch {
      problem = "invalid";
    }
  }
  if (problem) return { problem, synthetic };
  return selected ? { problem: null, row: selected } : { problem: "missing", synthetic: false };
}

function allowed(chain: BridgeNetwork): boolean {
  return chain === "solana:devnet" || chain === "solana:localnet" || chain === "eip155:998";
}

function readEscrow(value: unknown) {
  const v = record(value, ["transfer", "state", "recipient", "commitment"], ["balance", "returnTo"]);
  // Apply the timeline's order validation and address normalization.
  const { transfer } = bridgeTransferTimeline(v.transfer as BridgeTransfer, null);
  if (v.state === "user-recoverable") {
    if (!Object.hasOwn(v, "balance") || !Object.hasOwn(v, "returnTo")) return invalid();
    const { transfer: observed } = bridgeTransferTimeline({
      ...transfer, sender: v.returnTo as string, sent: v.balance as BridgeAmount,
    }, null);
    if (!isDeepStrictEqual(observed, transfer)) return invalid();
  } else if (Object.hasOwn(v, "balance") || Object.hasOwn(v, "returnTo")) return invalid();
  return { transfer, state: v.state, recipient: v.recipient, commitment: v.commitment };
}

const MAX_AGE_MS = 60_000;

function observedAt(ref: EvidenceReference | null): number {
  if (!ref || !ref.id.trim() || !ref.source.trim()) return invalid();
  return Date.parse(ref.observedAt);
}

function decide(transfer: BridgeTransfer, row: BridgeEscrowRecord, atMs: number): BridgeEscrowRecoveryView {
  const synthetic = Object.hasOwn(row, "synthetic");
  const refuse = (problem: Problem) => unknown(problem, synthetic);
  const timeline = bridgeTransferTimeline(transfer, row.observations);
  const { status, steps, transfer: order } = timeline;
  const { sent, minimumReceived, provider, deadline } = order;
  if (!allowed(sent.asset.chain) || !allowed(minimumReceived.asset.chain)) return refuse("unsupported-network");
  if ((provider === "mayan-swift") !== (deadline !== null)) return refuse("conflicting");
  if (status === "unknown") {
    if (timeline.reason !== "evidence-missing") return refuse("conflicting");
    if (steps.some(step => step.status === "unavailable")) return refuse("unavailable");
    if (steps.some(step => step.status === "absent")) return refuse("missing");
    return refuse("unknown");
  }

  if (row.escrow == null) return refuse("missing");
  const proof = evidence(row.escrow, readEscrow);
  if (proof.status !== "observed") return refuse(proof.status);
  const { state, recipient, commitment } = proof.value;
  if (!isDeepStrictEqual(proof.value.transfer, order)) return refuse("conflicting");
  if (recipient !== "user" || commitment !== "finalized" ||
      (state !== "user-recoverable" && state !== "pending" && state !== "released")) return refuse("unknown");

  // A fresh read can still report an old block.
  const expiry = row.observations?.expiry;
  if (expiry?.status !== "observed") return refuse("missing");
  const blockMs = Number(expiry.value.chainTime * 1000n); // Timeline bounds seconds to year 9999.
  if (blockMs > observedAt(expiry.evidence)) return refuse("conflicting");
  const times = steps.map(step => observedAt(step.evidence));
  const escrowMs = observedAt(proof.evidence);
  times.push(escrowMs, blockMs);
  const oldest = Math.min(...times);
  const staleAtMs = oldest + MAX_AGE_MS;
  if (!(Math.max(...times) <= atMs && atMs < staleAtMs)) return refuse("stale");

  // Swift can fill through the deadline second. DLN has no deadline.
  const firstRefundMs = deadline === null ? null : (deadline + 1n) * 1000n;
  if (firstRefundMs !== null && (status === "refunding" || status === "refunded")) {
    const refund = steps.find(step => step.step === "refund");
    if (!refund || BigInt(observedAt(refund.evidence)) < firstRefundMs ||
        (state === "released" && BigInt(escrowMs) < firstRefundMs)) return refuse("conflicting");
  }

  const wait = (): BridgeEscrowRecoveryView =>
    Object.freeze({ status, recovery: "wait", reason: "pending", staleAtMs, synthetic });
  if (status === "completed" || status === "refunded") {
    if (state !== "released" && !(status === "completed" && state === "pending")) return refuse("conflicting");
    return timeline.final ? Object.freeze({ status, recovery: "none", reason: "settled", staleAtMs, synthetic }) : wait();
  }
  if (status === "delivering" || status === "refunding") {
    return state === "user-recoverable" ? refuse("conflicting") : wait();
  }
  if (state === "released") return refuse("conflicting");
  if (status === "awaiting-source") {
    return state === "user-recoverable" && timeline.reason === "source-not-seen" ? refuse("conflicting") : wait();
  }

  if (firstRefundMs !== null) {
    if (status !== "expired") return wait();
    if (BigInt(oldest) < firstRefundMs) return refuse("stale");
  }
  const paid = steps.find(step => step.step === "source");
  if (state === "pending" || paid?.status !== "finalized") return wait();
  return Object.freeze({ status, recovery: "recoverable", reason: "user-escrow-proven", staleAtMs, synthetic });
}

/**
 * Pure, test networks only. No clock reads, storage, signing or recovery.
 * Identical repeats agree. Never combine partial snapshots or trust arrival order.
 * The host verifies the reader and the user's order.
 */
export function bridgeEscrowRecoveryView(request: BridgeEscrowRecoveryRequest): BridgeEscrowRecoveryView {
  let synthetic = false;
  try {
    if (types.isProxy(request)) return unknown("invalid");
    const { transfer, records, atMs } = record(request, ["transfer", "records", "atMs"]);
    if (typeof atMs !== "number" || !Number.isSafeInteger(atMs) || atMs <= 0) return unknown("invalid");
    const order = copy(descriptors(transfer)) as unknown as BridgeTransfer;
    const selected = select(records, order);
    if (selected.problem) return unknown(selected.problem, selected.synthetic);
    synthetic = Object.hasOwn(selected.row, "synthetic");
    return decide(order, selected.row, atMs);
  } catch {
    return unknown("invalid", synthetic);
  }
}
