import { createHash } from "node:crypto";
import { isProxy } from "node:util/types";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { bytesEqual, encodeBase58, PublicKey } from "@bark/solana";
import {
  submitDevnetTransaction, transactionEnvelope, type DevnetTxConfirmationWithSlot, type DevnetTxSender,
} from "./devnet-tx-transport.js";

// DEVNET-E2E-REHEARSAL sections 3–5 and R1 spend limits.
const WALLET_CAP = 10_000_000_000n;
const FLOOR = 2_000_000_000n;
const RUN_CAP = 1_500_000_000n;
const TX_CAP = 500_000_000n;
const PRIORITY_CAP = 10_000_000n;
const PORT_TIMEOUT_MS = 30_000;
const STEPS = ["create", "curve-trade", "graduate", "post-graduation-trade", "claim"] as const;
export type M2Step = typeof STEPS[number];

// Public fixture pins from the frontier-wallet signer session.
const FIXTURE_PAYER = "4zvwRjXUKGfvwnParsHAS3HuSVzV5cA4McphgmoCtajS";
const FIXTURE_HASH = createHash("sha256").update("bark/f9/non-landable-synthetic-blockhash/v1").digest();

export interface M2Plan {
  readonly runId: string;
  readonly target: "devnet";
  readonly planSha256: string;
  readonly runTotalLamports: bigint;
  readonly floorLamports: bigint;
  readonly barkFeeBps: 0;
  /** Absent on the current zero-fee plan. Only a listed venue claim may send. */
  readonly venueClaimLamports?: bigint;
}

export interface M2Transaction {
  readonly step: M2Step;
  readonly unsignedTransaction: Uint8Array;
  /** Maximum principal and venue charges, before network fees and rent. */
  readonly amountLamports: bigint;
  readonly networkFeeLamports: bigint;
  /** Includes the whole tip (Money 15 A). */
  readonly priorityFeeLamports: bigint;
  readonly rentLamports: bigint;
  readonly budgetLamports: bigint;
  readonly barkFeeBps: 0;
}

export interface M2Observation {
  readonly slot: bigint;
  readonly lamports: bigint;
}

export interface M2Claim extends M2Observation {
  readonly source: "bark" | "venue";
}

export interface M2Approval extends M2Transaction {
  readonly plan: M2Plan;
  readonly maximumDebitLamports: bigint;
  readonly reservedLamports: bigint;
  readonly claim: M2Claim | null;
}

type StopReason = "invalid-input" | "approval" | "budget" | "balance-unavailable" | "wallet-cap" | "floor" |
  "genesis-unavailable" | "cluster" | "claim-unavailable" | "claim-mismatch" | "transaction" | "signer" |
  "duplicate" | "failed" | "outcome-unknown" | "recorder-unavailable";

export interface M2StepRecord {
  readonly step: M2Step;
  readonly status: "not-run" | "refused" | "reserved" | "confirmed" | "failed" | "outcome-unknown" |
    "nothing-to-claim" | "accrued";
  readonly maximumDebitLamports: bigint | null;
  readonly priorityFeeWarning: boolean | null;
  readonly signature: string | null;
  readonly claim: M2Claim | null;
}

export interface M2TransportRecording {
  readonly status: "dry-run" | "running" | "stopped" | "transport-confirmed";
  readonly reason: StopReason | null;
  readonly synthetic: true;
  readonly plan: M2Plan | null;
  readonly reservedLamports: bigint;
  readonly steps: readonly M2StepRecord[];
}

export interface M2TransportReport extends M2TransportRecording {
  /** True only if the recorder acknowledged this exact snapshot. */
  readonly saved: boolean;
}

/**
 * Supply bound functions for one fixed devnet endpoint. Use finalized reads.
 * Approval checks D0, the plan digest, programs, signers and one-use consent.
 * It must verify debit bounds against the unsigned bytes.
 * The signer returns a verified packet and retains its keys.
 */
export interface M2TransportPorts extends DevnetTxSender<DevnetTxConfirmationWithSlot> {
  prepare(step: M2Step, signal: AbortSignal): Promise<M2Transaction>;
  approve(request: M2Approval, signal: AbortSignal): Promise<boolean>;
  sign(unsignedTransaction: Uint8Array, signal: AbortSignal): Promise<Uint8Array>;
  readBalance(signal: AbortSignal): Promise<M2Observation>;
  readClaim(signal: AbortSignal): Promise<M2Claim>;
  /**
   * Create exclusively by runId on first, then replace only this run's previous snapshot.
   * Acknowledge durable writes with true. Abort cancels all further work.
   * A reserved step on restart means outcome unknown. Never retry it.
   */
  record(report: M2TransportRecording, first: boolean, signal: AbortSignal): Promise<boolean>;
}

export interface M2TransportOptions {
  readonly mode?: "dry-run" | "send";
  readonly plan?: M2Plan;
  readonly ports?: M2TransportPorts;
}

class Stop extends Error {
  constructor(readonly reason: StopReason) { super(reason); }
}

// Only own data fields can confer authority.
function snapshot<T extends object>(input: T, keys: readonly (keyof T)[], reason: StopReason): T {
  if (!input || typeof input !== "object" || isProxy(input)) throw new Stop(reason);
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) throw new Stop(reason);
  const copy = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    if (!keys.includes(key as keyof T)) throw new Stop(reason);
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!field || !Object.hasOwn(field, "value")) throw new Stop(reason);
    copy[key] = field.value;
  }
  return Object.freeze(copy);
}

function planFor(input: M2Plan) {
  const plan = snapshot(input, ["runId", "target", "planSha256", "runTotalLamports", "floorLamports",
    "barkFeeBps", "venueClaimLamports"], "invalid-input");
  const { runId, target, planSha256, runTotalLamports, floorLamports, barkFeeBps, venueClaimLamports } = plan;
  if (target !== "devnet" || typeof runId !== "string" || !/^devnet-e2e-\d{8}T\d{4}Z$/.test(runId) ||
      typeof planSha256 !== "string" || !/^[0-9a-f]{64}$/.test(planSha256) || barkFeeBps !== 0 ||
      !units(floorLamports, WALLET_CAP) || floorLamports < FLOOR ||
      (venueClaimLamports !== undefined && (!units(venueClaimLamports) || venueClaimLamports === 0n))) {
    throw new Stop("invalid-input");
  }
  if (!units(runTotalLamports, RUN_CAP) || runTotalLamports === 0n) throw new Stop("budget");
  return plan;
}

function portsFor(input: M2TransportPorts) {
  const keys = ["prepare", "approve", "sign", "readBalance", "readClaim", "record", "getGenesisHash", "sendAndConfirm"] as const;
  const ports = snapshot(input, keys, "invalid-input");
  if (keys.some(key => typeof ports[key] !== "function" || isProxy(ports[key]))) throw new Stop("invalid-input");
  return ports;
}

function units(value: unknown, maximum = (1n << 64n) - 1n): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= maximum;
}

// Only the individual port call races the clock. Late results cannot resume a run.
async function call<T>(reason: StopReason, action: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Stop(reason));
      controller.abort();
    }, PORT_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([action(controller.signal), timeout]);
    if (controller.signal.aborted) throw new Stop(reason);
    return result;
  } catch {
    throw new Stop(reason);
  } finally {
    clearTimeout(timer!);
  }
}

// requireCluster combines read errors and denied hashes. Track each read separately.
function endpoint(ports: M2TransportPorts) {
  let available = false;
  return {
    failure: (): StopReason => available ? "cluster" : "genesis-unavailable",
    async getGenesisHash(signal: AbortSignal) {
      available = false;
      const hash = await ports.getGenesisHash(signal);
      if (signal.aborted || typeof hash !== "string" || hash.length > 44 || new PublicKey(hash).toBase58() !== hash) {
        throw new Stop("genesis-unavailable");
      }
      available = true;
      return hash;
    },
    sendAndConfirm: ports.sendAndConfirm,
  };
}

async function checkGenesis(sender: ReturnType<typeof endpoint>) {
  try {
    await call("genesis-unavailable", signal =>
      requireCluster({ getGenesisHash: () => sender.getGenesisHash(signal) }, "devnet"));
  } catch {
    throw new Stop(sender.failure());
  }
}

function preview(input: M2Transaction, step: M2Step, plan: M2Plan, reserved: bigint) {
  const tx = snapshot(input, ["step", "unsignedTransaction", "amountLamports", "networkFeeLamports",
    "priorityFeeLamports", "rentLamports", "budgetLamports", "barkFeeBps"], "transaction");
  const { amountLamports, networkFeeLamports, priorityFeeLamports, rentLamports, budgetLamports } = tx;
  if (tx.step !== step || tx.barkFeeBps !== 0) throw new Stop("transaction");
  if (!units(amountLamports, TX_CAP) || !units(networkFeeLamports, TX_CAP) ||
      !units(priorityFeeLamports, PRIORITY_CAP) || !units(rentLamports, TX_CAP) ||
      !units(budgetLamports, plan.runTotalLamports)) throw new Stop("budget");
  const debit = amountLamports + networkFeeLamports + priorityFeeLamports + rentLamports;
  if (debit > TX_CAP || debit > budgetLamports || reserved + debit > plan.runTotalLamports) throw new Stop("budget");

  const wire = transactionEnvelope(tx.unsignedTransaction, "unsigned");
  if (!wire || wire.bytes[0] !== (step === "create" ? 2 : 1)) throw new Stop("transaction");
  if (networkFeeLamports < 5_000n * BigInt(wire.bytes[0])) throw new Stop("budget");
  const first = wire.header + 4;
  const recent = first + wire.accounts * 32;
  const payer = wire.bytes.subarray(first, first + 32);
  if (encodeBase58(payer) !== FIXTURE_PAYER ||
      !bytesEqual(wire.bytes.subarray(recent, recent + 32), FIXTURE_HASH)) throw new Stop("transaction");
  if (step === "create") {
    const mint = wire.bytes.subarray(first + 32, first + 64);
    if (wire.bytes[wire.header + 1] !== 0 || !mint.some(Boolean) || bytesEqual(mint, payer)) throw new Stop("transaction");
  }
  return { tx, debit, wire };
}

async function signApproved(ports: M2TransportPorts, sender: ReturnType<typeof endpoint>,
  request: M2Approval, wire: NonNullable<ReturnType<typeof transactionEnvelope>>, slot: bigint) {
  if (await call("approval", signal => ports.approve(request, signal)) !== true ||
      !bytesEqual(wire.bytes, new Uint8Array(request.unsignedTransaction))) throw new Stop("approval");
  const balance = snapshot(await call("balance-unavailable", ports.readBalance), ["slot", "lamports"], "balance-unavailable");
  if (!units(balance.slot) || balance.slot < slot || !units(balance.lamports)) throw new Stop("balance-unavailable");
  if (balance.lamports > WALLET_CAP) throw new Stop("wallet-cap");
  const remaining = request.plan.runTotalLamports - request.reservedLamports;
  if (balance.lamports - remaining < request.plan.floorLamports) throw new Stop("floor");
  await checkGenesis(sender);
  const signed = transactionEnvelope(await call("signer", signal => ports.sign(wire.bytes.slice(), signal)), "signed");
  if (!signed || signed.messageOffset !== wire.messageOffset ||
      !bytesEqual(signed.bytes.subarray(signed.messageOffset), wire.bytes.subarray(wire.messageOffset))) {
    throw new Stop("signer");
  }
  return { bytes: signed.bytes, signature: encodeBase58(signed.bytes.subarray(1, 65)), slot: balance.slot };
}

/**
 * The Q05 fence admits only non-landable fixtures.
 * Reserve gross maxima throughout. Incoming credits never refill the budget.
 * A transport confirmation alone makes no claim about venue reconciliation.
 */
export async function runM2CappedTransport(options: M2TransportOptions = {}): Promise<M2TransportReport> {
  let reserved = 0n;
  let plan: M2Plan | null = null;
  let ports: M2TransportPorts;
  let opened = false;
  let slot = -1n;
  const steps: M2StepRecord[] = STEPS.map(step => Object.freeze({
    step, status: "not-run", maximumDebitLamports: null, priorityFeeWarning: null, signature: null, claim: null,
  }));
  function report(status: M2TransportReport["status"], reason: StopReason | null = null): M2TransportRecording {
    return Object.freeze({ status, reason, synthetic: true, plan, reservedLamports: reserved,
      steps: Object.freeze(steps.slice()) });
  }
  async function save(value: M2TransportRecording) {
    if (await call("recorder-unavailable", signal => ports.record(value, !opened, signal)) !== true) {
      throw new Stop("recorder-unavailable");
    }
    opened = true;
    return Object.freeze({ ...value, saved: true });
  }

  let at = 0;
  try {
    const request = snapshot(options, ["mode", "plan", "ports"], "invalid-input");
    if (request.mode === undefined || request.mode === "dry-run") return Object.freeze({ ...report("dry-run"), saved: false });
    if (request.mode !== "send") throw new Stop("invalid-input");
    try {
      const gate = requireAssumption("ASSUME-Q05-DENY-EFFECTFUL");
      if (profile !== "test") requireDecision(gate.question);
    } catch {
      throw new Stop("approval");
    }
    if (!request.plan || !request.ports) throw new Stop("invalid-input");
    plan = planFor(request.plan);
    ports = portsFor(request.ports);
    await save(report("running"));

    for (const step of STEPS) {
      const sender = endpoint(ports);
      await checkGenesis(sender);
      const update = (patch: Partial<M2StepRecord>) => {
        steps[at] = Object.freeze({ ...steps[at], ...patch });
      };
      let claim: M2Claim | null = null;
      if (step === "claim") {
        claim = snapshot(await call("claim-unavailable", ports.readClaim), ["source", "lamports", "slot"], "claim-unavailable");
        if (!units(claim.slot) || claim.slot < slot || !units(claim.lamports) ||
            (claim.source !== "bark" && claim.source !== "venue")) throw new Stop("claim-unavailable");
        slot = claim.slot;
        update({ claim });
        if (claim.lamports === 0n) {
          if (plan.venueClaimLamports !== undefined) throw new Stop("claim-mismatch");
          update({ status: "nothing-to-claim", maximumDebitLamports: 0n });
          break;
        }
        if (claim.source !== "venue") throw new Stop("claim-mismatch");
        if (plan.venueClaimLamports === undefined) {
          update({ status: "accrued", maximumDebitLamports: 0n });
          break;
        }
        if (plan.venueClaimLamports !== claim.lamports) throw new Stop("claim-mismatch");
      }

      const { tx, debit, wire } = preview(await call("transaction", signal => ports.prepare(step, signal)), step, plan, reserved);
      update({ maximumDebitLamports: debit, priorityFeeWarning: tx.priorityFeeLamports > 1_000_000n });
      const approval = Object.freeze({ ...tx, unsignedTransaction: wire.bytes.slice(), plan, claim,
        maximumDebitLamports: debit, reservedLamports: reserved });
      const signed = await signApproved(ports, sender, approval, wire, slot);
      if (steps.some(previous => previous.signature === signed.signature)) throw new Stop("duplicate");
      reserved += debit;
      update({ signature: signed.signature, status: "reserved" });
      try {
        await save(report("running"));
      } catch (error) {
        reserved -= debit;
        update({ status: "refused" });
        throw error;
      }
      const outcome = await submitDevnetTransaction(signed.bytes, sender, "finalized");
      if (outcome.status === "refused") {
        reserved -= debit; // Transport guarantees no dispatch.
        update({ status: "refused" });
        throw new Stop(outcome.reason === "cluster" ? sender.failure() : "transaction");
      }
      // Execution must follow the finalized balance read before signing.
      if (outcome.slot === undefined || outcome.slot <= signed.slot) {
        update({ status: "outcome-unknown" });
        throw new Stop("outcome-unknown");
      }
      update({ status: outcome.status });
      if (outcome.status !== "confirmed") throw new Stop(outcome.status);
      slot = outcome.slot;
      at++;
      if (at < STEPS.length) await save(report("running"));
    }
    return await save(report("transport-confirmed"));
  } catch (error) {
    const reason = error instanceof Stop ? error.reason : "invalid-input";
    if (opened && steps[at]?.status === "not-run" && reason !== "recorder-unavailable") {
      steps[at] = Object.freeze({ ...steps[at], status: "refused" });
    }
    const stopped = report("stopped", reason);
    if (opened && reason !== "recorder-unavailable") {
      try { return await save(stopped); } catch { /* Preserve the original outcome and saved=false. */ }
    }
    return Object.freeze({ ...stopped, saved: false });
  }
}
