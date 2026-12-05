# Ingest and projection data flow

Snapshot: wave 3 through prompt 76 (`2727583`). Arrows represent implemented
data movement or explicitly injected ports, not an approved production deployment.
The legacy runner history and synthetic projection pipeline are distinct paths;
the latter is not a live ingest consumer.

```mermaid
flowchart LR
  subgraph ext["External observations (untrusted)"]
    RPC["Configured RPC reads"]
    Files["Local recorded/fixture inputs"]
  end
  subgraph host["Operator-controlled inputs"]
    CFG["Endpoint, decoder/registry, clock, bounds"]
    CLI["Offline replay CLI + baseline"]
  end
  subgraph recon["Recon ingestion"]
    F["RPC fetcher / read transport"]
    IX["Indexer and venue decoders"]
    R["Runner / backfill"]
    P["Synthetic fixture source + projection pipeline"]
    RS["FileEventStore + diagnostic sidecars"]
    PS["FilePipelineStore + checkpoints"]
    V["Read models and coverage"]
    Scratch["Private scratch comparison + gap report"]
  end
  RPC --> F --> IX --> R --> RS --> V
  CFG --> F
  CFG --> IX
  CFG --> P
  Files --> P --> PS --> V
  Files --> CLI --> P
  CLI --> Scratch
  V --> Scratch
  RS -. "read-only source / baseline" .-> CLI
  V --> API["Legacy API / scoped synthetic consumers"]
```

| Boundary | Inputs / decisions | Stores and outputs | Evidence |
| --- | --- | --- | --- |
| Provider → transport | Endpoint from host, RPC responses, signatures, slot/time, account bytes and logs are observations, not authenticated effect evidence. Bound retry/deadline; bundled history reads request finalized observations. | In-process pending work, cursor and error classifications. | [RPC fetcher](../../../packages/rpc/src/fetcher.ts), [read contract tests](../../../packages/rpc/test/read-contract.synthetic.test.ts), [retry and bounds tests](../../../packages/rpc/test/replay-durability.synthetic.test.ts). |
| Transport → decoder / stream | Transaction metadata and event bytes; source-specific decoders and injected registry. Reverted transactions are excluded; an unverified mint is diagnostic rather than proof of invalidity. | Qualified event identity; typed payloads, unknowns, decode counters. | [Indexer](../../../packages/indexer/src/indexer.ts), [indexer tests](../../../packages/indexer/test/indexer.test.ts), [stream events](../../../packages/stream/src/events.ts), [indexer invariants](../../indexer-invariants.md). |
| Runner → history / filesystem | Accepted events may replay or enrich absent fields; first accepted facts retained on contradiction. Host supplies local store path and owns its writer. | JSONL event store with gap, pending and decode-failure evidence; ordered trade, candle and marker snapshots. | [FileEventStore](../../../packages/runner/src/store.ts), [replay merge](../../../packages/stream/src/replay-merge.ts), [store reopen and conflict tests](../../../packages/runner/test/replay-store.synthetic.test.ts), [runner durability tests](../../../packages/runner/test/durability.synthetic.test.ts). |
| Fixture → projection | Marked fixture envelopes and pinned program configuration, exact occurrence and commitment metadata. Unknown/disabled programs and deterministic decode failures have distinct outcomes. | `pipeline-state.bin` of records, checkpoints and windows; separate confirmed/finalized models with explicit coverage. | [Source](../../../packages/projection/src/source.ts), [pipeline](../../../packages/projection/src/pipeline.ts), [store](../../../packages/projection/src/pipeline-store.ts), [pipeline tests](../../../packages/projection/test/pipeline.synthetic.test.ts), [restart tests](../../../packages/projection/test/pipeline-boundaries.synthetic.test.ts). |
| RPC observation adapter → synthetic pipeline | `sources/rpc.ts` provides read observations behind explicit configuration. Its output is not a synthetic fixture; the pipeline refuses nonfixture admission. | Detached RPC adapter read snapshot, including unavailable/gap evidence; no automatic production projection. | [RPC source](../../../packages/projection/src/sources/rpc.ts), [source tests](../../../packages/projection/test/rpc-source.synthetic.test.ts), pipeline test “RPC source cannot be relabelled as fixture data by pipeline admission”. |
| Store → API / consumer | Bounded selection from ordered legacy history; a separate reader observes file changes within refresh limits. Project consumers read coverage/age, not authority. | Stale/partial/ordering uncertainty, cursor pages and health diagnostics. | [History reader](../../../packages/runner/src/history-read.ts), [freshness tests](../../../packages/runner/test/store-freshness.synthetic.test.ts), [HTTP tests](../../../packages/server/test/surface-contract.synthetic.test.ts), [read routes](../../read-routes.md). |
| Operator → scratch replay | Explicit dry-run, marked journal, slot window, source and baseline; reads full journal before selection. | Private scratch projection and comparison reports, separate gap review plan; no live-store update. | [Replay command](../../../packages/cli/src/replay-cmd.ts), [replay](../../../packages/cli/src/replay.ts), [scratch isolation and restart tests](../../../packages/cli/test/replay.synthetic.test.ts), [runbook](../../runbooks/replay.md). |

## Review limits

Provider responses and chain/program metadata are not a finality or economic
authority proof. Missing transaction position yields deterministic fallback
order, not known chronology. Successful append/rename tests are local I/O
evidence, not power-loss or multiwriter durability. Real venue layouts and
source coverage require qualification; the [ingest verification handoff](../../handoff/wave3-53-verify-ingest-read-paths.md)
records the offline Raydium-source limitation. The [replay handoff](../../handoff/wave3-76-ingest-replay-tooling.md)
records the no-RPC replay constraint and shows that equal snapshots do not
prove complete history. Migration links are observational (F4/F8);
keeper-facing market behavior remains under F17 independent review, not
altered or qualified by this read-path diagram.
