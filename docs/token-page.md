# The token page view-model

The research map lists seven things a token page has to show: the chart, the cost of a trade, the
risk factors, holder concentration, the fairness metric, authenticity, and the launch schedule
(F18, F19, F25, F34, F37, F46). Implemented as seven independent fetches, each surface would render
a slightly different token - and the differences would be exactly the screenshots that matter.

packages/tokenpage is one composition function. It is pure: every input is passed in, nothing is
fetched, and the output is a value a renderer can draw without deciding anything.

---

## What the object contains

| Field | Source | Why it is on the page |
| --- | --- | --- |
| identity | token metadata | the mint address is the only real identifier; symbol is a claim |
| phase | launch state | derived from raised vs target, never asserted by the caller |
| candles | @bark/chart | built from trades, with no synthetic bars |
| markers | @bark/chart | windowed to the visible candle range |
| cost | execution layer | platform fee plus priority plus rent, all of it |
| risks | GoPlus and our own detectors | one sentence per factor, never a score |
| concentration | market-intel | holders, top-10 share, HHI |
| flow | market-intel | late-buyer net cash, early-buyer net cash, top cluster share |
| authenticity | lookalike detector | verified flag plus explicit warnings |
| generatedAt | caller | so a stale page is visibly stale |

---

## Three decisions the composition makes so the renderer cannot

1. **Phase is derived, not passed.** A caller that says "graduated" while the raise is below target
   is simply ignored: raised >= target decides it.
2. **Risks are sorted by severity, and the highest is surfaced separately.** Every surface gets the
   same "most important risk" without re-implementing severity ordering, which is where badges
   drift apart.
3. **Markers are windowed to the candles.** A graduation marker outside the visible range is not
   drawn, because a chart annotation floating in empty space is a bug report.

---

## The fairness verdict is a sentence, not a score

fairnessVerdict() returns text like "late buyers are net down 5000 lamports". That is deliberate:
the launchpad study (F46) found late buyers' net cash flow negative on tokens with coordinated
groups, and a number a user has to interpret is worse than a statement they can check.

It is not a rating, it cannot be gamed by transaction size alone, and it does not claim causation -
the paper reported the association, and so does this.

---

## What it refuses

- Trades whose declared mint/chain subject does not match the supplied page
  identity. The legacy composer requires a `tradeSubject` even for empty
  candles; only Solana is supported. It does not infer a subject from identity
  or normalize mint strings.
- Candles that fail assertCandles (unordered, high below low, open outside range).
- A platform fee outside 0..10000 bps.
- Negative priority or rent components.

These are failures that can produce a page which looks fine and is wrong.

---

## What is deliberately absent

- **Fetching.** The function takes inputs. Wiring is the server's job, and keeping it out is what
  makes the composition testable offline.
- **Formatting.** No currency symbols, no percentage rounding. A view-model that formats is a
  view-model that cannot be reused by a chart, a widget and a bot.
- **Recommendations.** No "good buy" flag. Every field is either a measurement or a named risk.

---

## Tests

Eight tests cover composition and derived phase, curve state below target, marker windowing and
ordering, risk ordering and the highest-risk pointer, the empty-risk case, refusal of invalid
candles and impossible costs, and the fairness verdict in negative and flat cases.

---

## The page is a contract

The token page is the product's largest and most-used response. A renamed field breaks a consumer
without breaking a behaviour test: the page still composes, the numbers are still right, and **the
component that read `highestRisk` renders nothing.**

Eight contract tests pin:

| Assertion | Protects |
| --- | --- |
| exactly twelve top-level keys | any consumer reading a stable shape |
| `phase` is `curve` or `graduated`, decided by **the launch** | a chart-driven phase would flip when candles arrive |
| cost parts are bigints and sum | lamport precision |
| `highestRisk` is the **worst** factor, not the first | a sorted-versus-unsorted regression |
| no risks gives `highestRisk: null` | not a fabricated placeholder |
| authenticity is `{ verified, warnings }` | a bare boolean cannot carry caveats |
| `generatedAt` is the caller's clock | reproducibility in tests |

The phase test earned its place immediately: the first version assumed a graduated token with one
candle would read `curve`. It does not - phase comes from `raisedLamports >= targetLamports`, which
is the right source, and the test now asserts that a one-candle graduated token is still graduated.

