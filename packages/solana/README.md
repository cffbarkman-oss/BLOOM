# @bark/solana

## Purpose

Provide low-level Solana byte, address, denomination and read-transport primitives shared by adapters. See [denomination.md](../../docs/denomination.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `ByteReader`, `PublicKey`, `decodeBase58`, `decodeTokenAccount`, `Denomination`, `SolanaRpc` and `LogsSubscriber`.

## Stability

Private 0.1.0 workspace; Infrastructure/reference primitives; exact integers and explicit denominations do not confer financial authority or live protocol qualification. Tests use local/injected transport. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F16. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/solana/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
