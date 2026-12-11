# Chart rendering

The chart contract (F16) said what a chart should contain; nothing drew one, so item 11 stayed
partial. An interactive renderer needs a browser. This one does not, which is exactly why it is
useful: link previews, OG images, screenshots and the embed all run where there is no browser.

![A candle chart rendered by @bark/chart from 90 synthetic candles](assets/candle-sample.png)

*90 synthetic candles, rendered by `renderCandlesSvg`, rasterised with QuickLook for this page.*

---

## The renderer

~~~ts
renderCandlesSvg(candles, { width, height, padding, volumeHeight, upColor, downColor, ... }) -> string
~~~

No dependencies, no layout engine, deterministic output: the same candles produce the same bytes, so
a preview that changes between requests looks like a bug to everyone who sees both.

| Element | How it is drawn |
| --- | --- |
| body | a rect between open and close, at least 1px tall so a flat candle stays visible |
| wick | a line from high to low, one per candle |
| volume | a 35%-opacity bar under the plot, scaled against the largest `volumeQuote` |
| grid | three horizontal lines with prices, plus first and last timestamps in UTC |
| empty series | a labelled placeholder, because a blank chart is indistinguishable from a broken one |

Colours are the brief's Obsidian and Champagne: `#12100e` ground, `#d8b25a` up, `#7a6a45` down.

---

## Two bugs the sample caught

1. **Every price label was clipped.** They were anchored `end` at `padding - 6`, so all three ran off
   the left edge. The fix was to draw them inside the plot, which is also where a reader looks.
2. **Timestamps were raw unix seconds.** A chart axis showing `1763200000` is a number nobody reads;
   `formatTime` now renders `11-15 09:46 UTC`.

Neither would have been caught by a test asserting "the SVG is well formed". They were caught by
looking at the output - which is the argument for rasterising the renderer in CI at some point.

---

## What it is not

- **Not interactive.** No pan, zoom, crosshair or tooltips; that is still a browser component, and
  lightweight-charts plus its MIT indicator library (F61) is the shortest path to it.
- **Not themed per product surface.** Four colours are parameters; a design system would inject more.
- **Not accessibility-complete.** `role="img"` and a label are present; a text summary of the series
  is not.

---

## Tests

Eight tests: the empty placeholder, body and wick counts for a series, volume bars omitted at zero
volume, determinism, a flat series staying visible, price formatting by magnitude, UTC timestamp
formatting, and label escaping.

---

## The route

`GET /tokens/:mint/chart.svg?interval=1m&limit=90` returns the chart as `image/svg+xml` with a
30-second cache. It exists because the consumers that need a chart most - link previews, OG images,
embeds - have no browser and no JSON parser.

- an **unknown interval** is a 400 that names the valid ones, rather than silently defaulting
- a mint with **no trades** renders the explicit "no trades yet" placeholder, not an empty box
- `limit` is clamped to 1-500 so a caller cannot ask for a million candles

It is registered in @bark/api's route table alongside the JSON routes, so the table and the server
cannot disagree about what exists.

