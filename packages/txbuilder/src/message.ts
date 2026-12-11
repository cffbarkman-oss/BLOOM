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

import { pubkeyBytes } from "./instructions.js";
import type { AccountMeta, Instruction } from "./instructions.js";

/** Solana's compact length encoding for small counts. */
export function shortVec(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0) throw new Error("shortvec needs a non-negative integer");
  if (value >= 128) throw new Error("shortvec values above 127 are not supported by this encoder");
  return Uint8Array.from([value]);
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
 * Compiles instructions into a legacy message.
 *
 * The blockhash must be 32 bytes because a message with a short blockhash is not a message - it is
 * a hash collision waiting to be reported as "signature verification failed".
 */
export function compileMessage(
  instructions: Instruction[],
  payer: string,
  recentBlockhash: Uint8Array,
): CompiledMessage {
  if (recentBlockhash.length !== 32) {
    throw new MessageError("recent blockhash must be 32 bytes, got " + recentBlockhash.length);
  }
  if (instructions.length === 0) {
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

  for (const instruction of instructions) {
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
  const indexOf = new Map(keys.map((key, index) => [key, index]));

  const parts: number[] = [];
  parts.push(writableSigners.length + readonlySigners.length);
  parts.push(readonlySigners.length);
  parts.push(readonlyNonSigners.length);

  parts.push(...shortVec(keys.length));
  for (const key of keys) {
    parts.push(...pubkeyBytes(key));
  }
  parts.push(...recentBlockhash);

  parts.push(...shortVec(instructions.length));
  for (const instruction of instructions) {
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
    parts.push(...instruction.data);
  }

  return {
    bytes: Uint8Array.from(parts),
    keys,
    numRequiredSignatures: writableSigners.length + readonlySigners.length,
    numReadonlySigned: readonlySigners.length,
    numReadonlyUnsigned: readonlyNonSigners.length,
  };
}
