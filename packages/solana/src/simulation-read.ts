/**
 * Dry-run record from a simulateTransaction reply (the rehearsal dry run).
 * Spec: docs/bark/backend/DEVNET-E2E-REHEARSAL.md, Phase D (3.3) and section 7.
 *
 * Without `--send`, a rehearsal step builds its message and simulates it.
 * The request sets sigVerify false, so nothing is signed.
 * See simulationReadConfig for the request.
 * This module maps the node's reply to a record. It sends nothing.
 * The caller owns the transport.
 * This module imports no transport and calls no RPC method.
 * SolanaRpc still refuses simulateTransaction (rpc.ts, READ_METHODS).
 *
 * Every fact in the record is simulated, not proof.
 * A sent transaction runs later, against another state.
 * The payer delta carries that label itself, so the label travels with it.
 *
 * Invoked programs follow the rule of checkInvokedPrograms (devnet-e2e-rehearsal.mjs).
 * Missing evidence is never "checked".
 * Absent, empty or truncated logs leave the invoked programs unknown.
 * That is a stop (S2, evidence).
 * So does a trace that is cut or badly nested.
 * So does a trace from another message, or one that contradicts the error.
 * A program outside the admitted list stops too (S2, boundary).
 * That holds for every program an invoke line names, even in a damaged trace.
 * Top-level precompiles log nothing, so `programs` cannot name them.
 * The message check before signing (checkMessage) covers every top-level program.
 *
 * The tests pin these records.
 * - Success: outcome and disposition `succeeded`, with no reason.
 * - Program error: outcome and disposition `failed`, with the error named.
 * - Truncated logs: `programs` is null and the disposition is `stop`.
 * - Unknown CPI program: listed in `unadmittedPrograms`, disposition `stop`.
 * - Missing context slot: `contextSlot` is null, disposition `unknown`.
 *
 * Runtime facts, read in Agave v4.5.0 source. Public devnet runs 4.5.0.
 * - rpc/src/rpc.rs, simulate_transaction: a failed run returns null accounts.
 * - That handler always sends `logs` and `unitsConsumed`.
 * - Simulation sets no log byte limit.
 * - So Agave itself never truncates these logs.
 * - runtime/src/bank.rs and svm/src/transaction_balances.rs record balances.
 * - Pre and post balances come from one bank.
 * - There is one balance per account key.
 * - Index 0 is the fee payer.
 * - A failed instruction rolls back all but the fee.
 * - A dropped transaction reports no fee and changes no balance.
 * - So the deltas sum to minus the fee.
 * - Without a fee they sum to zero.
 * - program-runtime/src/invoke_context.rs: an instruction that runs logs `invoke`.
 * - It then logs `success` or `failed`, well nested.
 * - Precompiles log neither line (process_precompile).
 * - Execution stops at the first failing instruction.
 * - Executed compute units never exceed the compute-unit limit.
 *
 * Devnet and localnet only. Same-model review is not an audit.
 */

import { decodeBase58, encodeBase58 } from "./base58.js";
import { summarizeComputeBudget, type TopLevelInstruction } from "./compute-budget.js";

/** The label every simulated fact carries: a simulation proves nothing about a send. */
export const SIMULATED_NOT_PROOF = "simulated, not proof";

/** The simulateTransaction config this reader expects (see simulationReadConfig). */
export interface SimulationReadConfig {
  readonly encoding: "base64";
  /** Nothing is signed: the message goes out with placeholder signatures. */
  readonly sigVerify: false;
  /** The message is simulated as built, with its own blockhash. */
  readonly replaceRecentBlockhash: false;
  readonly commitment: "confirmed";
  /** Independent CPI record from the SVM, cross-checked against program logs. */
  readonly innerInstructions: true;
  readonly accounts: { readonly encoding: "base64"; readonly addresses: readonly string[] };
}

export interface SimulationReadInput {
  /** The simulateTransaction result as received ({ context, value }). Never trusted. */
  reply: unknown;
  /** The fee payer: the simulated message's first account key. */
  payer: string;
  /** The message's top-level instructions in order, with program ids resolved. */
  instructions: readonly TopLevelInstruction[];
  /** Admitted programs (spec S2). Every invoked program, CPI included, must be one. */
  programs: readonly string[];
  /** The addresses the request listed under `accounts`, in the same order. */
  accounts: readonly string[];
}

export type DryRunOutcome = "succeeded" | "failed" | "unknown";

/**
 * - `succeeded` or `failed`: the outcome, with every check held.
 * - `unknown`: evidence is missing, unreadable or contradicts the message.
 * - `stop`: a rehearsal hard stop (spec section 5). See the reasons.
 */
export type DryRunDisposition = DryRunOutcome | "stop";

export interface DryRunReason {
  /** The hard stop this raises (spec section 5), or null when it raises none. */
  stop: { id: "S2"; stopClass: "boundary" | "evidence" } | null;
  /** Fixed text, plus a program id where one is named. Never text from the node. */
  text: string;
}

/** The node's error, reduced to names and numbers. */
export interface SimulationError {
  /** For example `BlockhashNotFound` or `InstructionError`. */
  name: string;
  /** The failing top-level instruction (from 0); null for a transaction error. */
  instruction: number | null;
  /** That instruction's program, taken from the message; else null. */
  program: string | null;
  /** The instruction error's name, for example `Custom`; else null. */
  detail: string | null;
  /** A custom program error's code (u32); else null. */
  customCode: number | null;
}

export interface ComputeUnitCheck {
  consumed: number | null;
  /** The message's compute-unit limit, as summarizeComputeBudget reads it. */
  limit: number | null;
  /** True (flagged) when more units were consumed than the limit allows. */
  aboveLimit: boolean | null;
}

export interface SimulatedPayerDelta {
  address: string;
  /** The fee payer's post minus pre balance in lamports, fee included. */
  deltaLamports: bigint | null;
  /** The network fee the simulation charged; never a Bark fee. */
  feeLamports: bigint | null;
  label: typeof SIMULATED_NOT_PROOF;
}

/** A requested account after the simulation. `exists: false` means none is there. */
export type SimulatedAccount =
  | { address: string; exists: true; lamports: bigint; owner: string; executable: boolean }
  | { address: string; exists: false };

export interface SimulationDryRun {
  evidence: typeof SIMULATED_NOT_PROOF;
  disposition: DryRunDisposition;
  /** The slot of the bank the node simulated against. */
  contextSlot: number | null;
  outcome: DryRunOutcome;
  error: SimulationError | null;
  /** Every program the logs show invoked, CPI included, in first-invoked order. */
  programs: string[] | null;
  /** Invoked programs outside the admitted list. Null while `programs` is null; the reasons still name them. */
  unadmittedPrograms: string[] | null;
  computeUnits: ComputeUnitCheck;
  payer: SimulatedPayerDelta;
  /** Post-simulation accounts, one per requested address; null unless it succeeded. */
  accounts: SimulatedAccount[] | null;
  /** Every reason the record is not clean, in check order. */
  reasons: DryRunReason[];
}

/** Precompiles (Agave v4.5.0 precompiles/src/lib.rs). They run without a log line. */
const PRECOMPILE_PROGRAM_IDS: readonly string[] = [
  "KeccakSecp256k11111111111111111111111111111",
  "Ed25519SigVerify111111111111111111111111111",
  "Secp256r1SigVerify1111111111111111111111111",
];
/** The line the runtime appends when logs pass their byte limit. */
const TRUNCATED = "Log truncated";
const INVOKE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[(\d+)\]$/;
const CLOSE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) (success|failed: [\s\S]*)$/;
const CONSUMED = /^Program[ \t]+([1-9A-HJ-NP-Za-km-z]{32,44})[ \t]+consumed[ \t]+(\d+)[ \t]+of[ \t]+(\d+)[ \t]+compute units$/;
/** A runtime line that claims to report consumption, even when its spacing or numbers are malformed. Program messages are excluded. */
const CONSUMED_LIKE = /^Program[ \t]+(?!(?:log|data|return):)\S+[ \t]+consumed\b/;
const RETURN_LINE = /^Program return: ([1-9A-HJ-NP-Za-km-z]{32,44})(?: |$)/;
const CUSTOM_FAILED = /^failed: custom program error: 0x([0-9a-fA-F]+)$/;
const RUNTIME_LOG = /^Program (?:log|data): /;
/**
 * Runtime records recognised independently of strict parsing (any Unicode spacing). A damaged candidate
 * (leading or trailing whitespace, doubled or non-breaking spaces, a truncation marker with stray spacing)
 * is an S2 evidence stop, never an ordinary program message.
 */
const RUNTIME_CANDIDATE = /^\s*Program\s+(?:[1-9A-HJ-NP-Za-km-z]{32,44}\s+(?:invoke\b|consumed\b|success\b|failed\b)|(?:log|data|return):)/u;
const TRUNCATED_CANDIDATE = /^\s*Log\s+truncated\s*$/u;
const PROGRAM_MESSAGE = /^Program (?:log|data|return): /;
function damagedRuntimeLine(line: string): boolean {
  if (line === TRUNCATED || INVOKE.test(line) || CLOSE.test(line) || CONSUMED.test(line) || PROGRAM_MESSAGE.test(line)) return false;
  return TRUNCATED_CANDIDATE.test(line) || RUNTIME_CANDIDATE.test(line);
}
/** Transaction errors that occur after all top-level instructions have executed. */
const POST_EXECUTION_ERRORS: readonly string[] = ["InsufficientFundsForRent", "UnbalancedTransaction"];
/** Account-loading errors that occur after fee collection (Agave fee-only transactions). */
const FEE_ONLY_LOADING_ERRORS: readonly string[] = [
  "ProgramAccountNotFound",
  "InvalidProgramForExecution",
  "InvalidWritableAccount",
  "InvalidRentPayingAccount",
  "MaxLoadedAccountsDataSizeExceeded",
  "ProgramExecutionTemporarilyRestricted",
];
const NAME = /^[A-Z][A-Za-z0-9]{0,63}$/;
const U32_MAX = 0xffff_ffff;

const LOGS_UNAVAILABLE = "program logs unavailable: invoked programs unknown";
const LOGS_EMPTY = "program logs empty: invoked programs unknown";
const LOGS_UNREADABLE = "program logs unreadable: invoked programs unknown";
const LOGS_TRUNCATED = "program logs truncated: invoked programs unknown";
const LOGS_NO_PROGRAM = "program logs name no program: invoked programs unknown";
const LOGS_INCOMPLETE = "program logs incomplete: invoked programs unknown";
const LOGS_OTHER_MESSAGE = "program logs do not match the message or its outcome: invoked programs unknown";
const INNER_UNAVAILABLE = "inner instructions unavailable: CPI completeness unknown";
const INNER_MISMATCH = "inner instructions do not match program logs: CPI completeness unknown";
const UNKNOWN_PROGRAM = "unknown program invoked: ";
const NO_SLOT = "the reply has no context slot";
const NO_VALUE = "the reply has no simulation value";
const NO_ERR = "the reply has no err field: success is never assumed";
const ERR_UNREADABLE = "the transaction error is unreadable";
const ERR_INSTRUCTION = "the error names an instruction the message lacks";
const REPLACED_BLOCKHASH = "the node replaced the message's blockhash";
const UNITS_UNREADABLE = "units consumed not reported or unreadable";
const LIMIT_UNKNOWN = "the message's compute-unit limit is unknown";
const UNITS_ABOVE_LIMIT = "units consumed exceed the message's compute-unit limit";
const ACCOUNTS_UNREADABLE = "post-simulation accounts not reported or unreadable";
const BALANCES_UNREADABLE = "lamport balances not reported or unreadable";
const FEE_UNREADABLE = "the reported fee is unreadable";
const NO_FEE = "a simulation that executed reports no fee";
const DROPPED_WITH_FEE = "a dropped simulation reports a fee";
const NOT_CONSERVED = "lamports not conserved: the deltas do not match the fee";
const FAILED_BEYOND_FEE = "a failed simulation shows balance changes beyond its fee";
const PAYER_MISMATCH = "the payer's account and post balance disagree";
const RENT_EVIDENCE_INCONSISTENT = "rent-error execution evidence is inconsistent";
const CONSUMPTION_INCONSISTENT = "reported compute consumption contradicts the program logs";
const METER_INCONSISTENT = "compute-meter readings in the program logs are impossible";
const CUSTOM_CODE_MISMATCH = "the logged custom program error contradicts the reported error";
const FEE_ONLY_EXECUTED = "a fee-only loading error carries execution evidence";
const BALANCES_CARDINALITY = "lamport balances do not match the message's accounts";
const ZERO_CONSUMPTION_SUCCESS = "a successful simulation reports no compute consumption";

type Dictionary = Record<string, true>;

interface Checked {
  reply: unknown;
  payer: string;
  instructions: TopLevelInstruction[];
  admitted: Dictionary;
  accounts: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** A canonical base58 address: 32 bytes that encode back to the same text. */
function isAddressText(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    const bytes = decodeBase58(value);
    return bytes.length === 32 && encodeBase58(bytes) === value;
  } catch {
    return false;
  }
}

/** Distinct canonical addresses, each read once and copied. */
function addressList(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) throw new TypeError(name + " must be a list of base58 addresses");
  const copy: string[] = [];
  for (const entry of value) {
    if (!isAddressText(entry)) throw new TypeError(name + " must be a list of base58 addresses");
    if (copy.includes(entry)) throw new RangeError(name + " lists an address twice");
    copy.push(entry);
  }
  return copy;
}

function instructionList(value: unknown): TopLevelInstruction[] {
  const shape = "instructions must list { programId: base58, data: bytes }";
  if (!Array.isArray(value)) throw new TypeError(shape);
  const copy: TopLevelInstruction[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) throw new TypeError(shape);
    const { programId, data } = entry;
    if (!isAddressText(programId) || !(data instanceof Uint8Array)) throw new TypeError(shape);
    copy.push({ programId, data: Uint8Array.from(data) });
  }
  return copy;
}

function checkedInput(input: SimulationReadInput): Checked {
  if (!isRecord(input)) throw new TypeError("readSimulationDryRun needs an input object");
  const { reply, payer, instructions, programs, accounts } = input;
  if (!isAddressText(payer)) throw new TypeError("payer must be a base58 address");
  const admitted: Dictionary = Object.create(null);
  const allowlist = addressList(programs, "programs");
  if (allowlist.length === 0) throw new TypeError("programs must not be empty");
  for (const program of allowlist) admitted[program] = true;
  // One structured copy, so the reply is read as plain data.
  let copy: unknown;
  try {
    copy = structuredClone(reply);
  } catch {
    copy = undefined;
  }
  return { reply: copy, payer, instructions: instructionList(instructions), admitted, accounts: addressList(accounts, "accounts") };
}

/**
 * Builds the config for a dry-run simulateTransaction call.
 * The caller sends it, with the message as base64.
 * `accounts` are the addresses whose post-simulation state the record maps.
 * A confirmed bank knows blockhashes read at confirmed or finalized.
 * A processed one can still be rolled back.
 */
export function simulationReadConfig(accounts: readonly string[]): SimulationReadConfig {
  const addresses = Object.freeze(addressList(accounts, "accounts"));
  return Object.freeze({
    encoding: "base64",
    sigVerify: false,
    replaceRecentBlockhash: false,
    commitment: "confirmed",
    innerInstructions: true,
    accounts: Object.freeze({ encoding: "base64", addresses }),
  } as const);
}

function evidenceStop(text: string): DryRunReason {
  return { stop: { id: "S2", stopClass: "evidence" }, text };
}

function unknown(text: string): DryRunReason {
  return { stop: null, text };
}

function soleEntry(value: unknown): [string, unknown] | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  return keys.length === 1 ? [keys[0]!, value[keys[0]!]] : null;
}

function rentErrorAccountAt(err: unknown): number | null {
  const entry = soleEntry(err);
  if (entry === null || entry[0] !== "InsufficientFundsForRent" || !isRecord(entry[1])) return null;
  const { account_index } = entry[1];
  return isSafeCount(account_index) && account_index <= 255 ? account_index : null;
}

/** The node's error as names and numbers, or the reason it cannot be read. */
function errorOf(err: unknown, instructions: readonly TopLevelInstruction[]): SimulationError | string {
  const plain = (name: string): SimulationError => ({ name, instruction: null, program: null, detail: null, customCode: null });
  // InstructionError always carries its index and cause, so the bare name is unreadable.
  if (typeof err === "string") return NAME.test(err) && err !== "InstructionError" ? plain(err) : ERR_UNREADABLE;
  const entry = soleEntry(err);
  if (entry === null || !NAME.test(entry[0])) return ERR_UNREADABLE;
  const [name, payload] = entry;
  if (name !== "InstructionError") return plain(name);
  if (!Array.isArray(payload) || payload.length !== 2 || !isSafeCount(payload[0])) return ERR_UNREADABLE;
  const [instruction, cause] = payload as [number, unknown];
  if (instruction >= instructions.length) return ERR_INSTRUCTION;
  let detail: string;
  let customCode: number | null = null;
  if (typeof cause === "string") {
    if (!NAME.test(cause) || cause === "Custom") return ERR_UNREADABLE;
    detail = cause;
  } else {
    const inner = soleEntry(cause);
    if (inner === null || !NAME.test(inner[0])) return ERR_UNREADABLE;
    detail = inner[0];
    if (detail === "Custom") {
      if (!isSafeCount(inner[1]) || inner[1] > U32_MAX) return ERR_UNREADABLE;
      customCode = inner[1];
    }
  }
  return { name, instruction, program: instructions[instruction]!.programId, detail, customCode };
}

interface TraceCpi {
  program: string;
  depth: number;
}

interface Trace {
  /** Distinct programs in first-invoked order, CPI included. */
  invoked: string[];
  /** Depth-1 programs in order: one per top-level instruction that logged. */
  top: string[];
  /** For each depth-1 program, whether it closed with `failed`. */
  topFailed: boolean[];
  /** For each depth-1 program, its nested CPIs (depth >= 2) in invocation order. */
  topCpis: TraceCpi[][];
  /** Sum of compute units reported by depth-1 (top-level) consumed lines, avoiding CPI double-counting. */
  topConsumed: number;
  /** Largest compute units reported by any nested (depth >= 2) consumed line. */
  maxNestedConsumed: number;
  /** A nested consumed line reported more units than its enclosing top-level instruction. */
  nestedExceedsEnclosing: boolean;
  /** Lower bound on consumption: per top-level instruction, its logged units or, when absent, its direct CPIs' units. */
  lowerBoundConsumed: number;
  /** Compute-meter readings that cannot occur: a child or sibling starting above what its caller or predecessor had. */
  meterInconsistent: boolean;
  meters: { available: number; consumed: number | null }[];
  /** Custom error code logged by each depth-1 instruction that failed with one, else null. */
  topCustom: (number | null)[];
}

/** The invoked programs of a complete trace, or a stop reason. */
function traceOf(logs: unknown): Trace | DryRunReason {
  if (!Array.isArray(logs)) return evidenceStop(LOGS_UNAVAILABLE);
  if (logs.length === 0) return evidenceStop(LOGS_EMPTY);
  if (logs.some((line) => typeof line !== "string")) return evidenceStop(LOGS_UNREADABLE);
  if (logs.includes(TRUNCATED)) return evidenceStop(LOGS_TRUNCATED);
  if ((logs as string[]).some((line) => TRUNCATED_CANDIDATE.test(line))) return evidenceStop(LOGS_TRUNCATED);
  if ((logs as string[]).some(damagedRuntimeLine)) return evidenceStop(LOGS_UNREADABLE);
  const stack: string[] = [];
  const childFailed: boolean[] = [];
  const invoked: string[] = [];
  const top: string[] = [];
  const topFailed: boolean[] = [];
  const topCpis: TraceCpi[][] = [];
  let orphanRuntime = false;
  let topConsumed = 0;
  let maxNestedConsumed = 0;
  let nestedExceedsEnclosing = false;
  let lowerBoundConsumed = 0;
  let meterInconsistent = false;

  /** Every frame's (available, consumed), for the transaction-level meter bound. */
  const meters: { available: number; consumed: number | null }[] = [];
  let prevTopAvailable: number | null = null;
  let prevTopConsumed: number | null = null;
  const topCustom: (number | null)[] = [];
  interface Frame {
    program: string;
    /** Units on this frame's own consumed line, or null when it logged none. */
    consumed: number | null;
    /** Units available when this frame started, from its own consumed line. */
    available: number | null;
    /** Sum of the lower bounds of this frame's direct child frames. */
    childSum: number;
    /** The previous direct child's meter, to bound the next sibling. */
    prevChildAvailable: number | null;
    prevChildConsumed: number | null;
    /** Available units each direct child started with. */
    childAvailables: number[];
    meterBad: boolean;
  }
  const frames: Frame[] = [];
  for (const line of logs as string[]) {
    const opened = INVOKE.exec(line);
    if (opened !== null) {
      const program = opened[1]!;
      if (!isAddressText(program)) return evidenceStop(LOGS_UNREADABLE);
      // No nested CPI may open after a sibling CPI failed, and depth cannot skip.
      if ((childFailed.length > 0 && childFailed[childFailed.length - 1]) || opened[2] !== String(stack.length + 1)) {
        return evidenceStop(LOGS_INCOMPLETE);
      }
      stack.push(program);
      frames.push({ program, consumed: null, available: null, childSum: 0, prevChildAvailable: null, prevChildConsumed: null, childAvailables: [], meterBad: false });
      childFailed.push(false);
      if (stack.length === 1) {
        top.push(program);
        topCpis.push([]);
      } else {
        topCpis[topCpis.length - 1]!.push({ program, depth: stack.length });
      }
      if (!invoked.includes(program)) invoked.push(program);
      continue;
    }
    const closed = CLOSE.exec(line);
    if (closed !== null) {
      if (stack.pop() !== closed[1]) return evidenceStop(LOGS_INCOMPLETE);
      const frame = frames.pop()!;
      // CPIs share the caller's compute budget: direct children together cannot exceed their caller.
      const lower = frame.consumed ?? frame.childSum;
      if (frame.consumed !== null && frame.childSum > frame.consumed) nestedExceedsEnclosing = true;
      const parent = frames[frames.length - 1];
      if (frame.available !== null) meters.push({ available: frame.available, consumed: frame.consumed });
      if (frame.meterBad) meterInconsistent = true;
      if (parent !== undefined) {
        // CPIs share the budget: a child cannot start with more units than its caller had,
        // and a later sibling cannot start with more than the previous sibling had left.
        if (frame.available !== null) {
          if (parent.available !== null && frame.available > parent.available) meterInconsistent = true;
          if (parent.prevChildAvailable !== null) {
            if (frame.available > parent.prevChildAvailable) meterInconsistent = true;
            if (parent.prevChildConsumed !== null && frame.available > parent.prevChildAvailable - parent.prevChildConsumed) {
              meterInconsistent = true;
            }
          }
          parent.prevChildAvailable = frame.available;
          parent.prevChildConsumed = frame.consumed;
          parent.childAvailables.push(frame.available);
        }
        parent.childSum += lower;
        if (!Number.isSafeInteger(parent.childSum)) return evidenceStop(LOGS_UNREADABLE);
      } else {
        if (frame.available !== null) {
          if (prevTopAvailable !== null) {
            if (frame.available > prevTopAvailable) meterInconsistent = true;
            if (prevTopConsumed !== null && frame.available > prevTopAvailable - prevTopConsumed) meterInconsistent = true;
          }
          prevTopAvailable = frame.available;
          prevTopConsumed = frame.consumed;
        }
        lowerBoundConsumed += lower;
        if (!Number.isSafeInteger(lowerBoundConsumed)) return evidenceStop(LOGS_UNREADABLE);
      }
      const hadFailedChild = childFailed.pop()!;
      const isFail = closed[2] !== "success";
      // A child CPI failure aborts the transaction; enclosing frames cannot close with success.
      if (hadFailedChild && !isFail) return evidenceStop(LOGS_INCOMPLETE);
      if (isFail && childFailed.length > 0) childFailed[childFailed.length - 1] = true;
      if (stack.length === 0) {
        topFailed.push(isFail);
        const custom = isFail ? CUSTOM_FAILED.exec(closed[2]!) : null;
        const code = custom === null ? null : Number.parseInt(custom[1]!, 16);
        topCustom.push(code !== null && Number.isSafeInteger(code) && code <= 0xffff_ffff ? code : null);
      }
      continue;
    }
    const consumedLine = CONSUMED.exec(line);
    if (consumedLine === null && CONSUMED_LIKE.test(line)) return evidenceStop(LOGS_UNREADABLE);
    if (consumedLine !== null) {
      const program = consumedLine[1]!;
      if (!isAddressText(program)) return evidenceStop(LOGS_UNREADABLE);
      if (stack.length === 0 || stack[stack.length - 1] !== program) return evidenceStop(LOGS_INCOMPLETE);
      const units = Number(consumedLine[2]);
      const available = Number(consumedLine[3]);
      // Unreadable or overflowing consumption evidence is never silently discarded.
      if (!Number.isSafeInteger(units) || !Number.isSafeInteger(available) || units > available) {
        return evidenceStop(LOGS_UNREADABLE);
      }
      const owner = frames[frames.length - 1]!;
      // A second consumption record for the same invocation is contradictory evidence.
      if (owner.consumed !== null) return evidenceStop(LOGS_UNREADABLE);
      owner.consumed = units;
      owner.available = available;
      // The caller's own meter is logged after its children: no child can have started with more than the caller had.
      if (owner.childAvailables.some((child) => child > available)) meterInconsistent = true;
      if (stack.length === 1) {
        topConsumed += units;
        if (!Number.isSafeInteger(topConsumed)) return evidenceStop(LOGS_UNREADABLE);
      } else if (units > maxNestedConsumed) maxNestedConsumed = units;
      continue;
    }
    const returnLine = RETURN_LINE.exec(line);
    if (returnLine !== null) {
      const program = returnLine[1]!;
      if (!isAddressText(program)) return evidenceStop(LOGS_UNREADABLE);
      if (stack.length === 0 || stack[stack.length - 1] !== program) return evidenceStop(LOGS_INCOMPLETE);
      continue;
    }
    if (RUNTIME_LOG.test(line) && stack.length === 0) {
      orphanRuntime = true;
    }
  }
  if (top.length === 0) return evidenceStop(LOGS_NO_PROGRAM);
  if (orphanRuntime || stack.length !== 0) return evidenceStop(LOGS_INCOMPLETE);
  return { invoked, top, topFailed, topCpis, topConsumed, maxNestedConsumed, nestedExceedsEnclosing, lowerBoundConsumed, meterInconsistent, meters, topCustom };
}

/** Distinct programs named by readable invoke/consumed/return lines, whether or not the trace is complete. */
function namedPrograms(logs: unknown): string[] {
  const named: string[] = [];
  if (!Array.isArray(logs)) return named;
  for (const line of logs) {
    if (typeof line !== "string") continue;
    const program = INVOKE.exec(line)?.[1] ?? CONSUMED.exec(line)?.[1] ?? RETURN_LINE.exec(line)?.[1]
      ?? (PROGRAM_MESSAGE.test(line) ? undefined : /^\s*Program\s+([1-9A-HJ-NP-Za-km-z]{32,44})\s+(?:invoke\b|consumed\b|success\b|failed\b)/u.exec(line)?.[1]);
    if (program !== undefined && isAddressText(program) && !named.includes(program)) named.push(program);
  }
  return named;
}

/** Distinct program addresses named directly in innerInstructions, regardless of trace completeness. */
function innerNamedPrograms(raw: unknown): string[] {
  const named: string[] = [];
  if (!Array.isArray(raw)) return named;
  for (const group of raw) {
    if (!isRecord(group) || !Array.isArray(group.instructions)) continue;
    for (const ix of group.instructions) {
      if (!isRecord(ix)) continue;
      if (typeof ix.programId === "string" && isAddressText(ix.programId) && !named.includes(ix.programId)) {
        named.push(ix.programId);
      }
    }
  }
  return named;
}

/** Cross-checks value.innerInstructions against the parsed log trace to prevent paired CPI deletion. */
function innerInstructionsMatch(raw: unknown, trace: Trace, instructions: readonly TopLevelInstruction[]): DryRunReason | null {
  if (!Array.isArray(raw)) return evidenceStop(INNER_UNAVAILABLE);
  const loggedIndices: number[] = [];
  for (let i = 0; i < instructions.length; i += 1) {
    if (!PRECOMPILE_PROGRAM_IDS.includes(instructions[i]!.programId)) loggedIndices.push(i);
  }
  const expectedGroups: Array<{ index: number; cpis: TraceCpi[] }> = [];
  for (let k = 0; k < trace.topCpis.length; k += 1) {
    const cpis = trace.topCpis[k]!;
    if (cpis.length > 0) expectedGroups.push({ index: loggedIndices[k]!, cpis });
  }
  let prevIndex = -1;
  for (let gi = 0; gi < raw.length; gi += 1) {
    const group: unknown = raw[gi];
    if (!isRecord(group) || !isSafeCount(group.index) || !Array.isArray(group.instructions)) {
      return evidenceStop(INNER_UNAVAILABLE);
    }
    if (group.index <= prevIndex || group.index >= instructions.length || group.instructions.length === 0) {
      return evidenceStop(INNER_MISMATCH);
    }
    prevIndex = group.index;
    const expected = expectedGroups[gi];
    if (expected === undefined || group.index !== expected.index || group.instructions.length !== expected.cpis.length) {
      return evidenceStop(INNER_MISMATCH);
    }
    for (let j = 0; j < group.instructions.length; j += 1) {
      const ix: unknown = group.instructions[j];
      const cpi = expected.cpis[j]!;
      if (!isRecord(ix)) return evidenceStop(INNER_UNAVAILABLE);
      if (!isSafeCount(ix.stackHeight) || ix.stackHeight !== cpi.depth) return evidenceStop(INNER_MISMATCH);
      // Require an independently resolved canonical programId (default jsonParsed format);
      // unresolved compiled programIdIndex-only entries cannot establish CPI identity independently.
      if (typeof ix.programId !== "string" || !isAddressText(ix.programId)) return evidenceStop(INNER_UNAVAILABLE);
      if (ix.programId !== cpi.program) return evidenceStop(INNER_MISMATCH);
    }
  }
  if (raw.length !== expectedGroups.length) return evidenceStop(INNER_MISMATCH);
  return null;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, at) => value === b[at]);
}

/**
 * Whether the depth-1 programs are this message's, given the outcome.
 * Instructions run in order and stop at the first failure; precompiles never log.
 * A cut at an instruction boundary leaves a well-nested trace, so this check is what catches it.
 * Only the failing instruction may close with `failed`.
 * An instruction that fails before its invoke line also stops here. That is rare, and safe.
 * An unknown outcome needs a trace complete for some outcome.
 * Either every instruction that logs is there, and none failed.
 * Or the last one there failed, and no other.
 * So a precompile failing midway stops, as a cut would.
 */
function topMatches(trace: Trace, instructions: readonly TopLevelInstruction[],
  outcome: DryRunOutcome, error: SimulationError | null): boolean {
  const logged = (count: number): string[] => instructions.slice(0, count)
    .filter((instruction) => !PRECOMPILE_PROGRAM_IDS.includes(instruction.programId))
    .map((instruction) => instruction.programId);
  if (outcome === "unknown") {
    const all = logged(instructions.length);
    const failedAt = trace.topFailed.indexOf(true);
    if (failedAt === -1) return sameList(trace.top, all);
    return failedAt === trace.top.length - 1 && sameList(trace.top, all.slice(0, trace.top.length));
  }
  // The failing instruction is the last that ran. Only post-execution transaction errors may carry execution logs.
  if (error !== null && error.instruction === null && !POST_EXECUTION_ERRORS.includes(error.name)) return false;
  const failing = error === null ? null : error.instruction;
  if (!sameList(trace.top, logged(failing === null ? instructions.length : failing + 1))) return false;
  const lastFails = failing !== null && !PRECOMPILE_PROGRAM_IDS.includes(instructions[failing]!.programId);
  return trace.topFailed.every((failed, at) => failed === (lastFails && at === trace.topFailed.length - 1));
}

/** Lamport amounts as bigint, or null: a JSON number beyond 2^53 - 1 has lost precision. */
function lamportList(value: unknown): bigint[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const amounts: bigint[] = [];
  for (const entry of value) {
    if (!isSafeCount(entry)) return null;
    amounts.push(BigInt(entry));
  }
  return amounts;
}

function accountsOf(raw: unknown, requested: readonly string[]): SimulatedAccount[] | null {
  if (!Array.isArray(raw) || raw.length !== requested.length) return null;
  const mapped: SimulatedAccount[] = [];
  for (let at = 0; at < requested.length; at += 1) {
    const entry: unknown = raw[at];
    const address = requested[at]!;
    if (entry === null) {
      mapped.push({ address, exists: false });
      continue;
    }
    if (!isRecord(entry)) return null;
    const { lamports, owner, executable } = entry;
    if (!isSafeCount(lamports) || !isAddressText(owner) || typeof executable !== "boolean") return null;
    mapped.push({ address, exists: true, lamports: BigInt(lamports), owner, executable });
  }
  return mapped;
}

/** A failing top-level instruction that logged a custom error code must report that same Custom code. */
function customCodeContradicts(trace: Trace, error: SimulationError | null): boolean {
  if (error === null || error.instruction === null) return false;
  const at = trace.topFailed.length - 1;
  if (at < 0 || trace.topFailed[at] !== true) return false;
  const logged = trace.topCustom[at];
  if (logged === null || logged === undefined) return false;
  return error.detail !== "Custom" || error.customCode !== logged;
}

/** The payer's post-simulation lamports from its own requested entry, independent of other entries; null when not readable. */
function payerLamportsOf(raw: unknown, requested: readonly string[], payer: string): bigint | null {
  if (!Array.isArray(raw) || raw.length !== requested.length) return null;
  const at = requested.indexOf(payer);
  if (at === -1) return null;
  const entry: unknown = raw[at];
  if (entry === null) return 0n;
  if (!isRecord(entry) || !isSafeCount(entry.lamports)) return null;
  return BigInt(entry.lamports);
}

function dispositionOf(outcome: DryRunOutcome, reasons: readonly DryRunReason[]): DryRunDisposition {
  if (reasons.some((reason) => reason.stop !== null)) return "stop";
  return reasons.length > 0 ? "unknown" : outcome;
}

/**
 * Maps one simulateTransaction reply to a dry-run record.
 * Throws only on malformed caller input; a malformed reply becomes reasons.
 */
export function readSimulationDryRun(input: SimulationReadInput): SimulationDryRun {
  const { reply, payer, instructions, admitted, accounts: requested } = checkedInput(input);
  const reasons: DryRunReason[] = [];

  const context = isRecord(reply) ? reply.context : undefined;
  const contextSlot = isRecord(context) && isSafeCount(context.slot) ? context.slot : null;
  if (contextSlot === null) reasons.push(unknown(NO_SLOT));

  const budget = summarizeComputeBudget(instructions);
  const limit = budget.status === "ok" ? budget.computeUnitLimit.units : null;

  const record = (fields: Partial<SimulationDryRun>): SimulationDryRun => {
    const outcome = fields.outcome ?? "unknown";
    return {
      evidence: SIMULATED_NOT_PROOF,
      disposition: dispositionOf(outcome, reasons),
      contextSlot,
      outcome,
      error: fields.error ?? null,
      programs: fields.programs ?? null,
      unadmittedPrograms: fields.unadmittedPrograms ?? null,
      computeUnits: fields.computeUnits ?? { consumed: null, limit, aboveLimit: null },
      payer: fields.payer ?? { address: payer, deltaLamports: null, feeLamports: null, label: SIMULATED_NOT_PROOF },
      accounts: fields.accounts ?? null,
      reasons,
    };
  };

  const value = isRecord(reply) ? reply.value : undefined;
  if (!isRecord(value)) {
    reasons.push(unknown(NO_VALUE), evidenceStop(LOGS_UNAVAILABLE));
    const topOutside: string[] = [];
    for (const instruction of instructions) {
      if (admitted[instruction.programId] !== true && !topOutside.includes(instruction.programId)) {
        topOutside.push(instruction.programId);
        reasons.push({ stop: { id: "S2", stopClass: "boundary" }, text: UNKNOWN_PROGRAM + instruction.programId });
      }
    }
    if (limit === null) reasons.push(unknown(LIMIT_UNKNOWN));
    return record({});
  }

  // Outcome: err null is success; a readable error is failure; anything else is unknown.
  let outcome: DryRunOutcome = "unknown";
  let error: SimulationError | null = null;
  if (!Object.hasOwn(value, "err") || value.err === undefined) {
    reasons.push(unknown(NO_ERR));
  } else if (value.err === null) {
    outcome = "succeeded";
  } else {
    const read = errorOf(value.err, instructions);
    if (typeof read === "string") reasons.push(unknown(read));
    else {
      outcome = "failed";
      error = read;
    }
  }
  if (value.replacementBlockhash !== undefined && value.replacementBlockhash !== null) {
    reasons.push(unknown(REPLACED_BLOCKHASH));
  }

  // Invoked programs (S2).
  let programs: string[] | null = null;
  const trace = traceOf(value.logs);
  if (!("invoked" in trace)) reasons.push(trace);
  else if (budget.status === "refused" || !topMatches(trace, instructions, outcome, error)) reasons.push(evidenceStop(LOGS_OTHER_MESSAGE));
  else if (customCodeContradicts(trace, error)) reasons.push(evidenceStop(CUSTOM_CODE_MISMATCH));
  else {
    const innerReason = innerInstructionsMatch(value.innerInstructions, trace, instructions);
    if (innerReason !== null) reasons.push(innerReason);
    else programs = trace.invoked;
  }
  // Check every supplied top-level program ID and every program named in logs or innerInstructions, regardless of trace completeness.
  const seenPrograms: string[] = [];
  for (const instruction of instructions) {
    if (!seenPrograms.includes(instruction.programId)) seenPrograms.push(instruction.programId);
  }
  for (const program of namedPrograms(value.logs)) {
    if (!seenPrograms.includes(program)) seenPrograms.push(program);
  }
  for (const program of innerNamedPrograms(value.innerInstructions)) {
    if (!seenPrograms.includes(program)) seenPrograms.push(program);
  }
  const outside = seenPrograms.filter((program) => admitted[program] !== true);
  const unadmittedPrograms = programs === null ? null : outside;
  for (const program of outside) {
    reasons.push({ stop: { id: "S2", stopClass: "boundary" }, text: UNKNOWN_PROGRAM + program });
  }

  // Compute units against the message's limit: above it is flagged.
  const consumed = isSafeCount(value.unitsConsumed) ? value.unitsConsumed : null;
  if (consumed === null) reasons.push(unknown(UNITS_UNREADABLE));
  if (limit === null) reasons.push(unknown(LIMIT_UNKNOWN));
  const aboveLimit = consumed !== null && limit !== null ? consumed > limit : null;
  if (aboveLimit === true) reasons.push(unknown(UNITS_ABOVE_LIMIT));

  // Post-simulation accounts. A failed run reports none.
  let accounts: SimulatedAccount[] | null = null;
  if (outcome === "succeeded") {
    accounts = requested.length === 0 ? [] : accountsOf(value.accounts, requested);
    if (accounts === null) reasons.push(unknown(ACCOUNTS_UNREADABLE));
  }

  // Payer delta: balance index 0, from the simulated bank, cross-checked.
  const pre = lamportList(value.preBalances);
  const post = lamportList(value.postBalances);
  const rawFee = value.fee;
  const feeReported = rawFee !== null && rawFee !== undefined;
  const feeLamports = isSafeCount(rawFee) ? BigInt(rawFee) : null;
  // An executed run (including post-execution transaction errors) pays a fee.
  // Fee-only account-loading failures may pay a fee without executing instructions.
  // Dropped transactions (e.g. BlockhashNotFound, pre-execution compute-budget refusal) pay none.
  const rentAt = error !== null && error.name === "InsufficientFundsForRent" ? rentErrorAccountAt(value.err) : null;
  const preExecRent = error !== null && error.name === "InsufficientFundsForRent"
    && rentAt === 0
    && Array.isArray(value.logs) && value.logs.length === 0
    && consumed === 0
    && value.innerInstructions === null;
  const postExecutionError = error !== null && POST_EXECUTION_ERRORS.includes(error.name) && !preExecRent;
  const loggedMinUnits = "invoked" in trace ? Math.max(trace.topConsumed, trace.lowerBoundConsumed) : 0;
  const rentEvidenceInconsistent = error !== null && error.name === "InsufficientFundsForRent" && !preExecRent
    && (consumed === null || consumed === 0 || consumed < loggedMinUnits || rentAt === null || (pre !== null && rentAt >= pre.length));
  const ambiguousRent = error !== null && error.name === "InsufficientFundsForRent" && !preExecRent
    && (programs === null || rentEvidenceInconsistent);
  if (rentEvidenceInconsistent && programs !== null) reasons.push(unknown(RENT_EVIDENCE_INCONSISTENT));
  // A known compute-budget refusal happens before execution and fee collection, whatever the reply claims.
  const budgetRefused = budget.status === "refused";
  const established = !budgetRefused && (outcome === "succeeded"
    || (error !== null && (error.instruction !== null || postExecutionError)));
  // An unknown outcome (missing, malformed or out-of-range err) never bypasses the execution-evidence checks.
  const executed = established || (outcome === "unknown" && !budgetRefused);
  const feeOnlyLoading = outcome === "failed" && !executed && error !== null
    && error.instruction === null && FEE_ONLY_LOADING_ERRORS.includes(error.name)
    && budget.status !== "refused";
  const feeOnlyContradicted = feeOnlyLoading && (
    (Array.isArray(value.logs) && value.logs.length > 0)
    || (Array.isArray(value.innerInstructions) && value.innerInstructions.length > 0)
    || (consumed !== null && consumed !== 0));
  if (feeOnlyContradicted) reasons.push(unknown(FEE_ONLY_EXECUTED));
  const dropped = outcome === "failed" && !executed && !feeOnlyLoading;
  // Executed outcomes: reported consumption cannot be below the summed top-level logged consumption,
  // and no nested CPI can report more units than the whole transaction consumed.
  // Meter bound: a frame that started with A of the limit L available had L - A units used before it,
  // so the transaction consumed at least L - A + (its own units).
  const meterBelow = "invoked" in trace && limit !== null && consumed !== null
    && trace.meters.some((m) => m.available <= limit && consumed < limit - m.available + (m.consumed ?? 0));
  const meterAbove = "invoked" in trace && limit !== null && trace.meters.some((m) => m.available > limit);
  const meterInconsistent = executed && "invoked" in trace && (trace.meterInconsistent || meterBelow || meterAbove);
  const zeroConsumptionSuccess = outcome === "succeeded" && consumed === 0;
  if (zeroConsumptionSuccess) reasons.push(unknown(ZERO_CONSUMPTION_SUCCESS));
  if (meterInconsistent) reasons.push(unknown(METER_INCONSISTENT));
  const consumptionInconsistent = executed && "invoked" in trace
    && ((consumed !== null && consumed < Math.max(trace.topConsumed, trace.lowerBoundConsumed))
      || trace.nestedExceedsEnclosing
      || (consumed !== null && trace.maxNestedConsumed > consumed));
  if (consumptionInconsistent) {
    reasons.push(unknown(CONSUMPTION_INCONSISTENT));
  }
  // Any executed trace that failed validation, including a message or inner-instruction mismatch, cannot support a debit.
  const traceUnusable = executed && programs === null;
  let deltaLamports: bigint | null = null;
  const knownKeys = [payer, ...instructions.map((instruction) => instruction.programId)].filter((key, at, all) => all.indexOf(key) === at);
  const cardinalityBad = pre !== null && post !== null && pre.length === post.length
    && (pre.length > 256 || pre.length < knownKeys.length);
  if (cardinalityBad) reasons.push(unknown(BALANCES_CARDINALITY));
  const balancesOk = pre !== null && post !== null && pre.length === post.length && !cardinalityBad;
  if (!balancesOk) reasons.push(unknown(BALANCES_UNREADABLE));
  if (feeReported && feeLamports === null) reasons.push(unknown(FEE_UNREADABLE));
  else if (executed && feeLamports === null) reasons.push(unknown(NO_FEE));
  else if (dropped && feeReported) reasons.push(unknown(DROPPED_WITH_FEE));
  else if (balancesOk) {
    let sum = 0n;
    for (let at = 0; at < pre.length; at += 1) sum += post[at]! - pre[at]!;
    const expectedFee = feeLamports ?? 0n;
    if (sum !== -expectedFee) reasons.push(unknown(NOT_CONSERVED));
    else if (outcome === "failed" && pre.some((before, at) => post[at] !== (at === 0 ? before - expectedFee : before))) {
      reasons.push(unknown(FAILED_BEYOND_FEE));
    } else if (!ambiguousRent && !consumptionInconsistent && !traceUnusable && !budgetRefused
      && !meterInconsistent && !zeroConsumptionSuccess && !feeOnlyContradicted && outcome !== "unknown" && aboveLimit !== true) {
      deltaLamports = post[0]! - pre[0]!;
    }
  }
  if (outcome === "succeeded" && post !== null) {
    const seen = payerLamportsOf(value.accounts, requested, payer);
    if (seen !== null && seen !== post[0]) {
      reasons.push(unknown(PAYER_MISMATCH));
      deltaLamports = null;
    }
  }

  return record({
    outcome,
    error,
    programs,
    unadmittedPrograms,
    computeUnits: { consumed, limit, aboveLimit },
    payer: { address: payer, deltaLamports, feeLamports, label: SIMULATED_NOT_PROOF },
    accounts,
  });
}
