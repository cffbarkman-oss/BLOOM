# @bark/tokenpage

## Purpose

Compose a token read view-model from supplied evidence and retain legacy rendering contracts. See [token-page.md](../../docs/token-page.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `TokenPage`, `TokenPageInput`, `composeTokenPage`, `assertPageSubject`, `renderHtmlPage` and `parseBelieveCoinRecord`.

## Stability

Private 0.1.0 workspace; Legacy reference view, not the frontier UI or a source of financial truth; it does not fetch evidence or confer execution authority. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/tokenpage/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
