# w40-22-c4-market-intel-funder-evidence: funder labels and neighbour evidence

`packages/market-intel/src/bundles.ts` holds three new lists while one call runs.
They are the runs of neighbouring buys, the wallets in a run that a shared-funder
bundle already lists, and the wallets funded by a labelled exchange or service.
The report returns the last two as `nextTo` and `serviceFunding`.

`packages/market-intel/src/clusters.ts` holds one new lookup. A `WalletClusterer`
keeps the kind and the source of each exchange or service label it was given. The
lookup lives as long as the clusterer.

All of it is public chain data or an address label. It stays in memory and is never
written. So `market-data` still covers the wallets and slots, and `evidence` still
covers the labels and links.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data, evidence` | `packages/market-intel/src/bundles.ts` | `a019c957eb8a2d76-e091b90834cbe973-9b3ccc8ccc67f64c-36cd37916cff5b2d` |
| `market-data, evidence` | `packages/market-intel/src/clusters.ts` | `61c0d0654db6f5ab-c80901cbbccc84d1-de4a153b225359dd-05602a73746f9931` |
