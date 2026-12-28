# perf-metrics-concentration-pass: build the holder concentration report in one pass

Two signals of `packages/market-intel/src/holders.ts` are gone, and nothing was added. The `entries`
array was a second copy of the merged holders; the merged list is now filtered and sorted itself. The
call to `herfindahlIndex` matched the gate's store names only through its ending. The source still merges
the caller's balances per address, only during a call. It keeps nothing afterwards, so its groups stay the same.

The report is now computed in `packages/market-intel/src/concentration-report.ts`. That module holds
only locals of one call and has no storage signal. The digest of `packages/market-intel/src/metrics.ts`
does not change: a trader's record gains one flag that says whether its address is blank.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data, evidence` | `packages/market-intel/src/holders.ts` | `e6a7ce549824c29b-200c5494ced8c49e-a76ba92010d97372-4681b3f4030f8298` |
