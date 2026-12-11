# Offline journal replay and consistency review

Use the replay command against a **quiescent, local synthetic fixture
source**. It is an operator diagnostic, not a repair writer, migration,
settlement check, provider admission decision, or production restore.
[Replay contract](../replay-contract.md) and the
[pipeline guide](../handoff/wave2-25-indexer-projection-pipeline.md)
describe the underlying identity and coverage rules.

## Prepare the inputs

1. Stop the source and model writers, or provide detached copies made at
   one known checkpoint. Preserve the original journal, sidecars, live
   snapshot and prior reports. Do not point scratch output inside the live
   directory. Use a trusted local directory, accessible only to the
   operator; paths and data are not an untrusted multi-tenant interface.
2. Choose inclusive first and last **slot checkpoints**, canonical
   nonnegative safe integers. These are not log offsets, wall-clock times,
   or complete chain cursors. Use the exact source ID and decoder registry
   used to materialize the baseline. For a native projection built by
   `project-index`, use its reported `sourceId` and scan bounds.
3. Supply a newline-terminated `*.synthetic.jsonl` file containing the
   existing projection fixture envelopes (one JSON object per line).
   Every row must declare `synthetic: true`, explicit project, chain, mint,
   program, commitment and observation time. This is the prompt-25
   fixture event contract, not a raw RPC transaction dump. Use exact
   decimal strings for trade base-unit amounts. Legacy exact integer
   quantities and canonicalizable legacy event IDs are accepted.
   Do not turn a real journal into a fixture by adding a marker.
   The marker is a trusted local fixture declaration, not proof of identity.
4. Supply the matching read-model baseline described below. Its absence
   is unknown, not an empty healthy model. If needed, export it from the
   stopped synthetic host before running the replay. Avoid copying the
   rebuild back as its own baseline: that proves repeatability only.

After installing and building the workspace:

```sh
npm run recon -- replay --from 100 --to 120 --target projection --dry-run \
  --journal /path/to/events.synthetic.jsonl --source-id synthetic-source \
  --live-dir /path/to/local-projection --scratch-parent /path/to/operator-scratch
```

The installed commands `bark replay` and `bark-recon replay` are aliases
for this invocation. `--scratch-parent` defaults to the system temporary
directory; it must exist and resolve outside the live directory.
`--programs` defaults to `config/programs.json`. Options are exact;
repeated, missing or unknown flags fail. Output is JSON (also with
`--json`). `--source fixtures` is the default. No network is attempted.
`--source rpc` is recognized but fails closed *before* opening any input
(F4/Q09, as in prompt 25). This flag is not a provider qualification.
No raw observations are relabeled as admitted project events.

## Targets and comparable baselines

All targets fold the same synthetic projection journal through the existing
decoder registry and pipeline in a fresh scratch directory.

| Target | Rebuilt slice | Baseline in `--live-dir` |
| --- | --- | --- |
| `projection` | Decoded/quarantined records, confirmed/finalized project tracks, observed coverage, per-source checkpoints and summaries | Existing prompt-25 `pipeline-state.bin`, exact single source and window, matching program registry. Missing, cumulative or mismatched snapshots are unavailable. |
| `views` | Closed R1-01 discovery read model, separately for confirmed and finalized tracks; demo mode and partial/unknown evidence | `replay-views.json`, same scope |
| `search` | Public finalized project/token documents admitted through SearchSources and SearchIndex, ranking version, no private content | `replay-search.json`, same scope and explicit current synthetic metadata/grants |
| `notifications` | Visible in-app rows and disabled external intents from synthetic finalized projection launch/stage events at a fixed clock | `replay-notifications.json`, same scope, explicit replay context |

Search, R1 and R2 views, and notifications have other independent sources
(drafts, profiles, posts, rooms, moderation, support, claims, account,
wallet-tracking and others). Those journals/permissions are not encoded in
the projection envelope. They are outside this slice; do not interpret
their absence as an empty or recovered global service. No authoritative
financial or lifecycle transition is inferred. No notification is sent,
no destination is resolved, and ACK history, preference changes and
external delivery are not replayed.

The non-native baselines are detached, **operator-supplied** version-1
synthetic host exports: the existing in-memory read models have no shared
durable snapshot format. Export rows from the same independent model slice
and current grants, not arbitrary public API results or a truncated page.
`makeReplaySnapshot` in
[replay.ts](../../packages/cli/src/replay.ts) is the pure encoding helper
for the host. It accepts target/from/to/sourceId, validated program
registry, detached context (or undefined), and `{key, rows}[]` partitions;
the host serializes its returned object. It never writes a path, confers
permission or proves the completeness of a supplied baseline. Model
partitions use JSON-encoded tuples (see
[model adapters](../../packages/cli/src/replay-models.ts)); preserve
canonical row order and exact wire types. Scope binds the registry and
context digests, source ID, inclusive slot range and target. Extra or
duplicate partition keys/invalid structure are rejected where ambiguous;
a legitimate added or removed partition is a difference.

### Search context

Pass `--context /path/to/search.synthetic.json`. The trusted fixture host
supplies exact current project/token associations and explicit public
discovery decisions; no grant from mere launch activity, private data,
or arbitrary query input. For example:

```json
{
  "synthetic": true,
  "projects": [{
    "projectId": "synthetic-project",
    "chain": "solana-localnet",
    "tokenAddress": "synthetic-token",
    "creatorId": "synthetic-creator",
    "identity": {"name": "Synthetic Cedar", "symbol": "CED", "description": "Fixture metadata"},
    "projectPublic": true,
    "tokenPublic": true
  }]
}
```

A false grant denies visibility, and denying the project also denies
its token. Missing/mismatched metadata is incomplete; origin and
verification remain unknown. Confirmed-only identities are not indexed.

### Notifications context

Pass `--context /path/to/notifications.synthetic.json`. Supply the
synthetic configuration, fixed per-recipient opt-ins, original ingestion
times (seconds), current approved synthetic recipient bindings, and
observation cut-off `asOf` in seconds. Each finalized decoded launch/stage
needs a binding keyed by chain and canonical occurrence ID; an explicitly
empty recipient list means deny, not an inferred public audience. Ingest
times must be no earlier than the source event and no later than `asOf`.
Equal ingest times use the order in the audience list.

```json
{
  "synthetic": true,
  "asOf": 1795000010,
  "config": {"synthetic": true, "retentionSeconds": 60, "dedupeWindowSeconds": 5, "maxEntries": 100},
  "preferences": [{
    "userId": "synthetic-recipient",
    "preference": {"category": "launch", "channel": "in-app", "enabled": true}
  }],
  "audiences": [{
    "sourceEventId": "synthetic-launch:pumpfun:launch:0",
    "chain": "solana-localnet",
    "projectId": "synthetic-project",
    "recipientIds": ["synthetic-recipient"],
    "ingestedAt": 1795000002
  }]
}
```

These durations are examples, not approved policy. Unknown consent,
identity, visibility, or real recovery purpose cannot be supplied by the
operator as production permission (F14/Q05). Only synthetic local
processing is supported.

## Read the report

A new private `bark-replay-*` directory is printed as `scratchDir`.
The directory contains the scratch `pipeline-state.bin`, when built,
and `replay-<target>.json`, when a scoped model export was built.
The final `report.json` is written last. JSON exports and report use
exclusive temporary files, fsync, rename, and directory sync. Files
are private (0600; directory 0700). The service does **not** read scratch
as live state, clear gaps, acknowledge source work or update live
checkpoints.

- Exit **0**, `match`: the observed local slice matches the baseline,
  with no observed blocking diagnostics. It is *not* complete chain
  history, proved finality, approved audience, or production readiness.
- Exit **1**, `different`: both comparable models were built, but one
  or more model partitions differs in count or digest.
- Exit **1**, `incomplete`: corrupt input, gaps, conflict, unavailable
  decode/context/registry/baseline or rejected plan. Available partitions
  remain comparable for diagnosis; unavailable counts/hashes are null.
  A command-level I/O refusal may exit 1 without a report.
- Exit **2**: invalid command arguments; no rebuild.

`journal.counts` covers physical rows, accepted unique occurrences in
the interval, duplicates, compatible enrichment, malformed lines,
contradictions and accepted out-of-window occurrences. The entire
journal is scanned before clipping so cross-window contradictions are
visible. Canonical occurrence identity is chain/commitment plus the
stream identity; changed program on the same occurrence is a conflict.
Compatible enrichment retains the first observation timestamp.
Contradictions keep first accepted values and report field paths and both
affected slots, not the contradictory payload. Exact retries increment
duplicate count; they do not multiply rows or change a model hash.
Corrupt, unmarked, blank or unterminated journal rows are diagnosed.
Missing transaction position is reported as ordering uncertainty.

`journal.partitions` contains observed counts and deterministic SHA-256
content digests by chain/program/commitment/source; the original bytes
have a separate digest. `partitions` compares rebuilt and live counts and
hashes on model partitions: equal, changed, only-rebuilt, only-live or
unknown. The digests are versioned, canonical encodings, not signatures
or evidence of trust. Wire quantities are exact decimal strings.

Gap/pending/decode-failure sidecars are read when present using the
existing runner suffixes (`.history-gaps.jsonl`, `.decode-failures.jsonl`,
`.pending.json` appended to the journal path). Missing sidecars are
reported absent, not positive evidence of coverage; unreadable/malformed
sidecars or unknown slot extent leave uncertainty. Their source-level
evidence does not establish a chain/program binding. `journal.gaps`
and per-partition gaps cover unobserved requested slots (including
edges), conflict slots and known diagnosed slots. Sparse observations
are not proof of missing chain events; they are review candidates.
`journal.backfill` and partition plans use the existing stream planner
(inclusive batches, at most 500 slots each). `pipelineProblems` and
`pipelineBackfill` additionally report known quarantine/disabled/unknown
program slots, even where inputs were observed. These are proposed
review ranges only; re-decoding may be needed instead of re-fetching.
No plan is executed. A plan exceeding 100,000 batches is refused (null,
ranges retained, partition budget also bounded). Split large windows for
review instead of treating refusal as an empty plan.

The reference reader bounds each file at 128 MiB and hashes with bounded
nesting. It rejects changing files, special files and file symlinks;
the host must keep all input writers stopped for a coherent multi-file
snapshot. It is not a streaming production datastore, concurrent-writer
fence or proof of historical provider completeness.

## Interrupted runs and recovery

If killed during rebuild, the scratch directory may contain a partial
generation or a complete intermediate pipeline snapshot. A missing final
`report.json` means the run did not finish publication; do not resume or
adopt it. Retain it only for restricted diagnosis, then remove it under
the operator's approved local retention procedure. Run again with the
same inputs into a fresh directory. Review changed/missing partitions,
malformed line numbers, conflict paths, gaps and quarantine before any
source repair. Never edit the original journal in-place to make a report
pass. Preserve independent originals during recovery.

There is **no live promotion command** or swap switch in this version:
even a matching report is not authorization to change the baseline.
A future promotion needs a separately qualified, explicit atomic
adoption protocol (Q08/Q05) with current visibility/erasure and source
provenance checks; copying scratch over a live store is not that protocol.
Keep scratch reports private; recipient IDs, project metadata, raw
synthetic snapshots and source diagnostics can appear in them. No default
retention time is chosen. See the [privacy inventory](../privacy-data-map.md),
[frontier registry](../frontier-todos.md) and [F4](../frontier/reconciliation.md).
