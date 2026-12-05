# @bark/frontier-migration

## Purpose

Coordinate a synthetic migration across F4 observation, F6 planning, F7 custody and F10 fee-rights assessment. The journal models one launch and records separate reservation, signing, simulation and send intents as data.

## Public API

The root exposes the FeeDestinationPort and RightsContract types. The internal native adapter refuses all destination bindings. Only the test fixture has an affirmative adapter.

## Stability

Research prototype. The in-memory journal models atomic appends and worker restarts against the same authoritative tail. It has no durable backend, signer, transaction builder or transport.

## Frontier markers

Q01 and independent G7 review remain open. Activating F08 or importing the root in a non-test profile requires the pending decision. Neither provider is qualified.

## Tests

After the workspace build, run `node --test packages/frontier-migration/dist/test/*.test.js`. M01–M19 use test-profile synthetic facts and receipts. See the [A13b handoff](../../handoff/astra-A13b-f8-coordinator-deny-default.md) for native evidence gaps.
