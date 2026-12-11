# ADR 0004 — Fail-closed frontier contracts

## Status

Accepted and implemented as the recon stub convention. Individual frontier
implementations, qualification, review and owner decisions are still open.

## Context

Recon exposes interfaces and synthetic reference behavior while deferring
high-risk implementation and policy. A plausible placeholder success can
be mistaken for a granted permission, computed result or completed effect.
Before wave 2 prompt 16, multiple packages used separate pending-error
classes.

## Decision

Use the shared `@bark/frontier` identity for pending-frontier exceptions
and typed denials. A pending operation throws or denies, or reports
unavailable evidence according to its contract; it must not pretend to
perform an effect. Preserve the package-specific response envelope and
reason, including a tagged frontier item. Record deferred source/test
sites in the checked [frontier registry](../frontier-todos.md) and retain
the corresponding TODO acceptance tests until genuinely satisfied.

## Consequences

- Callers can distinguish the common pending error by identity, not by
  matching message text. Legacy error exports alias that shared class.
- A scaffold route may be callable yet still return a frontier-pending
  denial. Synthetic observations and pre-existing mock plans are neither
  financial authority nor provider qualification.
- The registry check fails on missing/invalid item tags and stale output.
  Registry presence and a passing negative test establish neither the
  deferred positive behavior nor approval for it.
- Follow the item design, blocking questions and qualified implementation
  workstream. Do not resolve [unanswered questions](../frontier/decisions.json)
  through defaults.

## Source commits

- `0f27ee0` — [wave 2 prompt 16](../handoff/wave2-16-frontier-stub-registry.md)
  established the shared error/deny identity and the checked registry.
- `c414511` — [wave 3 prompt 41](../handoff/wave3-41-frontier-boundary-gate.md)
  added owner-decision record types without choosing answers.

See the [frontier design index](../frontier/README.md) and
[review seams](../review/frontier-seams.md).
