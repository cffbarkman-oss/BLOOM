# ADR 0011 — Per-package protected regions and runner authorization

## Status

Accepted in S85, hardened in S99. Extends
[ADR 0006](0006-function-scoped-protection.md) without changing the original
baseline, named selectors or wave-3 rules.

## Context

Frontier implementations, program crates and apps are developed in the
same branch as recon. A single coarse directory seal conflates unrelated
changes. Conversely, a package-local seal alone cannot establish that a
prompt was authorized to change it.

## Decision

Seal each registered frontier implementation package, program crate and
app separately, alongside the existing recon whole-path and named-region
seals. Preserve coverage of known roots even when absent. For a changed
scope, require its exact digest approval in the introducing change with
`self` provenance; a change affecting two scopes requires both approvals.
Future roots require registration against the original baseline.
Historical coarse approvals are mapped to actual introducing changes;
they grant no new permission.

The round-3 scope gate checks prompt subject/trailer consistency and all
parent edges since the round-2 tip in the checked range. Sol owns recon
and process work outside protected regions; Astra owns frontier work.
An exception is for an exact assigned file, with reason for Sol or
registered AUD ID for Astra recon work. A declaration is not authority:
the runner supplies an independent exact grant tied to the selected
parent outside the candidate worktree. The pinned pre-S99 historical
grants bind only to their original accepted commits. Protected digest
approval remains a separate requirement.

## Consequences

Unapproved intermediate edits remain violations even if later reverted.
Missing or ambiguous regions fail closed. Subject and trailer checks do
not authenticate authorship; verification depends on the trusted runner,
verifier and authorization input. Neither change provenance nor scope
permission qualifies an implementation or authorizes money movement.

## Source commits and controls

- `2692baec` — [S85 scope and granularity](../handoff/wave4-85-commit-scope-and-protected-granularity.md).
- `e3099c9d` — [S99 independent scope authorization](../handoff/wave4-99-fix-r3-recon-findings.md).
- [Protected inventory](../audit/protected-regions.json),
  [protected changes](../audit/protected-changes.md),
  [scope declarations](../audit/commit-scope.json),
  [runner protocol](../runbooks/runner-commit-protocol.md).
- Protected-region and commit-scope synthetic tests check separate
  approvals, exact grants, parent edges and negative cases.
