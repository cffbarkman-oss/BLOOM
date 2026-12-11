# @bark/venues

## Purpose

Unify provider observations and venue capabilities, including versioned read decoders and unavailable results. See [venues.md](../../docs/venues.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `VenueAdapter`, `VenueUnavailableError`, `Observation`, `DexScreenerVenue`, `validateVenuePairIdentity` and Raydium migration read decoders.

## Stability

Private 0.1.0 workspace; Reference adapters only; each declared capability is evidence-scoped. Read layouts/provider parity remain unqualified where recorded; legacy money paths are protected regions. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F16. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/venues/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
