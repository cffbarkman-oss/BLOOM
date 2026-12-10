# Indexer: local feed, projection and incomplete history

There are two reference paths. The legacy runner consumes injected
transaction batches, decodes trade events and appends them to JSONL.
The project projection pipeline folds marked synthetic project events
using a validated program registry, durable observations and checkpoints.
Neither supplies economic reconciliation or an admitted real-data source.
Use one writer per event journal (including sidecars) or pipeline store.

## Exercise the legacy loop

With the workspace built, use an isolated directory and the bundled
synthetic demo module:

```sh
npm run build
index_data="$(mktemp -d)"
node scripts/serve.mjs --data "$index_data" --port 0 \
  --interval 3000 --fetcher ./scripts/fetcher-demo.mjs
```

Follow the [serve runbook](serve.md) for the private terminal, health probe
and shutdown. The demo emits three invented transactions once, then empty
batches; use it only for the wiring test, never as market evidence.
The first completed batch sees and indexes three trades, with
`unverifiedMint: 3` because the demo's mint is not in the synthetic
account list. Inspect promptly: later empty successful batches replace
the last-batch statistics, not the stored events. See
[indexer invariants](../indexer-invariants.md).

The legacy launcher does not start a network fetcher by default. This
procedure supplies only the local demo; do not substitute the RPC module.
The separate RPC reader implementations are not provider qualification,
and Q09 is unresolved.

## Exercise a project projection

Use the checked-in marked fixture with the exact slot range 100–207
and the default program registry. Work in a fresh synthetic directory:

```sh
projection_data="$(mktemp -d)"
npm run recon -- project-index --source fixtures --from 100 --to 207 \
  --fixture packages/projection/test/fixtures/pipeline-replay.synthetic.json \
  --data-dir "$projection_data"
npm run recon -- project-status project-pump --data-dir "$projection_data"
```

`project-index` writes a local projection snapshot (not a transaction);
`project-status` is a read. Keep output in the private operator context.
The result includes `sourceId`, per-source/chain/program checkpoints,
coverage, classified records, and separate confirmed/finalized discovery
tracks. `lifecycleFinality` is null; a finalized observation track is
not authoritative reconciliation. Replay the exact invocation only if the
synthetic fixture and registry are unchanged; its accepted observations
and checkpoints must be idempotent. Keep the reported source identity:
the fixture source is scoped to the canonical fixture path.

Exit 0 means processing completed, **not** that gaps or quarantine are
absent. Exit 1 from `project-index` means pipeline failure or unavailable
RPC projection; exit 2 means argument/fixture/registry refusal. Status exit
1 means unavailable store or absent/unknown project, not no activity.
`--source rpc` on project indexing fails closed rather than fetching or
writing. Do not re-mark real observations as fixtures. A changed registry
requires a separate data directory; do not reopen or modify old snapshots
to align them manually. See the [CLI contract](../commands.md#project-index)
and [pipeline handoff](../handoff/wave2-25-indexer-projection-pipeline.md).

## Inspect and recover

| Observation | Interpretation and response |
| --- | --- |
| Scheduler is starting, stale, failed, stopped or unknown | Read `running`, `consecutiveFailures`, `lastSuccessAt`, `freshnessWindowMs` and the stable error category. A running loop may be unhealthy. Retries are bounded by the backoff ceiling; avoid repeated blind restarts or extra polling. |
| Legacy `lagSeconds` or pipeline slot lag | The former is age since successful cycle; the latter needs an explicitly observed matching tip. Missing tip/checkpoints remain unknown. Do not use the requested window as a tip. |
| Unclassified or quarantined observations accumulate | Review decoder registry and bounded reasons for the affected venue using synthetic regression fixtures; unavailable classification is not a zero-volume fact. `unverifiedMint` is a diagnostic, not a rejection rule. |
| Duplicates, contradictions or missing ordering | Exact retries are idempotent, compatible enrichment is allowed, contradictions retain the first accepted facts and report unknown coverage. Missing transaction positions are not proof of chronology. |
| Persistence failure, poison, or interrupted batch | Stop the writer and dependent processing, preserve input/journal/snapshots and diagnostics, check local capacity and permissions. A failed write cannot acknowledge source progress. |
| History gaps or missing checkpoints | Review source identity, requested and observed ranges, registry and unresolved sidecars. A subsequent healthy batch does not clear unrelated gaps. |

For legacy event history, keep the journal and
`.history-gaps.jsonl`, `.decode-failures.jsonl`, and `.pending.json`
sidecars (suffixes on the journal path) together. Pending work is
acknowledged only after event and diagnostic writes succeed. The
pipeline persists observations and quarantine before checkpoints; restart
must not skip the durable pre-checkpoint suffix. Neither contract grants a
multi-writer database or a power-loss guarantee.

Use the existing [replay contract](../replay-contract.md) and
[offline replay runbook](replay.md) for a controlled diagnostic on marked
synthetic projection journals. The replay tool does not take arbitrary
legacy transaction dumps or relabel real data as synthetic. Rebuild in
scratch, keep independent originals and review discrepancies. No automatic
live promotion, gap clearing or production repair is supported. If still
unavailable, retain the unknown status and open an
[incident record](incident-template.md).

For focused local regression checks after a build:

```sh
node --test packages/indexer/dist/test/*.test.js
node --test packages/runner/dist/test/*.test.js
node --test packages/projection/dist/test/*.test.js
```

The tests exercise local contracts and synthetic data, not coverage of
real venues or production readiness. F4 and Q08/Q09 remain open.
