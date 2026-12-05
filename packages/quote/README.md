# @bark/quote

## Purpose

Define quote, disclosure, expiry and consent contracts without implementing authoritative financial policy. See [quote.md](../../docs/quote.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `Quote`, `Disclosure`, `Consent`, `validateDisclosure`, `quoteHash`, `QuoteSource` and fail-closed waterfall/consent stubs. Harness and test-kit subpaths are development fixtures, not frontier public-index imports.

## Stability

Private 0.1.0 workspace; Scaffold only; a structural hash or valid disclosure is not priced economics or one-use permission; authoritative consent and fee behavior remain pending. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F3. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/quote/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
