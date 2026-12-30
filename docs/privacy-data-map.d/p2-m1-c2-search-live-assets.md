# p2-m1-c2-search-live-assets: search live devnet assets

`SearchIndex` keeps one more read model, in process memory only. Nothing is written to disk or logged.

- `#liveAssets` holds the last accepted observation of each devnet or localnet asset, by chain and
  mint. It has public chain labels, times, the slot and the trading state, and the host's visibility, origin
  and owner id.
  After a withdrawal only the mint and the slot stay, without label or owner.
- `#liveText` holds the search terms of the shown assets. It is a second `SearchIndex`, so it has the
  same fields as the registered one and the same privacy sidecar.
- `symbols` counts equal symbols during one search and is dropped with the result.

The subject is the same as before: the owner of a searchable asset. The export, the owner removal and
the sidecar check of `SearchIndex` cover both fields. So the group and its retention key still fit.
Queries are not kept.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `search` | `packages/search/src/search.ts` | `64022d8d427c6eba-582b9ea6d33dd513-145141bbec065756-82b702e23b1e3458` |
