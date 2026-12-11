# @bark/costs

## Purpose

Build planning-only operating-cost reports using local recorded provider terms and a usage profile.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`Profile`, `LineItem`, `CostReport` and `monthlyCost` cover input and report contracts.

## Stability

Reference budgeting assumptions, not live pricing, a procurement decision, a transaction cost or production spend commitment. Provider terms and usage estimates must be requalified separately.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Offline planning profiles and cost report boundary cases.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/costs/dist/test/*.test.js
```

## Further reading

- [operating costs](../../docs/operating-costs.md)
- [embedded wallet cost](../../docs/embedded-wallet-cost.md)
