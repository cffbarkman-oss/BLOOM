import { createHash } from "node:crypto";
import { utf8 } from "./bytes.js";
import { isOnCurve } from "./ed25519.js";
import { PublicKey, ASSOCIATED_TOKEN_PROGRAM, SPL_TOKEN_PROGRAM } from "./public-key.js";

/** Seed length ceiling enforced by the Solana runtime. */
export const MAX_SEED_LENGTH = 32;

/** Seed count ceiling enforced by the Solana runtime. A bump counts as one of the seeds. */
export const MAX_SEEDS = 16;

/** The literal marker the runtime appends when hashing a PDA candidate. */
export const PDA_MARKER = "ProgramDerivedAddress";

/** PDA_MARKER as the bytes that are hashed. */
const MARKER_BYTES = new TextEncoder().encode(PDA_MARKER);

export class PdaNotFoundError extends Error {
  public override readonly name = "PdaNotFoundError";
}

/**
 * The length is checked before the text is encoded, so an over-long seed keeps its own error.
 * utf8 then refuses a lone surrogate. TextEncoder alone would hash it as U+FFFD.
 * Two different seeds would then share one address.
 */
function seedBytes(seed: Uint8Array | string): Uint8Array {
  const length = typeof seed === "string" ? Buffer.byteLength(seed, "utf8") : seed.length;
  if (length > MAX_SEED_LENGTH) {
    throw new Error("Seed is longer than " + MAX_SEED_LENGTH + " bytes");
  }
  return typeof seed === "string" ? utf8(seed) : seed;
}

/** Encodes every seed, then checks the count: the runtime derives no address from a longer list. */
function encodeSeeds(seeds: Array<Uint8Array | string>, bumpSeeds: 0 | 1): Uint8Array[] {
  const encoded = seeds.map(seedBytes);
  const limit = MAX_SEEDS - bumpSeeds;
  if (encoded.length > limit) {
    const why = bumpSeeds === 1 ? " because the bump is one of the " + MAX_SEEDS : "";
    throw new Error("Too many seeds: got " + encoded.length + ", the limit is " + limit + why);
  }
  return encoded;
}

function hashCandidate(seeds: Uint8Array[], programId: PublicKey): Uint8Array {
  const hasher = createHash("sha256");
  for (const seed of seeds) {
    hasher.update(seed);
  }
  hasher.update(programId.toBytes());
  hasher.update(MARKER_BYTES);
  return new Uint8Array(hasher.digest());
}

/**
 * Derives the candidate address for an explicit bump seed.
 *
 * The bump must be supplied as the final seed, matching the runtime layout:
 * sha256(seed.. | bump | programId | "ProgramDerivedAddress").
 *
 * Throws when the candidate lands on the ed25519 curve, because such an
 * address could be produced from a private key and the runtime rejects it.
 * Also throws on what the runtime refuses before hashing: more than MAX_SEEDS
 * seeds with the bump included, or a seed over MAX_SEED_LENGTH bytes. A text
 * seed with a lone surrogate has no UTF-8 encoding and throws too.
 */
export function createProgramAddress(
  seeds: Array<Uint8Array | string>,
  programId: PublicKey,
): PublicKey {
  const candidate = hashCandidate(encodeSeeds(seeds, 0), programId);
  if (isOnCurve(candidate)) {
    throw new Error("Address derived from seeds is on the ed25519 curve");
  }
  return new PublicKey(candidate);
}

export interface ProgramAddress {
  address: PublicKey;
  bump: number;
}

/**
 * Finds the highest valid bump seed, scanning downward from 255.
 *
 * About half of all candidates are on the curve, so meeting one is the normal
 * case: the search moves to the next bump without building an error. An
 * over-long seed or a lone surrogate throws its own error before the search.
 * So does a list of more than 15 seeds: the bump is the 16th. Seeds or a program id
 * that cannot be hashed fail at every bump and end as PdaNotFoundError.
 */
export function findProgramAddress(
  seeds: Array<Uint8Array | string>,
  programId: PublicKey,
): ProgramAddress {
  const encoded = encodeSeeds(seeds, 1);
  for (let bump = 255; bump >= 0; bump -= 1) {
    let candidate: Uint8Array;
    try {
      candidate = hashCandidate([...encoded, new Uint8Array([bump])], programId);
    } catch {
      continue;
    }
    if (!isOnCurve(candidate)) {
      return { address: new PublicKey(candidate), bump };
    }
  }
  throw new PdaNotFoundError("Unable to find a viable program address bump");
}

/**
 * Associated token account for (wallet, mint, tokenProgram).
 *
 * Verified against mainnet: for a Token-2022 holder this reproduces the exact
 * account address observed in a live pump.fun transaction.
 */
export function findAssociatedTokenAddress(
  wallet: PublicKey,
  mint: PublicKey,
  tokenProgram: PublicKey = SPL_TOKEN_PROGRAM,
): ProgramAddress {
  return findProgramAddress(
    [wallet.toBytes(), tokenProgram.toBytes(), mint.toBytes()],
    ASSOCIATED_TOKEN_PROGRAM,
  );
}
