# @bark/support

## Purpose

Record support cases, routing and SLA observations, attachment metadata and restricted exports. See [support.md](../../docs/support.md).
See also the [synthetic retention runbook](../../docs/runbooks/retention.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `CaseRepository`, `SupportWorkspace`, `SupportRouting`, `supportSlaReport`, `exportCase` and `assertNoSecrets`; the test-kit subpath is fixture-only.

## Stability

Private 0.1.0 workspace; Local reference; case status or staff grants do not authorize recovery, payments, erasure or retention. Targets are versioned policy inputs, not owner commitments. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F10, F14, F15. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/support/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
