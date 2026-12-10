# @bark/frontier-ledger

This is the package README for [@bark/frontier-ledger](../../../packages/frontier-ledger/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Synthetic exact fee accrual, holder periods and segregated claim accounting.

## Public API

The [package manifest](../../../packages/frontier-ledger/package.json) identifies the entry point. `NativePayoutWithTopUpStrategy` and the other exports of the [public source entry](../../../packages/frontier-ledger/src/index.ts) expose the package contract; read the source for the full list.

## Stability

Frontier package (devnet, localnet and simulation only). The internal simulation and synthetic delivery evidence require the test profile. Every owner-decision path runs behind `@bark/frontier-gates` and throws `OwnerDecisionPending` outside the `test`, `localnet` and `devnet` profiles. Code written and tests passing are distinct from independent review and production readiness; the review gates in [GATES.md](../../frontier/GATES.md) remain open.

## Frontier markers

Markers for this package are recorded in the [Frontier TODO registry](../../frontier-todos.md). This README is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md).

## Tests

`npm test` runs the suites under `packages/frontier-ledger/test`. The F15 rehearsal checks effective principal independence, review invalidation, races and replay. Approval and execution require Q06. Fixtures are synthetic and carry `"synthetic": true`.

The funded zero-holder test retains all 13 units in the pending holder pool across repeated closure and checkpoint replay, with both policy periods. The claim refusal preserves the funded pool.
