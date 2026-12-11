# Photon: what an independent guide reveals while the vendor stays gated

**Confidence:** OBSERVED via third-party guide (photonguides.com, which states it is not affiliated
with Photon or Tiny Astro) / INFERRED. The vendor site remains a Cloudflare challenge, so nothing below
is vendor-confirmed.

## What it does

A browser terminal for Solana, with a launch screener and automated order types.

## Documented by the independent guide

Source: https://photonguides.com/guides/trading

| Feature | Guide's description |
| --- | --- |
| Memescope | screens new launches |
| Limit orders | automate entries at a price |
| DCA orders | automate repeat buys |
| Smart-MEV | a MEV-protection mode with settings |
| Priority fee / bribe | troubleshooting page lists 'priority fee and bribe set too low' as a failure cause |

The failure page is the most useful part: it names the same two knobs every terminal exposes (priority
fee and bribe) and treats a sale reverting or timing out as a settings problem, which matches the
execution policy modelled from Axiom.

## What is still not observable

- Any vendor documentation, fee table, router or fee wallet.
- The screener's inputs and latency, and whether 'Memescope' is a feed or a filter over one.
- Whether Smart-MEV is a Jito-only path, a sender choice, or both.

## Bark's implementation

No new code: the ordered behaviours map onto `@bark/execution` policy (priority fee, bribe, MEV modes)
and the limit-order triggers already modelled for Bloom. What the guide adds is confirmation that
priority fee plus bribe is the two-knob interface users are taught.

## Next step

If Photon ever becomes fetchable, capture the fee table and the Smart-MEV settings; until then this
doc is the honest ceiling and the guide's unaffiliated status is stated in every citation.
