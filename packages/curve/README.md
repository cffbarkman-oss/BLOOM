# @bark/curve

## Purpose

Load Configuration A planning values and define exact rational, asset-denominated curve and provider final-fill evidence contracts.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`ConfigurationA`, `parseConfigurationA`, `ExactRational`, `CurveParams`, `CurveEngine`, `StubCurveEngine` and `ProviderFillAdapter` define the scaffold. The separate development-only `@bark/curve/harness` export contains the property test harness.

The separate `@bark/curve/test-kit` subpath exports development-only test
adapters; it is not the shared recon public index for frontier implementations.

## Stability

Engine deliberately unimplemented; stub operations throw frontier-pending errors. Planning inputs and development-only harness results do not authorize an economic policy, quote, fill or provider. Actual engine and provider parity await F1/F2 qualification.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F1, F2.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Configuration and contract validation, recorded-read fixtures, explicit stub failures and development-only harness tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/curve/dist/test/*.test.js
```

## Further reading

- [curve](../../docs/curve.md)
- [frontier/curve engine and final fill](../../docs/frontier/curve-engine-and-final-fill.md)
- [frontier contract kits](../../docs/frontier-contract-kits.md)
