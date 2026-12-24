/**
 * What one lane says about one block: its parent, its time and, on request, its transaction order.
 *
 * Sends a single `getBlock` through an injected `LaneRead` and turns the reply into evidence.
 *
 * - A header read never claims to know the transactions. Its `positions` are null, not empty.
 * - `reported-skipped` is the provider's word, not proof. The same codes cover a block that this
 *   provider lost, so ask another one before treating the slot as empty.
 * - `not-yet` can last. Skipped slots above the finalized root are also reported that way, so a
 *   caller that waits for the block needs a limit of its own.
 * - An error reaches the result as one of four fixed words. Hashes must be base58 text of 32 bytes.
 *   Signatures are only checked the way `createRpcFetcher` checks them, so look up the ones you
 *   know in `positions` and never display its keys.
 *
 * `read` must reject with the lane's own error, as `readRpc` does. The codes come from it. The
 * outcome of `createHedgedLanes` carries no code and is refused here as `malformed`.
 *
 * A signature list costs about 91 bytes per transaction. Read headers by default, and positions
 * only for slots with a trade someone is looking at.
 *
 * Not exported from the package and not wired up yet. It opens no connection itself.
 */

import { decodeBase58, isBase58, isReadRecord } from "@bark/solana";
import type { LaneRead } from "./hedged-lanes.js";

export interface BlockEvidenceRequest {
  /** Above 0, because the genesis block has no parent. */
  slot: number;
  commitment: "confirmed" | "finalized";
  /** `positions` also lists every transaction of the block, which is a far larger reply. */
  detail: "header" | "positions";
  /** Ends the read with a rejection. Its reason may be private, so it is never passed on. */
  signal: AbortSignal;
}

export type BlockEvidence =
  | {
    status: "observed";
    slot: number;
    commitment: "confirmed" | "finalized";
    /** The slot of the block this one builds on. Slots in between were skipped on this fork. */
    parentSlot: number;
    blockhash: string;
    previousBlockhash: string;
    /** Unix seconds. Null when the provider has no time for the block. */
    blockTime: number | null;
    /**
     * Zero-based place of each signature in the block, in a record without a prototype. Null for a
     * header read: membership is then unknown, not absent.
     */
    positions: Readonly<Record<string, number>> | null;
  }
  | { status: "reported-skipped"; slot: number }
  | {
    status: "unavailable";
    slot: number;
    /**
     * - `not-yet`: the provider has no such block at this commitment so far.
     * - `rate-limited`: it answered with HTTP status 429 or the same number as its error code.
     * - `failed`: any other error, including a block the provider has already deleted.
     * - `malformed`: it answered, but not with a block that can be trusted.
     */
    reason: "not-yet" | "rate-limited" | "failed" | "malformed";
  };

type Unavailable = Extract<BlockEvidence, { status: "unavailable" }>;

const CANCELLED = "block read cancelled by the caller";

const unavailable = (slot: number, reason: Unavailable["reason"]): Unavailable => ({ status: "unavailable", slot, reason });

const isHash = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 44 && isBase58(value) && decodeBase58(value).length === 32;

/** The same rule as `getBlockPositions` in fetcher.ts: one bad signature makes every position doubtful. */
function positionsOf(signatures: unknown): Record<string, number> | undefined {
  if (!Array.isArray(signatures)) return undefined;
  // Null-prototype record: a signature named `__proto__` is an ordinary key.
  const positions: Record<string, number> = Object.create(null);
  for (let at = 0; at < signatures.length; at += 1) {
    const signature: unknown = signatures[at];
    if (typeof signature !== "string" || signature.length === 0 || signature in positions) return undefined;
    positions[signature] = at;
  }
  return positions;
}

function answered(block: unknown, { slot, commitment, detail }: BlockEvidenceRequest): BlockEvidence {
  if (block === null) return unavailable(slot, "not-yet");
  if (!isReadRecord(block)) return unavailable(slot, "malformed");
  const { parentSlot, blockhash, previousBlockhash, blockTime } = block;
  if (typeof parentSlot !== "number" || !Number.isSafeInteger(parentSlot) || parentSlot < 0 || parentSlot >= slot
    || !isHash(blockhash) || !isHash(previousBlockhash)
    || (blockTime !== null && (typeof blockTime !== "number" || !Number.isSafeInteger(blockTime) || blockTime <= 0))) {
    return unavailable(slot, "malformed");
  }
  const positions = detail === "header" ? null : positionsOf(block.signatures);
  if (positions === undefined) return unavailable(slot, "malformed");
  return { status: "observed", slot, commitment, parentSlot, blockhash, previousBlockhash, blockTime, positions };
}

/**
 * Codes from Solana's published list, `rpc-client-api/src/custom_error.rs` in the Agave source.
 * Only the code is read. Everything else in the error may hold a keyed URL.
 */
function refused(error: unknown, slot: number): BlockEvidence {
  switch (isReadRecord(error) ? error.code : undefined) {
    case -32007: // SLOT_SKIPPED: skipped, or lost when the node jumped ahead to a snapshot
    case -32009: // LONG_TERM_STORAGE_SLOT_SKIPPED: skipped, or missing in the archive
      return { status: "reported-skipped", slot };
    case -32004: // BLOCK_NOT_AVAILABLE: not at this commitment
    case -32014: // BLOCK_STATUS_NOT_AVAILABLE_YET: the node is still writing it
      return unavailable(slot, "not-yet");
    case 429: // not in that list: `readRpc` reports a refused HTTP status as the code
      return unavailable(slot, "rate-limited");
    default: // -32005 included: here it means an unhealthy node, not a limit
      return unavailable(slot, "failed");
  }
}

/**
 * Read one block once. Retries, timeouts and caching belong to the lane and the caller.
 *
 * Arguments that could never give evidence reject before anything is sent. An abort by the caller
 * rejects at once, even when the lane ignores it. A provider problem never rejects.
 */
export async function readBlockEvidence(read: LaneRead, request: BlockEvidenceRequest): Promise<BlockEvidence> {
  // A copy: the evidence must describe what was asked, even if the caller reuses its object.
  const asked: BlockEvidenceRequest = { ...request };
  const { slot, commitment, detail, signal } = asked;
  if (typeof read !== "function") throw new TypeError("read must be a function");
  if (!Number.isSafeInteger(slot) || slot < 1) throw new RangeError("slot must be a positive safe integer");
  if (commitment !== "confirmed" && commitment !== "finalized") {
    throw new RangeError("commitment must be confirmed or finalized");
  }
  if (detail !== "header" && detail !== "positions") throw new RangeError("detail must be header or positions");
  if (!(signal instanceof AbortSignal)) throw new TypeError("signal must be an AbortSignal");
  if (signal.aborted) throw new Error(CANCELLED);

  const params = [slot, { commitment, transactionDetails: detail === "header" ? "none" : "signatures", rewards: false }];
  return new Promise<BlockEvidence>((resolve, reject) => {
    const cancel = (): void => reject(new Error(CANCELLED));
    signal.addEventListener("abort", cancel, { once: true });
    // Called inside a promise, so a lane that throws at once fails like one that rejects.
    void new Promise<unknown>((settle) => settle(read("getBlock", params, signal)))
      .then((block) => answered(block, asked), (error: unknown) => refused(error, slot))
      // A reply or error whose own fields throw. What it throws may be private as well.
      .catch(() => unavailable(slot, "failed"))
      .then((evidence) => {
        signal.removeEventListener("abort", cancel);
        resolve(evidence);
      });
  });
}
