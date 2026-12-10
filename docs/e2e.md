# End-to-end harness

Everything in this repository was tested against fixtures. That is strong evidence for the decoders
and weak evidence for the wiring: nothing had ever run from a real RPC response to a rendered token
page view-model.

scripts/e2e.mjs closes half that gap, and on 2026-11-19 it closed the other half once.

---

## Two modes

**Dry run (default, offline).** Proves the wiring: every package imports from its built output, the
contracts compose, and a page is produced from fixture trades. No network, so it runs in CI on all
three Node versions.

**Live (--live).** Adds two real calls - a Solana RPC getAccountInfo for a known mint and a GoPlus
token-security request - measures each step, and fails loudly rather than hiding a broken one.

---

## What the first live run established

~~~text
ok    chart: candles from trades           0ms  11 candles
ok    chart: markers from launch config    0ms  5 markers
ok    tokenpage: compose a page            0ms  phase=curve
ok    simulate: build and classify         0ms  reverts
ok    eval: confusion matrix               0ms  precision=1
ok    rewards: cashback tier               0ms  Platinum
ok    launch: fee schedule and config      0ms  valid
ok    live: RPC getAccountInfo           172ms  owner=Tokenkeg...
ok    live: GoPlus risk factors          414ms  code=1
9/9 steps passed
~~~

Two facts worth keeping:

1. **The mint account's owner came back as Tokenkeg…**, the SPL Token program. That is the first
   time a decoder assumption in this repository was confirmed against live chain state rather than a
   captured fixture - a small check, but the one the fixture approach cannot make.
2. **Both live calls are fast enough to be on a page path**: 172ms for an account read from a
   community RPC and 414ms for GoPlus. The second number is the argument for streaming risk factors
   into the page rather than gating render on them (F42 said the same from a different vantage).

---

## What it does not prove

- **The decoders on new data.** One mint account is not a corpus. The fixture suite remains the
  evidence for program layouts; this harness checks the plumbing, not the parsers.
- **Any write path.** No transaction is signed or sent. Settlement, order lifecycle and claims are
  untouched by this script.
- **Production latency.** Two calls from one machine, again. The measured numbers here are a
  plausible floor, not a p50 under load.
- **Indexing.** There is no indexer to run, so the stream and chart contracts are exercised with
  fixtures rather than with live events.

---

## Running it

~~~bash
node scripts/e2e.mjs --dry-run                 # CI, offline
E2E_RPC_URL=https://... node scripts/e2e.mjs --live
~~~

CI runs only the dry run, deliberately: a test suite that depends on a public endpoint will fail
for reasons that have nothing to do with the code, and a red build that nobody trusts is worse than
no build.
