# @bark/rpc

## Purpose

Expose a minimal JSON-RPC read fetcher for indexer signatures and transaction shapes. See [rpc-client.md](../../docs/rpc-client.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `RpcFetcher`, `createRpcFetcher`, `RpcFetchBatch`, `RpcFetcherStatus`, `getSignaturesForAddress` and `getTransaction`.

## Stability

Private 0.1.0 workspace; Injected fetch keeps tests offline; real provider access is opt-in and not qualified by local tests. Missing or incomplete history is a gap, not an empty chain. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/rpc/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
