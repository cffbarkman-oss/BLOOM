# @bark/frontier-gates

This is the package README for [@bark/frontier-gates](../../../packages/frontier-gates/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Profile, cluster, key and owner-decision guards for isolated frontier composition.

## Public API

The [package manifest](../../../packages/frontier-gates/package.json) identifies the entry point. `GenesisProvider`, `Profile` and the other exports of the [public source entry](../../../packages/frontier-gates/src/index.ts) expose the package contract; read the source for the full list.

## Stability

Frontier package (devnet, localnet and simulation only). Every owner-decision path runs behind `@bark/frontier-gates` and throws `OwnerDecisionPending` outside the `test`, `localnet` and `devnet` profiles. Code written and tests passing are distinct from independent review and production readiness; the review gates in [GATES.md](../../frontier/GATES.md) remain open.

## Frontier markers

Markers for this package are recorded in the [Frontier TODO registry](../../frontier-todos.md). This README is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md).

## Tests

1 test file(s) under `packages/frontier-gates/test`, run by `npm test`. Fixtures are synthetic and carry `"synthetic": true`.
