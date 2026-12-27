/**
 * Pool-creation markers.
 *
 * Every PumpSwap pool emits a create-pool event when it is created, and unlike the swap event it
 * carries both mints. A token that graduates from a bonding curve gets its pool this way - but so
 * does any pool anyone creates for any mint, including a mint that is still on its curve. The
 * event alone therefore says "a pool was created", and only the canonical migration pool says
 * "this token graduated".
 *
 * A marker is a graduation only when the event shows the pump program itself created the pool:
 * the canonical pool index, and a creator equal to the pump program's pool-authority address for
 * the token. That is a program-derived address of the pump program, which only that program can
 * sign for. Everything else is reported as a plain pool creation. The check fails closed: a real
 * migration that does not match is shown as "pool created", never the reverse.
 *
 * The pool-authority seed and the canonical index follow the published pump AMM SDK. No migration
 * capture is in this repository yet, so the positive case is exercised with a synthetic event and
 * still needs pinning against a recorded migration.
 *
 * A marker of kind "graduation" matches @bark/chart's Marker structurally, so this package does not
 * take a dependency on the chart just to describe a point in time. Every marker carries the pool's
 * two mints, which is what decodePumpswapTransaction needs to orient that pool's swaps.
 */

import type { UnknownTail } from "./layout.js";
import { findProgramAddress, programDataLines, PublicKey } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator, PUMPSWAP_PROGRAM_ID } from "./programs.js";
import { decodeCreatePoolEvent } from "./events.js";
import type { RpcTransactionLike } from "./decode-transaction.js";

/** The bonding-curve program. Its pool authority is the only creator of a migration pool. */
const PUMP_PROGRAM_ID = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const POOL_AUTHORITY_SEED = "pool-authority";
/** Pool index the pump program uses for the pool it migrates a curve into. */
const CANONICAL_POOL_INDEX = 0;

/** The pump program's pool authority for a mint: seeds ("pool-authority", mint). */
function pumpPoolAuthority(mint: PublicKey): string {
  return findProgramAddress([POOL_AUTHORITY_SEED, mint.toBytes()], PUMP_PROGRAM_ID).address.toBase58();
}

/**
 * A pool-creation marker. The name is historical: it is a graduation only when `kind` says so.
 */
export interface GraduationMarker {
  /** Unix seconds of the create-pool event. */
  time: number;
  /**
   * "graduation": the canonical pool the pump program created when the token's curve completed.
   * "pool-created": a pool with no evidence of being a migration; it says nothing about the curve.
   */
  kind: "graduation" | "pool-created";
  /** "graduated to PumpSwap" or "PumpSwap pool created", matching `kind`. */
  label: string;
  /** Mint the marker belongs to - the token, not the quote asset. */
  mint: string;
  pool: string;
  /** The pool's base mint, as the event names it. Not necessarily the token. */
  baseMint: string;
  /** The pool's quote mint, as the event names it. Not necessarily the money. */
  quoteMint: string;
  initialLiquidity: bigint;
  /** Present only when the event contains undecoded suffix bytes. */
  layout?: "extended-unknown";
  unknownTail?: UnknownTail;
}

/** Quote assets that mean "the other side is the token". Keep in step with decode-transaction.ts. */
const DEFAULT_QUOTE_MINTS: ReadonlySet<string> = new Set([
  "So11111111111111111111111111111111111111112", // wrapped SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
]);

export interface DecodeMarkersResult {
  /** Every pool created in the transaction. Only `kind: "graduation"` entries are graduations. */
  markers: GraduationMarker[];
  reverted: boolean;
  /**
   * PumpSwap data lines that could not be read: a line shorter than the 8 bytes that name the event
   * type, or a create-pool event that fails to decode. Above zero, `markers` may be missing a pool.
   * A complete event of another type is skipped, not counted.
   */
  unreadable: number;
  /** Data lines outside an established PumpSwap invocation. */
  unattributed: number;
}

export function decodePumpswapMarkers(
  transaction: RpcTransactionLike,
  options: { quoteMints?: ReadonlySet<string> } = {},
): DecodeMarkersResult {
  const result: DecodeMarkersResult = { markers: [], reverted: false, unreadable: 0, unattributed: 0 };
  const quoteMints = options.quoteMints ?? DEFAULT_QUOTE_MINTS;

  const meta = transaction.meta;
  if (meta === undefined || meta === null) return result;
  if (meta.err !== undefined && meta.err !== null) {
    result.reverted = true;
    return result;
  }
  const logs = meta.logMessages;
  if (logs === undefined || logs === null) return result;

  const programId = PUMPSWAP_PROGRAM_ID.toBase58();
  for (const line of programDataLines(logs)) {
    if (line.programId !== programId) {
      result.unattributed += 1;
      continue;
    }
    const encoded = line.encoded.trim();
    if (encoded.length === 0) {
      result.unreadable += 1;
      continue;
    }
    let event;
    try {
      const bytes = Uint8Array.from(Buffer.from(encoded, "base64"));
      if (bytes.length < 8) {
        // The event type itself is cut, so this may have been a create-pool event.
        result.unreadable += 1;
        continue;
      }
      if (!matchesDiscriminator(bytes, DISCRIMINATORS.createPoolEvent)) continue;
      event = decodeCreatePoolEvent(bytes);
    } catch {
      result.unreadable += 1;
      continue;
    }

    const base = event.baseMint.toBase58();
    const quote = event.quoteMint.toBase58();
    // The same rule the trade decoder uses: the token is on the quote side only when base is a
    // quote asset and quote is not; otherwise base is the token.
    const tokenMint = quoteMints.has(base) && !quoteMints.has(quote) ? event.quoteMint : event.baseMint;

    // Evidence in the event itself: the creator is the pump program's pool authority for this
    // token, at the canonical index it uses when it migrates the token's curve.
    const graduated = event.index === CANONICAL_POOL_INDEX
      && event.creator.toBase58() === pumpPoolAuthority(tokenMint);
    result.markers.push({
      time: event.timestamp,
      kind: graduated ? "graduation" : "pool-created",
      label: graduated ? "graduated to PumpSwap" : "PumpSwap pool created",
      mint: tokenMint.toBase58(),
      pool: event.pool.toBase58(),
      baseMint: base,
      quoteMint: quote,
      initialLiquidity: event.initialLiquidity,
      ...(event.layout === "extended-unknown" ? { layout: event.layout, unknownTail: event.unknownTail } : {}),
    });
  }
  return result;
}
