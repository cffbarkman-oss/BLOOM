# ADR 0007 — Retain AUD-016 pending F17 frontier review

## Status

Accepted KEEP disposition for the integrated branch; frontier review
remains pending. The audit finding is not closed.

## Context

Audit commit `571d010` separated within-transaction event ordinal from
transaction position within a slot. Its read-side ordering changes also
touched the keeper-facing market adapter, which the audit fix review
identified as an out-of-scope change. That review noted uncertainty
when chain-order metadata is unavailable, and other read-side residuals.

## Decision

Retain the audit commit per the explicit wave 2 prompt 14 runner KEEP
decision, including the `compareEvents` ordering in
`packages/runner/src/market.ts`. Leave the market adapter unchanged on
wave 3; required F17 review and the document-only AUD-047 boundary remain.
Retaining the change does not authorize trading or independent review
closure. Later read-only replay corrections do not change this decision.

## Consequences

- Deterministic fallback order is not observed chain chronology, and
  selected stored prices do not prove executed trades.
- No keeper input or money-path work follows from read-side regression
  results. Refer any further disposition to the qualified frontier review.
- Preserve the open disposition and provenance in the audit status tables
  and [unresolved inventory](../audit/OPEN.md); do not mark F17 fixed just
  because the original commit and local tests exist.

## Source commits

- `571d010` — original retained AUD-016 audit change (see the
  [audit fix review](../audit/2026-12-FIX-REVIEW.md)).
- `c7b0b4d` — [wave 2 prompt 14 KEEP record](../handoff/wave2-14-integrate-wave1-and-audit.md#f17-kept-for-frontier-review).
- `d008e1b` — [wave 2 prompt 20](../handoff/wave2-20-audit-durability-replay.md)
  addressed read-side residuals while leaving the keeper adapter untouched.
- `245cc88` — [wave 3 prompt 39](../handoff/wave3-39-audit-status-truth.md)
  preserved frontier-required status in the checked catalog.
