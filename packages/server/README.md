# @bark/server

## Purpose

Serve HTTP contract routes over explicit file-store and host-port boundaries, including health and bounded metrics. See [server.md](../../docs/server.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `createServer`, `ServerOptions`, `createMetrics`, `closeGracefully` and route option/port contracts; the test-kit subpath is fixture-only.

## Stability

Private 0.1.0 workspace; Local scaffold/read and draft services only; unsupported actions remain explicitly unavailable, host integrations require grants, and route registration is not production permission. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F3, F4, F5, F9, F14, F15. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/server/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
