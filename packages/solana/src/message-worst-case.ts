import { decodeBase58, encodeBase58 } from "./base58.js";
import { ByteReader } from "./bytes.js";
import { COMPUTE_BUDGET_PROGRAM_ID, summarizeComputeBudget, type ComputeBudgetRefusal } from "./compute-budget.js";
import { ASSOCIATED_TOKEN_PROGRAM, SPL_TOKEN_PROGRAM, SYSTEM_PROGRAM } from "./public-key.js";

/**
 * The most lamports a message can take from its fee payer.
 *
 * The input is the exact message that would be signed, legacy or v0.
 * The result is an upper bound read from those bytes, plus caller-observed rates.
 * Nothing here signs, sends or reads the network.
 * Every fee reported is a network fee. Bark adds nothing to it.
 *
 * | Category    | Where the lamports come from                                        |
 * | ----------- | ------------------------------------------------------------------- |
 * | networkFee  | signatures times the caller's observed lamports per signature       |
 * | priorityFee | `summarizeComputeBudget` over the top-level instructions            |
 * | amount      | System Transfer from the payer (lamports in the instruction data)   |
 * | rent        | System CreateAccount or CreateAccountWithSeed funded by the payer   |
 * | rent        | Associated Token Account Create or CreateIdempotent the payer funds |
 * | declared    | a caller's bound for an instruction this module cannot read        |
 *
 * Why the bound holds, under Agave v3.0.0:
 * - Only an account's owner program can lower its lamports.
 * - The fee payer must be a system account.
 * - So only the System program can debit it.
 * - A program reaches only the accounts its top-level instruction lists.
 * - A cross-program invocation can pass on nothing else.
 * - So an instruction that omits the payer cannot debit it.
 * - For the programs read here, the data gives the debit.
 * - Any other instruction that lists the payer may debit it.
 * - Its amount cannot be read, so the result is unknown, never 0.
 *
 * The programs read here, and why each is safe to read.
 * - System and Compute Budget are runtime builtins.
 * - The three signature-verify precompiles move no lamports.
 * - SPL Token calls no other program.
 *   So it cannot debit a system account.
 *   Checked in solana-program/token at commit a33cf713, classic and p-token.
 *   On devnet its upgrade authority is none (read 18 Dec 2026).
 * - Associated Token Account debits only its funding account (first account).
 *   It takes at most the new account's rent-exempt minimum.
 *   Checked in solana-program/associated-token-account at efac70a2.
 *   On devnet it is owned by BPF loader 2, so it cannot be upgraded.
 *
 * The fee counts the header's required signatures.
 * Each signature-verify precompile instruction adds its first data byte.
 * Agave charges the same.
 * secp256r1 signatures count even while that feature is off.
 * That can only raise the bound.
 *
 * Credits are never subtracted. A CloseAccount refund lowers the real debit, not the bound.
 */

const SYSTEM_PROGRAM_ID = SYSTEM_PROGRAM.toBase58();
const ASSOCIATED_TOKEN_PROGRAM_ID = ASSOCIATED_TOKEN_PROGRAM.toBase58();
const SPL_TOKEN_PROGRAM_ID = SPL_TOKEN_PROGRAM.toBase58();

/** Ed25519, secp256k1 and secp256r1 verify. Each adds its count byte to the fee's signatures. */
const SIGNATURE_PRECOMPILE_PROGRAM_IDS: readonly string[] = [
  "Ed25519SigVerify111111111111111111111111111",
  "KeccakSecp256k11111111111111111111111111111",
  "Secp256r1SigVerify1111111111111111111111111",
];

/** Programs whose effect on the payer this module reads (see the module comment). */
const READ_PROGRAM_IDS: readonly string[] = [
  SYSTEM_PROGRAM_ID,
  COMPUTE_BUDGET_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  ...SIGNATURE_PRECOMPILE_PROGRAM_IDS,
];

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const PUBLIC_KEY_BYTES = 32;

/**
 * Rent the caller observed for one associated token account.
 *
 * `lamports` is the rent-exempt minimum for the account size the token program reports
 * for this mint. Under SPL Token that size is always 165 bytes.
 * Under Token-2022 it depends on the mint's extensions.
 */
export interface AssociatedTokenAccountRent {
  mint: string;
  tokenProgram: string;
  lamports: bigint;
}

/**
 * Proposal: a caller's bound for an instruction not read here.
 *
 * Open question: who bounds a venue instruction's payer debit?
 * Proposed answer: a qualified venue decoder, recorded with its basis.
 * The alternative is that every venue instruction stays unknown.
 *
 * This module cannot check the bound. The part keeps the basis for review.
 * The bound also asserts that the instruction leaves the payer a system account.
 * It must name an instruction by index and program id.
 * That instruction must list the payer.
 * Its program must be one this module does not read.
 * Anything else makes the result unknown.
 */
export interface DeclaredDebit {
  /** Top-level instruction position in the message. */
  index: number;
  /** The program that instruction must call. */
  programId: string;
  /** The most lamports that instruction may take from the payer. */
  lamports: bigint;
  /** Where the bound comes from, for example a qualified venue decoder. */
  basis: string;
}

export interface MessageWorstCaseOptions {
  /** Lamports per signature the caller observed (5,000 on devnet). */
  lamportsPerSignature: bigint;
  /** Rent per associated token account the payer may fund. Keyed by mint and token program. */
  associatedTokenAccountRent?: readonly AssociatedTokenAccountRent[];
  /** Proposal: see {@link DeclaredDebit}. */
  declaredDebits?: readonly DeclaredDebit[];
}

/** The terms of the rehearsal's spending formula, plus declared bounds. */
export type WorstCaseCategory = "networkFee" | "priorityFee" | "amount" | "rent" | "declared";

/** One term of the bound. `index` is the top-level instruction it comes from. */
export type WorstCasePart =
  | {
      kind: "signature-fee";
      category: "networkFee";
      lamports: bigint;
      /** Signatures the message header requires, the payer's included. */
      requiredSignatures: number;
      /** Signatures the signature-verify precompile instructions add. */
      precompileSignatures: number;
      lamportsPerSignature: bigint;
    }
  | {
      kind: "priority-fee";
      category: "priorityFee";
      lamports: bigint;
      /** The compute unit limit the fee is charged on. Null only when the price is 0 and the default limit is not known. */
      computeUnitLimit: number | null;
      /** Micro-lamports per compute unit. */
      computeUnitPrice: bigint;
    }
  | { kind: "transfer"; category: "amount"; index: number; lamports: bigint; to: string }
  | {
      kind: "create-account";
      category: "rent";
      index: number;
      lamports: bigint;
      address: string;
      space: bigint;
      owner: string;
      withSeed: boolean;
    }
  | {
      kind: "associated-token-account";
      category: "rent";
      index: number;
      lamports: bigint;
      address: string;
      mint: string;
      tokenProgram: string;
      idempotent: boolean;
    }
  | { kind: "declared"; category: "declared"; index: number; lamports: bigint; programId: string; basis: string };

export type WorstCaseTotals = Record<WorstCaseCategory, bigint>;

export type WorstCaseReasonCode =
  /** The bytes are not a message the runtime would accept. */
  | "malformed-message"
  /** The message loads accounts through an address lookup table. */
  | "lookup-table"
  /** The runtime refuses the compute budget, for example a duplicate instruction. */
  | "compute-budget-refused"
  /** A Compute Budget instruction this module does not know. */
  | "compute-budget-unknown"
  /** The priority fee depends on something the message does not say. */
  | "priority-fee-unknown"
  /** An instruction lists the payer and may debit it by an amount this module cannot read. */
  | "unreadable-debit"
  /** An associated token account the payer funds has no rent from the caller. */
  | "rent-not-supplied"
  /** A declared debit does not match the message. */
  | "declared-debit-mismatch";

export interface WorstCaseReason {
  code: WorstCaseReasonCode;
  /** The top-level instruction the reason is about, if any. */
  index?: number;
  /** The runtime's refusal, for compute-budget-refused. */
  refusal?: ComputeBudgetRefusal;
  message: string;
}

/** `payer` is the fee payer's address. It is null when the bytes are not a message. */
export type MessageWorstCase =
  | {
      status: "known";
      payer: string;
      lamports: bigint;
      parts: readonly WorstCasePart[];
      totals: WorstCaseTotals;
    }
  | { status: "unknown"; payer: string | null; reasons: readonly WorstCaseReason[] };

export type PlanRefusal = "plan-invalid" | "unknown" | "malformed-result" | "above-plan";

export type PlanComparison =
  | { verdict: "within"; lamports: bigint; plan: bigint; headroom: bigint }
  | { verdict: "refuse"; code: PlanRefusal; reason: string };

/**
 * Worst-case payer debit of `message`, the bytes to be signed.
 *
 * Throws TypeError or RangeError when an option is malformed.
 * Any problem in the message returns `unknown` with reasons, never 0.
 */
export function messageWorstCase(message: Uint8Array, options: MessageWorstCaseOptions): MessageWorstCase {
  if (!(message instanceof Uint8Array)) throw new TypeError("message must be the message bytes as a Uint8Array");
  if (options === null || typeof options !== "object") throw new TypeError("options are required");
  const lamportsPerSignature = checkLamports(options.lamportsPerSignature, "lamportsPerSignature");
  const rent = checkRent(options.associatedTokenAccountRent ?? []);
  const declared = checkDeclared(options.declaredDebits ?? []);

  const read = readMessage(message);
  if (!read.ok) {
    return { status: "unknown", payer: null, reasons: [{ code: "malformed-message", message: read.reason }] };
  }
  const { keys, instructions, requiredSignatures } = read.message;
  const payer = keys[0]!;
  if (read.message.lookupTables > 0) {
    const text = "the message loads accounts through " + read.message.lookupTables
      + " address lookup table(s); only static keys are read";
    return { status: "unknown", payer, reasons: [{ code: "lookup-table", message: text }] };
  }

  const parts: WorstCasePart[] = [];
  const reasons: WorstCaseReason[] = [];

  let precompileSignatures = 0;
  for (const instruction of instructions) {
    if (SIGNATURE_PRECOMPILE_PROGRAM_IDS.includes(keys[instruction.programIndex]!)) {
      precompileSignatures += instruction.data[0] ?? 0;
    }
  }
  parts.push({
    kind: "signature-fee",
    category: "networkFee",
    lamports: BigInt(requiredSignatures + precompileSignatures) * lamportsPerSignature,
    requiredSignatures,
    precompileSignatures,
    lamportsPerSignature,
  });

  const budget = summarizeComputeBudget(
    instructions.map((instruction) => ({ programId: keys[instruction.programIndex]!, data: instruction.data })),
  );
  if (budget.status === "refused") {
    reasons.push({ code: "compute-budget-refused", index: budget.index, refusal: budget.error, message: budget.reason });
  } else if (budget.status === "unknown") {
    reasons.push({ code: "compute-budget-unknown", index: budget.index, message: budget.reason });
  } else if (budget.priorityFee.status === "unknown") {
    reasons.push({ code: "priority-fee-unknown", message: budget.priorityFee.reason });
  } else {
    parts.push({
      kind: "priority-fee",
      category: "priorityFee",
      lamports: budget.priorityFee.lamports,
      computeUnitLimit: budget.computeUnitLimit.units,
      computeUnitPrice: budget.computeUnitPrice,
    });
  }

  for (let index = 0; index < instructions.length; index += 1) {
    const instruction = instructions[index]!;
    const programId = keys[instruction.programIndex]!;
    const declaration = declared.find((debit) => debit.index === index);
    const listsPayer = instruction.accounts.includes(0);
    if (READ_PROGRAM_IDS.includes(programId)) {
      if (declaration !== undefined) {
        reasons.push(mismatch(index, "instruction " + index + " calls " + programId + ", which this module reads itself"));
      }
      if (!listsPayer) continue;
      const outcome = programId === SYSTEM_PROGRAM_ID ? systemDebit(index, instruction, keys)
        : programId === ASSOCIATED_TOKEN_PROGRAM_ID ? associatedTokenDebit(index, instruction, keys, rent)
        : null;
      if (outcome !== null && "reason" in outcome) reasons.push(outcome.reason);
      if (outcome !== null && "part" in outcome) parts.push(outcome.part);
      continue;
    }
    if (!listsPayer) {
      if (declaration !== undefined) {
        reasons.push(mismatch(index, "instruction " + index + " omits the payer, so it cannot debit it"));
      }
      continue;
    }
    if (declaration !== undefined && declaration.programId === programId) {
      const { lamports, basis } = declaration;
      parts.push({ kind: "declared", category: "declared", index, lamports, programId, basis });
      continue;
    }
    if (declaration !== undefined) {
      reasons.push(mismatch(index, "the declared debit names " + declaration.programId + ", but instruction " + index
        + " calls " + programId));
    }
    reasons.push({
      code: "unreadable-debit",
      index,
      message: "instruction " + index + " calls " + programId + " and lists the payer; its debit cannot be read",
    });
  }
  for (const debit of declared) {
    if (debit.index >= instructions.length) {
      reasons.push(mismatch(debit.index, "the message has no instruction " + debit.index));
    }
  }

  if (reasons.length > 0) return { status: "unknown", payer, reasons };
  const totals: WorstCaseTotals = { networkFee: 0n, priorityFee: 0n, amount: 0n, rent: 0n, declared: 0n };
  let lamports = 0n;
  for (const part of parts) {
    totals[part.category] += part.lamports;
    lamports += part.lamports;
  }
  return { status: "known", payer, lamports, parts, totals };
}

/**
 * Checks a worst-case result against the plan's worst case.
 * Both must be for the same transaction.
 *
 * Only a known result at or below the plan passes.
 * A result above the plan is refused.
 * An unknown result is refused too.
 * So is a result whose parts do not add up.
 * So is a plan that is not a non-negative bigint.
 */
export function compareWithPlan(result: MessageWorstCase, planWorstCase: bigint): PlanComparison {
  if (typeof planWorstCase !== "bigint" || planWorstCase < 0n) {
    return { verdict: "refuse", code: "plan-invalid", reason: "the plan's worst case is not a non-negative bigint" };
  }
  if (result === null || typeof result !== "object" || result.status !== "known") {
    return { verdict: "refuse", code: "unknown", reason: "the worst-case debit is unknown, so no plan covers it" };
  }
  const { lamports } = result;
  if (typeof lamports !== "bigint" || partsTotal(result.parts) !== lamports) {
    return { verdict: "refuse", code: "malformed-result", reason: "the worst-case parts do not add up to its total" };
  }
  if (lamports > planWorstCase) {
    return {
      verdict: "refuse",
      code: "above-plan",
      reason: "the worst-case debit of " + lamports + " lamports is above the plan's " + planWorstCase,
    };
  }
  return { verdict: "within", lamports, plan: planWorstCase, headroom: planWorstCase - lamports };
}

interface CompiledInstruction {
  programIndex: number;
  accounts: readonly number[];
  data: Uint8Array;
}

interface ReadMessage {
  requiredSignatures: number;
  keys: readonly string[];
  instructions: readonly CompiledInstruction[];
  lookupTables: number;
}

type Outcome = { part: WorstCasePart } | { reason: WorstCaseReason } | null;

function mismatch(index: number, message: string): WorstCaseReason {
  return { code: "declared-debit-mismatch", index, message };
}

/**
 * System Transfer, CreateAccount and CreateAccountWithSeed debit the first account.
 * The payer is listed here.
 * So any other System instruction is unreadable.
 * So is one that makes the payer the new account.
 * Bincode data: a u32 tag, then the fields. The runtime ignores trailing bytes.
 */
function systemDebit(index: number, instruction: CompiledInstruction, keys: readonly string[]): Outcome {
  const { accounts, data } = instruction;
  const unreadable = (why: string): Outcome => ({
    reason: { code: "unreadable-debit", index, message: "System instruction " + index + " lists the payer, but " + why },
  });
  if (data.length < 4) return unreadable("its data is under the 4-byte tag");
  const reader = new ByteReader(data);
  const tag = reader.u32();
  if (tag !== 0 && tag !== 2 && tag !== 3) {
    return unreadable("its tag " + tag + " is not CreateAccount, Transfer or CreateAccountWithSeed");
  }
  if (accounts.length < 2) return unreadable("it lists fewer than the two accounts it needs");
  if (tag !== 2 && accounts[1] === 0) return unreadable("it would create the payer as a new account");
  let lamports: bigint;
  let space = 0n;
  let owner = "";
  try {
    if (tag === 3) {
      reader.skip(PUBLIC_KEY_BYTES);
      const seedLength = reader.u64();
      if (seedLength > BigInt(reader.remaining)) return unreadable("its seed runs past the data");
      reader.skip(Number(seedLength));
    }
    lamports = reader.u64();
    if (tag !== 2) {
      space = reader.u64();
      owner = encodeBase58(reader.bytes(PUBLIC_KEY_BYTES));
    }
  } catch (error) {
    if (error instanceof RangeError) return unreadable("its data ends early");
    throw error;
  }
  // The payer is listed, but not as the funding account. It only receives or signs.
  if (accounts[0] !== 0) return null;
  const to = keys[accounts[1]!]!;
  if (tag === 2) return { part: { kind: "transfer", category: "amount", index, lamports, to } };
  return { part: { kind: "create-account", category: "rent", index, lamports, address: to, space, owner, withSeed: tag === 3 } };
}

/**
 * Associated Token Account Create (no data or tag 0) and CreateIdempotent (tag 1).
 * Accounts: funding, new account, wallet, mint, System program, token program.
 * Only the funding account pays.
 * It pays at most the rent supplied for this mint.
 * Any other instruction here that lists the payer is unreadable.
 */
function associatedTokenDebit(
  index: number,
  instruction: CompiledInstruction,
  keys: readonly string[],
  rent: readonly AssociatedTokenAccountRent[],
): Outcome {
  const { accounts, data } = instruction;
  const unreadable = (why: string): Outcome => ({
    reason: {
      code: "unreadable-debit",
      index,
      message: "Associated Token Account instruction " + index + " lists the payer, but " + why,
    },
  });
  const tag = data.length === 0 ? 0 : data.length === 1 ? data[0]! : -1;
  if (tag !== 0 && tag !== 1) return unreadable("its data is not Create or CreateIdempotent");
  if (accounts.length < 6) return unreadable("it lists fewer than the six accounts needed");
  if (accounts[0] !== 0) return null;
  const mint = keys[accounts[3]!]!;
  const tokenProgram = keys[accounts[5]!]!;
  const supplied = rent.find((row) => row.mint === mint && row.tokenProgram === tokenProgram);
  if (supplied === undefined) {
    return {
      reason: {
        code: "rent-not-supplied",
        index,
        message: "no rent was supplied for an associated token account of mint " + mint + " under " + tokenProgram,
      },
    };
  }
  return {
    part: {
      kind: "associated-token-account",
      category: "rent",
      index,
      lamports: supplied.lamports,
      address: keys[accounts[1]!]!,
      mint,
      tokenProgram,
      idempotent: tag === 1,
    },
  };
}

/**
 * Reads a legacy or v0 message with the runtime's checks.
 *
 * It mirrors Agave v3.0.0 in four ways.
 * - `VersionedMessage` deserialization, which refuses trailing bytes.
 * - Canonical compact-u16 lengths (`short_vec`).
 * - The legacy and v0 `sanitize` rules.
 * - The duplicate-key refusal (AccountLoadedTwice).
 * A second copy of the payer key could hide a debit.
 * So duplicates are refused here too.
 * A v0 message that loads tables is unknown anyway.
 * So its account indexes are not checked.
 */
function readMessage(bytes: Uint8Array): { ok: true; message: ReadMessage } | { ok: false; reason: string } {
  const reader = new ByteReader(bytes);
  let versioned = false;
  let requiredSignatures: number;
  let readonlySigned: number;
  let readonlyUnsigned: number;
  const keys: string[] = [];
  const instructions: CompiledInstruction[] = [];
  let lookupTables = 0;
  try {
    if (bytes.length > 0 && (bytes[0]! & 0x80) !== 0) {
      if (bytes[0] !== 0x80) return { ok: false, reason: "message version " + (bytes[0]! & 0x7f) + " is not supported" };
      versioned = true;
      reader.skip(1);
    }
    requiredSignatures = reader.u8();
    readonlySigned = reader.u8();
    readonlyUnsigned = reader.u8();
    const keyCount = compactU16(reader);
    for (let position = 0; position < keyCount; position += 1) keys.push(encodeBase58(reader.bytes(PUBLIC_KEY_BYTES)));
    reader.skip(PUBLIC_KEY_BYTES); // recent blockhash
    const instructionCount = compactU16(reader);
    for (let position = 0; position < instructionCount; position += 1) {
      const programIndex = reader.u8();
      const accounts = Array.from(reader.bytes(compactU16(reader)));
      const data = reader.bytes(compactU16(reader));
      instructions.push({ programIndex, accounts, data });
    }
    if (versioned) {
      lookupTables = compactU16(reader);
      for (let position = 0; position < lookupTables; position += 1) {
        reader.skip(PUBLIC_KEY_BYTES);
        reader.skip(compactU16(reader));
        reader.skip(compactU16(reader));
      }
    }
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, reason: "the message cannot be read: " + error.message };
    throw error;
  }
  if (reader.remaining !== 0) return { ok: false, reason: reader.remaining + " byte(s) follow the message" };
  if (requiredSignatures + readonlyUnsigned > keys.length) {
    return { ok: false, reason: "the header describes more accounts than the message lists" };
  }
  if (readonlySigned >= requiredSignatures) {
    return { ok: false, reason: "the header leaves no writable signer to pay the fee" };
  }
  const sorted = [...keys].sort();
  for (let position = 1; position < sorted.length; position += 1) {
    if (sorted[position] === sorted[position - 1]) {
      return { ok: false, reason: "account " + sorted[position] + " is listed twice" };
    }
  }
  const message = { requiredSignatures, keys, instructions, lookupTables };
  if (lookupTables > 0) return { ok: true, message };
  for (const [position, instruction] of instructions.entries()) {
    if (instruction.programIndex === 0 || instruction.programIndex >= keys.length) {
      return { ok: false, reason: "instruction " + position + " names program index " + instruction.programIndex };
    }
    if (instruction.accounts.some((account) => account >= keys.length)) {
      return { ok: false, reason: "instruction " + position + " names an account index past the account list" };
    }
  }
  return { ok: true, message };
}

/**
 * Solana's compact-u16 (`short_vec`): at most three bytes, seven bits each.
 * Like the runtime, it refuses three things.
 * A zero byte after the first, which is a redundant encoding.
 * A third byte with the continuation bit.
 * A value above 65,535.
 */
function compactU16(reader: ByteReader): number {
  let value = 0;
  for (let position = 0; position < 3; position += 1) {
    const byte = reader.u8();
    if (byte === 0 && position > 0) throw new RangeError("a compact-u16 length has a redundant zero byte");
    value |= (byte & 0x7f) << (7 * position);
    if ((byte & 0x80) === 0) {
      if (value > 0xffff) throw new RangeError("a compact-u16 length is above 65,535");
      return value;
    }
  }
  throw new RangeError("a compact-u16 length runs past three bytes");
}

function checkLamports(value: unknown, name: string): bigint {
  if (typeof value !== "bigint") throw new TypeError(name + " must be a bigint number of lamports");
  if (value < 0n || value > U64_MAX) throw new RangeError(name + " must be a u64 number of lamports");
  return value;
}

function checkAddress(value: unknown, name: string): string {
  if (typeof value === "string") {
    try {
      const bytes = decodeBase58(value);
      if (bytes.length === PUBLIC_KEY_BYTES && encodeBase58(bytes) === value) return value;
    } catch {
      // Refused below.
    }
  }
  throw new TypeError(name + " must be a base58 address of 32 bytes");
}

function fieldsOf(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== "object") throw new TypeError(name + " must be an object");
  return value as Record<string, unknown>;
}

function checkRent(value: unknown): readonly AssociatedTokenAccountRent[] {
  if (!Array.isArray(value)) throw new TypeError("associatedTokenAccountRent must be an array");
  const checked: AssociatedTokenAccountRent[] = [];
  for (const [position, raw] of value.entries()) {
    const name = "associatedTokenAccountRent[" + position + "]";
    const fields = fieldsOf(raw, name);
    const mint = checkAddress(fields.mint, name + ".mint");
    const tokenProgram = checkAddress(fields.tokenProgram, name + ".tokenProgram");
    const lamports = checkLamports(fields.lamports, name + ".lamports");
    if (checked.some((row) => row.mint === mint && row.tokenProgram === tokenProgram)) {
      throw new RangeError(name + " repeats mint " + mint + " under " + tokenProgram);
    }
    checked.push({ mint, tokenProgram, lamports });
  }
  return checked;
}

function checkDeclared(value: unknown): readonly DeclaredDebit[] {
  if (!Array.isArray(value)) throw new TypeError("declaredDebits must be an array");
  const checked: DeclaredDebit[] = [];
  for (const [position, raw] of value.entries()) {
    const name = "declaredDebits[" + position + "]";
    const fields = fieldsOf(raw, name);
    const index = fields.index;
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) {
      throw new RangeError(name + ".index must be a non-negative integer");
    }
    const programId = checkAddress(fields.programId, name + ".programId");
    const lamports = checkLamports(fields.lamports, name + ".lamports");
    const basis = fields.basis;
    if (typeof basis !== "string" || basis.trim() === "") throw new TypeError(name + ".basis must say where the bound comes from");
    if (checked.some((debit) => debit.index === index)) throw new RangeError(name + " repeats instruction " + index);
    checked.push({ index, programId, lamports, basis });
  }
  return checked;
}

function partsTotal(parts: unknown): bigint | null {
  if (!Array.isArray(parts)) return null;
  let total = 0n;
  for (const part of parts) {
    const lamports: unknown = part === null || typeof part !== "object" ? undefined : (part as { lamports?: unknown }).lamports;
    if (typeof lamports !== "bigint" || lamports < 0n) return null;
    total += lamports;
  }
  return total;
}
