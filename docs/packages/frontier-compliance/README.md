# @bark/frontier-compliance

This is the package README for [@bark/frontier-compliance](../../../packages/frontier-compliance/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Scoped terms acceptance and retention review for synthetic F14 qualification.

## Public API

The root exposes no runtime implementation. The `hooks` subpath checks the named Q05 assumption, F14 release flag and test profile before permitting a synthetic match. The `test-kit` subpath builds a synthetic matrix for explicitly named test operations. Internal publication adapters and the privacy worker exercise the wave-3 contracts. [Counsel packet](../../frontier/F14-COUNSEL-PACKET.md)

## Stability

Frontier package (devnet, localnet and simulation only). Every owner-decision path runs behind `@bark/frontier-gates` and throws `OwnerDecisionPending` outside the `test`, `localnet` and `devnet` profiles. Code written and tests passing are distinct from independent review and production readiness; the review gates in [GATES.md](../../frontier/GATES.md) remain open.

## Frontier markers

Markers for this package are recorded in the [Frontier TODO registry](../../frontier-todos.md). This README is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md).

## Tests

2 test files under `packages/frontier-compliance/test`, run by `npm test`. Fixtures are synthetic and carry `"synthetic": true`.

The synthetic privacy worker rechecks requester status, administrative status and processing against the current matrix source. Each store check includes the operation and the duration captured from the worker's retention configuration. Q05 schedule approval, direct HTTP integration and durable revocation and disposal evidence remain open.
