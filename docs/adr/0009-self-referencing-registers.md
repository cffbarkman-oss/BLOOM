# ADR 0009 — Stable introducing-commit references in registers

## Status

Accepted and implemented in S83. This records provenance mechanics, not
approval of the changes being recorded.

## Context

The runner records one commit per prompt, after precommit verification.
A register containing the hash of its own introducing commit cannot be
written before that commit exists. Rewriting a parent hash as a fix
reference or continually committing status corrections would misstate
provenance or repeat the same problem.

## Decision

Use two distinct reference conventions:

- Generated INDEX and STATUS render a new handoff as pending runner
  commit. After commit, normalize only the exact pending row for the
  latest attempt whose handoff HEAD introduced. Accept its exact
  real-hash rendering too. Validate subject, trailers and handoff
  agreement; do not accept arbitrary stale rows or historic pending
  references. Before commit, unavailable trailer data stays unknown
  (an explicit matching Gate declaration can be displayed).
- Source audit and protected-change rows may use the literal `self`.
  Resolve it to the exact change introducing that row, using reachable
  history or the prospective worktree against HEAD. Require the actual
  protected digest change from each introducing parent, or a change to a
  cited finding file for an audit row. Keep the literal stable across
  subsequent commits.

## Consequences

The next handoff regenerates the preceding prompt's actual commit
evidence regardless of prompt order. An unrelated later HEAD requires
regeneration; skip-only commits follow [ADR 0012](0012-skip-records.md).
Do not rewrite previous approvals or replace unknown history with
guesses. These rules prove record consistency, not independent review.

## Source commit and controls

- `51198775` — [S83 self-referencing registers](../handoff/wave4-83-self-referencing-registers.md).
- [Runner commit protocol](../runbooks/runner-commit-protocol.md),
  [protected changes](../audit/protected-changes.md).
- Offline INDEX, STATUS, protected-region and audit-status regression
  suites cover precommit, unchanged postcommit, later HEAD and invalid
  provenance. No actual runner commit is created by the tests.
