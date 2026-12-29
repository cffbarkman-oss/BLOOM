# Jupiter Router unsigned build review

No registered protected region changes. The approval table stays empty.

## Caller contract

[Router path R](../../bark/backend/jupiter-zero-fee-paths.md) supplies
[raw instructions](https://developers.jup.ag/docs/swap/build).
The adapter result is untrusted. It has no compiled message.
Pass the original request and successful result's `build` to
`checkJupiterRouterBuild` in `packages/pumpswap/src/jupiter-router-build-check.ts`.
Supply the intended payer and cluster independently.
The host must list every Bark fee destination, including token accounts.
Missing or empty lists fail. The checker cannot establish completeness.

Only use the returned frozen snapshot. The payer must match the taker.
Any signature field or serialized transaction invalidates the build.
Every instruction must require at most the taker's signature.
The swap requires that signer in its transfer authority slot.

## Checked scope

- Localnet or devnet, v0, ExactIn. Bark charges zero bps.
  The adapter rechecks the request, minimum and all declared platform fees.
  Route metadata cannot introduce additional fee accounts.
- The [Jupiter Swap program interface](https://developers.jup.ag/docs/swap/advanced/attested-swaps)
  distinguishes ordinary V2 instructions from attested variants.
  The checker accepts only [RouteV2](https://nolimitnodes.com/products/program-streams/jupiter_swap/route_v2)
  and [SharedAccountsRouteV2](https://nolimitnodes.com/products/program-streams/jupiter_swap/shared_accounts_route_v2).
  It compares both u64 amounts, slippage, mints and user token accounts.
  Platform and positive slippage rates must both be zero.
  Only selected fixed-width [Swap variants](https://docs.rs/jupiter-solana-client/1.0.2/jupiter_solana_client/types/enum.Swap.html)
  are supported. Unknown variants and trailing data fail.
- Instructions and lookup tables must exclude Bark fee addresses.
  The check includes read-only references because privileges can combine.
  Side instructions allow compute budget settings, user token account
  creation and wrapped SOL handling. No arbitrary transfers or tips.
- Synthetic tests in `packages/pumpswap/test/jupiter-router-build-check.synthetic.test.ts`
  exercise both layouts, signed inputs, payer substitution and hidden fees.
  No signing, submission or live API access occurs.

## Limits

Network costs, rent and pool charges remain separate.
This inspection cannot prove live lookup contents or downstream program effects.
A future compiler must verify message accounts, payer and expiry again.
Independent review, external audit and Charlie's approval remain outstanding.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
