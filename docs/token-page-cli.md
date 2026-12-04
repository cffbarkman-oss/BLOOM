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

---

## What the page is, not just its chart

    token 8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump

      store      /tmp/bark-live4/events.jsonl
      trades     1
      window     0s between first and last trade
      last price 0.0000381632

      not shown  identity, launch phase, risk factors, holder concentration, authenticity (need config, not inferred)

A page has identity, a phase, risks, concentration and a chart. From stored trades this can know two
of those - how much activity and over what window - and the rest is listed as missing rather than
defaulted.

**Phase is never inferred from the presence of trades.** "phase: curve" printed because most tokens
are on the curve is a fabrication with a friendly face; "launch phase: not shown" is a fact.

Three tests: an empty store reports no activity and lists what is missing, the window comes from the
first and last trade rather than the clock, and no phase word ever appears in the output.

---

## Supplying a launch config

    bark-recon page <mint> --store events.jsonl --launch launch.json

    launch.json: { "targetLamports": "85000000000", "raisedLamports": "40000000000" }

    phase      curve (from the supplied launch config)
    not shown  identity, risk factors, holder concentration, authenticity

The phase is computed by launchPhase, exported from @bark/tokenpage and used here rather than copied.
A second implementation of raised >= target would eventually disagree with the page, and a product
showing two phases for one token has no phase at all.

Amounts are exact nonnegative *base units*, in lamports (zero decimal places),
not amounts in SOL. Supply them as quoted decimal integer strings to preserve
precision, including above JavaScript's safe-integer range. Safe nonnegative
JSON integers in plain decimal notation are also accepted; unsafe numbers,
negative or fractional amounts, exponent notation, non-decimal strings and
wrong types exit 2 with a field-specific error. The original number token
is checked so rounding by JSON decoding cannot disguise a fractional amount. The
target must be present and strictly positive. If supplied, `reservedReleasedBps`
must be an integer from 0 to 10000; omitting it does not imply that no reserve
has been released.

No config means no phase line and "launch phase" stays in the not-shown list.
A config with no `raisedLamports` still lists "launch phase" as missing and
reports `phase: unavailable` (in JSON, `"phase": "unavailable"`). Only an
explicitly supplied zero raise counts as zero. When both amounts are valid,
the phase is derived from those observations, not inferred from trades; it is
not proof of on-chain graduation.

---

## Supplying risk factors

    bark-recon page <mint> --store events.jsonl --risks risks.json

    risks      2 supplied by file (not fetched):
               [high] mint-authority: the mint authority can still print tokens
               [medium] thin-liquidity: liquidity is thin enough to move the price sharply

    not shown  identity, holder concentration, authenticity

Risks are a key-gated fetch in production, so the page can only show them when someone supplies
them. The parser refuses anything it cannot print honestly:

| Refused | Why |
| --- | --- |
| severity outside low/medium/high | a "critical" nobody defined sorts nowhere |
| a sentence under ten characters | that is a label, not something a user can act on |
| a duplicate id | the same risk shown twice reads as two risks |

A malformed file exits 2 and names the problem; the page never renders a partial risk list as if it
were complete. And the render says "supplied by file (not fetched)" because where a fact came from is
part of the fact.

---

## Supplying holder concentration

    bark-recon page <mint> --holders holders.json

    holders    top 10 hold 66.0% of supply, HHI 0.212 (from the supplied file)

The file is { "supply": "...", "holders": [{ "owner": "...", "amount": "..." }] }, and the arithmetic
is the same analyseConcentration already tested in @bark/market-intel: no second implementation of
HHI.

The parser refuses a duplicate owner, a zero amount, a zero supply, and a holder list that yields no
usable entries. A duplicated owner double-counts their share, which is the one mistake concentration
math cannot detect afterwards.

With launch, risks and holders all supplied, the not-shown list is exactly identity and authenticity -
the two facts that need a provider and cannot be configured from public chain state alone.

---

## The whole surface is pinned

    packages/cli/test/page-contract.test.ts  ↔  docs/page-golden.txt

A full invocation - three trades, a launch config, two risks, a holder snapshot - is assembled and
compared byte for byte against the golden file. The parsers have their own unit tests; this pins what
the command prints, in order, so a reordering or a dropped line fails the build.

The store path in the golden is fixture://store rather than a real path, because a golden that
depends on where the repository lives is a golden nobody else can run.

To regenerate after an intended change:

    UPDATE_GOLDEN=1 node --test packages/cli/dist/test/page-contract.test.js

The file is unchanged by that command today, which is the point: the surface is stable.

---

## The page as one file

    $ bark-recon page <mint> --store events.jsonl --risks risks.json --html token.html
    wrote token.html (3327 bytes)

The terminal rendering is for reading; this is for keeping. The document keeps the same order as
the command - facts, then what is missing, then the chart - because a page that leads with the
drawing teaches a reader to trust the drawing.

| Decision | Reason |
| --- | --- |
| every user-supplied string is escaped | a token symbol is not trusted markup |
| no script tags, at all | a static document cannot phone home, and a report about a token should not |
| risks say supplied, not fetched | where a fact came from is part of the fact |
| no trades means no drawing | an empty chart is a claim that there was nothing to draw |

Five tests pin escaping (including a mint containing a script tag), the section order, the risk
severity classes, the no-trades case, and the absence of script tags.

---

## The layout is pinned

    packages/cli/test/page-html-golden.test.ts  <->  docs/page-golden.html

The escaping and section tests pin behaviour; the golden pins the whole document, so a reordered
section or a dropped footer fails the build. The timestamp is fixed, because a golden that changes
every run is not a golden. Regenerate after an intended change with:

    UPDATE_GOLDEN=1 node --test packages/cli/dist/test/page-html-golden.test.js

---

## The renderer moved, and the output did not

The HTML renderer now lives in @bark/tokenpage behind a small view model (facts as label/value pairs,
risks, missing list, optional svg). The CLI keeps a thin adapter, which exists for one reason: its
golden document must not change when the code moves, and it did not - the golden test passed untouched
through the refactor.

Why the move: a view model rather than a TokenPage, because a caller may know fewer facts than the
page type requires. The CLI has no identity or authenticity, and a renderer that demanded them would
force the caller to invent them. Missing facts arrive as a list, not as defaults.

Four renderer tests live with the renderer now: escaping in title, header and footer; no script tags
whatever the inputs; a null svg saying so; and the section order.
