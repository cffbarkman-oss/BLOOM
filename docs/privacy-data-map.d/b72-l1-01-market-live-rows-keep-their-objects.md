# b72-l1-01-market-live-rows-keep-their-objects: live rows outlast a trade

A live marketplace now keeps the row objects of all tokens that had no new trade. Its search documents can then be reused. No
new kind of data is held, and about nobody new. All of it lives in process memory. The fields of `MarketService` change like this:

- `heldLiveRows` replaces `knownLiveRows`. It has the same rows: public chain facts of one token, once for each commitment.
  Each row now stands under its project id, next to the live project it was made of. The keys are no longer weak.
  Each readable model replaces both maps as a whole. That also drops the rows of tokens that left the model.
- `liveCoverage` is new. It holds the slot range and the gaps of the stream for each commitment. Before, each
  row repeated them. They name slots, not people or wallets.
- `view` has the same search documents as before. With a live source it now outlasts a new model, until the next search
  replaces it. It can thus hold the public facts of a token that was delisted or rolled back since the last search.
  They are never shown, because every search asks for every listing again first. The next search also lets go of them.

The limits of the live feed bound the number of tokens and trades. Nothing is logged or written to disk. The two result
Maps in `readLive` become `heldLiveRows`. A refused model drops them. The third Map names the changed tokens. It lasts for one call.

The `market-data` group still fits. It already names trade provenance, wallet references and discovery views.
`search.ts` keeps what it kept, with the same fingerprint. `live-marketplace.ts` keeps nothing itself.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data` | `packages/market/src/service.ts` | `65448aa86fd2bfe6-d80c3ed13a6fa731-85d355998fe6514f-eea4fce1b8e8f3e1` |
