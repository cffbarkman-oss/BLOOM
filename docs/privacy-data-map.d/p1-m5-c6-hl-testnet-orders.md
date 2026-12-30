# Hyperliquid testnet perpetual orders

`packages/frontier-gates/src/hyperliquid-testnet-orders.ts` builds one unsigned intent in memory.
The host supplies the testnet switch separately.
The draft identifies the venue, network and test funding restriction.
The asset, side, size and limit price reveal a proposed trade.
The intent also records size precision, time in force and reduce-only status.
The caller controls its lifetime. Refusals disclose a fixed reason only.

No wallet address, account identifier or signing material is required.
There is no storage, logging, telemetry or network access.
The builder has no storage fingerprint.

The row records the unchanged Solana cluster guard reviewed here.
It checks a genesis hash and retains no order data.
The isolation test checks that Solana testnet remains disallowed.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/cluster.ts` | `943d984901d6d895-e7656b3db330ff6c-c68de7e233d5496b-bbfab656d1f22481` |
