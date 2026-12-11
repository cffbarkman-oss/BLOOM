# ADR 0014 — Independent author-split reviews

## Status

Accepted as review process. No gate passage or independent human sign-off
is implied by adopting this process.

## Context

An author's passing tests can show that an implementation satisfies its
own assertions. They cannot establish that the assertions cover the
design or that an independent reviewer has found the implementation
acceptable. Reusing an author as an independent reviewer compromises that
distinction.

## Decision

Sol independently reviews Astra frontier changes (S89–S98); Astra
independently reviews Sol recon and process changes (A27). Record the
reviewing model, author, reviewed baseline, scope, evidence, verdict,
findings and residual conditions. Reviews in these prompts change only
documentation; existing tests can be run unchanged. Same-author
inspection is compatibility evidence, not independent review. A later
author fix needs independent reassessment of the original finding before
closure (as in S100).

N8, answered YES by the owner on 5 December 2026, permits an independently
authored test-only money checker for G2–G5 review work. It must not run
in production or be imported by production code. Finite independent
vectors are not the full frozen independent reference required for
qualification. N9, also YES, explicitly permits the bounded AUD-044 test
contract correction retaining denial and high severity with the
unattributed label. No broader assertion weakening follows.

## Consequences

Keep review prompt result, finding verdict, gate status and release
authorization separate. A completed review may record a failed gate;
the independent model review does not replace human, external, counsel
or owner approval. Consult the current finding registers rather than
assuming that a later feature resolves an earlier finding. Preserve
fail-closed behavior while owner decisions or evidence are missing.

## Source records and controls

- [S89–S98 handoffs](../handoff/INDEX.md) and
  [G2 review](../audit/R3-REVIEW-G2.md) — independent Sol reviews.
- [A27 recon review](../handoff/astra-A27-review-sol-gates-and-recon-r3.md)
  and [report](../audit/R3-REVIEW-RECON.md) — independent Astra review.
- [A07c owner-approved test contract](../handoff/astra-A07c-f16b-per-id-rework.md)
  and [S100 closure review](../handoff/wave4-100-review-closure-r3-fixes.md).
- [Owner process decisions and assumptions](../frontier/ASSUMPTIONS.md),
  [R3 findings](../audit/R3-FINDINGS.json),
  [unresolved review inventory](../audit/R3-OPEN.md),
  [gate requirements and signers](../frontier/GATES.md).
  Register checks validate recorded metadata; they cannot sign a gate.
