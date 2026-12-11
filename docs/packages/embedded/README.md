# @bark/embedded

This is the package README for [@bark/embedded](../../../packages/embedded/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Represent requirements and provider fit for embedded-wallet research and planning-only cost estimates.

## Public API

The [package manifest](../../../packages/embedded/package.json) identifies the [public source entry](../../../packages/embedded/src/index.ts).
`ProviderProfile`, `Assessment`, `assess`, `chooseProvider`, `CostTerms` and `estimateMonthlyCost` expose reference comparison and reporting contracts.

## Stability

Whole-path protected legacy reference. No provider SDK or custody/recovery integration is qualified here. A fit ranking and estimated price are not a provider selection (Q02), security guarantee or signing authority; consult the currently open wallet design blockers.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md)
for upstream and related review obligations.

## Tests

Offline provider-requirement and cost-estimate fixtures.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/embedded/dist/test/*.test.js
```

## Further reading

- [embedded wallets](../../embedded-wallets.md)
- [embedded wallet cost](../../embedded-wallet-cost.md)
- [frontier/wallet signing](../../frontier/wallet-signing.md)
