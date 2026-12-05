# @bark/frontier-solana

This is the package README for [@bark/frontier-solana](../../../packages/frontier-solana/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Read-only Raydium instruction-data fixtures for F6 qualification.

## Public API

The [package manifest](../../../packages/frontier-solana/package.json) identifies the entry point. `AppealRecord`, `ConductPolicy`, `ConductRule`, `OpeningHypothesis` and the other exports of the [public source entry](../../../packages/frontier-solana/src/index.ts) expose the package contract; read the source for the full list.

## Stability

Frontier package (devnet, localnet and simulation only). Every owner-decision path runs behind `@bark/frontier-gates` and throws `OwnerDecisionPending` outside the `test`, `localnet` and `devnet` profiles. Code written and tests passing are distinct from independent review and production readiness; the review gates in [GATES.md](../../frontier/GATES.md) remain open.

## Frontier markers

Markers for this package are recorded in the [Frontier TODO registry](../../frontier-todos.md). This README is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md).

## Tests

2 test file(s) under `packages/frontier-solana/test`, run by `npm test`. Fixtures are synthetic and carry `"synthetic": true`.
