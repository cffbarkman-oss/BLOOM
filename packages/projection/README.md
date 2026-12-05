# @bark/projection

## Purpose

Replay project/discovery observations and derive read models with explicit coverage and unknown intervals. See [projection.md](../../docs/projection.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `FixtureReplaySource`, `RpcEventSource`, `createProgramRegistry`, `runPipeline`, `FilePipelineStore`, `projectEvents` and `discover`; test-kit is fixture-only.

## Stability

Private 0.1.0 workspace; Read-only, synthetic by default; RPC requires explicit opt-in and qualification. Projection progress is not authoritative financial reconciliation or finality. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F4, F14, F15. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/projection/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
