# The indexer event contract

Every Bark surface is downstream of one stream. The chart needs trades, the execution layer needs
settlements, launch pages need graduations and reserve releases. If each consumer parses chain data
itself, they will disagree - and the disagreement surfaces as two pages that contradict each other
in a screenshot.

packages/stream defines the envelope they all consume.

---

## The envelope

~~~ts
interface EventEnvelope<T> {
  id: string;          // signature:index
  kind: "trade" | "launch" | "graduation" | "liquidity" | "settlement" | "fee-claim";
  source: "pumpfun" | "pumpswap" | "bags" | "raydium" | "meteora" | "bark";
  slot: number;
  index: number;       // transaction index within the slot
  blockTime: number;   // unix seconds from the block, never the ingest clock
  signature: string;
  mint?: string;
  pool?: string;
  payload: T;
}
~~~

Five properties do the work:

1. **id is deterministic** (signature:index), so ingestion is idempotent. Retries are normal;
   duplicates must be free rather than an error.
2. **Ordering is total** - slot, then intra-slot index. A replay produces the same sequence every
   time, which is what makes debugging possible.
3. **source is named**, so a bad number traces to one program rather than "the indexer".
4. **blockTime comes from the block**, not the ingest clock, so historical charts never shift.
5. **payload is typed per kind**, never a raw blob. A blob is where schema drift hides.

---

## Deduplication keeps the first occurrence

Not the last. A replay should never overwrite an event that was already stored and possibly already
consumed - downstream state may already depend on it, and silently replacing history is worse than
dropping a duplicate.

---

## Gaps are reported, not smoothed over

slotGaps() returns missing slot ranges. A gap is usually a stream failure, not a quiet chain: Solana
produces a slot roughly every 400ms regardless of whether anyone trades. Surfacing the gap lets an
operator backfill before a chart shows a false flat line.

---

## The bridge into the chart

tradeFromEvent() converts a trade event into the chart contract and **refuses anything else**. A
launch event is not a trade; a trade with a non-positive price or base size is not a trade. Those
checks exist at the boundary because the alternative is a candle computed from garbage.

tradesFromEvents() drops non-trade events rather than failing the batch, because mixed streams are
the normal case.

---

## What this does not define

- **Storage.** The envelope is transport-shaped; Postgres, ClickHouse or a queue all work. The
  contract is the shape, not the schema.
- **Schema evolution.** Adding a payload field is easy; removing one silently breaks consumers. The
  rule should be additive-only with a version on the payload, decided when the first external
  consumer exists rather than now.
- **Reorg handling.** Slots can be reverted. The envelope carries what is needed to identify a reorg
  (slot and signature), but the policy - how deep to trust, when to re-derive - belongs to the
  indexer, not the contract.

---

## Tests

Eleven tests cover id determinism and uniqueness, per-field validation, whole-batch refusal on one
bad event, dedupe keeping the first occurrence, total ordering by slot and index, gap detection,
the trade bridge, refusal of non-trade and impossible trades, and mixed-batch filtering.
