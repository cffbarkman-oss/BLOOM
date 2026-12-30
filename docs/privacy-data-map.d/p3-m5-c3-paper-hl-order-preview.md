# p3-m5-c3-paper-hl-order-preview: PaperRecords keeps Hyperliquid order previews

`PaperRecords` has one new map, from a paper account to the previews recorded for it. A preview holds the
paper account ID, a coin name, a side, a size, a limit price, an estimated fee, the network (testnet or
paper) and a time. A missing figure has a short reason from the caller instead. There is no wallet address,
venue account, key or signature in it.

This is simulated history of one paper account, as its orders already are, so `paper-records` still fits.
The retention key is the same. The map lives in process memory, holds at most 1,000 previews per account, and
is kept after a reset like the retired orders. A purge of `PaperRecords` has to cover this map too.

The new file `hl-order-preview.ts` builds one preview and keeps nothing, so it has no storage signal.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `paper-records` | `packages/paper/src/records.ts` | `412d83708571cb2e-1448955890b7b530-fa56a6d170cd46f5-cd8b3ddda9e05985` |
