# @bark/harness

## Purpose

Run offline synthetic launchpad scenarios, configuration/fixture checks and seeded local read-model demonstrations.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`HarnessConfig`, `loadHarnessConfig`, `ScriptedMockProvider`, `loadScenarios`, `runHarness`, `buildDataset` and `openSeedReadModel` are public entries.

## Stability

Synthetic-only harness. A scenario can report not-covered frontier assertions; passing local assertions do not qualify a provider or execute a lifecycle/financial effect. Seeded read-model data is synthetic, not a production population or a retention decision.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F1, F2, F3, F4, F5, F6, F14.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline scenarios, both planning configurations, mock-provider contracts, seeded view validation and concurrency/recovery.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/harness/dist/test/*.test.js
```

## Further reading

- [launchpad harness](../../docs/launchpad-harness.md)
- [frontier contract kits](../../docs/frontier-contract-kits.md)
