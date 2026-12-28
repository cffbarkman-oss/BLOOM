# @bark/search

## Purpose

Build a synthetic visibility-filtered cross-entity search read model with explainable ranking. See [search.md](../../docs/search.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `SearchIndex`, `SearchSources`, `SearchDocument`, `tokenize`, `RANKING_VERSION` and audience/visibility types.

- Typo-tolerant token lookup ([fuzzy.ts](src/fuzzy.ts)): `fuzzyTokenSearch(query, tokens, references?, options?)` ranks caller-supplied `FuzzyToken` rows by name or symbol with exact-mint precedence (`exact-mint`, `exact`, `skeleton`, `typo`), plus `fuzzyKey`, `fuzzyBound`, `boundedEditDistance` and the `MAX_FUZZY_*` / `DEFAULT_FUZZY_LIMIT` / `MAX_REFERENCE_SYMBOLS` bounds. Every `FuzzyHit` carries a `ReferenceCheck` against a caller-supplied `ReferenceSymbol` list (`unchecked`, `unknown`, `not-listed`, `reference`, `impersonation`, `name-mentions-reference`). The symbol decides first. When it is missing or not on the list, a listed symbol or brand found as whole words in the name gives `name-mentions-reference`; Han brands match anywhere in Han text. That state is a signal only: it is never `impersonation`, carries no conduct effect and does not change the ranking. The module ships no reference list; `not-listed` and `unchecked` are not safety claims, and no result is a safety, authenticity or ownership verdict. Visibility and access stay with `SearchIndex` and its host.
- Pasted-text resolution ([paste-resolve.ts](src/paste-resolve.ts)): `resolvePaste(pasted)` maps a bare Solana mint or a link on an exact `PASTE_HOSTS` host (pump.fun, DexScreener, Birdeye, Jupiter) to a `PasteResolution`: `mint`, `pair-or-mint` (the caller confirms the role on chain) or `not-recognised` with a typed `PasteRefusal`. `isMintAddress` checks base58 for exactly 32 bytes; `MAX_PASTE_LENGTH` bounds the input. Offline and pure: a resolved address is only syntactically valid, not evidence that the account exists or is a token mint.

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
