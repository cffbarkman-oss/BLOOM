/**
 * Legacy message compilation.
 *
 * Encoding a transaction without an SDK is deliberately awkward: the key ordering rules are where
 * most hand-rolled implementations go wrong, and the failure mode is a transaction that fails
 * signature verification rather than a clear error.
 *
 * The rules, stated once:
 *
 *   1. the fee payer is always writable and always a signer
 *   2. keys are grouped: writable signers, read-only signers, writable non-signers, read-only
 *      non-signers - in that order, each group in first-encounter order
 *   3. a key appearing twice is merged, with writable and signer flags OR-ed together
 *   4. the header counts signers and read-only keys from those groups
 *
 * Verified by tests against constructed cases; not yet compared byte-for-byte with a live
 * transaction, which is the next honest step.
 */

import { isUint8Array } from "node:util/types";
import { pubkeyBytes } from "./instructions.js";
import type { AccountMeta, Instruction } from "./instructions.js";

/** The largest value a compact-u16 holds, so the longest list or data one length can describe. */
const MAX_SHORTVEC = 0xffff;

/**
 * The most accounts one compiled message lists.
 *
 * An instruction names each account by a one-byte index, so a long table would wrap an index onto
 * another account. The first header byte counts signers, and from 0x80 up a reader takes it as a
 * version.
 */
const MAX_ACCOUNTS = 127;

/**
 * Solana's compact length encoding (compact-u16).
 *
 * Seven bits per byte, lowest first, with the top bit set on every byte except the last. Values up
 * to 127 take one byte, up to 16,383 two and up to 65,535 three. This is always the shortest form;
 * the runtime refuses any other.
 */
export function shortVec(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0) throw new Error("shortvec needs a non-negative integer");
  if (value > MAX_SHORTVEC) throw new Error("shortvec values above 65535 do not fit a compact-u16");
  if (value < 0x80) return Uint8Array.of(value);
  if (value < 0x4000) return Uint8Array.of((value & 0x7f) | 0x80, value >> 7);
  return Uint8Array.of((value & 0x7f) | 0x80, ((value >> 7) & 0x7f) | 0x80, value >> 14);
}

export class MessageError extends Error {
  public override readonly name = "MessageError";
}

export interface CompiledMessage {
  bytes: Uint8Array;
  /** Account keys in the order the message encodes them. */
  keys: string[];
  numRequiredSignatures: number;
  numReadonlySigned: number;
  numReadonlyUnsigned: number;
}

/**
 * Copies a byte view.
 *
 * A borrowed prototype passes `instanceof` as well, even on a view with wider elements that would be
 * cut to bytes, so the real type is also checked. The constructor copies the bytes the view really
 * holds; it never asks the caller's `length` or iterator.
 */
function copyBytes(value: unknown, name: string): Uint8Array {
  if (!(value instanceof Uint8Array) || !isUint8Array(value)) {
    throw new MessageError(name + " must be a Uint8Array");
  }
  return new Uint8Array(value);
}

/**
 * Copies a list by index. Its length and each position are read once.
 *
 * An iterator asks for the length again at every step, so a list that shrinks while it is being read
 * would lose its last entries without an error. Here the missing entry reaches `copy`, which raises
 * a TypeError.
 */
function copyList<T>(list: T[], name: string, copy: (entry: T) => T): T[] {
  if (!Array.isArray(list)) throw new TypeError(name + " must be an array");
  const { length } = list;
  // A proxy can report any length. This refuses one that is not a whole number or does not fit.
  shortVec(length);
  const copies: T[] = [];
  for (let index = 0; index < length; index += 1) copies.push(copy(list[index]!));
  return copies;
}

/** Copies an account list. Each field of an entry is read once. */
function copyAccounts(keys: AccountMeta[]): AccountMeta[] {
  return copyList(keys, "instruction keys", ({ pubkey, isSigner, isWritable }) => ({ pubkey, isSigner, isWritable }));
}

/** Copies a plan. Each field of an instruction is read once. */
function copyInstructions(instructions: Instruction[]): Instruction[] {
  // Each field is copied as it is read, so reading the next one cannot change it.
  return copyList(instructions, "instructions", (instruction) => ({
    programId: instruction.programId,
    keys: copyAccounts(instruction.keys),
    data: copyBytes(instruction.data, "instruction data"),
  }));
}

/**
 * Compiles instructions into a legacy message.
 *
 * The blockhash and the instructions are copied first, and only the copies are used after that. The
 * account table, the header and the instruction bytes then always describe the same plan, even when
 * a caller's object answers a second read differently or changes while it is being read.
 *
 * The blockhash must be 32 bytes because a message with a short blockhash is not a message - it is
 * a hash collision waiting to be reported as "signature verification failed".
 */
export function compileMessage(
  instructions: Instruction[],
  payer: string,
  recentBlockhash: Uint8Array,
): CompiledMessage {
  const blockhash = copyBytes(recentBlockhash, "recent blockhash");
  if (blockhash.length !== 32) {
    throw new MessageError("recent blockhash must be 32 bytes, got " + blockhash.length);
  }
  const plan = copyInstructions(instructions);
  if (plan.length === 0) {
    throw new MessageError("a message needs at least one instruction");
  }

  const flags = new Map<string, { isSigner: boolean; isWritable: boolean }>();
  const touch = (meta: AccountMeta): void => {
    const existing = flags.get(meta.pubkey);
    if (existing === undefined) {
      flags.set(meta.pubkey, { isSigner: meta.isSigner, isWritable: meta.isWritable });
      return;
    }
    existing.isSigner = existing.isSigner || meta.isSigner;
    existing.isWritable = existing.isWritable || meta.isWritable;
  };

  for (const instruction of plan) {
    touch({ pubkey: instruction.programId, isSigner: false, isWritable: false });
    for (const meta of instruction.keys) touch(meta);
  }
  if (!flags.has(payer)) {
    flags.set(payer, { isSigner: true, isWritable: true });
  } else {
    const payerFlags = flags.get(payer)!;
    payerFlags.isSigner = true;
    payerFlags.isWritable = true;
  }

  const entries = [...flags.entries()];
  const writableSigners = entries.filter(([, f]) => f.isSigner && f.isWritable).map(([k]) => k);
  const readonlySigners = entries.filter(([, f]) => f.isSigner && !f.isWritable).map(([k]) => k);
  const writableNonSigners = entries.filter(([, f]) => !f.isSigner && f.isWritable).map(([k]) => k);
  const readonlyNonSigners = entries.filter(([, f]) => !f.isSigner && !f.isWritable).map(([k]) => k);

  // the fee payer must be the first writable signer
  const payerIndex = writableSigners.indexOf(payer);
  if (payerIndex > 0) {
    writableSigners.splice(payerIndex, 1);
    writableSigners.unshift(payer);
  }

  const keys = [...writableSigners, ...readonlySigners, ...writableNonSigners, ...readonlyNonSigners];
  if (keys.length > MAX_ACCOUNTS) {
    throw new MessageError("a message lists at most " + MAX_ACCOUNTS + " accounts, got " + keys.length);
  }
  const indexOf = new Map(keys.map((key, index) => [key, index]));

  const parts: number[] = [];
  parts.push(writableSigners.length + readonlySigners.length);
  parts.push(readonlySigners.length);
  parts.push(readonlyNonSigners.length);

  parts.push(...shortVec(keys.length));
  for (const key of keys) {
    parts.push(...pubkeyBytes(key));
  }
  parts.push(...blockhash);

  parts.push(...shortVec(plan.length));
  for (const instruction of plan) {
    const programIndex = indexOf.get(instruction.programId);
    if (programIndex === undefined) throw new MessageError("program id was not registered");
    parts.push(programIndex);
    parts.push(...shortVec(instruction.keys.length));
    for (const meta of instruction.keys) {
      const index = indexOf.get(meta.pubkey);
      if (index === undefined) throw new MessageError("account was not registered: " + meta.pubkey);
      parts.push(index);
    }
    parts.push(...shortVec(instruction.data.length));
    // Data can be 65,535 bytes. A spread would pass each one as a call argument.
    for (const byte of instruction.data) parts.push(byte);
  }

  return {
    bytes: Uint8Array.from(parts),
    keys,
    numRequiredSignatures: writableSigners.length + readonlySigners.length,
    numReadonlySigned: readonlySigners.length,
    numReadonlyUnsigned: readonlyNonSigners.length,
  };
}
