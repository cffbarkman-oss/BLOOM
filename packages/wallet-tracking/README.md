# @bark/wallet-tracking

## Purpose

Maintain private synthetic wallet watchlists and read-only activity observations and indicative synthetic portfolios with explicit access. See [wallet-tracking.md](../../docs/wallet-tracking.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `WalletTrackingStore`, `TrackedWallet`, `WalletActivity`, `walletActivityNotificationAccess` and `walletTrackingReleaseStatus`, `PortfolioStore`, `readPortfolioCandleClose` and `portfolioPrivacyPort`.

- Activity feed ([activity-feed.ts](src/activity-feed.ts)): `walletActivityFeed(tracking, userId, source, options?)` returns a `WalletActivityFeedPage` of `WalletActivityFeedItem` rows, the finalized trades the store attributes to wallets on the host-bound user's own private list, read against the synthetic `EventSource` snapshot the store was refreshed from. `WalletFeedSide` is `buy`, `sell` or `unknown`: side and mint come only from a source event bound to the same occurrence and participant, never from sizes or prices. Launch and migration activity is left out. Items are ordered by slot descending, then occurrence identifier, and paged with `TrackingPageOptions` (`limit` up to 200, a user-scoped `cursor`). The store's coverage, window, gaps and attribution coverage pass through unchanged, so an empty feed is never proof of inactivity; conflicting finalized duplicates are refused. Read-only: nothing fetched, retained, signed or sent, and no signal, ranking, recommendation or executable intent.
- Wallet statistics ([wallet-stats.ts](src/wallet-stats.ts)): `walletStats(address, fills, options)` returns `WalletStats` from host-supplied `WalletStatsFill` observations of one address, with FIFO lots per mint and one outcome per position: an exact `winRate` numerator and denominator, `averageHoldSeconds`, `realizedPnlQuoteUnits` as an integer string in the one `WalletStatsOptions` quote denomination (nothing is converted, nothing is added for a fee), position and fill counts, a `smallSample` flag below `minimumSample` positions, and per-mint `WalletMintStats`. An unobserved side, order, quote amount or earlier history leaves the affected figures `unknown` with sorted `WalletStatsUnknownReason` causes, never a partial sum or zero; `coverage` is at most `partial`. Pure: no access decision (the host binds the caller's own tracked wallet), nothing fetched, retained, signed or sent; not a rating, signal, ranking or recommendation, and not tax or accounting figures.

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
