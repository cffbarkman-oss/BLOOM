# Replay contract (read-only history)

## Occurrences

The canonical occurrence key is `signature:source:kind:index`, where the
ordinal is a nonnegative safe integer within that transaction, source and
kind. Slot and transaction position describe observation/order, not identity.
The legacy `signature:index` key aliases the qualified key only when the
source, kind, signature and ordinal are all known and consistent. Two full
legacy records with the same raw ID but different source/kind are separate
occurrences. Lightweight/partial legacy inputs without that evidence retain
their opaque raw identity; they cannot be assumed to identify qualified rows.
Persisted full envelopes must validate before indexing or deduplication.

## Merge and order

First accepted observation wins on contradiction. Compatible observations
may enrich absent/undefined fields, including known transaction position
and payload fields; no known field may be removed or changed. Equal values
are idempotent. Arrays and non-record values are atomic; explicit null is
not silently replaced. A contradictory incoming observation is rejected
as a whole (including any proposed additions), recorded as a conflict with
the canonical key and differing field paths, and must not establish
coverage. For compatible inputs the merged content is independent of input
order. A fresh event may use the qualified ID; existing legacy display IDs
may remain unchanged. Cursor positions use the qualified occurrence key,
not the legacy display ID; ambiguous old raw cursors require restarting
pagination. Cursors are positions in the current ordered view, not immutable
snapshots across concurrent backfill/enrichment.

Order uses slot, actual transaction position when known, then deterministic
signature/ordinal/identity fallback. Missing positions sort after known
positions; this is not proof of chain chronology. Readers must distinguish
ordering uncertainty from measured history. `transactionPosition` reports
`unknown-position` for absent or invalid position evidence (represented by
the omitted `transactionIndex` field on the existing wire); the local
occurrence ordinal never supplies the missing position.

## Finality and coverage

Bundled RPC history reads request finalized records only. Custom fetchers,
backfill providers and imports must satisfy the same contract; the event
schema itself does not attest finality. A successful fetch or append is not
proof of complete history. Unavailable fetches, decode quarantine, conflicting
observations, malformed rows and unpersisted work leave coverage unknown,
not empty, safe or zero. Unknown intervals with known slots identify
affected inclusive ranges; unknown extent must remain explicit. Pending
work is not acknowledged until its events and gap evidence have been
persisted; an orderly stop must report failure or retain recoverable work
when it cannot persist pending data. Bounds on recent-window retries do not
turn expired unresolved signatures into completed history.

## Migration and recovery

Existing provisional or unknown-provenance history is not automatically
finalized by a later replay. A conflicting slot is evidence of incomplete
history, not permission to rewrite the prior record. Rebuild into a new
store from finalized provider history, verify coverage and decoder/ordinal
version, and only then adopt the rebuilt history. Replay omitted venues;
do not infer a missing venue from a legacy raw ID. Changed decoder ordinal
semantics require rebuild and new pagination positions, not identity
guessing. Preserve the source store and diagnostics for review. Legacy
range-only checkpoints without verified persisted events must be replayed.

Gap diagnostics are conservative: later good records do not clear unrelated
unknown intervals, and no automatic reconciliation/clearing is implied by
a replay. Operators must verify the missing interval and rebuild/review the
evidence before claiming completeness. One writer per event-store path and
its sidecars/checkpoints is required. Append/rename tests establish ordinary
I/O recovery, not power-loss durability or production provider qualification.
This contract is a read-path policy, not economic reconciliation, authority
to act, or a change to the F17 keeper-facing market adapter.
