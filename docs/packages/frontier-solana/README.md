# @bark/frontier-solana

This is the package README for [@bark/frontier-solana](../../../packages/frontier-solana/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Read-only Raydium instruction decoding and disabled fixed-account planners for F6 review.

## Public API

The [package manifest](../../../packages/frontier-solana/package.json) identifies the entry point. `AppealRecord`, `ConductPolicy`, `ConductRule`, `OpeningHypothesis` and the other exports of the [public source entry](../../../packages/frontier-solana/src/index.ts) expose the package contract; read the source for the full list.

## Stability

Frontier package (devnet, localnet and simulation only). Every owner-decision path runs behind `@bark/frontier-gates` and throws `OwnerDecisionPending` outside the `test`, `localnet` and `devnet` profiles. Code written and tests passing are distinct from independent review and production readiness; the review gates in [GATES.md](../../frontier/GATES.md) remain open.

## Frontier markers

Markers for this package are recorded in the [Frontier TODO registry](../../frontier-todos.md). This README is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md).

## Tests

Offline tests cover argument decoding, fixed-account plans, recorded devnet parity, conduct measurements and a test-only pause registry. The pause fixtures use an artificial layout. The deployed pause state stays unknown pending G7. Synthetic cases carry `synthetic: true`. Recorded devnet fixtures carry `recorded: true` and `synthetic: false`.

The F11 opening window carries its own immutable simulation provenance. Detached consumers can check it against the expected profile with the internal window validator. Report serialization checks the window and measurement rows both before encoding and after JSON decoding.
