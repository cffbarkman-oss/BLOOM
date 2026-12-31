# b68-l5-07-market-live-projection-source: live tokens in the marketplace

`MarketService` can now read a live devnet or localnet model instead of a synthetic projection. Its fields change like this:

- `live` holds the chosen test network, the host's feed and the host's row reader. It holds no data.
- `knownLiveRows` keeps the marketplace row of each live token, once for each commitment. A row has the public chain facts
  that `rows` already had for synthetic projects: the token, its trades with their public signatures and trader
  addresses, and where each fact came from. The keys are weak. So a row goes away with the live token that it was made of.
- `rows`, `view` and `latest` are the same stores as before. Only their type now also allows a live row.

The Map in `readLive` lasts for one call. It names the tokens that changed.

The number of tokens and trades is bounded by the limits of the live feed. All of it lives in process memory only. Nothing is
logged or written to disk, and a live marketplace refuses a stored search index.

The `market-data` group still fits. It already names trade provenance, wallet references and discovery views.
`live-marketplace.ts` works on these rows and keeps nothing itself.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data` | `packages/market/src/service.ts` | `5d6360a4647c15f4-0ee0ef28ce54a6d5-ad5459f618959116-9e5387b26795562c` |
