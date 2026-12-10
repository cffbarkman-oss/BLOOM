# ADR 0003 — Append-only domain histories and replay

## Status

Accepted for the existing recon journals/versioned record repositories.
Reference SQL and local contract tests exist; Q08 (production
persistence/integration) remains unanswered.

## Context

Project identity, moderation, evidence and other recorded histories must
survive edits and retries. Reordering, overwriting or accepting conflicting
records silently makes replay and review misleading. Some derived state,
such as checkpoints and snapshots, is not itself a journal.

## Decision

For append-only record families, retain earlier facts and record revisions,
corrections or reversals as new entries. Apply the identity, ordering,
expected-version and replay/conflict semantics of each port; do not
generalize exact-retry success to stores whose contract is revision-based.
Expose detached reads. Local durable implementations must retain the
history across reopen, fail closed on corrupt history where their replay
contract requires it, and publish progress only after its backing data.
Mutable whole-snapshot or checkpoint stores remain explicitly classified
as such, not as append-only ledgers.

## Consequences

- Review and rebuild from the durable record history rather than silently
  repairing original facts. The offline replay tool writes a scratch
  result only; promotion or production restore is not authorized.
- Test supported memory/file implementations against shared parity
  contracts; retain file-specific failure/reopen tests.
- Reference SQL identifies append-only tables and mutation protections;
  this lint and local single-writer testing are not executed database
  parity, distributed durability, transaction authority or backup proof.
- Append-only contracts do not determine legal retention/erasure (Q05),
  operational responsibility (Q06), or the production database and
  integration model (Q08). Do not infer an answer from reference DDL.

## Source commits

- `5714e10` — [wave 1 prompt 01](../handoff/01-project-domain-and-persistence.md)
  introduced the append-only project repository.
- `d008e1b` — [wave 2 prompt 20](../handoff/wave2-20-audit-durability-replay.md)
  strengthened read-side replay and durability contracts.
- `d757570` — [wave 3 prompt 59](../handoff/wave3-59-sql-repository-parity.md)
  mapped append-only and mutable families, parity kits and reference SQL.
- `2727583` — [wave 3 prompt 76](../handoff/wave3-76-ingest-replay-tooling.md)
  supplied the isolated offline replay workflow.

See the [persistence map](../persistence.md), [replay contract](../replay-contract.md)
and [replay runbook](../runbooks/replay.md).
