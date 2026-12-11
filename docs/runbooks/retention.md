# Retention and purge job — synthetic reference

**Status: Q05 decision-needed.** This runbook is for the local, offline,
synthetic test profile only. No real subject data, production store,
provider, queue, bucket, SQL table, backup or immutable source history is
authorized to be read or destroyed. Keep existing data securely pending
the owner/privacy lead and counsel's determination; pause affected
real-data processing where authority is missing. This is not a legal
retention schedule or an erasure attestation.

## Policy inventory

[retention-policy.synthetic.json](../../packages/support/test/fixtures/retention-policy.synthetic.json)
is the versioned test fixture for every group in the
[privacy data map](../privacy-data-map.md). Each entry specifies a store,
field set, retention treatment, duration in whole seconds (or null),
and pending basis. The fictional durations marked `placeholder` are
test inputs only; they do not supply an approved legal basis, trigger,
term or hold release. Entries marked `decision-needed` retain data and
have no period. There is no automatic activation or fallback period.
Do not reinterpret an existing domain TTL as legal retention.
The proposed `config/retention.json` is not installed: that path is outside
this prompt's edit scope and needs a separate scoped Sol prompt. The
policy reader requires an explicit file path; there is no operational
configuration fallback or implicit fixture selection.

After building, the offline `node scripts/privacy-data-map.mjs` check
requires a schema-valid fixture policy for every documented group (rejecting
unknown, duplicate and missing groups) and forbids expiry placeholders
for history/review-required groups. It also checks the source inventory
and its documented storage-evidence fingerprints. Coverage of policy
fixture rows is **not** validation of a deployed policy configuration,
coverage of deployed data or a claim that every field classification is
approved.

## Dry run, apply and verification

From the repository root with locked build tools:

```sh
npm ci
npm run build
BARK_FRONTIER_PROFILE=test node scripts/retention-purge.synthetic.mjs --dry-run
BARK_FRONTIER_PROFILE=test node scripts/retention-purge.synthetic.mjs --apply
node --test --test-reporter=tap packages/support/dist/test/retention-*.test.js
node scripts/privacy-data-map.mjs
```

Both CLI invocations explicitly load the same fixed, bundled fictional
policy and record fixtures, freshly initialized in memory. They accept
exactly one mode and no
input, output or store paths. The explicitly synthetic apply exercises
removal **in memory**; it does not edit the fixture, persist a job,
perform a real store write or delete a file. The library reference can
run repeatedly on the same in-memory state. An isolated process stops
with a nonzero status if the test profile is absent or not explicitly
selected. In particular, do not run any of these with operational data.

Dry-run reports counts without mutating records, indexes, caches,
queues or export bundles. Apply uses a fresh evaluation of the trusted
clock, hold, field classification and ownership scope, not the old
dry-run output as authority. At the inclusive expiry boundary, only
explicitly exclusive, removable synthetic data with known trigger and
no hold is eligible. Shared scope, active or unknown hold, missing
trigger, future trigger, unknown data/adapter coverage and retained
history are never presumed empty, safe or disposable. Reported counts
are for the covered synthetic stores only; absent coverage is
distinguished from zero. Each run appends a count-only synthetic audit
entry (the CLI prints that entry as JSON); it contains no subject
identifiers, record IDs, contents, lookup terms, or bundle IDs. Protect
aggregate reports as well: counts may be sensitive in real cohorts.

For the reference workspace, apply withdraws the expired primary
record, search postings, queued notifications and cached copy, and
invalidates the entire export bundle if even one member was removed.
Previously downloaded or handed-off copies cannot be recalled. A repeated
apply cannot remove the same record twice, and replay cannot readmit a
tombstoned record in the same workspace. Tests verify each modeled read
route before and after apply, preserved nonexpired/held records, dry-run
nonmutation and replay refusal. No production route is attached to
this reference and no proof extends beyond its modeled copies.

## Failure, recovery and escalation

- Stop on a policy validation failure, unexpected profile or missing
  coverage. Do not convert unknown evidence into a successful zero.
  Investigate off the real-data path and rerun dry-run on the corrected
  synthetic fixture.
- A real adapter must fence writers/readers, holds, purge and all derived
  copies atomically or supply equivalent independently reviewed recovery
  semantics. It must prove completeness for every configured store
  instance, index and queue (including dedupe or scheduled work), cache
  and export, and reapply durable withdrawal facts before restoring or
  rebuilding. Retained immutable history must not be rewritten. No
  durable or multi-worker transaction/restore qualification is claimed
  by the in-memory reference.
- Protect and minimize the deletion evidence and tombstone linkage;
  these may themselves be personal. Backups, replica lag, host caches,
  browser caches, external recipients, previously downloaded exports,
  and provider or public-chain copies are outside this model; do not
  claim deletion from them. Require independent attestations or explicit
  unavailable status, and resolve Q08 durability/restore and Q09
  downstream/provider coverage.
- Retain this limitation until Q05 supplies an approved controller,
  per-field purpose/basis, term/trigger, subject authority, hold and
  release procedure, immutable-history treatment, audit and restore
  rules, approved scope/redaction and evidence requirements. Obtain
  independently reviewed adapters and storage qualification before
  activation. No code or green test supplies that approval.

## Synthetic checkpoint restoration (S114)

The [backup and restore runbook](backup-restore.md) describes a detached
local synthetic snapshot drill. Restoring a member does not change its
original trigger or grant authority to delete it. Load the restored
fixture into the synthetic reference workspace and run the next job
with the current test clock: eligible expired rows are purged, while
held and decision-needed rows stay retained. The snapshot itself is
not rewritten or securely erased by the model. Current durable
withdrawals, recovery fencing before publication, approved backup
retention and media disposal remain unresolved under Q05/Q08/Q09.
