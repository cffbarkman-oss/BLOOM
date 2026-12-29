# w40-10-c3-projection-incremental-discovery: a kept discovery projection

`projection.ts` gains `IncrementalDiscoveryProjection`. It keeps the last synthetic
event snapshot and the projection made from it: detached events, the counted event per
ID, stream coverage and frozen project states. The snapshot and the read model already
hold that same data. Examples are trader, creator and holder addresses, signatures and
amounts. It lives in process memory only and is never logged or written to disk.

`pipeline.ts` gives each `ProjectionPipelineFeed` one such projection. Before, a feed
kept nothing between two runs. Now a feed can hold an erased record in memory until its
next run, replay or subscription. That step compares with the store, sees that the
record is gone and replaces everything kept. So a purge has to be followed by a replay of
each live feed. Its subscribers already needed that to drop their own rows.

`coverage.ts` gains a map of streams to their measured window coverage. It holds slot
counts and lives for one summary. `accounts.ts` gains only a typed error with a fixed name.

`summarizePipelineDiscoveryCoverage` in `pipeline.ts` makes a set of project IDs. It lives for one
call. The records it reads already hold those IDs.

The `projection` group already names the feed and these fields, so it still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/accounts.ts` | `2583770b4877e59b-b5967d2e6762cdba-e004b6e617d8826b-bd72c6c4a535e31f` |
| `projection` | `packages/projection/src/coverage.ts` | `dca949e80bebddc1-1269f58bdabfef18-4c9b1962e1e66f61-e2a0f9fac4b68eab` |
| `projection` | `packages/projection/src/pipeline.ts` | `0354b8c483b0cf48-609ebd70dd30f779-196c7f9845ba511c-cdf9102ebdc6b59c` |
| `projection` | `packages/projection/src/projection.ts` | `d37f2e4165f09c97-190fdfc22c2ab4d1-e22519bd5103b9e1-b90f2678118fa28f` |
