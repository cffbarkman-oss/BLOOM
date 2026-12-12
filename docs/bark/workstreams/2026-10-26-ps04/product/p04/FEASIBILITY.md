# P04 — remaining 1/2/4/8 desktop workspace feasibility

26 October 2026. Read-only assessment at frozen P02 candidate `3249d061837e36d65213eb363f7d1a42a46e0705`; P02 independent review is still pending. No runtime/test execution or edits are authorized by this assessment.

**A complete, independently reviewed 1/2/4/8 implementation is not credibly bounded by the indicated remaining50–65 aggregate product minutes.** Existing renderer and presentation reuse are suitable, but expanding the current two-slot contract and fitting eight actual price plots is more than changing a loop. Recommend preserving the full requirement and seeking a separately bounded implementation allowance rather than calling four/eight embedded headers complete.

## Concrete boundary

CH17 expressly requires desktop1/2/4/8 and saved per-device layouts; S07/S41 preserve focused mobile, layout privacy and authority boundaries. Current `device-workspace.mjs` strictly requires exactly panes a/b for both devices, fixed active IDs, `LOCAL_CHART_DEVICE_WORKSPACE_V1` and a four-presentation byte bound. `device-workspace.js`, HTML and server use fixed two-pane IDs/routes. P02 adds read-only named-layout review/destination binding over those identities.

Each existing chart app creates **four renderer chart instances** (price/ROC/RSI/MACD), even when some studies are hidden. Two price panes therefore instantiate eight charts; eight price panes would instantiate32, plus eight copies of the120-row OHLC table/editors and their series/observers. That is a structural count, not measured memory, speed or device capacity. The eight-pane layout needs a compact price-first surface or deliberately focused tools: copying the present930px full editor into a4×2 grid would not establish eight useful visible price plots on a standard viewport.

Smallest honest full boundary:

1. Reuse the unchanged presentation parser, data/studies, renderer and pane bridge. Add explicit desktop count1/2/4/8 and fixed a–h identities, with tested price-first grid sizing, labelled active context and focused editing. Do not build another renderer/editor/model or linked-symbol system.
2. Keep the strict v1 parser, old key and a/b desktop/mobile bytes unchanged. A separately admitted **explicitly versioned workspace container** is needed for extra desktop slots/count. Review any transfer from v1; state exact default seeding for c–h and preserve current mobile profiles. No silent widening, automatic old-key replacement or loss of the original single-chart/named formats. A versioned key can reuse the existing atomic localStorage mechanism; no second storage framework is needed.
3. Instantiate only required views where practical, but keep hidden presentations in the existing validated representation. Opening4/8 must not silently evict drawings/settings. Resource failure must retain known profiles and report unavailable rather than claiming eight plots. Any guard is tested environment behavior, not a customer/paid-tier cap. Measure the actual admitted desktop/mobile build before asserting capacity.
4. Extend only the fixed same-origin pane route allowlist/CSP and current source overlay, not arbitrary framing. Extend P02 destination/review binding to admitted pane identities without writing its library.

## Necessary acceptance, not an unchanged broad campaign

One frozen build must demonstrate actual1/2/4/8 price plots on a stated desktop viewport, native axis/resize behavior and usable active tools; independent controls/drawings/studies in the additional panes; switching8→1→8 without loss; mobile focus/resize/reload preserving desktop extras and current mobile settings. Exercise an original strict-v1 saved workspace and original v1–v4 per-pane imports, full existing presentation capacity, named-layout destination handoff, corrupt/quota/unconfirmed save handling, pending file versus Save/device changes, and fresh source binding. Include focused keyboard/inert-context/reflow/touch checks and independent review/fix headroom. Human AT, native devices, full AA/16-locale and production capacity remain separate qualification.

## Aggregate sizing and recommendation

Planning ranges, using the existing source structure and observed prior work only; no new benchmark, research or execution:

| Contributor/work | Aggregate minutes |
| --- | ---: |
| Author: versioned compatibility, fixed panes/grid/focus, implementation plus focused evidence | 35–50 |
| Existing independent reviewer: changed contract/device/resource/race boundaries | 15–20 |
| Author correction reserve | 8–12 |
| Root: admission/source assembly/integration and receipt | 8–12 |
| **Conditional total** | **66–94** |

This is a low-confidence estimate, not a completion promise or measured GPT speed/cost. It excludes broader linked-symbol/comparison/sharing work, real feeds and production/native qualification. There is no defensible way to obtain66–94 aggregate minutes from50–65 by ignoring review/root time or treating contributors as a single elapsed clock.

A smaller **desktop1/2 visibility toggle over the existing two slots**, leaving current saved schema/bytes intact, could fit roughly15–22 author+tests,8–12 review and5–8 root minutes (28–42 aggregate). It would be explicitly unsaved view selection and would **not** close4/8 or saved pane-count requirements. It is not automatically recommended over another concrete first-release obligation, and no such code is admitted here. A versioned-contract/compatibility-only checkpoint is another possible future preparation boundary, but is not delivered functionality.

Recommendation: do not admit the full4/8 expansion against the remaining allowance on an optimistic estimate. Root should use its full first-release frontier and remaining ledger to select a smaller independently useful obligation, or stop with this exact retained requirement and request a concrete new bound. Do not reduce the approved product or reset a cap.

## Sources and phase

Inspected only existing CH17 baseline catalogue, `device-workspace.mjs/js/html`, `server.mjs`, `app.js` renderer creation and the P02 source receipt. No broad catalogue research or new resource/financial work. Assessment began with tool read13:12:30 UTC under the conservative lease ending13:16:14.583494. Exact final stop/commit is reported separately; shared ledgers/registers remain root-owned. Original overnight and P01/P02 evidence is unchanged.
