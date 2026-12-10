# Axiom: execution settings and what they reveal

**Confidence:** VERIFIED (Axiom's own documentation) / INFERRED (what is not documented).

## What it does

Axiom exposes four execution knobs on every Solana trade: priority fee, slippage, a bribe, and a
three-way MEV mode. The docs are unusually explicit about defaults and about what each mode actually
does, which makes this the clearest public description of an execution policy found so far.

## What the documentation says

Evidence: https://docs.axiom.trade/getting-started/fees/solana-fees and https://docs.axiom.trade/getting-started/fees/axiom-fees, both fetched as
Markdown on 2026-11-21.

| Setting | Documented behaviour |
| --- | --- |
| Priority fee | Free-form amount, default **0.001**; presets offered for congestion |
| Slippage | Max %; the docs' example is 1000%, i.e. 10x movement before cancellation |
| Bribe | Optional, default **0.001**, recommended for high-volume trades |
| MEV Off | Broadcast to Jito and standard leaders; faster, exposed to front-running |
| MEV Reduced | Submitted via Jito only; rogue validators still a risk |
| MEV Secure | Waits for a whitelisted validator; slower, strongest protection |
| Cashback | Up to **0.25%** of fees returned in SOL, scaled by a volume multiplier tier |

Two sentences are worth keeping verbatim in meaning: a higher bribe "increases transaction safety"
but is "NOT 100% effective", and Secure mode "may be slower because it will wait for a whitelisted
validator". A product that claims protection without those caveats is overclaiming.

## What the documentation does not say

- The exact cashback tier table (only the 0.25% ceiling).
- Whether the bribe is a Jito tip transfer, a separate program, or both.
- How the recommended bribe and priority fee are computed ("using analysis of current
  transactions") - the recommendation engine is not specified.
- Their fee wallet or router program. No address appears in these pages, so on-chain attribution of
  Axiom flow is not possible from documentation alone.

## Bark's implementation

`packages/execution/src/policy.ts` is a clean-room model of the settings, not of Axiom's code:
`parsePolicy` validates priority fee, bribe, slippage in **basis points** (integers, because a
floating-point percent invites rounding arguments where money moves) and the three MEV modes, and
returns warnings a user should see before signing - high slippage with MEV off is "sandwich bait",
Secure can land later, zero priority fee may not land.

## Tests

Five unit tests: documented defaults, unknown MEV mode refused rather than coerced, warning paths,
range rejection, and the one-line order-ticket description.

## Next steps

1. Find Axiom's fee wallet or router from its frontend bundle to attribute on-chain flow and measure
   the recommended priority fee distribution.
2. Recover the cashback tier table from the referral/reward pages, then model the multiplier in
   @bark/rewards.
