# ADR 0012 — Preserve skips and distinguish STOP causes

## Status

Accepted and implemented in S87 for runner skip records. The cause of
each of the three historical skips remains inferred, not verified.

## Context

An attempted prompt can STOP with useful fail-closed work, or it can
fail verification and not land at all. Without separate records, a
later pass can conceal a failed attempt and missing evidence can look
like a successful result.

## Decision

Record a skip-only runner commit with matching prompt identity,
`Result: skipped`, exact full parent reference and one new regular
skip-record file in `docs/frontier/skips/`. No source, approval, handoff
or generated table changes belong in that commit. Regenerate INDEX and
STATUS separately afterwards; the ordinary handoff HEAD exception does
not accept a stale skip table.

Classify STOP or skip cause using the documented taxonomy: process,
test-contract, boundary, toolchain, evidence, decision or timeout.
Ambiguous or unavailable evidence is unknown. Preserve inferred causes
as such. Retain only reviewed, redacted diagnostic data (at most the
last 40 output lines plus bounded metadata and STOP reason); do not
commit raw logs or secret material. The redactor is not proof of secrecy.

## Consequences

A later retry preserves all earlier skips. It cannot reuse prior test
counts for the failed attempt or assign a nonexistent commit. An
ordinary STOP-RECORDED result, a pass with limitations and a skip are
distinct dispositions. The historical A23, A02b and A06b records need
original runner evidence to establish an actual cause. Missing evidence
does not stop unrelated admissible work.

## Source commit and controls

- `5a3ce06e` — [S87 skip records](../handoff/wave4-87-skip-records-and-stop-taxonomy.md).
- [STOP taxonomy](../frontier/STOP-TAXONOMY.md) and
  [runner commit protocol](../runbooks/runner-commit-protocol.md).
- Skip-record, scope, INDEX and STATUS synthetic tests verify sole-file
  provenance, redaction, inference and retry visibility.
