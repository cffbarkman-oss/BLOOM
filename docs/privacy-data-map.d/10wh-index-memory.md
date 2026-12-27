# 10wh-index-memory: keep chart indexes for busy mints only

The event view's `readHistory` now holds the per-mint indexes of
`packages/runner/src/mint-history.ts`, which the base map registers, and `history-read.ts` can index
a chosen set of mints or one interval. The view gains `tradeRewrites`: per mint, how often a retained
trade was changed by a compatible replay, and `invalid`: the retained rows whose last accepted
observation was not valid, by reference, plus `lastValidById`: the last valid snapshot of a
retained row that later became invalid, used only to preserve prior valid evidence on suffix replay. A row refers to its mint's previous trade's copy of an equal
mint, pool or quote mint address. All of it is memory only and derived from rows the store already
retains, so it adds no new subject, field or file. It goes with the view and is never written to disk
or logged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/store.ts` | `fc50057add280429-dfc59bab62effd4c-38593126af400d0c-3772a6e2511df555` |
| `runner-events` | `packages/runner/src/history-read.ts` | `45fa67b333c4c3b4-05293d25f3533e1e-13f373c037f69ab7-43dbf2b70f44e3e6` |
