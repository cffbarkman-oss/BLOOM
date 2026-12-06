/**
 * Graduation markers.
 *
 * A token that graduates from a bonding curve into this AMM emits a create-pool event, and unlike
 * the swap event it carries both mints. That makes the boundary derivable rather than inferred:
 * the chart can say "this is the minute the venue changed" instead of leaving a discontinuity for a
 * user to guess at.
 *
 * The marker is a plain object matching @bark/chart's Marker structurally, so this package does not
 * take a dependency on the chart just to describe a point in time.
 */

import type { UnknownTail } from "./layout.js";
import { programDataLines } from "@bark/solana";
import { DISCRIMINATORS, matchesDiscriminator, PUMPSWAP_PROGRAM_ID } from "./programs.js";
import { decodeCreatePoolEvent } from "./events.js";
import type { RpcTransactionLike } from "./decode-transaction.js";

export interface GraduationMarker {
  /** Unix seconds of the create-pool event. */
  time: number;
  kind: "graduation";
  label: string;
  /** Mint the marker belongs to - the token, not the quote asset. */
  mint: string;
  pool: string;
  initialLiquidity: bigint;
  /** Present only when the event contains undecoded suffix bytes. */
  layout?: "extended-unknown";
  unknownTail?: UnknownTail;
}

/** Quote assets that mean "the other side is the token". */
const DEFAULT_QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // wrapped SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
]);

export interface DecodeMarkersResult {
  markers: GraduationMarker[];
  reverted: boolean;
  unreadable: number;
  /** Data lines outside an established PumpSwap invocation. */
  unattributed: number;
}

export function decodePumpswapMarkers(
  transaction: RpcTransactionLike,
  options: { quoteMints?: Set<string> } = {},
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
      if (bytes.length < 8 || !matchesDiscriminator(bytes, DISCRIMINATORS.createPoolEvent)) continue;
      event = decodeCreatePoolEvent(bytes);
    } catch {
      result.unreadable += 1;
      continue;
    }

    const base = event.baseMint.toBase58();
    const quote = event.quoteMint.toBase58();
    // the token is whichever side is not the quote asset; if neither is known, prefer base
    const mint = quoteMints.has(quote) ? base : quoteMints.has(base) ? quote : base;

    result.markers.push({
      time: event.timestamp,
      kind: "graduation",
      label: "graduated to PumpSwap",
      mint,
      pool: event.pool.toBase58(),
      initialLiquidity: event.initialLiquidity,
      ...(event.layout === "extended-unknown" ? { layout: event.layout, unknownTail: event.unknownTail } : {}),
    });
  }
  return result;
}
