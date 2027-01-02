# w38-08-c3-eval-dataset-join-duplicates-and-order: name mints seen only in refused store rows

`packages/eval/src/dataset.ts` gains two sets of mint addresses. `refusedMints` in `readStoredMints`
holds the mints that refused trade lines name. `suppliedMints` in `joinDataset` holds the mints that
the store handed to the join. Both live in memory for one call and are derived from the event store
that the caller already read, so they add no new subject, field, file or log.

The results gain two lists of the same public mint addresses: `rejectedMints` and
`labelsWithRejectedTrades`. The label export report prints up to five of the latter, as it already
does for labels without trades. The `eval-cache` group still fits: it covers label and dataset
outputs with token identifiers. Its retention key and purge rule stay the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `eval-cache` | `packages/eval/src/dataset.ts` | `99d731d0d1496af9-868b6e0ef3f43018-6e3fb09fbd036f95-cb1eccd84a834024` |
