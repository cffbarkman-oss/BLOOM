# @bark/rewards

This companion README lives outside the [protected package](../../../packages/rewards)
under the whole-path protection established in [prompt 40](../../../docs/handoff/wave3-40-protected-regions.md).

## Purpose

Retain existing reference cashback, referral and milestone creator-fee contracts. See [rewards.md](../../../docs/rewards.md).

## Public API

The package root resolves to the [public source index](../../../packages/rewards/src/index.ts). Representative exports: Cashback, referral, precise cashback and milestone exports, including `CashbackProgram`, `ReferralProgram` and `CreatorFeeSchedule`.

## Stability

Private 0.1.0 workspace; Wholly protected legacy reference package; competitor-derived schedules and tests do not authorize payouts or an owner-approved rewards policy. No claim or settlement integration is qualified. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/rewards/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
