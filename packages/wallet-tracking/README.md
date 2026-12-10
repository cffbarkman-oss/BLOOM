# @bark/wallet-tracking

## Purpose

Maintain private synthetic wallet watchlists and read-only activity observations and indicative synthetic portfolios with explicit access. See [wallet-tracking.md](../../docs/wallet-tracking.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `WalletTrackingStore`, `TrackedWallet`, `WalletActivity`, `walletActivityNotificationAccess` and `walletTrackingReleaseStatus`, `PortfolioStore`, `readPortfolioCandleClose` and `portfolioPrivacyPort`.

## Stability

Private 0.1.0 workspace; Read-only/synthetic; a watched address does not establish identity, wallet control or authorization. Indicative valuations are separate from balances of record. Real-data admission, retention and external notifications remain pending. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F14. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/wallet-tracking/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
