# Backup and restore drill

**Local synthetic test profile only.** These commands copy a detached,
operator-prepared checkpoint of a journal and JSON file-store exports.
They do not back up a running service, approve retention or recover
financial state. Do not use personal data, provider credentials, wallet
material, real funds or mainnet. The installed `bark` and `bark-recon`
commands are aliases for the same offline entrypoint.

## Prepare one checkpoint

1. Stop **all** writers, including journal appenders, store writers,
   rebuilds, pending batch processing, and retention jobs. Wait for the
   current write batch and any required flush to finish. Keep them
   stopped until the create operation succeeds. Do not include a
   partially committed multi-store operation. If the service has no
   agreed application checkpoint, stop here.
2. Prepare a private, dedicated local directory with the complete
   synthetic checkpoint members. Include the journal, all associated
   file-store exports, and any required sidecar evidence; do not silently
   omit an unavailable member. The source must be a flat directory of
   explicitly labelled synthetic JSON or newline-terminated JSONL
   (including supported native repository logs).
   Do not relabel real data or copy a service's entire data, configuration,
   wallet, or home directory. Native binary snapshots are not admitted
   to this format.
3. Record the checkpoint descriptor in that directory using the exact
   schema below. The descriptor binds the declared checkpoint ID,
   schema version and each member. It is supplied by the trusted
   checkpoint producer, not inferred from a live directory scan.
   A matching digest proves bytes match the declaration, not that the
   producer chose a logically complete checkpoint.

For example, a stopped synthetic fixture host with
`events.synthetic.jsonl` and `projects.synthetic.jsonl` can produce its
descriptor as follows. The two member names must be the host's actual,
independently known complete set, not arbitrary files discovered by
this command. Write this file only after the host validates its
checkpoint; the command does not create or inspect a live checkpoint.

```sh
cd /path/to/stopped-synthetic-source
node --input-type=module <<'JS'
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const files = [
  { path: 'events.synthetic.jsonl', kind: 'journal', schemaVersion: 1 },
  { path: 'projects.synthetic.jsonl', kind: 'repository', schemaVersion: 1 },
].map(member => ({
  ...member,
  sha256: createHash('sha256').update(readFileSync(member.path)).digest('hex'),
}));
writeFileSync('checkpoint.synthetic.json', JSON.stringify({
  synthetic: true, schemaVersion: 1, checkpointId: 'synthetic-cp-1', files,
}), { flag: 'wx', mode: 0o600 });
JS
```

The supported version-1 member kinds are:

| Kind | File and admission |
| --- | --- |
| `journal` | `*.synthetic.jsonl`, validated synthetic event envelopes with exact integer wire amounts |
| `repository` | `*.synthetic.jsonl`, native FileRepository revisions with synthetic values and continuous per-record revision numbers |
| `store` | `*.synthetic.json`, a detached JSON object explicitly marked synthetic |

Every declared data member has schema version 1; an empty journal
or repository is allowed only when its actual zero bytes match
the descriptor. Unlabelled native sidecars and binary snapshots
are not supported. The backup may contain at most 62 data members
plus descriptor and manifest, each at most 16 MiB, with at most
64 MiB combined (including the manifest). No recursion, links,
special files, unrelated files or arbitrary file names are admitted.

Use trusted private directories, an exclusive maintainer, and sufficient
disk space. A directory and file stamp check can detect concurrent
mutation or replacement, but it is not a service-wide lock. Do not run
against a directory another process may modify. No availability,
power-loss, or multi-writer durability claim follows from the drill.

## Create, verify, restore

Build first with the workspace lockfile. Use an explicit test profile.
Choose an independently recorded expected checkpoint ID rather than
trusting an ID supplied by a backup received from elsewhere. Commands
fail with a nonzero exit status on invalid input, schema, incomplete
membership, checksum mismatch, suspected secret material or an unsafe
destination. No raw record or credential text belongs in terminal logs.

From the repository root:

```sh
npm run build
BARK_FRONTIER_PROFILE=test npm run recon -- backup create --quiescent \
  --source /path/to/stopped-synthetic-source --backup /path/to/new-backup \
  --checkpoint synthetic-cp-1
BARK_FRONTIER_PROFILE=test npm run recon -- backup verify \
  --backup /path/to/new-backup --checkpoint synthetic-cp-1
mkdir -m 700 /path/to/empty-restore
BARK_FRONTIER_PROFILE=test npm run recon -- backup restore \
  --backup /path/to/new-backup --target /path/to/empty-restore \
  --checkpoint synthetic-cp-1
```

A verified backup retains the original member names and exact bytes,
including the checkpoint descriptor. Its `manifest.synthetic.json` records format and
member schema versions, byte lengths, checkpoint ID and SHA-256 values.
It is an integrity and inventory manifest, not a signature or proof
of origin; store an independent record of the manifest or its digest
with the checkpoint and restrict access to backup media. Keep older
known-good copies and never edit a manifest to make verification pass.

Create accepts an absent or empty backup destination; restore requires
a **different, existing empty** directory. All inputs are verified in
memory before destination writes. Complete output is staged in a private
sibling directory (files created with mode 0600), synchronized and
renamed into the destination. An interrupted operation can leave a
private staging directory; do not use it as recovery input. If the
final directory synchronization fails, a complete image may already
exist: verify independently rather than assuming no output was made.
Do not remove the original source or the last known-good backup. Never restore over a
live store; verify before applying and never point a service at
incomplete output. After restore, reopen the journal and stores and
rebuild the intended read models in scratch. Compare state hashes for
the same checkpoint, independent of file-copy checksums. Do not start
a money path or treat a matching synthetic hash as chain qualification.
If checks fail, leave the original state intact and investigate using
an isolated copy; a fresh directory is required for each drill.

The focused tests run with the standard offline workspace tests:

```sh
npm run build
node --test --test-reporter=tap packages/cli/dist/test/backup*.test.js
```

## Retention after restore

Restore does not reset event times, expiry triggers or retention clocks.
In the S113 synthetic reference, initialize the restored records using
their original trigger and hold/scope facts; the next retention job
re-evaluates eligibility against its current trusted clock. Expired,
explicitly removable records are withdrawn from the primary, search,
notification, cache and mixed export views. Hold, unknown trigger,
unknown scope and decision-needed records are not purged by age alone.
Use the [retention runbook](retention.md) for dry-run and apply semantics.

This is a test of re-evaluating **age-based eligibility**, not a durable
deletion fence. A backup itself can retain material no longer in a
current view. Do not publish a restored real-data state before applying
the approved current deletion and hold facts, including withdrawals
that occurred after the snapshot. The existing in-memory retention model
does not provide a durable cross-restore withdrawal ledger or erase
backup media. Q05 must supply an approved backup retention and access
policy; Q08 must supply qualified durable storage, checkpoint,
concurrency and restore/withdrawal semantics. Q09 downstream/provider
copies require separate evidence. Keep these paths unavailable pending
those decisions and independent review.

## Secret handling and limitations

Only explicitly declared data members are in scope. Before create or
restore, inspect the complete member set and manifest metadata; the
backup tool refuses suspicious content, unknown file types and unlisted
files. The scanner evaluates decoded values (including the native
repository codec) and scans member names and checkpoint metadata. Only
the exact existing public program registry identifiers in a validated
event program field are recognized as public metadata; SHA-256 metadata
is constrained to computed digests. No general address or data exemption. Shape-based scanning deliberately errs toward refusal and is not
proof that bytes contain no secrets: even ordinary public identifiers
can collide with credential shapes. Do not bypass it, add exceptions to
admit private material, or assume a clean scan authorizes a backup.
Do not store service environment files, key stores, signing material,
binary archives, or opaque provider data alongside the members.

The current implementation is for bounded flat synthetic checkpoint
files, not an automatic inventory of every native operational store,
SQL database, protected ledger or external processor. A production
backup service needs independently reviewed adapters, durability,
authenticity, encryption and access controls, complete instance coverage,
recoverability and deletion continuity. A local checksum and rebuild
test supplies none of those approvals.
