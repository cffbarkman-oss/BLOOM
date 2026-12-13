# Stream gap detection

`packages/stream/src/gaps.ts` watches a live feed and turns drops, reorders and reconnects into typed gap
records. The records feed the existing backfill planner (`planBackfill`, `runBackfill`) and the first-wins
merge (`mergeBackfillWithConflicts`) without changing either. See [event-contract.md](event-contract.md) for
the envelope and [the stream package](../packages/stream/README.md).

The module is not yet exported from the package root (`src/index.ts`); a later item adds the export. Until
then, import it by path inside the repository.

## What it tracks

One detector (`createGapDetector()`) keeps, per `EventSource`:

- the highest slot delivered;
- when the transport numbers its messages, the last sequence number on the current connection and the slot
  that message carried;
- a connection counter that `reconnect(source)` advances.

`observe({ source, slot, sequence? })` accepts an `EventEnvelope` as is, or a bare slot notification. Each call
returns one of these kinds:

| Kind | Meaning |
| --- | --- |
| `first` | First observation for the source. It sets the baseline and opens nothing. |
| `in-order` | Same or next slot, or the next sequence number. |
| `gap` | A new gap record was opened (returned as `gap`). |
| `late` | An older slot, or a missing sequence number, arriving inside an open gap. |
| `reordered` | An older slot outside every open gap. |
| `duplicate` | A sequence number already passed on this connection. |

## Gap records

```ts
interface StreamGap {
  id: number;                 // detection ordinal, increasing
  source: EventSource;
  reason: "slot-skip" | "sequence-skip" | "reconnect";
  range: SlotRange;           // inclusive slots to re-read
  missingSequences?: { from: number; to: number }; // sequence-skip only
  detectedAtSlot: number;
}
```

| Reason | When | Range |
| --- | --- | --- |
| `slot-skip` | No sequence numbers on both sides, and the slot jumps past the highest one plus one. | The skipped slots only. |
| `sequence-skip` | The sequence number jumps on the same connection. | From the slot of the last numbered message to the slot of this one, both included: the lost messages were sent in between, and either edge slot may hold some of them. |
| `reconnect` | First observation after `reconnect(source)`, or an inferred restart (below). | From the highest slot before the drop to the first slot after it, both included: neither edge slot is known to be complete. |

With contiguous sequence numbers, a slot jump is a quiet source, not a gap: the transport proves nothing was
dropped. Supply `sequence` only when the transport really numbers every message in send order. Numbering
restarts after `reconnect()`.

A sequence number at or below the last one that carries a slot above the highest seen contradicts the
numbering: the transport restarted it without a `reconnect()` call. The detector treats that as a reconnect
(an inferred restart): it opens a `reconnect` gap, counts it in `reconnects` and continues from the new number,
so the slots in between are re-read rather than assumed complete. At or below the highest slot, a passed number
stays a `duplicate` (or `late`, when it was reported missing).

## Filling gaps

```ts
for (const request of detector.backfillRequests({ maxSlotsPerBatch: 500 })) {
  const progress = progressFor(request.source);          // one BackfillProgress per source
  await runBackfill(request.gaps, progress, provider, sink);
  detector.markFilled(request.source, progress.toJSON()); // only durably covered ranges
}
```

- `backfillRequests()` gives one request per source with unfilled slots, sorted by source name, with the
  normalized ranges (`gaps`) and the planned batches (`planBackfill`).
- `markFilled(source, ranges)` subtracts covered ranges. A gap counts as filled only when its whole range is
  covered; a failed batch keeps its part open. It returns the records it filled.
- A late or reordered event never closes a gap. Only a completed backfill does: one event in a slot does not
  prove the slot is complete.
- A fully filled gap is dropped from memory; its counts stay. A later event in its range is `reordered`, not
  `late`, and a missing number it listed is no longer `late`. Memory and per-observation work grow with the
  gaps still open, not with the life of the feed.
- Merging live and replayed events stays first-wins and deterministic: the live copy is kept, a contradicting
  replay is reported as a conflict, and replies in any batch order give the same result (tested).

## Counts

`counts()` returns `observations`, `detected` (with `detectedByReason`), `filled`, `open` (detected minus
filled), `late`, `reordered`, `duplicates` and `reconnects` (`reconnect()` calls plus inferred restarts).

## Limits (deliberate)

- A gap is a request to check, not proof of lost data. A source can be quiet for a slot and a leader can skip
  one; without sequence numbers every quiet slot opens a `slot-skip` gap, which a backfill confirms cheaply.
- Without sequence numbers, a slot that was only partly delivered cannot be seen.
- Loss before the first observation, or after the last one, has no neighbour to reveal it. The first window
  is the caller's backfill from its own checkpoint; tail loss shows up when the next message arrives.
- A late copy of a number that was never reported missing (for example a reordered message right after a
  reconnect) counts as `duplicate`. The slot is still inside the reconnect gap, so nothing is lost.
- Per-source state lives in null-prototype records, so any source string stays inside its detector.
- The detector is in memory and does no I/O. It does not persist its cursors; after a restart, resume from the
  stored backfill checkpoint.
- A very large slot jump makes a very large gap; `planBackfill` refuses a plan above its batch limit, so page
  the ranges in that case.
- No network calls, no signing, no fees. Tests use synthetic envelopes only.
