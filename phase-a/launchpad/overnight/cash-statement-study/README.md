# Read-only flow-neutral synthetic cash statement

N22, 26 October 2026. Fixed supplied marks and signed events only. This is a display/arithmetic contract, not a production ledger, account history, valuation, lot/tax engine, settlement mechanism, rank award or Q1–Q6 qualification.

```sh
node phase-a/launchpad/overnight/cash-statement-study/server.mjs
node --test phase-a/launchpad/overnight/cash-statement-study/model.test.mjs
node phase-a/launchpad/overnight/cash-statement-study/browser-check.mjs
```

The server prints a literal-loopback address, expires after fifteen minutes and closes with Ctrl-C. It serves fixed scenario projections through GET only. No account, imported record, database, journal, provider, chain, wallet, price source, package or new tool is needed. Accepted exact-integer parsing/scale helpers and existing browser/server/neutral-style patterns are imported/reused unchanged. Existing financial qualification models/tests are not rerun.

The equation is:

`net cash PnL = ending marked net equity − beginning marked net equity − external deposits + external withdrawals`

A01: 1,000 beginning +500 deposit →1,650 ending yields **150**, not650. A02: 1,000 beginning +100 gain before5 already-included costs −300 withdrawal →795 ending yields **95**, not90. Gain/cost context is already reflected in supplied ending equity and never applied again. A transfer between included wallets is not an external flow. Cash PnL is not a percentage-return or lot-realization measure.

Fifteen fixed scenarios include source A01/A02, loss, flat result, internal movement, unknown mark/debt/conversion/scope/flow coverage, wrong asset/basis, corrected ending mark, identical duplicate and conflicting duplicate. No missing value defaults to zero, no FX or debt is invented, and different assets/bases are never netted silently. Amounts/results are exact signed integer strings in a synthetic two-decimal MOCK-USD valuation basis. Formatting does not convert through floating point.

`calculateStatement(input)` normalizes strict bounded own-data records, resolves explicitly linked display versions, deduplicates identical IDs and evaluates the equation only with complete supplied period/scope/flow/evidence flags. It computes no new market valuation, liability, fee or return. Invalid sign/scope classification, missing/ambiguous period boundaries, an event outside the supplied period or material unknown prevents a qualified result. These consistency guards and input bounds are local harness constraints, not newly selected production accounting/retention policy.

Correction records retain the original source/version and effective date; only the active ending mark enters the current display. The sample shows original1,600 and linked corrected1,650, yielding current150 while the original record remains visible. Original records are never edited. A missing original, fork, incompatible identity/version or conflicting duplicate rejects rather than choosing a winner. This is display-version resolution, not an executed financial reversal or correction. Duplicate counting controls authenticate no real event.

`presentScenario(id)` returns detached allowlisted fixed projections, including reasons, source/version/basis/scope, correction lineage and active/superseded state. A deliberately conflicting fixed scenario is visibly rejected with null result. The UI renders text safely, provides a semantic record table with a keyboard-focusable horizontal scroll region on mobile, and exports exactly the displayed statement with source hashes and no account authority. Controls stay disabled until the single initial read completes; no reset/import/refresh producer or write endpoint exists.

Obsidian & Champagne remains the palette. The accepted financial green `#74bd96` is used only on a strictly positive PnL value; flat, loss, unknowns, statuses and decoration remain neutral. Actual PNG checks count zero green outside that value's bounds, and zero green for flat/unknown captures.

`REUSE-RECORD.json` was written before substantive code. Mutable frontier text is verified from the recorded base Git blob; controlling policy and reused runtime sources retain current-byte hash checks. Twelve model/HTTP tests include source examples, exactness beyond safe JS numbers, 80 deposit/withdrawal flow-neutral variations, unknown/basis/scope guards, corrections, deduplication, hostile own-data input and server boundaries. Nine actual-browser groups cover visible statements, keyboard/AX table, exact export, mobile table scrolling and screenshots. Captures/results are in `previews/` and `BROWSER-RESULTS.json`.

Supplied completeness/valuation/debt markers are fictional assertions, not real evidence authentication. Actual net-equity marking, debt/accrual adapters, source finality, conversion, complete financial history and production review remain unqualified. Native devices, 16 languages and actual participants remain unrun. Live founding history must retain losses/fees/flows/withdrawn profits from first standalone release; paper begins only with its separately approved account. No history or clock is activated here. Independent review of this frozen candidate controls local acceptance.

Independent-review formatting correction: valid bounded record amounts can produce a longer exact derived difference. `formatUnits()` now validates canonical signed result text independently of the record-input60-character bound, without truncation or floating conversion. The calculator's input bound, equation and all fifteen fixed UI scenarios remain unchanged. Thirteen model/HTTP tests pass, including positive/negative carry results beyond60 characters, zero/cent/sign formatting and continued rejection of an oversized input record. Prior captures/source receipts are unchanged.
