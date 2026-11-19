# The token chart, from the terminal

The server renders candles at /tokens/:mint and /chart.svg, but nothing showed the surface from one
command against a stored stream. This does.

    bark-recon page <mint> --store events.jsonl --out chart.svg

    token chart 8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump

      store      /tmp/bark-live4/events.jsonl
      candles    1
      close      0.0000381632 -> 0.0000381632 (change needs two candles)
      range      0.0000381632 .. 0.0000381632

      chart only: identity, risks, concentration and launch state need config, so they are not shown
      the percentage describes the stored window, not the token's life
    wrote /tmp/chart.svg (1 candle(s))

---

## What it is, and what it deliberately is not

| Is | Is not |
| --- | --- |
| candles built from stored trades | a token page with identity, risks and concentration |
| an SVG written to a path | a chart library with interaction |
| one line of numbers describing the window | a performance claim about the token |

The two closing lines are part of the output because both mistakes are easy to make: reading a
one-candle range as a summary of a token, or assuming the page shown is the whole product surface.

---

## Why this shape

Four tested packages already existed - store, candles, SVG renderer, CLI - and the only thing
missing was the wiring between them. The rounding rules, the price formatting and the empty-store
message all live in the modules they belong to; this command only decides what to fetch and where
to put the result.

An empty mint prints *nothing to draw* and exits 0: asking about a token the store has never seen
is a question with an answer, not an error.
