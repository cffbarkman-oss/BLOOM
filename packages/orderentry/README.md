# @bark/orderentry

## Purpose

Represent the pre-submission order-entry state and freshness guardrails. See [order-entry.md](../../docs/order-entry.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `OrderEntry`, `OrderEntryError`, `Quote`, `Preview` and `preview`.

## Stability

Private 0.1.0 workspace; Legacy reference contract; a preview or state transition is not consent, signing authority, or a qualified financial calculation. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/orderentry/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
