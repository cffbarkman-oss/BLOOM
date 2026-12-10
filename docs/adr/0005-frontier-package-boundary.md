# ADR 0005 — Separate frontier implementation packages

## Status

Accepted and statically gated (wave 3 prompt 41). No particular frontier
implementation or application has been approved by the boundary work.

## Context

Recon owns interfaces, evidence contracts and fail-closed stubs. Frontier
implementations need independent qualification and may need isolated
dependency closures, without introducing reverse dependencies into
recon's reference workspaces.

## Decision

Recon packages may import other recon packages, including the shared
`@bark/frontier` contracts. Recon cannot import implementation workspaces
(`packages/frontier-*`) or apps, even as a type import or development
dependency. Frontier implementations may import other implementation
packages and recon's actual public index, not private modules or other
recon subpaths. Application composition belongs in `apps/`. The
implementation workstream is separate from wave-3 scope.

External dependencies may exist only in the eligible isolated
implementation/app dependency closure, subject to the existing licence,
lockfile, installation and notice checks. Recon retains ADR 0001.

## Consequences

- Dependencies flow from implementations toward contracts. Do not place
  private implementation details in a recon package as a shortcut.
- The frontier-boundary gate checks sources and dependency declarations.
  Its TypeScript-based static resolution is not a dynamic-loading sandbox.
- The supply-chain inventory follows lockfile dependency closures; the
  existence of an app or implementation does not exempt unrelated
  dependencies.
- This boundary is not permission to edit protected paths or deploy an
  implementation. Q01–Q17 remain separate recorded questions.

## Source commit

`c414511` — [wave 3 prompt 41](../handoff/wave3-41-frontier-boundary-gate.md)
added the boundary and history-scope gates and unanswered decision record.
See [frontier boundary](../frontier-boundary.md) for the exact import
directions, public index definition and verification commands.
