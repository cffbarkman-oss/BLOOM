/** Test-only deterministic input lane. No real provider data, addresses or transactions. */
import { eventId, type EventEnvelope, type EventSource, type TradePayload } from "@bark/stream";

export const SOAK_SEED = 108_2026;
export const SOAK_BATCH_SIZE = 1_000;
export const SOAK_FULL_EVENTS = 1_000_000;
export const SOAK_SMOKE_EVENTS = 10_000;
export const SOAK_PROJECTS = 1_024;
export const SOAK_VENUES = ["pumpfun", "pumpswap", "bags", "raydium", "meteora"] as const satisfies readonly EventSource[];
const MAX_BATCH_SIZE = 10_000;
const GROUP_SIZE = 10;
const DISTINCT_PER_GROUP = 7;
const FIRST_SLOT = 1_000_000;
const GROUPS_PER_RANGE = 16;
const slots = [4, 1, 0, 5, 3, 2, 6] as const;

export type SyntheticSoakEvent = EventEnvelope<TradePayload & { synthetic: true }> & { synthetic: true };

function integer(value: number, min: number, max: number): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError("synthetic soak parameter out of range");
}

// A counter-based 32-bit mixer. An offset can be reconstructed without generating its prefix.
function mix(seed: number, counter: number): number {
  let word = (seed ^ Math.imul(counter + 1, 0x9e3779b1)) >>> 0;
  word = Math.imul(word ^ (word >>> 16), 0x21f0aaad);
  word = Math.imul(word ^ (word >>> 15), 0x735a2d97);
  return (word ^ (word >>> 15)) >>> 0;
}

function time(slot: number): number {
  return 1_700_000_000 + Math.floor((slot - FIRST_SLOT) / 3);
}

function original(seed: number, group: number, position: number): SyntheticSoakEvent {
  const ordinal = group * DISTINCT_PER_GROUP + position;
  const value = mix(seed, ordinal);
  // An odd stride over the power-of-two project count visits every project before repeating.
  const stride = (mix(seed, 0) & (SOAK_PROJECTS - 1)) | 1;
  const project = (mix(seed, 1) + Math.imul(stride, ordinal)) & (SOAK_PROJECTS - 1);
  const source = SOAK_VENUES[value % SOAK_VENUES.length]!;
  const signature = "synthetic-soak-" + seed + "-" + ordinal;
  const base = FIRST_SLOT + Math.floor(group / GROUPS_PER_RANGE) * 8;
  // Deliberate local disorder, not unbounded historical backfill: keep the range under test fixed.
  const slot = base + (slots[position]! + mix(seed, group) % 7) % 7;
  const index = position % 3;
  return {
    synthetic: true,
    id: eventId(signature, index, source, "trade"),
    kind: "trade", source, signature, slot, index, blockTime: time(slot),
    // One initially sparse row will be enriched; another remains explicitly unknown.
    ...(position === 1 || position === 3 ? {} : { transactionIndex: (group % GROUPS_PER_RANGE) * DISTINCT_PER_GROUP + position }),
    mint: "synthetic-project-" + project,
    pool: "synthetic-pool-" + source + "-" + project,
    payload: {
      // Display-only fixture variation, independent of unit amounts.
      synthetic: true, price: 1 + mix(seed ^ 0x5d7a91b3, ordinal) % 1000,
      baseSize: 9_007_199_254_740_993n + BigInt(ordinal),
      quoteSize: 17n + BigInt(value),
      quoteMint: "synthetic-quote", quoteDecimals: 9,
    },
  };
}

function delivery(seed: number, offset: number): SyntheticSoakEvent {
  const group = Math.floor(offset / GROUP_SIZE);
  const position = offset % GROUP_SIZE;
  if (position < DISTINCT_PER_GROUP) return original(seed, group, position);
  if (position === 7) return original(seed, group, 0); // exact repeat
  if (position === 8) {
    const row = original(seed, group, 1);
    return {
      ...row, transactionIndex: (group % GROUPS_PER_RANGE) * DISTINCT_PER_GROUP + 1,
      payload: { ...row.payload, trader: "synthetic-trader-" + group },
    };
  }
  // Reorg-like contradictory slot for the same canonical occurrence. First observation wins;
  // the attempted addition must not leak into the retained row either.
  const row = original(seed, group, 2);
  const slot = FIRST_SLOT + Math.floor(group / GROUPS_PER_RANGE) * 8 + 7;
  return { ...row, slot, blockTime: time(slot), payload: { ...row.payload, trader: "synthetic-replacement" } };
}

/** Generate exactly one bounded slice of the input stream by delivery offset. */
export function syntheticBatch(seed: number, offset: number, count: number): SyntheticSoakEvent[] {
  integer(seed, 0, 0xffff_ffff);
  integer(offset, 0, SOAK_FULL_EVENTS);
  integer(count, 0, Math.min(MAX_BATCH_SIZE, SOAK_FULL_EVENTS - offset));
  return Array.from({ length: count }, (_, n) => delivery(seed, offset + n));
}

/** Iterate bounded batches, resuming at any delivery offset, including mid-group. */
export function* syntheticBatches(seed: number, total: number, batchSize: number, offset = 0): Generator<SyntheticSoakEvent[]> {
  integer(seed, 0, 0xffff_ffff);
  integer(total, 0, SOAK_FULL_EVENTS);
  integer(batchSize, 1, MAX_BATCH_SIZE);
  integer(offset, 0, total);
  for (let start = offset; start < total; start += batchSize) {
    yield syntheticBatch(seed, start, Math.min(batchSize, total - start));
  }
}

/** Independent closed-form expectations for any prefix, without materializing the stream.
 * Duplicate attempts include the compatible enrichment and rejected replacement. */
export function expectedSoakCounts(total: number): {
  events: number; accepted: number; duplicates: number; enrichments: number; conflicts: number;
} {
  integer(total, 0, SOAK_FULL_EVENTS);
  const full = Math.floor(total / GROUP_SIZE), remainder = total % GROUP_SIZE;
  const accepted = full * DISTINCT_PER_GROUP + Math.min(DISTINCT_PER_GROUP, remainder);
  return {
    events: total, accepted, duplicates: total - accepted,
    enrichments: full + (remainder >= 9 ? 1 : 0), conflicts: full,
  };
}
