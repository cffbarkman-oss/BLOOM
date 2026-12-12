# PS10-P05 grounded chart → manual-order context handoff

The actual gap was confirmed in frozen P04: `project.html` / `project.js` exposed fixture selectors and the standalone chart but no read-only advanced-order context destination. This change adds that missing handoff to the existing project reader, using accepted P02/P03 selector, destination and route validators without copying them.

## Exact runtime boundary

```js
const chart = await startChartHarness({
  bundlePath,
  relatedOrdersStudy: null // default; no active destination
});
chart.setRelatedOrdersStudy({kind:'orders', origin: existingOrderHarness.origin});
chart.setRelatedOrdersStudy(null); // explicit disconnection
```

`studyNavigation` validates the literal127.0.0.1 HTTP origin/port and exact role. Configuration is runtime-only, never a saved user setting or authority. Root owns optional launcher/index injection. The fixed local GET-only `/project-navigation.json` returns only `{relatedOrdersStudy: navigationOrNull}`; it is no proxy, new service, financial action or credential endpoint. An already loaded page observes a changed handle after explicit **Refresh order-study destination** or its next selected context. The setter alone does not mutate the browser.

`projectOrderHref` reuses unchanged `contextStudyLink` / `encodeContextRequest` and the destination's unchanged `orderContextRoute`. The exact canonical network/fixture/dataset ID/revision must survive end to end. The link opens a separate `noopener noreferrer` view of the existing manual order reader. It transfers no price, quantity, balance, reference, clock, consent, order, account or permission.

A default disconnected, invalid or unavailable destination has no active anchor. Echo, unknown, malformed and stale contexts cannot create an active handoff. Existing manual orders/recovery are not used as an automatic fallback. Every async navigation response is tied to the latest selected reader/generation; failed refresh immediately removes the previous active link. No chart/presentation/journal state is changed by that slot.

## Reuse and scope

Base: frozen P04 `0638ab5fabd15ed8ced6f6c03323d583e1afdfbb`; root supplied the already accepted P03 dependency as `2ed78c7334dd97f4d52e2fd560d3ce32cc771416`. That dependency is not a new P05 implementation and must not be cherry-picked twice at integration. P01 correction/acceptance and P02/P03 source history remain intact.

New runtime files are the tiny handoff adapter and its view. Existing chart server registration, project parent HTML/JS and scoped CSS supply the slot; the source verifier now follows a new explicit overlay while retaining all six historical overlays. No interface, order model/server, context contract, shared verifier, financial model, journal, launcher/index, package or renderer was edited. Original Moss/V1/V2/named chart paths remain available; no account association or trading authority follows from matching read-only instrument data.

Requirement seam: S05/S06 exact selected project → S07 chart → S08 read-only advanced-order context, while the existing manual book remains explicitly unmatched. Full chart catalogue/multi-pane-per-project/comparison/sharing, real execution, production data and independent security qualification are not asserted complete.

## Focused evidence

- **16 Node checks pass:** new strict route/origin/configuration/adversarial cases, unchanged P03 route/link tests, existing project source/presentation checks and the explicit six-predecessor/current-source verifier with corruption control.
- **Seven browser acceptance groups plus one clearly separated fixture-setup group pass.** Default disconnection has no anchor; native Enter opens the exact canonical existing order document; actual destination shows Orchard context and **book unmatched**; held earlier navigation cannot reinstall Orchard after Lantern; malicious/failing/disconnected and missing selectors leave no link;320/390 layouts and actual keyboard/AX checks pass.
- To test recovery preservation, the existing accepted mock scenario was deliberately set up first:100units at supplied manual10.00,40partial then unknown. From the start of handoff assertions onward, the full mock book state, pending reservation, journal event bytes and `/api/action` count remain unchanged. This fixture setup is not project pricing, financial qualification or an automatic handoff action.
- The source chart/presentation/localStorage snapshot is identical before/after native link activation. Chart server audit contains GET only. No external browser request, console error or exception was observed. Temporary browsers, harnesses and journals are closed/removed by the runner.

Actual desktop/mobile screenshots are evidence of this local UI, not a pixel-diff visual-regression result, human assistive-technology test, physical-device acceptance, pilot enrollment or full WCAG conformance. Source and test pins, original raw outputs, screenshots and receipt are adjacent. No broad accepted test campaign or financial model was rerun.

## Review/integration

P04's frozen source remains immutable in its own worktree and must pass its independent review before this successor can integrate. P05 requires its own independent review. Root then binds the new exact chart-server/runtime source in the current assembly and explicitly supplies the existing order-harness handle. The default remains disconnected until that injection occurs. Only the new P05 commit is needed; skip root-supplied dependency `2ed78c7` at integration.

There was no new spend, SDK install/execution, provider/chain/financial call, signing/custody/fund action, P1/P2/Q-stage activation, public publication, deployment, merge or protected-project change. Root owns canonical usage accounting; checkout/write/review-ready timestamps below are observable filesystem/evidence stamps, not measured model cost or a restarted allowance.
