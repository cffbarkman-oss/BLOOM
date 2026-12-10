# Wave 4 — 113: Retention policy and synthetic purge jobs

Date: 2026-12-06 (Stockholm). Starting HEAD `09d79c1` (S112), clean
at entry. The runner owns the commit and push; no Git writes.

Disposition: pass-with-limitations — synthetic policy fixture coverage, expiry, cascade and audit contracts are implemented; scoped configuration, Q05 retention authority, actual adapter coverage and durable restoration remain unresolved.

## Step-to-test evidence

1. **Policy schema and fixture.** `packages/support/src/retention-policy.ts`
   requires an explicit path and loads version 1, explicitly synthetic
   policy data. The test-only rows are in
   `packages/support/test/fixtures/retention-policy.synthetic.json`.
   The runner rejected the new `config/retention.json` path as outside
   this prompt's allowed scope; it has been removed, with no reader or gate
   depending on that path. The fixture is not an operational policy
   configuration and there is no default path or fallback.
   All 41 documented groups have named field sets and unresolved Q05
   basis: 16 removable-group placeholders of 2,592,000 fictional
   seconds (30 fictional days), and 25 retain-history/review-required
   decisions with null periods. There is no default or inferred legal
   approval. Parsing validates exact JSON shape, labels, field and store
   names, duplicates, positive integral periods, permitted modes and
   non-executable decision rows; detached values are immutable. Missing
   files, malformed JSON, duplicate keys (including escaped aliases),
   unknown properties, exotic objects, and getters are refused rather
   than defaulted. The six tests in
   `packages/support/test/retention-policy.synthetic.test.ts`:
   - retention loads the checked-in synthetic policy and preserves explicit Q05 decisions
   - retention validates and detaches immutable policy values
   - retention refuses invalid policy modes, missing periods and invented legal authority
   - retention refuses unknown shape, duplicate store or field names and unlabeled config
   - retention refuses accessors, exotic objects and inherited config fields without evaluating them
   - retention loader refuses missing, malformed and duplicate-key policy files without defaults

   Failing-first: TS2307/missing policy module and emitted test module
   not found; later loader regression reproduced acceptance of duplicate
   JSON members before the additional duplicate-key guard. All six
   passed before the guard fix. The guard fix changes the new policy
   test's implicit `loadRetentionPolicies()` call to an explicit fixture
   URL, preserving all policy count, authority and schema assertions;
   the missing-file test additionally asserts that an omitted path is
   rejected (`Reflect.apply(loadRetentionPolicies, undefined, [])`).
   This strengthens fail-closed behavior while removing the disallowed
   path. No previously committed test expectation is changed.

2. **Job and audit.** `packages/support/src/retention-job.ts` is a
   synchronous isolated reference workspace, with explicitly covered
   stores and trusted test clock. Each record needs synthetic
   provenance, an exclusive scope, known trigger, explicit no-hold
   fact, and field coverage; equality at the expiry boundary qualifies
   only in this fictional model. Regressed or invalid clocks fail
   without a run. Unknown or missing coverage has null per-store
   counts, never zero; aggregate totals describe covered stores only.
   The inventory independently prevents history/review-required stores
   being assigned a purge placeholder. Dry-run selects counts without
   modifying data; apply reevaluates and performs the withdrawal; each
   valid run creates one frozen count-only audit entry including mode
   and modeled time. Repeated apply removes nothing twice.
   `packages/support/test/retention-job.synthetic.test.ts`:
   - retention dry-run predicts cascade counts without mutating any synthetic read route
   - retention unknown timing, holds, scope and unclassified fields stay retained
   - retention uses each store's own period and honors an explicit decision-needed policy
   - retention missing or unavailable policy coverage is unknown, never a zero count or inferred permission
   - retention rejects invalid clocks, modes and malformed fixture rows before mutation
   - retention snapshots are owned by the model, not mutable aliases to fixture records
   - retention rejects every non-test profile including read, replay and apply on existing instances

   The CLI `scripts/retention-purge.synthetic.mjs` takes exactly
   `--dry-run` or `--apply` with an explicit test profile, uses only
   the checked-in `retention-purge.synthetic.json` record fixture and
   explicitly selected `retention-policy.synthetic.json` policy fixture, and emits
   the count-only run entry without record or bundle contents. Its
   apply mutates the fixture model in memory, not the fixture file or
   any database. It accepts no external paths.
   `packages/support/test/retention-cli.synthetic.test.ts`:
   - retention CLI reports count-only dry-run and apply on its fixed synthetic fixture
   - retention CLI refuses unknown or combined options and non-test profiles

   Failing-first: missing job module TS2307; the two CLI tests actually
   failed against the missing script, then passed against the new
   command. There is no new money path, network, or real-data adapter.

3. **Cascade.** The reference keeps independently copied primary,
   search postings, notification queue, cache and export-bundle views.
   Apply first inserts synthetic replay tombstones, then removes the
   selected records and all copies. A mixed export is invalidated in
   full, not reissued under its old ID; other bundles/rows remain
   available. Each read path checks the tombstone fence, and the tests
   verify raw container counts as well as read results. Tombstones
   reject old or modified same-ID records and stale export rebuilds
   within the same workspace. In-memory removal is not a secure
   memory erase, durable crash/restart, or proof about previously
   delivered copies. Additional tests in the job test file:
   - retention apply purges at inclusive deadline from independent primary, search, queue, cache and exports
   - retention tombstones prevent old record replay and stale mixed export reconstruction

   The dry-run/job tests also cover the nonmutation, repeat apply, and
   preservation of nonexpired and held records. These tests initially
   could not compile because the job module did not exist. The
   `TODO(frontier: F14)` test records real-data retention and
   qualified-store/restore gaps. Existing S74 search/source replay
   tests remain in the workspace suite; this job does **not** claim to
   purge those actual production-facing stores.

4. **Inventory gate.** `scripts/privacy-data-map.mjs` now joins the
   independently documented and runtime inventory to the same strict
   compiled policy loader, reading the synthetic policy fixture explicitly;
   missing, extra, duplicate and forbidden placeholder fixture policies
   fail the existing offline gate. The existing
   four selftests remain unchanged. Four new tests in
   `scripts/privacy-data-map.synthetic.test.mjs`:
   - retention coverage accepts explicit Q05 deferrals and a removable placeholder
   - retention coverage rejects missing and stale store policies
   - retention coverage rejects duplicate policies
   - retention coverage refuses purge placeholders for history or unknown treatment

   Failing-first: the new named function export did not exist; after
   implementation all eight script tests pass. The reviewed data map
   adds three source evidence rows for the policy reader, reference
   workspace and CLI. Synthetic policy fixture coverage is 41/41; source
   evidence reviewed paths: 522. This is a registration tripwire, not
   validation of the absent operational configuration or proof of
   completeness of actual deployed instances or adapters.

5. **Runbook.** [Retention runbook](../runbooks/retention.md) documents
   the schema, exact CLI commands, audit/count semantics, offline
   constraints, limitations, recovery and evidence needed. A
   failing-first runtime assertion for narrative text is not meaningful;
   the documented commands are exercised by the CLI and coverage tests.

## Open decisions and limitations

blocked: needs a Sol prompt to change config/retention.json

The guard rejected the new top-level configuration path. A future Sol
prompt whose authorized scope explicitly includes that path (or an
applicable recorded scope exception) must install and independently
validate the versioned configuration; any real-data schedule still
requires Q05 and the qualifications below. This prompt keeps only the
synthetic test fixture and its offline coverage gate.

decision-needed: Q05 Which controller, per-field purpose and basis, trigger/term, ownership scope, hold/release rules, financial/history exceptions, audit and withdrawal-linkage rules are approved? An explicit owner/privacy lead and counsel-approved schedule and independently reviewed scope is required; no placeholder is an approval.

decision-needed: Q08 Which durable store, transaction/isolation, worker fencing and restore contract is approved? Independent adapter tests of atomic or recoverable multi-copy purge, concurrent writers/holds, interrupted runs, persisted deletion fences and replay after reopening/restoring would remove the process-local limitation.

decision-needed: Q09 Which downstream and provider copies are in scope and how is their deletion/restore attested? An independently verified controller/processor inventory and qualified disposal/restore attestations are needed.

blocked: Step 2 actual storage job and durable audit are not activated; require Q05/Q08 decisions and scoped, independently reviewed per-instance adapters. The CLI is an isolated demonstration, not an operator command for real records.

blocked: Step 3 every actual store/read route, notification dedupe or external delivery, cache, backup/replica and previously issued export is not qualified; require the decisions above plus complete instance/route mapping, adapter contract tests and evidence of durable fencing and disposal or explicit unavailability. Existing history, third-party and public-chain copies are not destroyed.

F14/Q05-H and F14-08/21/27/30, Q08/Q09 and G10/F13 independent
review remain open; no original audit finding assigned or closed.
No protected regions, frontier implementation packages, apps, money
calculations, signing or real keys modified. No existing test
expectation changed, deleted, skipped or weakened. The internal
workspace dependency on `@bark/compliance` moves from development to
runtime to reuse the existing inventory and privacy gate, with no new
external dependencies. Every non-test profile denies actual job
construction, access and effects. Synthetic data is not qualification
evidence.

## Files and registers

- Support policy/job source, barrel, package manifest and README;
  the three new support tests and synthetic record and policy fixtures.
- `scripts/retention-purge.synthetic.mjs`, privacy map gate and its
  selftests, `docs/privacy-data-map.md`, `docs/runbooks/retention.md`,
  `docs/verification.json`, this handoff.
- `package-lock.json` via npm install; regenerated package, graph,
  count, compliance-hook, TODO, review-surface, verification, handoff
  and frontier status registers.

## Verification

Baseline from S112 verification at HEAD `09d79c1`. Focused new
support tests: 18 registered / 17 pass / 1 TODO / 0 fail; map script
selftests: 8 pass, including 4 new. The aggregate gate count is
unchanged.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4093 / 3957 / 136 / 0 | 4111 / 3974 / 137 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |
| Privacy-map script selftests | 4 / 4 / 0 / 0 | 8 / 8 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 72/72 | 72/72 |

Exact runner verification command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final post-guard full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build and typecheck passed. Workspace: 4,111
registrations, 3,974 passed, 137 TODO, zero failures, skips or
cancellations. System 80/80, offline E2E 19/19, and all 72 aggregate
gates (including the repeated unit/system tests, commit scope,
protected regions, privacy map, secret scan and generated registers)
passed. A preflight scan flagged ordinary README prose; rephrased
that sentence before the full run. No scanner or allowlist changed.
The post-guard focused tests also passed (17 pass, 1 TODO, 0 fail;
8/8 map selftests), and the 41-group coverage gate confirms the
explicit synthetic fixture. The rejected config path remains absent.
The runner independently re-verifies and owns the commit.
