# @bark/evidence

## Purpose

Represent provenance, coverage, freshness, model limitations and explainable intelligence observations, including the versioned AstraSol contract.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`Evidence`, `evidence`, `createEvidenceBundle`, `IntelReader`, `holderDistribution`, `developerHistory`, `AstraSolClient`, `parseAstraSolResponse` and `modelCardForAstraSol` expose observation, adapter and model-card surfaces.

The separate `@bark/evidence/test-kit` subpath exports development-only test
adapters; it is not the shared recon public index for frontier implementations.

## Stability

Research/read-only evidence; incomplete, stale or conflicting sources do not become observed zero or safety. AstraSol contract tests use synthetic fixtures; no live service, model qualification or approved disclosure policy is claimed.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F14, F15.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline evidence/adapters, freshness, holder/developer history, model-card, AstraSol schema and synthetic HTTP transport tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/evidence/dist/test/*.test.js
```

## Further reading

- [evidence](../../docs/evidence.md)
- [frontier source register](../../docs/frontier-source-register.md)
- [frontier contract kits](../../docs/frontier-contract-kits.md)
- [privacy data map](../../docs/privacy-data-map.md)
