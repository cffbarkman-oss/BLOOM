# w38-12-c3-indexer-older-hole-reported: older skips in the batch summary

The recovery report now reads the input list of a batch, when the host passes it. One map
holds the signature and slot of each listed transaction. The delivered signatures now keep
their slot too. Both maps live for one call, and the source still opens no store.

The summary adds a count and two slot numbers. It repeats no signature of a skipped
transaction. An error message can name one signature, as before. The data is public chain
data that the `indexer` group already covers, so its fields and retention stay the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer` | `packages/indexer/src/recovery-report.ts` | `40d7ff3e95e82ac3-19cb90231a8f4ef0-5c11563f3eef7f21-d8c3daa689ba0afd` |
