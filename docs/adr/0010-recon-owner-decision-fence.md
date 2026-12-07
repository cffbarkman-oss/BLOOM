# ADR 0010 — Recon owner-decision fence

## Status

Accepted in S86; denial is implemented. Independent G6 review and explicit
authorization remain prerequisites for any future release of the fence.
Extends [ADR 0004](0004-fail-closed-frontier-stubs.md) and
[ADR 0005](0005-frontier-package-boundary.md).

## Context

Recon must refuse decision-dependent effects without depending on
frontier implementation packages. A profile flag, test assumption or
plausible default is not an owner decision.

## Decision

Use the recon-owned public `@bark/frontier` function
`requireOwnerDecision(question, site, expectedDecisionId?)`.
The root build copies the canonical decision register into the compiled
package; the gate checks byte equality. Require complete, valid decision
metadata with explicit source, date and unique decision ID for answered
rows. Missing, invalid or unanswered evidence denies with the shared
`FrontierPendingError`, carrying the question and call site. An absent
or mismatched expected decision ID denies; even a match still denies
pending independently reviewed release authorization. No profile or
environment override enables effects.

Keep Q and N question types distinct at the seam. The static call-site
register identifies actual exported-function references, distinguishes
tests from runtime, and labels computed arguments unknown. It does not
prove the absence of indirect calls or interpret owner answers.

## Consequences

The checked-in decision metadata remains unanswered. Distinguish that
runtime metadata from the owner's two recorded process decisions of
5 December 2026 ([assumption register](../frontier/ASSUMPTIONS.md)): N8 permits a different model's test-only checker (never
production code); N9 retains a high-severity unsellable result but labels
unattributed errors as unattributed rather than honeypot. Neither
authorizes financial effects or changes the fence. Q01–Q17 and N1–N7
remain unanswered. See [ADR 0014](0014-author-split-reviews.md).

Record new call sites via the generator, and require scope authorization
for protected integrations. Adding a refusal API does not discharge any
pending implementation or review.

## Source commits and controls

- `8853b847` — [S86 fence](../handoff/wave4-86-recon-owner-decision-fence.md).
- `1229fccc` — [A07c N9 and F16 dispositions](../handoff/astra-A07c-f16b-per-id-rework.md).
- [Decision metadata](../frontier/decisions.json),
  [call-site inventory](../frontier/recon-fences.md),
  [boundary contract](../frontier-boundary.md#owner-decisions).
- Packaged decision, profile refusal and call-site inventory tests run
  offline; the recon decision and fence-site gates check their artifacts.
