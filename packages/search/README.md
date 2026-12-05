# @bark/search

## Purpose

Build a synthetic visibility-filtered cross-entity search read model with explainable ranking. See [search.md](../../docs/search.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `SearchIndex`, `SearchSources`, `SearchDocument`, `tokenize`, `RANKING_VERSION` and audience/visibility types.

## Stability

Private 0.1.0 workspace; Local synthetic reference; access and visibility precede ranking. Production indexing, retention and scale/qualification remain pending. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F14, F15. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/search/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
