# Wave 2 low-severity audit status

Prompt 17 — decoder/parser findings, starting from `0f27ee0` on
`build/wave2-2026-12`. Local engineering status, not independent review or
production approval. The runner owns the single commit; its hash is not yet
available in this worktree. The generated [FIX-STATUS.md](FIX-STATUS.md)
remains unchanged (medium and above); there is no fix-status generator in
this checkout. The runner will commit the implementation and this table together.

| ID | Status | Commit | Regression / remaining work (package test file) |
| --- | --- | --- | --- |
| AUD-067 | Fixed | wave2-17 (runner pending) | pumpfun and pumpswap `parse.test.ts`: partial log/CPI coverage and equal-payload occurrence reconciliation |
| AUD-068 | Open — STOP F16 | — | pumpfun `watch.test.ts`: verified program provenance (TODO; protected watcher) |
| AUD-069 | Open — STOP F16 | — | cli `holders.test.ts`: program/type checks at live account boundaries (TODO; protected CLI main) |
| AUD-070 | Open — document only, F16 | — | pumpfun `v3.test.ts`: unsigned fee-config/V3 length contract (TODO; fee/instruction boundary) |
| AUD-071 | Open — STOP F16 | — | solana `ws.test.ts`: unsubscribe acknowledgement (TODO; protected socket file) |
| AUD-072 | Fixed | wave2-17 (runner pending) | pumpfun `reasons.test.ts`, indexer `indexer.test.ts`: missing metadata distinct from empty success/reverted transactions |
| AUD-073 | Open — document only, F16 | — | solana `units.test.ts`: exact decimal string compatibility and numeric input semantics TODO |
| AUD-074 | Fixed | wave2-17 (runner pending) | solana `units.test.ts`: zero-decimal display round trip |
| AUD-075 | Fixed | wave2-17 (runner pending) | stream `backfill.test.ts`, `backfill-progress.test.ts`, `backfill-run.test.ts`: unique pending slots, normalized gaps |
| AUD-076 | Fixed | wave2-17 (runner pending) | rpc `fetcher.test.ts`, integration `finalized-history.test.ts`: raw/expanded lookup-account normalization, unavailable metadata, diagnostic count |
| AUD-077 | Fixed | wave2-17 (runner pending) | cli `lag.test.ts`: valid count round trip and legacy absence |
| AUD-078 | Fixed | wave2-17 (runner pending) | series `sampler.test.ts`: sink failure not counted as acknowledged point |
| AUD-079 | Fixed | wave2-17 (runner pending) | series `series.test.ts`: explicit-zone ISO dates, invalid date rejection and equivalent offsets |
| AUD-080 | Fixed | wave2-17 (runner pending) | labels `store.test.ts`: same-process handle refresh/dedupe and persisted replay |
| AUD-081 | Fixed | wave2-17 (runner pending) | labels `store.test.ts`: ingestion and query snapshots |
| AUD-082 | Fixed | wave2-17 (runner pending) | eval `labelling.test.ts`: valid zoned decision time only |
| AUD-135 | Fixed | wave2-17 (runner pending) | venues `decoder-validation.synthetic.test.ts`: complete and representable Pyth observation |
| AUD-136 | Fixed | wave2-17 (runner pending) | venues `decoder-validation.synthetic.test.ts`, cli `venues-cmd.test.ts`: measured zero spread distinct from unavailable spread |
| AUD-137 | Fixed | wave2-17 (runner pending) | venues `decoder-validation.synthetic.test.ts`: reject inconsistent read-only inventory observation (math unchanged) |
| AUD-138 | Fixed | wave2-17 (runner pending) | solana `bytes.test.ts`: independent Buffer/Uint8Array snapshots |
| AUD-139 | Fixed | wave2-17 (runner pending) | solana `bytes.test.ts`: complete hex byte validation |
| AUD-140 | Fixed | wave2-17 (runner pending) | stream `backfill-progress.test.ts`, `backfill.test.ts`: safe integer range/checkpoint and bounded planning |
| AUD-142 | Fixed | wave2-17 (runner pending) | venues `decoder-validation.synthetic.test.ts`: both market identities match requested symbols |
| AUD-143 | Fixed | wave2-17 (runner pending) | venues `decoder-validation.synthetic.test.ts`: blank contracts not resolved |
| AUD-144 | Fixed | wave2-17 (runner pending) | venues `decoder-validation.synthetic.test.ts`: known zero vs unknown/invalid holder count |
| AUD-145 | Fixed | wave2-17 (runner pending) | series `series.test.ts`: finite extreme measurements and exact integer summaries |
| AUD-148 | Fixed | wave2-17 (runner pending) | eval `dataset.test.ts`: unclear decisions excluded from fresh backlog |

F16 deferrals are indexed in the [frontier TODO registry](../frontier-todos.md).
See the [prompt 17 handoff](../handoff/wave2-17-audit-lows-decoders.md) for
verification counts, audit history and scope limitations.
