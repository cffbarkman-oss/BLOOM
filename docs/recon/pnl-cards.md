# PnL cards: a shareable image that shows its own gaps

**Confidence:** BUILT (renderer and tests) / INFERRED (competitor cards, from their UIs).

## What competitors do

GMGN and Axiom both surface a PnL summary next to a position: realized and unrealized profit, a percentage, and
the wallet. The card is a screenshot-friendly view of numbers the product already computed, and the numbers are in
USD because the product has price feeds for every mint it lists.

## Bark's version, and the difference

`renderPnlCard(portfolio, { unit })` draws an SVG card from a `Portfolio`: realized PnL, unrealized PnL, position
count, and a footer that either says every held mint was valued or names how many were not. Three tests cover the
signed values and unit, the unvalued footer, and escaping a hostile wallet plus refusing absurd dimensions.

The difference is deliberate: the card is in **quote units**, not USD, because Bark's PnL module refuses to price
a holding it has no price for. A card that multiplies a raw quote amount by nothing and prints a dollar sign is
the failure mode the module was written to avoid.

## What is still missing

- No share button and no image encoder: it returns SVG text. The CLI surface exists -
  `bark-recon pnlcard fills.jsonl --wallet <address> [--out card.svg]` - with three cases covering the SVG output,
  the file write and a missing wallet. A server route still does not exist.
- A USD view is possible only when the caller supplies prices for every held mint; the renderer should then take
  the converted figures, not convert internally.
- The competitor cards also show win rate and trade count. Bark's fills pipeline can compute both; the card does
  not yet.