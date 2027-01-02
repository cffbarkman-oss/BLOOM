/**
 * Read-only assessment of a saved M2 recording and its supporting evidence.
 * See docs/bark/backend/DEVNET-E2E-REHEARSAL.md, sections 3 and 4.
 * The v1 driver records D5-D7, discovery and D11. Its four scenario results
 * join D0 and D9 here. Neither those six checks nor v1 alone proves M2.
 *
 * Inputs are recorded facts, including the recorded plan approval. This
 * checks consistency only. It cannot authenticate the recorder or approve a plan.
 */
import { isProxy } from "node:util/types";
import { replayM2Rehearsal, type M2RehearsalReport } from "@bark/evidence";
import {
  assessDevnetRehearsal, DEVNET_REHEARSAL_LABEL,
  type DevnetRehearsalResult, type DevnetRehearsalStatus,
} from "./devnet-rehearsal-scenarios.js";

// Public pins and limits from scripts/frontier/devnet-e2e-rehearsal.mjs.
// Assessment never loads the operator script or wallet.
const WALLET = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
const GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const CAP = 10_000_000_000n, FLOOR = 2_000_000_000n, RUN_MAX = 1_500_000_000n;
const TX_MAX = 500_000_000n, TARGET_MAX = 500_000_000n, PRIORITY_MAX = 10_000_000n;
const ORDER = ["D5", "D6", "D7", "D8", "post-graduation-trade", "D11"] as const;
const STAGES = [
  ["graduation", "D8 graduation"],
  ["postGraduationTrade", "Post-graduation trade"],
  ["claim", "D10 claim"],
] as const;
const PENDING = Object.freeze({ by: "Charlie", status: "pending" } as const);

interface Observation {
  readonly runId: string;
  readonly planSha256: string;
  readonly cluster: "devnet";
  readonly mode: "send";
  readonly genesis: string;
  readonly wallet: string;
  readonly mint: string;
  readonly pool: string;
  readonly slot: string;
  readonly commitment: "finalized";
}

/**
 * D9 covers each landed operation. Drill B's receipt comes last.
 * All quantities are canonical unsigned decimal strings. Gross debits include
 * network costs, priority plus tip and rent. Credits never replenish a budget.
 * Token units are unsigned. The recorded operation determines the direction.
 */
export interface M2Transaction extends Observation {
  readonly step: typeof ORDER[number];
  readonly signature: string;
  readonly err: null;
  readonly disposition: "matched";
  readonly preLamports: string;
  readonly postLamports: string;
  readonly preTokens: string;
  readonly postTokens: string;
  readonly debitLamports: string;
  readonly creditLamports: string;
  readonly tokenUnits: string;
  readonly budgetLamports: string;
  readonly priorityFeeLamports: string;
  readonly barkFeeLamports: string;
}

/** Normalized evidence alongside bark.m2-rehearsal-recording.v1. */
export interface M2LifecycleEvidence {
  readonly preflight: DevnetRehearsalResult;
  readonly receipt: DevnetRehearsalResult;
  readonly planSha256: string;
  readonly planApproved: boolean;
  readonly barkFeeBps: number;
  readonly floorLamports: string;
  readonly runTotalLamports: string;
  readonly openingBalanceLamports: string;
  readonly closingBalanceLamports: string;
  readonly transactions: readonly M2Transaction[];
  /** D8 deposits come from the curve, separate from the payer's debit. */
  readonly graduation: {
    readonly status: "verified";
    readonly signature: string;
    readonly label: "devnet-scaled: not Config A";
    readonly scaledQuoteTargetLamports: string;
    readonly reachedLamports: string;
    readonly successorPool: string;
    readonly successorOwnerVerified: boolean;
    readonly programAdmitted: boolean;
    readonly expectedDepositLamports: string;
    readonly depositLamports: string;
    readonly expectedDepositTokens: string;
    readonly depositTokens: string;
  };
  /** Wallet amounts, including charges. A buy spends lamports, a sell spends tokens. */
  readonly postGraduationTrade: {
    readonly status: "verified";
    readonly signature: string;
    readonly side: "buy" | "sell";
    readonly oneUseConsent: boolean;
    readonly amountIn: string;
    readonly amountOut: string;
    readonly minimumOut: string;
  };
  /** D10 is a finalized read. No transaction is permitted for the zero claim. */
  readonly claim: Observation & {
    readonly step: "D10";
    readonly status: "observed";
    readonly source: "creator" | "beneficiary";
    readonly amount: string;
    readonly action: "none";
    readonly signature: null;
  };
}

export interface M2LifecycleReport {
  readonly label: typeof DEVNET_REHEARSAL_LABEL;
  readonly runId: string;
  readonly status: DevnetRehearsalStatus;
  readonly allPassed: boolean;
  /** First blocking check. Never includes a signature or caller-supplied diagnostic. */
  readonly reason: string | null;
  readonly signOff: typeof PENDING;
}

type Issue = { status: Exclude<DevnetRehearsalStatus, "passed">; reason: string };
const failed = (reason: string): Issue => ({ status: "failed", reason });
const unknown = (reason: string): Issue => ({ status: "unknown", reason });

function unverified(step: string, value: unknown): Issue {
  if (value === "failed") return failed(step + " failed");
  if (value === "not-run" || value === "not-recorded") return { status: "not-recorded", reason: step + " " + value };
  const label = ["unknown", "unavailable", "stale", "partial", "unsupported", "evicted"].find(s => s === value);
  return unknown(step + " " + (label ?? "unverified"));
}

/** Admit only a bounded JSON tree before replay. Never invoke a supplied reader. */
function snapshot<T>(input: T): T {
  const seen: object[] = [];
  function copy(value: unknown, depth: number): unknown {
    if (value === null || typeof value === "boolean" || typeof value === "number" && Number.isSafeInteger(value)) return value;
    if (typeof value === "string" && value.length <= 256) return value;
    if (typeof value !== "object" || depth > 8 || seen.length >= 128 || isProxy(value) || seen.includes(value))
      throw new TypeError("Invalid M2 evidence tree");
    seen.push(value);
    const array = Array.isArray(value);
    if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype))
      throw new TypeError("Unexpected M2 prototype");
    // Only genuine arrays reach here. Check their own size before enumerating.
    const length = array ? value.length : 0;
    if (length > 32) throw new TypeError("Oversized M2 list");
    const keys = Reflect.ownKeys(value);
    if (keys.length > 32 || array && keys.length !== length + 1) throw new TypeError("Invalid M2 fields");
    function data(key: PropertyKey) {
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field?.enumerable || !Object.hasOwn(field, "value")) throw new TypeError("Expected M2 data");
      return copy(field.value, depth + 1);
    }
    if (array) {
      const list: unknown[] = [];
      for (let i = 0; i < length; i++) list.push(data(String(i)));
      return list;
    }
    return Object.fromEntries(keys.map(key => {
      if (typeof key !== "string" || key.length > 64 || key === "__proto__") throw new TypeError("Invalid M2 field");
      return [key, data(key)];
    }));
  }
  return copy(input, 0) as T;
}

function exact(value: unknown, fields: readonly string[]): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}

function units(value: string): bigint {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,19})$/.test(value))
    throw new TypeError("Missing or invalid M2 amount");
  const amount = BigInt(value);
  if (amount > 0xffff_ffff_ffff_ffffn) throw new TypeError("M2 amount exceeds u64");
  return amount;
}

/** Require a nonzero, exact-width base58 public identifier. */
function identifier(value: string, bytes: 32 | 64): boolean {
  if (typeof value !== "string" || value.length < bytes || value.length > (bytes === 32 ? 44 : 88)) return false;
  let n = 0n;
  for (const char of value) {
    const digit = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(char);
    if (digit < 0) return false;
    n = n * 58n + BigInt(digit);
  }
  const zeros = /^1*/.exec(value)![0].length;
  return n > 0n && zeros + Math.ceil(n.toString(16).length / 2) === bytes;
}

const OBSERVATION = ["runId", "planSha256", "cluster", "mode", "genesis", "wallet", "mint", "pool", "slot", "commitment"];
const TRANSACTION = [...OBSERVATION, "step", "signature", "err", "disposition", "preLamports", "postLamports",
  "preTokens", "postTokens", "debitLamports", "creditLamports", "tokenUnits", "budgetLamports",
  "priorityFeeLamports", "barkFeeLamports"];

function bound(row: Observation, runId: string, digest: string, mint: string, pool: string): boolean {
  return row.runId === runId && row.planSha256 === digest && row.cluster === "devnet" && row.mode === "send" &&
    row.genesis === GENESIS && row.wallet === WALLET && row.mint === mint && row.pool === pool && row.commitment === "finalized";
}

function checkGraduation(g: M2LifecycleEvidence["graduation"], mint: string, curve: string): Issue | null {
  if (!exact(g, ["status", "signature", "label", "scaledQuoteTargetLamports", "reachedLamports", "successorPool",
    "successorOwnerVerified", "programAdmitted", "expectedDepositLamports", "depositLamports",
    "expectedDepositTokens", "depositTokens"])) return unknown("Incomplete D8 graduation");
  if (g.status !== "verified") return unverified("D8 graduation", g.status);
  const target = units(g.scaledQuoteTargetLamports), reached = units(g.reachedLamports);
  if (g.label !== "devnet-scaled: not Config A" || !target || target > TARGET_MAX || reached < target)
    return failed("D8 scaled target mismatch");
  if (g.programAdmitted !== true || g.successorOwnerVerified !== true || !identifier(g.successorPool, 32) ||
      [curve, mint, WALLET].includes(g.successorPool)) return failed("D8 successor mismatch");
  const deposit = units(g.depositLamports);
  if (!deposit || deposit > reached || !units(g.depositTokens) ||
      g.depositLamports !== g.expectedDepositLamports || g.depositTokens !== g.expectedDepositTokens)
    return failed("D8 deposit mismatch");
  return null;
}

function checkTrade(trade: M2LifecycleEvidence["postGraduationTrade"], row: M2Transaction): Issue | null {
  const buy = trade.side === "buy";
  if ((!buy && trade.side !== "sell") || trade.oneUseConsent !== true ||
      trade.amountIn !== (buy ? row.debitLamports : row.tokenUnits) ||
      trade.amountOut !== (buy ? row.tokenUnits : row.creditLamports) ||
      units(trade.amountOut) < units(trade.minimumOut))
    return failed("Post-graduation trade mismatch");
  return null;
}

function checkBalances(report: M2RehearsalReport, evidence: M2LifecycleEvidence): Issue | null {
  const { transactions, graduation, postGraduationTrade, claim, planSha256 } = evidence;
  if (!Array.isArray(transactions) || transactions.length !== ORDER.length) return unknown("Incomplete receipt list");
  const floor = units(evidence.floorLamports), total = units(evidence.runTotalLamports);
  let balance = units(evidence.openingBalanceLamports), tokens = 0n, slot = 0n, budgets = 0n;
  if (floor < FLOOR || balance > CAP || !total || total > RUN_MAX || balance - total < floor)
    return failed("D0 wallet or plan limit exceeded");

  // Only a successful v1 replay reaches here. Its facts are checked decimal text.
  const [launch, , buy, sell, recovery] = report.steps.map(step => step.facts);
  const mint = launch.mint!, curve = launch.pool!;
  if (mint === curve || mint === WALLET || curve === WALLET) return failed("D5 identity mismatch");
  const gap = checkGraduation(graduation, mint, curve);
  if (gap) return gap;
  const successor = graduation.successorPool;
  if (!exact(postGraduationTrade, ["status", "signature", "side", "oneUseConsent", "amountIn", "amountOut", "minimumOut"]))
    return unknown("Incomplete post-graduation trade");
  if (postGraduationTrade.status !== "verified") return unverified("Post-graduation trade", postGraduationTrade.status);
  if (!exact(claim, [...OBSERVATION, "step", "status", "source", "amount", "action", "signature"]))
    return unknown("Incomplete D10 claim");
  if (claim.status !== "observed") return unverified("D10 claim", claim.status);
  if (!bound(claim, report.runId, planSha256, mint, successor) || claim.step !== "D10" ||
      (claim.source !== "creator" && claim.source !== "beneficiary") ||
      claim.action !== "none" || claim.signature !== null || claim.amount !== "0")
    return failed("D10 requires a zero claim without a send");

  const signatures = [launch.signature, buy.signature, sell.signature, graduation.signature,
    postGraduationTrade.signature, recovery.signature];
  for (const [i, step] of ORDER.entries()) {
    const row: M2Transaction = transactions[i];
    if (!exact(row, TRANSACTION)) return unknown(step + " incomplete receipt");
    if (row.disposition !== "matched") return unverified(step, row.disposition);
    const venue = step === "post-graduation-trade" || step === "D11" ? successor : curve;
    if (row.step !== step || !bound(row, report.runId, planSha256, mint, venue) || row.err !== null ||
        !identifier(row.signature, 64) || row.signature !== signatures[i] ||
        signatures.indexOf(row.signature) !== i) return failed(step + " receipt mismatch");
    if (step === "D11") {
      const readSlot = units(claim.slot);
      if (readSlot < slot) return failed("D10 claim predates the trade");
      slot = readSlot;
    }
    const landed = units(row.slot);
    if (landed <= slot) return failed(step + " out of order");
    slot = landed;

    const debit = units(row.debitLamports), credit = units(row.creditLamports), amount = units(row.tokenUnits);
    const budget = units(row.budgetLamports), priority = units(row.priorityFeeLamports);
    budgets += budget;
    if (row.barkFeeLamports !== "0" || priority > PRIORITY_MAX || priority > debit || debit > budget ||
        budget > TX_MAX || budgets > total || balance - budget < floor) return failed(step + " fee or budget mismatch");

    if (step === "D5" && (row.debitLamports !== launch.lamportsSpent || row.budgetLamports !== launch.lamportsBudget))
      return failed("D5 launch amounts differ");
    if (step === "D6") {
      if (units(buy.lamportsMaximum!) > budget) return failed("D6 quote exceeds its budget");
      if (row.debitLamports !== buy.lamportsSpent || row.tokenUnits !== buy.tokensReceived)
        return failed("D6 buy amounts differ");
    }
    if (step === "D7" && (row.creditLamports !== sell.lamportsReceived || row.tokenUnits !== sell.tokensSold))
      return failed("D7 sell amounts differ");
    // The sell reduces the available quote.
    if (step === "D8" && units(graduation.reachedLamports) > units(buy.lamportsSpent!) - units(sell.lamportsReceived!) + debit)
      return failed("D8 quote exceeds recorded funding");
    if (step === "post-graduation-trade") {
      const mismatch = checkTrade(postGraduationTrade, row);
      if (mismatch) return mismatch;
    }
    const selling = step === "D7" || step === "post-graduation-trade" && postGraduationTrade.side === "sell";
    const trading = step !== "D5" && step !== "D8";
    if ((selling ? credit === 0n : credit !== 0n) || trading !== (amount > 0n) ||
        (trading && !selling && debit === 0n)) return failed(step + " unexpected asset flow");
    if (units(row.preLamports) !== balance || units(row.preTokens) !== tokens) return failed(step + " balance gap");
    balance += credit - debit;
    tokens += selling ? -amount : amount;
    if (balance > CAP || balance < floor || units(row.postLamports) !== balance || units(row.postTokens) !== tokens)
      return failed(step + " balances do not reconcile");
  }
  return units(evidence.closingBalanceLamports) === balance ? null : failed("D12 closing balance mismatch");
}

function check(report: M2RehearsalReport, runId: string, evidence?: M2LifecycleEvidence): Issue | null {
  if (report.runId !== runId || report.target !== "devnet" || report.mode !== "send") return failed("Wrong devnet send run");
  // A failed stage stops the run before later steps or receipts can exist.
  for (const [stage, label] of STAGES) {
    const status: unknown = evidence?.[stage]?.status;
    if (status === "failed") return unverified(label, status);
  }
  // Check recorded failures before gaps left by a stopped run.
  const results: DevnetRehearsalResult[] = [];
  if (evidence?.preflight?.scenario === "preflight") results.push(evidence.preflight);
  if (evidence?.receipt?.scenario === "receipt") results.push(evidence.receipt);
  if (report.status === "all-steps-passed") results.push(...report.scenarioResults as readonly DevnetRehearsalResult[]);
  const { verdicts } = assessDevnetRehearsal(runId, results);
  const failure = verdicts.find(v => v.status === "failed");
  if (failure) return failed(failure.step + " " + failure.reasons.find(reason => reason.endsWith(": failed")));
  if (Array.isArray(evidence?.transactions)) {
    const unmatched = evidence.transactions.find(row => row?.disposition === "unmatched");
    if (unmatched) return failed((ORDER.find(step => step === unmatched.step) ?? "D9") + " unmatched");
  }
  if (report.status !== "all-steps-passed") {
    const stop = report.stoppedAt!;
    return { status: stop.result === "failed" ? "failed" : "unknown", reason: stop.name + " " + stop.result };
  }
  if (!evidence) return { status: "not-recorded", reason: "Missing lifecycle evidence" };
  for (const [stage] of STAGES) {
    if (!Object.hasOwn(evidence, stage) || evidence[stage] === null)
      return { status: "not-recorded", reason: stage + " not recorded" };
  }
  if (!exact(evidence, ["preflight", "receipt", "planSha256", "planApproved", "barkFeeBps", "floorLamports",
    "runTotalLamports", "openingBalanceLamports", "closingBalanceLamports", "transactions", "graduation",
    "postGraduationTrade", "claim"])) return unknown("Incomplete or unexpected lifecycle evidence");
  if (evidence.preflight.scenario !== "preflight" || evidence.receipt.scenario !== "receipt")
    return failed("D0 or D9 step mismatch");
  const verdict = verdicts.find(v => v.status !== "passed");
  if (verdict && verdict.status !== "passed") return { status: verdict.status, reason: verdict.step + " " + verdict.reasons[0] };
  if (evidence.planApproved !== true || evidence.barkFeeBps !== 0 || typeof evidence.planSha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(evidence.planSha256)) return failed("D0 plan or Bark fee mismatch");
  return checkBalances(report, evidence);
}

/**
 * Replay saved v1 JSON with its companion evidence. Old recordings remain
 * readable. Missing lifecycle proof always leaves the M2 gate closed.
 */
export function assessM2Lifecycle(runId: string, recording: unknown, evidence?: M2LifecycleEvidence): M2LifecycleReport {
  if (typeof runId !== "string" || !/^devnet-e2e-\d{8}T\d{4}Z$/.test(runId)) throw new TypeError("Invalid M2 run id");
  let issue: Issue | null;
  try {
    const report = replayM2Rehearsal(snapshot(recording));
    // Only a full-cycle report has a plan. Its steps differ, so the v1 rules must not judge it.
    issue = "plan" in report ? unknown("A full-cycle recording is not a v1 recording")
      : check(report, runId, evidence === undefined ? undefined : snapshot(evidence));
  } catch {
    issue = unknown("Malformed recording or missing lifecycle facts");
  }
  return Object.freeze({
    label: DEVNET_REHEARSAL_LABEL, runId, status: issue?.status ?? "passed",
    allPassed: issue === null, reason: issue?.reason ?? null, signOff: PENDING,
  });
}
