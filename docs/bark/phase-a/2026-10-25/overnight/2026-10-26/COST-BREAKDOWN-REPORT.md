# N40 — inspectable recorded synthetic costs

The existing creator review, trader quote/pending view and current-study trade receipts now expose a read-only breakdown of the costs already stored in their snapshots. This is display work, not new fee arithmetic, entitlement settlement or financial qualification. Independent acceptance remains pending.

## Scope and evidence

The N40 frontier at base `ff7e3e8` identifies the gap. The displayed fields come from the unchanged local fee/review/receipt model: service, creator recipient allocations, restricted ecosystem, provider treatment, cashback/referral/remainder, reviewed debit/receipt, and recorded actual result. `COST-BREAKDOWN-EVIDENCE.json` binds the exact source and current extension files; earlier N38/N32/N27/N23 receipts and captures remain unchanged.

The helper groups existing creator recipient fields because the snapshot has no separate gross creator field. It adds those recorded fields only to display their combined component and independently checks the stored totals. It never applies rates, modifies rounding, creates an entitlement, changes the ledger or writes a new financial result.

- Gross fee components and distributions inside them have separate headings. Cashback, referral and the remainder before operations are inside service; creator suballocations are inside the creator component. Neither is added twice. The remainder is not called profit.
- Provider NONE means zero modeled allocation only. Real provider, gas, rent, conversion and production rounding costs remain visibly unknown/unqualified, not zero.
- Creator setup budget, ceiling and separate direct-funded quote/base deposits are shown apart from the trade-fee illustration. Historical creator cashback is explicitly 10% of service and is not described as a current rank. Trader snapshots retain the modeled Rookie 5% basis.
- Trader outcomes retain their original quote digest, asset and direction. Unknown/submitted displays reviewed amounts only. Confirmed/failed displays recorded actual deltas, including an actual failed zero where present; neither proves fee collection or beneficiary payment. Later quotes never replace older receipt context.
- Missing/malformed amounts show unavailable. Missing denomination metadata leaves atomic units with an explicit unknown asset/decimals label. Six- and eight-decimal creator values and exact tiny buy residue are preserved without floating-point money formatting.

Helpers were added to the already-served `activity-ui.js`; no new module route was needed. `app.js` and neutral display styling integrate them. Model, journal, server, actions and original initial-state digest remain unchanged. Inspection/expansion creates no journal records.

## Validation

```sh
node --test phase-a/launchpad/overnight/interface/*.test.mjs
node phase-a/launchpad/overnight/interface/cost-breakdown-check.mjs
node phase-a/launchpad/overnight/interface/watchlist-source-check.mjs --runtime-receipt phase-a/launchpad/overnight/interface/COST-BREAKDOWN-EVIDENCE.json
```

The 95-test interface suite passes, including eight new display tests. They use hand-checkable 100-quote allocations, all existing provider-treatment modes, creator decimal variants, original buy/sell receipts, unknown/failed outcomes, missing/malformed values, maximum atomic-unit text and a one-atomic-unit buy residue. These are local display tests; no old financial qualification is rerun or relabeled.

Six actual Chromium groups pass with desktop, 390px and 320px captures: keyboard expansion and retained consent; unknown outcomes; original confirmed buy/failed sell receipt identity; eight-decimal direct deposits and reserved unknown creator cost; read-only reload; and an explicitly labeled malformed/maximum renderer vector. Images were inspected. The exact journal bytes remain unchanged by read-only inspection and reload. All observed transport remained loopback; browser/server processes and temporary journals were removed.

The existing nine-group watchlist and eleven-group appearance-handoff browser regressions also pass without rewriting their historical results/captures. This is browser emulation, not native-device, participant or production acceptance.

## Temporal source checks and integration

`COST-BREAKDOWN-EVIDENCE.json` is an explicit current overlay over N38's frozen disclosure fix. The generic source checker accepts an explicit `--runtime-receipt` path; its no-argument command continues to refer to the prior N38 receipt. The current source-test invocation deliberately selects this new receipt and retains server/kernel/SVG/historical-receipt corruption controls. Historical receipt files are not edited to match new application bytes.

After commit, N27's existing layered checker also accepts the new overlay:

```sh
node phase-a/launchpad/overnight/interface/archived-support-source-check.mjs --runtime-commit <N40-candidate> --runtime-receipt phase-a/launchpad/overnight/interface/COST-BREAKDOWN-EVIDENCE.json
```

No server byte or route changed, so no new server pin is required by this task. The coordinator still owns any combined-runtime inventory update. The unchanged server SHA-256 is `67359ecad4ed5640e9f5aa66f1c44fff347c5a1c4b30bfdf5c956dae79b7857e`.

Work remains within the existing 02:43:19–11:43:19 UTC window and $0 additional authorized spend. Actual model/runtime cash usage is unmeasured. No package, SDK, provider call, signing, payment, custody, financial qualification stage, deployment, publication or merge was introduced. This report starts no follow-on task.


## Record-reference presentation correction

The coordinator's visual review identified that the first N40 candidate printed full creator review/operation identifiers inline. The current view moves those technical identifiers into **Inspect original creator cost record**. Trader quote and intent references likewise use **Inspect original trade cost record**. The native details are closed initially, keyboard operable, and retain the exact selectable text when expanded. Human amounts, asset/decimal information, historical/current fixture context and cost caveats remain visible.

Original `efe13a64d4f1afff5ea9b63721f585a18236b969` captures, `COST-BREAKDOWN-CHECKS.json` and `COST-BREAKDOWN-EVIDENCE.json` are unchanged. New screenshots and three focused passing browser groups are in `cost-record-details-evidence/`; the focused check verifies actual hidden/visible behavior, exact digest/operation values after native Enter, 320px wrapping and unchanged consent/journal. Native closed-details geometry can retain a layout box in Chromium, so visibility is checked with `checkVisibility()` rather than assuming a zero bounding box. The existing six cost-browser groups and the 95-test Node suite still pass.

The explicit current receipt is now `COST-RECORD-DETAILS-EVIDENCE.json`. Use it with the same source checker `--runtime-receipt` argument, or with N27's exact-commit layered command. Only markup and validation/evidence/documentation changed; no fee calculation, model, server, journal or action changed. The original source and all earlier receipts remain available at their pinned commits.
