# N22 read-only flow-neutral cash statement

26 October 2026. New bounded offline window only; $0 additional authorized spending. Implementer candidate frozen for existing independent review. No ledger/account mutation, actual valuation/history, financial Q-stage or rank award is implemented.

The [separate statement study](../../../../../../phase-a/launchpad/overnight/cash-statement-study/README.md) presents fifteen fixed synthetic scenarios. It shows beginning/ending supplied net-equity marks, signed external flows, excluded internal moves, already-included cost context, source/version/scope/basis and uncertainty. It derives only the exact integer cash equation and exposes the same displayed result in a safe local export. GET-only routes accept no user/account ingestion or financial command.

## Source and calculation boundary

The [pre-code reuse receipt](../../../../../../phase-a/launchpad/overnight/cash-statement-study/REUSE-RECORD.json) pins the domain ledger/correction contract and A01/A02 examples, standalone founding-history amendment, unchanged exact-integer parser/scale helpers, existing server/style and browser patterns at base `dd07ffcd3bb5844e325b118cff4b488c77d708fb`. Mutable frontier text resolves at the recorded base Git blob; controlling policy and reused runtime hashes are still checked against current retained bytes. No accepted source/model code or earlier financial tests were changed/rerun.

Net cash PnL = ending marked net equity − beginning marked net equity − deposits + withdrawals, in one declared synthetic valuation basis. A01 yields150 rather than650. A02 yields95: ending795 − beginning1,000 − deposits0 + withdrawals300. Its5 costs already reduce ending equity; neither those costs nor100 gain context are applied twice. Included-wallet transfers are excluded from external flows. Exact signed integer strings and BigInt preserve small differences beyond safe JavaScript number range. No lot, tax, FX, percentage return, debt or new fee is inferred.

Missing valuation, debt/accrual, conversion, scope or complete flow coverage leaves a null/unknown unqualified result, not zero/profit. Wrong asset/basis is not netted. Invalid external sign/classification, ambiguous/unordered period marks or out-of-period events also prevent qualification. These are fixture consistency checks, not a new production accounting policy. Explicit supplied flags remain fictional assertions and authenticate nothing.

Identical IDs count once; conflicting IDs reject. Explicit correction links preserve prior source/effective date/versions while selecting only the active mark for the display. The corrected fixture retains original ending1,600 and linked corrected1,650. Missing originals, forks or mismatched identity/version reject rather than selecting an arbitrary branch. This is read-only display-version resolution, not a financial reversal or correction execution. Financial history, liabilities, accrued rights and live founding continuity remain obligations outside this synthetic study.

## Validation

`node --test phase-a/launchpad/overnight/cash-statement-study/model.test.mjs`: **12 passed**. Cases include exact source hashes/A01/A02; costs included once; losses/flat/internal transfer; unknown valuation/debt/conversion/scope/flows; wrong basis/asset; preserved correction lineage; duplicate/conflicting IDs and correction forks; missing/ambiguous marks/sign/scope/out-of-period events; exact large integers and80 varied deposit/withdrawal flow-neutral changes; strict array/record/accessor/noninteger rejection; detached projections; and GET-only credential/origin/path boundaries.

`node phase-a/launchpad/overnight/cash-statement-study/browser-check.mjs`: **9 actual-browser groups passed**. They verify exact source examples, visible equation, keyboard scenario selection/semantic table, negative/flat neutrality, internal-transfer exclusion, all unknown/basis cases, visible original/corrected records, duplicate rejection, exact displayed-summary export with integer strings/source hashes, desktop/390px layout and keyboard scrolling inside the record table. [Results/capture hashes](../../../../../../phase-a/launchpad/overnight/cash-statement-study/BROWSER-RESULTS.json); [visually inspected captures](../../../../../../phase-a/launchpad/overnight/cash-statement-study/previews/index.html). The positive95 value alone contains green pixels; all captures have zero green outside its financial-value bounds, and flat/unknown captures have none. No external request, browser exception, console or CSP error occurred.

Browser/profile and read-only server close in finally; no persistent application state is created. Only this task's code/report paths changed. No model/SDK/package installation, provider/chain call, real financial data, signing, funding, settlement, supplier contact, deployment, merge, spending or public release occurred.

## Limits and next action

Actual valuation, debt/accrual adapters, authenticated events, complete financial record handling, conversion and financial/production security acceptance remain unqualified. This is not qualifying founding/rank history, a return metric or production accounting readiness. The existing live-history preservation contract and later separate paper-account start remain visible; no clock/account is activated. Native devices, 16-language qualification, actual participants and operating coverage remain unrun/unestablished.

Next action is independent review of the frozen supplied-data calculation/display candidate. No financial implementation or new qualification stage follows automatically.

## Independent-review formatting correction

The reviewer found a P3: valid beginning/ending input magnitudes could yield an exact derived result longer than the record-input60-character bound, which the formatting helper incorrectly reapplied to outputs. Result formatting now checks canonical signed integer text independently, preserving the entire derived value. Input validation, arithmetic, rounding, schema and current fifteen UI fixtures are unchanged. **13 model/HTTP tests pass**, including the reported extreme positive difference, reversed negative sign, decimal carry/zero/cent formatting, and explicit proof that a61-character input remains rejected. No capture or source receipt was rewritten; no broader numeric input policy or financial qualification is introduced.
