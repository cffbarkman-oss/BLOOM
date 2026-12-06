# Wave 4 — 114: Backup and restore tooling

Date: 2026-12-06 (Stockholm). Starting HEAD `87f6204` (S113);
clean at entry. The runner owns the single commit and push.

Disposition: pass-with-limitations — the offline synthetic checkpoint backup, verify, restore and rebuild drill are implemented; operational checkpoint coverage, durable restoration and retention approval remain open.

## Step-to-test evidence

1. **Checkpoint backup and CLI.** The isolated `bark backup
   create|verify|restore` dispatch in `packages/cli/src/entry.ts` and
   `backup-cmd.ts` keeps the legacy command parser unchanged. All
   operations require the expected checkpoint ID; create also requires
   an explicit quiescence assertion. `packages/cli/src/backup.ts`
   implements a versioned manifest with exact per-file checksums and
   membership, bound to the source host's checkpoint descriptor.
   Only detached local synthetic files in a dedicated stopped source
   directory are in scope; the command cannot establish a live
   application transaction boundary. All declared data members and both
   metadata files are bounded (64 files, 16 MiB per file, 64 MiB total).
   The journal uses the existing fixture event metadata contract; native
   FileRepository revisions reuse the existing exported codec and
   validate continuous versions. No opaque binary input is admitted.
   Tests in `packages/cli/test/backup.synthetic.test.ts`:
   - backup create verifies checkpoint-bound exact member set and restores into empty directory
   - backup refuses source mutations after the checkpoint without publishing output
   - backup refuses a file changed during the multi-file checkpoint read

   The latter injects a deterministic file mutation after the initial
   stamps in an isolated child, not a timing-dependent sleep. The five
   tests in `packages/cli/test/backup-cmd.synthetic.test.ts`:
   - backup help dispatches offline with no test profile or datastore
   - backup CLI refuses missing, duplicate, unknown and cross-command options before opening paths
   - backup CLI denies all non-test profiles before path access
   - backup CLI creates, verifies and restores a checkpoint with synthetic JSON reports
   - backup CLI reports fixed typed checkpoint failures and leaves empty restore target unchanged

   Failing-first: five CLI tests actually failed against legacy entry
   (0/5 passed); the core tests initially failed to compile with TS2307
   because there was no backup module. The core and CLI are offline
   and the latter returns only fixed synthetic success/error records.
2. **Fail-closed verify/restore.** Verify the complete manifest and member
   set before writing any restored data. Refuse missing, extra, corrupt,
   incompatible and mismatched inputs, including invalid filesystem
   members and a destination that is not a separate empty directory.
   Typed errors remain local and do not disclose record contents.
   Restore requires an existing empty target; create can also use an
   absent destination. Both stage private files from verified captured
   bytes, synchronize the files and directory, then publish by rename.
   No subsequent source reads can substitute unverified bytes. The
   relevant core tests:
   - backup refuses omitted, extra, symlinked, or hardlinked members
   - backup verify refuses missing, changed, and extra members before touching the restore target
   - backup refuses schema upgrades, checkpoint mismatches, and malformed manifests
   - backup refuses nonempty or aliased targets and leaves their contents alone
   - backup refuses malformed or torn synthetic journals and newer payload schemas
   - backup API refuses explicit non-test profiles before path access

   The new refusal tests pin mandatory checksum, checkpoint,
   version, exact membership, malformed/torn rows and non-test profile
   denial. Any full service-wide rollback claim remains out of scope.
3. **Restore drill.** `packages/cli/test/backup-drill.synthetic.test.ts`
   exercises the actual FileEventStore and FileRepository. After making
   a backup, it mutates both live inputs, restores into a separate
   directory, compares reopened journal and version-history hashes, and
   rebuilds the existing synthetic projection from the restored journal
   into independent scratch output. The original remains mutated.
   - backup drill restores quiesced journal and versioned file repository, then rebuilds identical state hashes

   Both hashes and counts are asserted before mutation, after mutation,
   and after fresh reopen; the rebuild uses restored on-disk journal
   bytes, not the saved source array. The test includes an exact
   above-safe-number bigint sequence in repository revision history.
   Failing-first: TS2307 and emitted test ERR_MODULE_NOT_FOUND;
   after the module was added the drill passes.
4. **Retention interaction.** The same drill file restores a synthetic
   record input to a fresh S113 reference workspace and advances the
   modeled test clock to the original trigger's expiry boundary. The
   next apply purges the expired record and derived copies; held and
   nonexpired rows persist. A repeat apply and replay fence are checked.
   This demonstrates expiry re-evaluation, not a durable withdrawal
   record or destruction of backup media.
   - restore-retention drill: original age determines expiry on the next modeled job

   Failing-first: same missing compiled module as step 3. The test
   verifies the original trigger is preserved, the first modeled job
   at the inclusive boundary, derived copy counts, repeated apply,
   replay denial, and retention of the on-disk fixture bytes.
5. **Secret handling and runbook.** The member-set scanner refuses secret-
   shaped content and unadmitted file types. The
   [backup and restore runbook](../runbooks/backup-restore.md) describes
   preparation, recovery, privacy boundaries and limitations; the
   [retention runbook](../runbooks/retention.md) also records the drill.
   Core tests:
   - backup refuses unlabeled, malformed, or credential-shaped payloads without exposing them
   - backup scans actual repository decoded credential-labelled fields and disguised byte arrays
   - backup refuses schema upgrades, checkpoint mismatches, and malformed manifests
   - backup refuses omitted, extra, symlinked, or hardlinked members

   Scan all declared members and their decoded values, native encoded
   repository fields, manifest/descriptor metadata and member names.
   The only recognized public address exception is the exact pinned
   registry program ID in its validated event field; digest metadata
   is bound to computed bytes. The existing support detector is reused
   plus additional API-prefix shape checks, with no changes to the
   repository secret scan or allowlist. Refuse unsupported binary
   files rather than claim secret absence from unscanned data. A clean
   heuristic scan is not a guarantee of secret absence. Narrative
   runbook text has no meaningful failing-first runtime assertion;
   its commands and refusal contracts are exercised in the CLI tests.
   The F14 TODO test keeps unapproved operational backup and retention
   behavior explicitly outside the implemented test profile.

## Open decisions and limitations

blocked: Step 1 operational store coverage and application-wide live checkpoints, including native binary pipeline snapshots, unlabelled sidecars, SQL and protected stores — require approved, independently reviewed format-specific adapters and an inventory of every participating store, plus quiescence or an atomic checkpoint protocol. The current detached source declaration is a trusted operator assertion and cannot prove logical completeness beyond its exact declared member set. Opaque binary material is refused rather than copied without a scan.

blocked: Steps 2–3 multiwriter/process-loss and media-loss recovery qualification — require checkpoint fencing, reviewed durable storage and target publication recovery, independent restore drills against the approved service configuration and evidence of authenticity and access protection. Local SHA-256 checks do not authenticate a maliciously replaced whole backup.

decision-needed: Q05 Which backup retention, authorized scope, disclosure, holds, withdrawal linkage, access, media-disposal and post-restore purge rules are approved? Owner/privacy lead and counsel approval and independent privacy review are needed. No synthetic expiry fixture is a legal schedule.

decision-needed: Q08 Which durable store, crash recovery and isolation contract is approved for checkpoint, backup, restore, replay and retention? Require qualified adapter contracts and actual durable cross-restore deletion fencing before restored real-data publication.

decision-needed: Q09 Which downstream/processor copies and retention attestations are in scope? Require an independently verified inventory and recovery/disposal evidence or explicit unavailable status.

blocked: Step 4 actual storage/data deletion, prior-withdrawal continuity across restores, backup media disposal and release of a restored real-data state remain unavailable; require the Q05/Q08/Q09 evidence above. The S113 reference has no durable store or backup destruction adapter.

No previously committed test expectation changed, deleted, skipped or
weakened. The CLI harness adds two ordinary cases (83 to 85) and the
command documentation generator identifies the independently parsed
backup operation (35 to 36 commands) without removing any prior
command coverage. The native repository codec export is a rename and
visibility change of the existing decoder, not an encoding change.

No audit or frontier ID newly closed or promoted. F14/Q05, Q08/Q09
and independent F13/G10 review remain open. No money path, transaction
building, signing, network, real keys, frontier implementation, apps,
programs or protected regions changed. Synthetic tests do not supply
qualification evidence.

## Files and registers

- CLI: `packages/cli/src/backup.ts`, `backup-cmd.ts`, `entry.ts`,
  the three new backup test files, README, package manifest and
  tsconfig references; internal workspace dependencies only
  (`@bark/support`, `@bark/compliance`).
- Existing decoder export in `packages/project/src/repository.ts`.
- Command descriptors and gate: `docs/commands.json`,
  `scripts/commands-doc.mjs`, CLI harness and documentation.
- Backup and retention runbooks, privacy data map evidence (524
  reviewed source paths, same 41 groups), this handoff.
- Lockfile regenerated by npm install; generated commands, package
  tables, counts, workspace graph, frontier TODO, compliance hook,
  review surface, handoff index and frontier status registers.

## Verification

Baseline S113 at `87f6204`: 4,111 registered / 3,974 pass / 137 TODO / 0 fail.
New focused test cases: 19 registered / 18 pass / 1 TODO / 0 fail;
the CLI harness passes 85/85 and command-reference gate passes.
The full workspace run confirms these totals.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4111 / 3974 / 137 / 0 | 4130 / 3992 / 138 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |
| CLI harness | 83 / 83 / 0 / 0 | 85 / 85 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 72/72 | 72/72 |

The exact runner verification command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build and typecheck passed. Workspace: 4,130
registrations, 3,992 pass, 138 TODO, zero failures, skips or
cancellations. System: 80/80; offline E2E: 19/19; all 72 aggregate
gates passed, including repeated workspace/system suites, commit scope,
protected regions, secret scan, privacy map, CLI command/harness,
OpenAPI/client drift and generated registers. The focused core,
CLI and drill tests passed (18 pass, one TODO). No opt-in network
or localnet command is required by this prompt. The runner
independently re-verifies and owns the commit/push.
