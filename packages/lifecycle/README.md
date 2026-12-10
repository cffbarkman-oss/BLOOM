# @bark/lifecycle

## Purpose

Represent launch lifecycle events, declarative transitions, append-only event logs and pending provider/reconciliation interfaces.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`LifecycleEvent`, `LifecycleState`, `TRANSITION_TABLE`, `InMemoryEventLog`, `FileEventLog`, `evaluateTransitionGuard`, `ProviderAdapter` and `MockProviderAdapter` are public entries. Development-only `@bark/lifecycle/harness` contains the property harness.

The separate `@bark/lifecycle/test-kit` subpath exports development-only test
adapters; it is not the shared recon public index for frontier implementations.

## Stability

Local lifecycle scaffold. F4 guards and reconciliation remain fail-closed; the mock provider's F6 metadata is not an executable or signable plan. Recording an observation or a declarative transition does not establish actual migration, settlement or finality.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F4, F6.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline event schemas, replay, transition and policy validation, mock provider failures and development-only harness tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/lifecycle/dist/test/*.test.js
```

## Further reading

- [lifecycle](../../docs/lifecycle.md)
- [frontier/reconciliation](../../docs/frontier/reconciliation.md)
- [frontier/migration](../../docs/frontier/migration.md)
- [frontier contract kits](../../docs/frontier-contract-kits.md)
