# @bark/pumpswap

## Purpose

Decode PumpSwap pool accounts, swap events and graduation markers and retain reference pricing interfaces. See [pumpswap.md](../../docs/pumpswap.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `decodePool`, `decodeSwapEvent`, `decodePumpswapTransaction`, `decodePumpswapMarkers`, `parseAmmTransaction` and existing pricing types.

## Stability

Private 0.1.0 workspace; Observed layouts and reference models do not establish deployed parity, authorization or production pricing. Code and tests do not establish independent review or production readiness.

The recorded 301-byte pool is `observed-unmapped`; any other unknown tail is `extended-unknown`. The swap decoder counts `extended-unknown` events. With a mainnet read context (only an explicit `network: "mainnet"`; an unstated or unknown network is never mainnet) `decodePool` pauses the venue on one and refuses a paused venue's pools (owner pick A8; see [layout drift](../../docs/pumpfun-layouts.md)).

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/pumpswap/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
