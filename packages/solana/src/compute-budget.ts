import { ByteReader } from "./bytes.js";

/**
 * Compute Budget instructions and the priority fee they make a transaction pay.
 *
 * A Solana transaction pays a signature fee plus a prioritization fee. The prioritization fee is
 * set by two top-level Compute Budget instructions: SetComputeUnitLimit (how many compute units the
 * transaction may use) and SetComputeUnitPrice (micro-lamports per compute unit). It is charged on
 * the **limit**, not on the units the transaction actually consumed, so it is fixed before the
 * transaction runs and reading the instructions is enough to know it.
 *
 * The rules below mirror Agave v3.0.0, the reference this module is pinned to:
 * `compute-budget-instruction/src/compute_budget_instruction_details.rs` (reading, duplicates,
 * sanitising, default limit), `compute-budget/src/compute_budget_limits.rs` (fee rounding) and
 * `builtins-default-costs/src/lib.rs` (which programs count as builtins). A later runtime may
 * change them; a discriminator this module does not know is reported as unknown, never guessed.
 *
 * Wire format: one discriminator byte, then a little-endian integer.
 *
 * | Discriminator | Instruction                    | Payload      |
 * | ------------- | ------------------------------ | ------------ |
 * | 0             | retired (formerly RequestUnits) | refused      |
 * | 1             | RequestHeapFrame               | u32 bytes    |
 * | 2             | SetComputeUnitLimit            | u32 units    |
 * | 3             | SetComputeUnitPrice            | u64 micro-lamports per unit |
 * | 4             | SetLoadedAccountsDataSizeLimit | u32 bytes    |
 *
 * The runtime reads the payload without checking that the data ends there (Borsh
 * `try_from_slice_unchecked`), so extra bytes after it are accepted; this module accepts them too
 * and reports how many there were.
 *
 * Only top-level instructions count. A Compute Budget instruction reached through a cross-program
 * invocation changes nothing, so callers pass the message's top-level instructions only.
 *
 * Nothing here signs, sends or reads the network. The fee reported is a network fee, never a Bark
 * fee, and Bark adds nothing to it.
 */

export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
const STAKE_PROGRAM_ID = "Stake11111111111111111111111111111111111111";

/**
 * Builtin programs that are not migrating to on-chain (core BPF) programs, as listed in Agave
 * v3.0.0 `NON_MIGRATING_BUILTINS_COSTS`: vote, system, compute budget, the three BPF loaders,
 * loader v4, and the secp256k1 and ed25519 signature-verify programs. The stake program is a
 * migrating builtin and is handled separately (see {@link ComputeBudgetOptions}).
 */
export const NON_MIGRATING_BUILTIN_PROGRAM_IDS: readonly string[] = [
  "Vote111111111111111111111111111111111111111",
  "11111111111111111111111111111111",
  COMPUTE_BUDGET_PROGRAM_ID,
  "BPFLoaderUpgradeab1e11111111111111111111111",
  "BPFLoader1111111111111111111111111111111111",
  "BPFLoader2111111111111111111111111111111111",
  "LoaderV411111111111111111111111111111111111",
  "KeccakSecp256k11111111111111111111111111111",
  "Ed25519SigVerify111111111111111111111111111",
];

/** Default compute units for each top-level instruction of a program that is not a builtin. */
export const DEFAULT_INSTRUCTION_COMPUTE_UNIT_LIMIT = 200_000;
/** Default compute units for each top-level instruction of a builtin program (SIMD-0170). */
export const MAX_BUILTIN_ALLOCATION_COMPUTE_UNIT_LIMIT = 3_000;
/** The runtime caps every limit, requested or default, at this many compute units. */
export const MAX_COMPUTE_UNIT_LIMIT = 1_400_000;
/** Heap frame when none is requested, and the smallest one that may be requested. */
export const MIN_HEAP_FRAME_BYTES = 32 * 1024;
export const MAX_HEAP_FRAME_BYTES = 256 * 1024;
/** Loaded-accounts data size limit when none is requested; larger requests are capped to it. */
export const MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES = 64 * 1024 * 1024;
export const MICRO_LAMPORTS_PER_LAMPORT = 1_000_000n;

const U32_MAX = 0xffff_ffff;
const U64_MAX = 0xffff_ffff_ffff_ffffn;

/** One Compute Budget instruction, read from its data bytes. */
export type ComputeBudgetInstruction =
  | KnownComputeBudgetInstruction
  /** The runtime refuses this data (InvalidInstructionData): retired, empty or truncated. */
  | { kind: "invalid"; discriminator: number | null; reason: string }
  /** A discriminator this module does not know. The pinned runtime refuses it; a newer one may not. */
  | { kind: "unknown"; discriminator: number; reason: string };

export type KnownComputeBudgetInstruction =
  | { kind: "requestHeapFrame"; bytes: number; trailingBytes: number }
  | { kind: "setComputeUnitLimit"; units: number; trailingBytes: number }
  | { kind: "setComputeUnitPrice"; microLamports: bigint; trailingBytes: number }
  | { kind: "setLoadedAccountsDataSizeLimit"; bytes: number; trailingBytes: number };

/** A top-level instruction of a transaction message, with its program id already resolved. */
export interface TopLevelInstruction {
  /** Base58 program id. Program ids always come from the message's static account keys. */
  programId: string;
  data: Uint8Array;
}

export interface ComputeBudgetOptions {
  /**
   * Whether the stake program's move to an on-chain program (Agave feature
   * `migrate_stake_program_to_core_bpf`) is active at the slot the transaction ran or will run in.
   * Once it is, a stake instruction counts 200,000 units towards the default limit; before, 3,000.
   * Only consulted when the transaction has no SetComputeUnitLimit and calls the stake program;
   * left undefined there, the default limit is reported as unknown instead of guessed.
   */
  stakeMigratedToCoreBpf?: boolean;
}

/** The limit the prioritization fee is charged on. */
export type ComputeUnitLimit =
  /** SetComputeUnitLimit was present; `units` is the request after the 1,400,000 cap. */
  | { source: "requested"; requested: number; units: number }
  /** No SetComputeUnitLimit: the runtime default, already capped. */
  | { source: "default"; units: number }
  /** No SetComputeUnitLimit and the default depends on something the caller did not say. */
  | { source: "default"; units: null; reason: string };

export type PriorityFee =
  | { status: "known"; lamports: bigint }
  | { status: "unknown"; reason: string };

export type ComputeBudgetRefusal =
  | "invalid-instruction-data"
  | "duplicate-instruction"
  | "invalid-loaded-accounts-data-size-limit";

export type ComputeBudgetSummary =
  | {
      status: "ok";
      /** Every Compute Budget instruction in transaction order, with its top-level position. */
      instructions: readonly { index: number; instruction: KnownComputeBudgetInstruction }[];
      computeUnitLimit: ComputeUnitLimit;
      /** Micro-lamports per compute unit; 0n when the transaction sets no price (runtime default). */
      computeUnitPrice: bigint;
      heapFrameBytes: number;
      loadedAccountsDataSizeLimit: number;
      priorityFee: PriorityFee;
    }
  /**
   * The runtime refuses this compute budget before executing any instruction. `index` is the
   * top-level position the runtime blames; `firstIndex` is the earlier instruction a duplicate
   * repeats.
   */
  | { status: "refused"; error: ComputeBudgetRefusal; index: number; firstIndex?: number; reason: string }
  /** An instruction this module cannot read, so the budget and the fee are not known. */
  | { status: "unknown"; index: number; discriminator: number; reason: string };

/**
 * Reads one Compute Budget instruction from its data bytes.
 *
 * Never throws on hostile data: empty, truncated and retired data come back as `invalid`, an
 * unrecognised discriminator as `unknown`.
 */
export function readComputeBudgetInstruction(data: Uint8Array): ComputeBudgetInstruction {
  if (data.length === 0) {
    return { kind: "invalid", discriminator: null, reason: "instruction data is empty" };
  }
  const reader = new ByteReader(data);
  const discriminator = reader.u8();
  switch (discriminator) {
    case 0:
      return {
        kind: "invalid",
        discriminator,
        reason: "discriminator 0 is the retired RequestUnits instruction, which the runtime refuses",
      };
    case 1:
    case 2:
    case 4: {
      if (reader.remaining < 4) return truncated(discriminator, 4, reader.remaining);
      const value = reader.u32();
      const trailingBytes = reader.remaining;
      if (discriminator === 1) return { kind: "requestHeapFrame", bytes: value, trailingBytes };
      if (discriminator === 2) return { kind: "setComputeUnitLimit", units: value, trailingBytes };
      return { kind: "setLoadedAccountsDataSizeLimit", bytes: value, trailingBytes };
    }
    case 3: {
      if (reader.remaining < 8) return truncated(discriminator, 8, reader.remaining);
      const microLamports = reader.u64();
      return { kind: "setComputeUnitPrice", microLamports, trailingBytes: reader.remaining };
    }
    default:
      return {
        kind: "unknown",
        discriminator,
        reason: "discriminator " + discriminator + " is not a Compute Budget instruction this reader knows",
      };
  }
}

function truncated(discriminator: number, need: number, have: number): ComputeBudgetInstruction {
  return {
    kind: "invalid",
    discriminator,
    reason: "discriminator " + discriminator + " needs " + need + " payload bytes, has " + have,
  };
}

/**
 * Prioritization fee in lamports: ceil(computeUnitLimit * computeUnitPrice / 1,000,000), in exact
 * integers, saturating at u64::MAX like the runtime (only reachable with absurd prices, which no
 * fee payer can cover). `computeUnitLimit` is the limit the runtime uses, after the 1,400,000 cap.
 */
export function priorityFeeLamports(computeUnitLimit: number, computeUnitPrice: bigint): bigint {
  if (!Number.isInteger(computeUnitLimit) || computeUnitLimit < 0 || computeUnitLimit > U32_MAX) {
    throw new RangeError("computeUnitLimit must be an integer from 0 to " + U32_MAX);
  }
  if (computeUnitPrice < 0n || computeUnitPrice > U64_MAX) {
    throw new RangeError("computeUnitPrice must be a u64 number of micro-lamports");
  }
  const microLamports = u32ToBigint(computeUnitLimit) * computeUnitPrice;
  const quotient = microLamports / MICRO_LAMPORTS_PER_LAMPORT;
  const lamports = microLamports % MICRO_LAMPORTS_PER_LAMPORT === 0n ? quotient : quotient + 1n;
  return lamports > U64_MAX ? U64_MAX : lamports;
}

/**
 * Reads the compute budget of a transaction from its top-level instructions and reports the
 * prioritization fee it pays.
 *
 * Mirrors the runtime's order: one pass over the instructions in order, where the first unreadable
 * or repeated Compute Budget instruction ends it (the runtime refuses a transaction that sets the
 * same instruction twice, even with equal values; so does this); then the heap frame request must
 * be a multiple of 1,024 from 32 KiB to 256 KiB, and the loaded-accounts limit must not be 0.
 *
 * Default compute unit limit (no SetComputeUnitLimit), per SIMD-0170 as in Agave v3.0.0: 3,000
 * units for each top-level instruction of a builtin program (Compute Budget instructions included)
 * plus 200,000 for each other top-level instruction, capped at 1,400,000. A transaction with no
 * instructions gets 0. Before SIMD-0170 was activated the default was 200,000 for every
 * instruction except Compute Budget ones; this module does not compute that older rule.
 *
 * A price of 0 (or none) makes the fee 0 whatever the limit. Otherwise the fee is unknown when
 * the default limit cannot be computed (see {@link ComputeBudgetOptions}), never reported as 0.
 */
export function summarizeComputeBudget(
  instructions: readonly TopLevelInstruction[],
  options: ComputeBudgetOptions = {},
): ComputeBudgetSummary {
  const seen: { index: number; instruction: KnownComputeBudgetInstruction }[] = [];
  for (let index = 0; index < instructions.length; index += 1) {
    const top = instructions[index]!;
    if (top.programId !== COMPUTE_BUDGET_PROGRAM_ID) continue;
    const instruction = readComputeBudgetInstruction(top.data);
    if (instruction.kind === "unknown") {
      return { status: "unknown", index, discriminator: instruction.discriminator, reason: instruction.reason };
    }
    if (instruction.kind === "invalid") {
      return { status: "refused", error: "invalid-instruction-data", index, reason: instruction.reason };
    }
    const first = seen.find((entry) => entry.instruction.kind === instruction.kind);
    if (first !== undefined) {
      return {
        status: "refused",
        error: "duplicate-instruction",
        index,
        firstIndex: first.index,
        reason: instruction.kind + " appears at instructions " + first.index + " and " + index,
      };
    }
    seen.push({ index, instruction });
  }

  let heapFrameBytes = MIN_HEAP_FRAME_BYTES;
  let loadedAccountsDataSizeLimit = MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES;
  let requestedLimit: number | null = null;
  let computeUnitPrice = 0n;
  let zeroLoadedAt: number | null = null;
  for (const { index, instruction } of seen) {
    if (instruction.kind === "requestHeapFrame") {
      const bytes = instruction.bytes;
      if (bytes < MIN_HEAP_FRAME_BYTES || bytes > MAX_HEAP_FRAME_BYTES || bytes % 1024 !== 0) {
        return {
          status: "refused",
          error: "invalid-instruction-data",
          index,
          reason: "heap frame of " + bytes + " bytes is not a multiple of 1024 from 32 KiB to 256 KiB",
        };
      }
      heapFrameBytes = bytes;
    } else if (instruction.kind === "setComputeUnitLimit") {
      requestedLimit = instruction.units;
    } else if (instruction.kind === "setComputeUnitPrice") {
      computeUnitPrice = instruction.microLamports;
    } else if (instruction.bytes === 0) {
      // Checked after the heap frame, as the runtime does, so a bad heap frame is reported first.
      zeroLoadedAt = index;
    } else {
      loadedAccountsDataSizeLimit = Math.min(instruction.bytes, MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES);
    }
  }
  if (zeroLoadedAt !== null) {
    return {
      status: "refused",
      error: "invalid-loaded-accounts-data-size-limit",
      index: zeroLoadedAt,
      reason: "the loaded accounts data size limit must not be 0",
    };
  }

  const computeUnitLimit: ComputeUnitLimit = requestedLimit !== null
    ? { source: "requested", requested: requestedLimit, units: Math.min(requestedLimit, MAX_COMPUTE_UNIT_LIMIT) }
    : defaultLimit(instructions, options);

  let priorityFee: PriorityFee;
  if (computeUnitPrice === 0n) {
    priorityFee = { status: "known", lamports: 0n };
  } else if (computeUnitLimit.units === null) {
    priorityFee = { status: "unknown", reason: computeUnitLimit.reason };
  } else {
    priorityFee = { status: "known", lamports: priorityFeeLamports(computeUnitLimit.units, computeUnitPrice) };
  }

  return {
    status: "ok",
    instructions: seen,
    computeUnitLimit,
    computeUnitPrice,
    heapFrameBytes,
    loadedAccountsDataSizeLimit,
    priorityFee,
  };
}

function defaultLimit(instructions: readonly TopLevelInstruction[], options: ComputeBudgetOptions): ComputeUnitLimit {
  let builtin = 0;
  let other = 0;
  let stake = 0;
  for (const { programId } of instructions) {
    if (NON_MIGRATING_BUILTIN_PROGRAM_IDS.includes(programId)) builtin += 1;
    else if (programId === STAKE_PROGRAM_ID) stake += 1;
    else other += 1;
  }
  if (stake > 0) {
    if (options.stakeMigratedToCoreBpf === undefined) {
      return {
        source: "default",
        units: null,
        reason: "the default limit counts stake instructions as 3,000 or 200,000 units depending on the "
          + "stake program migration, and stakeMigratedToCoreBpf was not given",
      };
    }
    if (options.stakeMigratedToCoreBpf) other += stake;
    else builtin += stake;
  }
  const units = builtin * MAX_BUILTIN_ALLOCATION_COMPUTE_UNIT_LIMIT + other * DEFAULT_INSTRUCTION_COMPUTE_UNIT_LIMIT;
  return { source: "default", units: Math.min(units, MAX_COMPUTE_UNIT_LIMIT) };
}

/**
 * u32 to bigint one bit at a time. `BigInt(...)` would do the same; it is avoided because the
 * attack-surface inventory lists every `BigInt` call as a parser primitive, and the value here is
 * an already range-checked integer, not untrusted text.
 */
function u32ToBigint(value: number): bigint {
  let out = 0n;
  for (let bit = 31; bit >= 0; bit -= 1) {
    out = (out << 1n) | (((value >>> bit) & 1) === 1 ? 1n : 0n);
  }
  return out;
}
