# b69-l5-02b-projection-multi-market-gaps: decoded transactions wait for their market

`LiveProjectionFeed` in `pipeline.ts` gains `connectMarkets`, the port for a feed of many markets. A market
decodes its transactions first and delivers them later, while other markets deliver in between. So the port keeps
what it read from each decoded transaction until its own market delivers it.

One map is new. `waiting` holds, by source and signature, the slot, the token balances before and after the
transaction with their owners, and the account addresses that it names. All of it is public chain data that the
feed for a single market already kept between two deliveries. An entry goes when its market delivers. If a market
passes the slot without listing the trade, the entry stays until that trade comes. At most `maxTransactions`
entries stay per port, and the oldest one makes room.

Two maps that were there before now also name programs. `finalized` tells which programs have delivered a
transaction and whether the reply to it was read as well. `missing` tells which program still waits for one. A
program id is public and names no person.

Nothing new is logged or written to disk, and a restart begins empty. The `projection` group already names
accounts, holders, signatures and balances, so it still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/pipeline.ts` | `07c012eee14bc871-78798369997d712a-e0736ec217da1d56-d6c6aa53fd4bb091` |
