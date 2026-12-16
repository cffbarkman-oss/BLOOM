# @bark/pumpfun

## Purpose

Read pump.fun account, event and transaction observations and expose existing reference protocol models. See [pumpfun.md](../../docs/pumpfun.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `decodeBondingCurve`, `decodePumpEvent`, `decodePumpfunTransactionDetailed`, `parsePumpTransaction`, `PumpLaunchWatcher` and legacy curve/settlement interfaces.

- Graduation progress ([progress.ts](src/progress.ts)): `curveGraduation` turns a decoded curve's reserves into an exact integer ratio and the quote still needed to graduate, or `unknown` (missing fields or contradictory reserves; never shown as 0% or graduated). The quote excludes venue fees and any first-slot tax, and Bark adds no fee (0 bps). `formatGraduation` renders it as a percentage rounded down, so an open curve never reads 100%.
- Creator fee vault ([creator-vault.ts](src/creator-vault.ts)): `deriveCreatorVaultAddress` derives a creator's vault address and `readCreatorVaultBalance` turns a caller-supplied account read into `observed` (balance above the rent-exempt minimum) or `unknown` (no account; never zero). Read only, native SOL only, and always `coverage: "vault-only"`: fees still held on bonding curves, SPL-quoted vaults and PumpSwap's creator vault are not included, so the figure is never the creator's total.

## Stability

Private 0.1.0 workspace; Decoder facts and reference computations are version-specific and not live execution qualification; protected money-path code is outside recon change scope. Code and tests do not establish independent review or production readiness.

An `extended-unknown` layout is counted by the transaction decoder. With a mainnet read context (only an explicit `network: "mainnet"`; an unstated or unknown network is never mainnet) the account decoders pause the venue on it and refuse a paused venue's accounts (owner pick A8; see [layout drift](../../docs/pumpfun-layouts.md)).

## Frontier markers

Registered items: F11, F16. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/pumpfun/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
