import { PublicKey, type Token2022TransferFeeAt } from "@bark/solana";
import {
  buildSellSimulation,
  classifySimulation,
  honeypotFactor,
  simulationCapacity,
  type SellSimulationContext,
  type SimulationRequest,
  type SimulationResponse,
  type Verdict,
  type VerdictDetail,
} from "./honeypot.js";

/**
 * Pre-trade honeypot risk matrix for a batch of candidate tokens (M2). Pure and offline.
 *
 * Each candidate brings its serialized sell transaction, the simulateTransaction `result` if one
 * came back, the programs resolved from that transaction and the Token-2022 transfer fee from a
 * slot-stamped mint read. The matrix rates each candidate on two checks: the sell simulation and
 * the transfer fee, which is the token's own sell tax. It then summarizes the batch.
 *
 * Nothing here reads as safe:
 * - A sell that ran in simulation still has its proceeds unchecked (Q28 A).
 * - Any revert is high, including one not attributed to the token program (N9).
 * - A missing reply, a missing fee read, a malformed candidate or one past the budget is unknown.
 * - A sell that ran counts only beside the programs resolved from its transaction.
 * - A fee that was not read is unknown, never 0 bps.
 *
 * A row is unblocked only when the sell ran and the fee read answered within the limit. That is
 * no safety or sellability verdict: it only says neither check found a reason to block.
 *
 * The caller sends the returned requests and passes the replies back. There is no network,
 * file or environment access here.
 */

/** One candidate token. The input is untrusted: any field may be missing or malformed. */
export interface HoneypotRiskCandidate {
  /** The token's mint address in canonical base58. */
  mint: string;
  /** The sell transaction to simulate, serialized as base64. */
  transactionBase64: string;
  /** The simulateTransaction `result` for that transaction. Absent when no reply came back. */
  response?: SimulationResponse;
  /**
   * Programs resolved from the same transaction. Without them no revert is attributed, and a sell
   * that ran stays unknown.
   */
  context?: SellSimulationContext;
  /**
   * The fee from `token2022TransferFeeAt` on the same slot-stamped mint read, or "none" when that
   * read shows no transfer fee extension. Absent means the mint was not read: unknown, not 0.
   */
  transferFee?: Token2022TransferFeeAt | "none";
}

export interface HoneypotRiskOptions {
  /** The RPC rate limit. `simulationCapacity` turns it into the per-minute simulation budget. */
  requestsPerSecond: number;
  /** The highest transfer fee that is not high: whole bps, 0 to 10,000. */
  maxTransferFeeBps: number;
}

/**
 * `high`: an observed revert, or a transfer fee above the limit. `unknown`: no usable answer from
 * one of the checks. `unrated`: both checks answered and neither found a risk, which is no safety
 * verdict.
 */
export type HoneypotRiskLevel = "high" | "unknown" | "unrated";

/**
 * The classifier's verdict for a simulated candidate. `over-budget`: well formed but past this
 * minute's simulation budget, so no request was built. `malformed`: no request can be built.
 */
export type HoneypotRiskSimulation = Verdict | "over-budget" | "malformed";

/**
 * `worstBps` is the higher of the fee in force and a scheduled newer fee. It is a rate. The cap per
 * transfer (`maximumFee`) is not applied, so the rate holds for a small enough sale. Pool and venue
 * fees, and fees a fee authority may schedule later, are outside this read.
 */
export type HoneypotRiskTransferFee =
  | { state: "observed"; currentBps: number; scheduledBps: number | null; worstBps: number }
  | { state: "unknown" };

export interface HoneypotRiskToken {
  /** Position of the candidate in the input list. */
  position: number;
  /** The mint, or null without a valid mint address. */
  mint: string | null;
  /** The simulateTransaction call to send, or null when none was built. */
  request: SimulationRequest | null;
  simulation: HoneypotRiskSimulation;
  /** True or "unattributed" for a revert, as the classifier reported it; null otherwise. */
  honeypot: true | "unattributed" | null;
  /** The token-page factor from `honeypotFactor`. */
  factor: ReturnType<typeof honeypotFactor>;
  transferFee: HoneypotRiskTransferFee;
  risk: HoneypotRiskLevel;
  /** False only for an `unrated` row. Fail closed: every other row is blocked. */
  blocked: boolean;
  reasons: string[];
}

export interface HoneypotRiskBudget {
  /** `simulationCapacity(requestsPerSecond)`. */
  perMinute: number;
  /** Candidates that a request could be built for. */
  wellFormed: number;
  /** Requests built: the first `perMinute` well-formed candidates, in input order. */
  requested: number;
  /** Well-formed candidates left without a request. */
  overBudget: number;
  exhausted: boolean;
}

export interface HoneypotRiskMatrix {
  /** Null when the batch or the options were refused. */
  budget: HoneypotRiskBudget | null;
  /** One row per candidate, in input order. Empty when the batch or the options were refused. */
  tokens: HoneypotRiskToken[];
  counts: { high: number; unknown: number; unrated: number; blocked: number };
  /** The highest risk in the batch, at its first position. */
  worst: { risk: HoneypotRiskLevel; position: number | null };
  /**
   * `worstCaseBps` is "unknown" once any fee is unknown, as an unread fee may reach 10,000 bps.
   * `worstObservedBps` is the highest fee read, at its first position.
   */
  transferFee: {
    worstCaseBps: number | "unknown";
    worstObservedBps: number | null;
    worstObservedPosition: number | null;
    unknown: number;
  };
  /** True when any row is blocked, or the batch or the options were refused. */
  blocked: boolean;
  /** Batch-level reasons: why it was refused, or how far the budget fell short. */
  reasons: string[];
}

const MAX_BPS = 10_000;
const RISK_RANK: Readonly<Record<HoneypotRiskLevel, number>> = { unrated: 0, unknown: 1, high: 2 };
/** Padded base64 shape; the RPC call states `encoding: "base64"`. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

const NOT_OBJECT = "the candidate is not an object";
const UNREADABLE = "the candidate could not be read";
const NO_MINT = "the candidate has no valid mint address";
const DUPLICATE = "the mint appears more than once in the batch";
const NO_TRANSACTION = "the candidate has no base64 transaction";
const REPLY_UNUSED = "a supplied reply is not counted without its request";
const NO_REPLY = "the candidate has no simulation reply";
const NO_PROGRAMS = "the sell programs were not resolved";
const REPLY_UNREADABLE = "the simulation reply could not be read";
const NO_FEE_READ = "no transfer fee read was supplied";
const FEE_MALFORMED = "the transfer fee read is malformed";
const NO_FEE = "the mint read shows no transfer fee";

/** What a candidate gave, read once. `problems` lists why no request can be built. */
interface CandidateView {
  mint: string | null;
  transaction: string | null;
  response: unknown;
  context: unknown;
  transferFee: unknown;
  problems: string[];
}

/** A 32-byte address whose canonical base58 is exactly the given text. */
function isMintAddress(value: unknown): value is string {
  // 32 bytes take 32 to 44 base58 digits. The length check keeps long text out of the decoder.
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function isBase64Transaction(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && BASE64.test(value);
}

function viewCandidate(candidate: unknown): CandidateView {
  const empty = { mint: null, transaction: null, response: undefined, context: undefined, transferFee: undefined };
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    return { ...empty, problems: [NOT_OBJECT] };
  }
  try {
    const fields = candidate as Record<string, unknown>;
    const mint = fields.mint;
    const transaction = fields.transactionBase64;
    const validMint = isMintAddress(mint);
    const validTransaction = isBase64Transaction(transaction);
    return {
      mint: validMint ? mint : null,
      transaction: validTransaction ? transaction : null,
      response: fields.response,
      context: fields.context,
      transferFee: fields.transferFee,
      problems: [...(validMint ? [] : [NO_MINT]), ...(validTransaction ? [] : [NO_TRANSACTION])],
    };
  } catch {
    return { ...empty, problems: [UNREADABLE] };
  }
}

/** Basis points of one `Token2022TransferFee`, or null unless whole and from 0 to 10,000. */
function feeBasisPoints(fee: unknown): number | null {
  if (typeof fee !== "object" || fee === null) return null;
  const bps: unknown = (fee as { basisPoints?: unknown }).basisPoints;
  return typeof bps === "number" && Number.isSafeInteger(bps) && bps >= 0 && bps <= MAX_BPS ? bps : null;
}

function transferFeeOf(value: unknown): { fee: HoneypotRiskTransferFee; reason: string } {
  if (value === undefined) return { fee: { state: "unknown" }, reason: NO_FEE_READ };
  if (value === "none") return { fee: { state: "observed", currentBps: 0, scheduledBps: null, worstBps: 0 }, reason: NO_FEE };
  try {
    if (typeof value === "object" && value !== null) {
      const fields = value as { current?: unknown; scheduled?: unknown };
      const currentBps = feeBasisPoints(fields.current);
      const scheduled = fields.scheduled;
      // `scheduled` is null when no newer fee waits; a missing field leaves that unknown.
      const scheduledBps = scheduled === null ? null : feeBasisPoints(scheduled);
      if (currentBps !== null && (scheduled === null || scheduledBps !== null)) {
        const worstBps = scheduledBps === null ? currentBps : Math.max(currentBps, scheduledBps);
        const reason = "transfer fee of " + currentBps + " bps in force"
          + (scheduledBps === null ? "" : ", " + scheduledBps + " bps scheduled");
        return { fee: { state: "observed", currentBps, scheduledBps, worstBps }, reason };
      }
    }
  } catch {
    // An unreadable field makes the whole read malformed.
  }
  return { fee: { state: "unknown" }, reason: FEE_MALFORMED };
}

function unknownDetail(reasons: readonly string[]): VerdictDetail {
  return { verdict: "unknown", honeypot: null, sellable: false, reasons: [...reasons] };
}

/** Options are checked before any candidate. Returns null and adds reasons when they are unusable. */
function limitsOf(options: unknown, reasons: string[]): { perMinute: number; maxBps: number } | null {
  if (typeof options !== "object" || options === null) {
    reasons.push("the options are not an object");
    return null;
  }
  const fields = options as { requestsPerSecond?: unknown; maxTransferFeeBps?: unknown };
  const rate = fields.requestsPerSecond;
  const maxBps = fields.maxTransferFeeBps;
  let perMinute: number | null = null;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) {
    reasons.push("the request rate is not a finite nonnegative number");
  } else {
    const capacity = simulationCapacity(rate);
    // A huge finite rate can still overflow to an infinite budget.
    if (Number.isSafeInteger(capacity)) perMinute = capacity;
    else reasons.push("the request rate gives no whole simulation budget");
  }
  const validLimit = typeof maxBps === "number" && Number.isSafeInteger(maxBps) && maxBps >= 0 && maxBps <= MAX_BPS;
  if (!validLimit) reasons.push("the transfer fee limit is not a whole bps value in 0 to 10000");
  return perMinute !== null && validLimit ? { perMinute, maxBps: maxBps as number } : null;
}

function refused(reasons: string[]): HoneypotRiskMatrix {
  return {
    budget: null,
    tokens: [],
    counts: { high: 0, unknown: 0, unrated: 0, blocked: 0 },
    worst: { risk: "unknown", position: null },
    transferFee: { worstCaseBps: "unknown", worstObservedBps: null, worstObservedPosition: null, unknown: 0 },
    blocked: true,
    reasons,
  };
}

function rateToken(
  position: number,
  view: CandidateView,
  problems: readonly string[],
  inBudget: boolean,
  perMinute: number,
  maxBps: number,
): HoneypotRiskToken {
  let request: SimulationRequest | null = null;
  let detail: VerdictDetail;
  let simulation: HoneypotRiskSimulation;
  if (problems.length > 0) {
    simulation = "malformed";
    detail = unknownDetail(problems);
  } else if (!inBudget) {
    simulation = "over-budget";
    const budget = "over the simulation budget (" + perMinute + " a minute)";
    detail = unknownDetail(view.response === undefined ? [budget] : [budget, REPLY_UNUSED]);
  } else {
    request = buildSellSimulation(view.transaction as string);
    if (view.response === undefined) {
      detail = unknownDetail([NO_REPLY]);
    } else {
      try {
        detail = classifySimulation(view.response as SimulationResponse, view.context as SellSimulationContext | undefined);
      } catch {
        detail = unknownDetail([REPLY_UNREADABLE]);
      }
      // Without resolved programs, nothing ties a clean run to this sell. A revert stays high (N9).
      if (detail.verdict === "ran-proceeds-unchecked" && view.context == null) detail = unknownDetail([NO_PROGRAMS]);
    }
    simulation = detail.verdict;
  }
  const { fee, reason } = transferFeeOf(view.transferFee);
  const feeHigh = fee.state === "observed" && fee.worstBps > maxBps;
  const risk: HoneypotRiskLevel = detail.verdict === "reverts" || feeHigh ? "high"
    : detail.verdict === "ran-proceeds-unchecked" && fee.state === "observed" ? "unrated" : "unknown";
  const reasons = [...detail.reasons, reason];
  if (feeHigh) reasons.push("worst transfer fee " + fee.worstBps + " bps is above the " + maxBps + " bps limit");
  return {
    position,
    mint: view.mint,
    request,
    simulation,
    honeypot: detail.verdict === "reverts" ? detail.honeypot : null,
    factor: honeypotFactor(detail),
    transferFee: fee,
    risk,
    blocked: risk !== "unrated",
    reasons,
  };
}

/**
 * Rates each candidate on both checks and summarizes the batch.
 *
 * Requests go to the first `simulationCapacity(requestsPerSecond)` well-formed candidates in
 * input order, so the caller orders the batch by priority. A repeated mint makes every candidate
 * with it malformed: the batch cannot say which evidence belongs to the token. The result
 * depends only on the input, never throws and never changes the input.
 */
export function summarizeHoneypotRiskMatrix(
  candidates: readonly HoneypotRiskCandidate[],
  options: HoneypotRiskOptions,
): HoneypotRiskMatrix {
  try {
    const batch: unknown = candidates;
    const reasons: string[] = [];
    if (!Array.isArray(batch)) reasons.push("the batch is not a list of candidates");
    else if (batch.length === 0) reasons.push("the batch has no candidates");
    const limits = limitsOf(options, reasons);
    if (!Array.isArray(batch) || limits === null || reasons.length > 0) return refused(reasons);

    // Array.from reads a hole in a sparse list as undefined, so it becomes a row like any other.
    const views = Array.from(batch, candidate => viewCandidate(candidate));
    const mints = views.map(view => view.mint);
    let requested = 0;
    let wellFormed = 0;
    const tokens = views.map((view, position) => {
      const repeated = view.mint !== null && mints.indexOf(view.mint) !== mints.lastIndexOf(view.mint);
      const problems = repeated ? [DUPLICATE, ...view.problems] : view.problems;
      let inBudget = false;
      if (problems.length === 0) {
        wellFormed += 1;
        inBudget = requested < limits.perMinute;
        if (inBudget) requested += 1;
      }
      return rateToken(position, view, problems, inBudget, limits.perMinute, limits.maxBps);
    });

    const counts = { high: 0, unknown: 0, unrated: 0, blocked: 0 };
    let worst = tokens[0] as HoneypotRiskToken;
    let worstObservedBps: number | null = null;
    let worstObservedPosition: number | null = null;
    let unknownFees = 0;
    for (const token of tokens) {
      counts[token.risk] += 1;
      if (token.blocked) counts.blocked += 1;
      if (RISK_RANK[token.risk] > RISK_RANK[worst.risk]) worst = token;
      const fee = token.transferFee;
      if (fee.state === "unknown") {
        unknownFees += 1;
      } else if (worstObservedBps === null || fee.worstBps > worstObservedBps) {
        worstObservedBps = fee.worstBps;
        worstObservedPosition = token.position;
      }
    }
    const overBudget = wellFormed - requested;
    if (overBudget > 0) {
      reasons.push(overBudget + " of " + wellFormed + " candidates exceed the simulation budget (" + limits.perMinute + " a minute)");
    }
    return {
      budget: { perMinute: limits.perMinute, wellFormed, requested, overBudget, exhausted: overBudget > 0 },
      tokens,
      counts,
      worst: { risk: worst.risk, position: worst.position },
      transferFee: {
        worstCaseBps: unknownFees > 0 || worstObservedBps === null ? "unknown" : worstObservedBps,
        worstObservedBps,
        worstObservedPosition,
        unknown: unknownFees,
      },
      blocked: counts.blocked > 0,
      reasons,
    };
  } catch {
    return refused(["the batch or options could not be read"]);
  }
}
