# p2-m1-c4-projection-live-balances: the live balance feed

`sources/rpc.ts` gains `LiveBalanceFeed`. It keeps the viewed wallet's public address and one
balance snapshot for it: SOL and token amounts, token account and mint addresses, slots and read
times. It also keeps the last failed read (code, HTTP status and host), the endpoint's genesis hash
with the newest bank slot, the running round and the subscribers. Settings and limits are fixed at
construction.

All of it lives in process memory only. Nothing is logged or written to disk. Viewing another wallet,
or none, drops the address, the snapshot and the failure at once and cancels the running round. The
address goes only to the configured endpoint. It is sent after that endpoint proved to be devnet or
a local validator, never before.

One set removes repeated addresses from a request. One map joins the replies of a round by address.
Both end with the round.

The `projection` group already names wallet, holder and account IDs and balances, with the purge
disposition, so it still fits. `projection-live-balances.ts` is pure and keeps nothing.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/sources/rpc.ts` | `f9adc710acf856dd-b3b4fde92b532771-d93d77ee14258c7a-e8742532b1bf94ae` |
