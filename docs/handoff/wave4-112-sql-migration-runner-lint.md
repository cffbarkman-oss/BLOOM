# Wave 4 — 112: SQL migration lint and deferred runner

Date: 2026-12-06 (Stockholm). Starting HEAD `338821b`. The runner owns
the commit and push. No Git writes.

Disposition: pass-with-limitations — standalone lint and package reference inventory checks are retained; the scope guard blocks the root baseline and runner files, and Q08 remains open.

## Completed work and guard correction

- S112 originally added 22 ordered root migrations and a standalone
  TypeScript runner project. The runner rejected all 25 root SQL paths.
  None exists in HEAD; all 25 new files and their ignored compiled
  output have been removed. Root build, clean and typecheck commands
  and privacy/review scanner scopes are restored to HEAD.
- `scripts/sql-lint.mjs` remains a standalone candidate linter: canonical
  contiguous names, headers, explicit destructive-statement reason
  markers, primary keys, exact required money-like encodings, guarded
  variant/optional fields, unique schema identifiers, named indexes
  and required table coverage. It now requires an explicit candidate
  directory, with no default root SQL path. Missing input exits 2;
  missing directory exits 1. Empty inventory fails closed.
- All eleven original synthetic linter tests remain unchanged and pass.
  The new reference inventory selftests now independently pin the 22
  committed package SQL paths and all 28 reference tables, once each.
  Their former root filename, header, source and exact-body parity
  assertions require the rejected baseline and are deferred, not
  reported as passing. The runner's ten synthetic tests likewise
  require the rejected source and test paths and are deferred.
- The pre-existing `SQL migrations` gate is unchanged. The new
  `sql-lint selftests` gate runs the 13 retained tests. The original
  uncommitted root lint gate and compiled runner test registration
  were removed because their inputs are out of scope. No committed
  test or gate was skipped, deleted or weakened.
- The [SQL migration conventions](../sql-migrations.md) describe the
  proposed baseline and runner obligations as deferred work, not as
  present code. [Persistence](../persistence.md) links the guide.
- The reviewed privacy map registers only the standalone lint as
  nonstore. Verification metadata and generated verification/surface
  documents are updated to the actual retained work.

## Scope-blocked files

A subsequent Sol prompt explicitly authorizing these paths (or a
reviewed scope exception) is needed to restore the proposed baseline,
runner, project and tests. Qualification would require exact-body and
inventory checks, runner tests for ordering, replay, drift and invalid
histories, and successful build and gate integration.

blocked: needs a Sol prompt to change sql/migration-runner.ts

blocked: needs a Sol prompt to change sql/migrations/0001_alerts_liquidity_state.sql

blocked: needs a Sol prompt to change sql/migrations/0002_alerts_engine_state.sql

blocked: needs a Sol prompt to change sql/migrations/0003_alerts_delivery_log.sql

blocked: needs a Sol prompt to change sql/migrations/0004_community_community_journal.sql

blocked: needs a Sol prompt to change sql/migrations/0005_community_preferences.sql

blocked: needs a Sol prompt to change sql/migrations/0006_community_social_domain.sql

blocked: needs a Sol prompt to change sql/migrations/0007_community_social_moderation.sql

blocked: needs a Sol prompt to change sql/migrations/0008_community_social_consent.sql

blocked: needs a Sol prompt to change sql/migrations/0009_evidence_evidence_snapshot.sql

blocked: needs a Sol prompt to change sql/migrations/0010_ledger_ledger_records.sql

blocked: needs a Sol prompt to change sql/migrations/0011_lifecycle_lifecycle_log.sql

blocked: needs a Sol prompt to change sql/migrations/0012_market_listing.sql

blocked: needs a Sol prompt to change sql/migrations/0013_market_search.sql

blocked: needs a Sol prompt to change sql/migrations/0014_market_private_watchlists.sql

blocked: needs a Sol prompt to change sql/migrations/0015_market_legacy_watchlists.sql

blocked: needs a Sol prompt to change sql/migrations/0016_messaging_messaging_domain.sql

blocked: needs a Sol prompt to change sql/migrations/0017_messaging_messaging_moderation.sql

blocked: needs a Sol prompt to change sql/migrations/0018_paper_paper_receipts.sql

blocked: needs a Sol prompt to change sql/migrations/0019_project_project.sql

blocked: needs a Sol prompt to change sql/migrations/0020_projection_projection_checkpoints.sql

blocked: needs a Sol prompt to change sql/migrations/0021_server_launchpad_idempotency.sql

blocked: needs a Sol prompt to change sql/migrations/0022_support_case_journal.sql

blocked: needs a Sol prompt to change sql/test/migration-runner.synthetic.test.ts

blocked: needs a Sol prompt to change sql/tsconfig.json

## Other limitations and unchanged boundaries

blocked: Blanket physical NOT NULL for four existing variant-dependent ledger/paper quantity columns and an optional alert threshold — these retain semantic absence, not zero. The lint requires the exact existing discriminator and presence predicates or mandatory rule configuration. Removing this limitation needs a reviewed representation preserving absence, then adapter and parity tests against the selected Q08 store.

decision-needed: Q08 Which database, version, driver, transaction/isolation and migration-lock/recovery semantics are approved? A recorded owner decision and independent adapter validation (atomic DDL/history commit, exact encoding, permissions, repository contracts and crash/restart recovery) would remove the operational qualification limitation.

No audit or frontier ID is closed or promoted. No existing fail-closed
default is changed. No production driver, storage migration, money
authority, network path, live data, signing, or funds are involved.
Synthetic test data does not constitute operational evidence.

## Verification

Baseline: S111's final verification at `338821b`. The prior 73-gate
S112 result included the rejected paths and is not evidence for this
corrected tree. The focused retained lint and inventory tests pass 13/13.
An invocation without a candidate argument exits 2; one with an absent
candidate directory exits 1.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4093 / 3957 / 136 / 0 | 4093 / 3957 / 136 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |
| New SQL gate selftests | 0 / 0 / 0 / 0 | 13 / 13 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 71/71 | 72/72 |

Exact runner verification command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Install, build and typecheck passed;
4,093 workspace registrations (3,957 pass, 136 TODO, zero failures,
skips or cancellations), 80 system tests, 19/19 offline E2E steps and
all 72 aggregate gates passed. Both SQL gates, commit scope, protected
regions, secret scan, privacy inventory and generated registers are
green. The runner independently re-verifies and owns the commit/push.
