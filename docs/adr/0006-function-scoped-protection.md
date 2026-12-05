# ADR 0006 — Function-scoped protected regions

## Status

Accepted and mechanically checked (wave 3 prompts 40 and 41). Existing
whole-path protections remain in force.

## Context

Whole-file protection of audit findings marked money-moving also barred
unrelated read-only fixes in mixed files. Reducing that incidental scope
requires preserving the sensitive source and test regions, not an
exception for changing financial behavior.

## Decision

Use the named regions and whole-path scopes in the sealed
[protected inventory](../audit/protected-regions.json). Region hashing
normalizes CRLF to LF only; selectors are independent of line offsets.
Check the current worktree including prospective files, and whole-path
seals include file additions/deletions. The history gate checks every
applicable wave-3 prompt commit against each parent, in the configured
range. Missing, ambiguous or changed protected regions and changed
protected paths are failures.

A non-region change in a mixed file can be within authorized scope; the
gate is not permission to change money-moving behavior. Preserve the
existing whole-package, keeper/market file, implementation and app
restrictions and the separate [review record](../audit/protected-changes.md).
Wave 3 may neither update the protected inventory nor alter the review
record to make an inadmissible change pass.

## Consequences

- Read-only work can progress outside the protected regions, subject to
  the original scope rule, F16/F17, and applicable frontier gates.
- Passing the worktree or commit-scope gate is an integrity assertion,
  not a review of unprotected behavior or proof of production readiness.
- An authorized future review/integration must address any sealed change
  separately; no approval path is granted by this ADR.

## Source commits

- `228df07` — [wave 3 prompt 40](../handoff/wave3-40-protected-regions.md)
  established selectors, digests, whole-path seals and the worktree check.
- `c414511` — [wave 3 prompt 41](../handoff/wave3-41-frontier-boundary-gate.md)
  established per-parent history checking of wave-3 commits.

See [frontier boundary](../frontier-boundary.md#commit-scope-wave-3).
