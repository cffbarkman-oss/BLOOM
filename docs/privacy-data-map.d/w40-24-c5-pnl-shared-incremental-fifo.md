# w40-24-c5-pnl-shared-incremental-fifo

The FIFO engine holds one wallet and mint in memory.
Its private fill copies retain IDs, amounts, quote evidence and ordering metadata for replay.
It tracks lots, remaining cost, realized PnL and unmatched base.
Portfolio grouping uses a temporary map keyed by mint.
These are existing paper fills and market trade observations.
No durable store, external transfer or retention policy changes.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `paper, market-data` | `packages/pnl/src/pnl.ts` | `a92e4d073ac6b75c-5fb432760ed6b7f2-229b263dbcb586c6-300465e2b6fe7a1c` |
