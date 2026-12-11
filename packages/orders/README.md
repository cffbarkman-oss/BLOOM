# @bark/orders

## Purpose

Represent conditional order triggers and reference keeper state. See [conditional-orders.md](../../docs/conditional-orders.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `Order`, `Trigger`, `validateOrder`, `evaluate`, `KeeperState` and `tick`.

## Stability

Private 0.1.0 workspace; Offline/reference only; trigger evaluation is not execution authority. The keeper source is wholly protected; no change or qualification is implied. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/orders/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
