# PS04-P01 two-pane device chart workspace

26 October 2026. A bounded CH17/S07/S41 integration slice, pending independent acceptance. Existing single-chart behavior and v1–v4 formats remain; no financial engine, journal, account merge, feed, package, vendor or authority change.

## Result and reuse

The existing chart entry links to `/workspace`. Desktop displays **two actual independent price plots**, each using the existing chart app, studies, drawing/history/lock behavior and presentation parser. Mobile shows one focused pane, with explicit A/B controls and an inert inactive context. Explicit mobile focus moves keyboard focus and scroll to the named pane heading. Both reuse the same labelled Moss / MOCK-Q synthetic history; settings and drawings are independently owned, with no linked-symbol/data-feed claim.

Desktop and mobile each have two independent presentation slots and active-pane selection. Both deliberately start from the existing empty-drawing defaults, with no automatic inheritance from legacy/browser/named saves. Resizing captures the leaving profile in memory and applies the other device's own profile; it never saves. A new strict `LOCAL_CHART_DEVICE_WORKSPACE_V1` container stores only the existing validated presentations plus revision/active-pane settings. Explicit Save writes the separate key `bark.local-chart.device-workspace.v1`; reload restores that origin's saved workspace. Save checks previously observed bytes for concurrent change. Quota/conflict/invalid data retain valid presentations and existing bytes. Saved load requires review and explicit confirmation; edits, focus/device changes or changed saved bytes invalidate the review. Corrupt startup labels the default views, retains corrupt bytes and blocks workspace saving/loading for that session.

No new presentation/math model was built. Existing renderer5.2.1 is supplied through the original exact-hash bundle gate. Existing `presentation.mjs`, `common-studies.mjs`, `data.mjs`, `library.mjs` and `library-ui.js` remain byte-identical. Every pane import/export still uses the existing single-presentation v1–v4 contract, capacities and latest-file-intent guard. Workspace pane mode does not automatically read legacy/named keys; embedded old Save/Restore controls are disabled and their handlers also refuse forced activation. Named layouts remain usable at the original `/` entry: export there and import explicitly into the chosen pane. Direct named-layout→pane handoff is **remaining work**, not claimed complete.

## Narrow static boundary

Two fixed same-origin documents, `/pane-a` and `/pane-b`, reuse the complete existing chart app. They are trusted presentation contexts, not account/security isolation. Only these fixed routes admit `frame-ancestors 'self'`; original `/`, workspace and all other routes retain `frame-ancestors 'none'`. Only `/workspace` admits `frame-src 'self'`. No user-controlled URL, external frame, new POST/API, cross-origin transport or arbitrary server path is added. Original loopback/origin/credential/hash gates stay in force. The panes exchange bounded existing presentation JSON strings across the frame boundary and reparse with the original validator, preserving strict plain-data checks across JavaScript realms.

The pane bridge applies the validated controls/drawings synchronously and waits only for the focused/visible renderer. It does not wait on a hidden frame's animation callback. Hidden rendering catches up when focused. Latest device changes are serialized; startup and focus completions are fenced against newer intent/context. Desktop and mobile saves do not overwrite original single-chart or named-library keys.

## Requirement map and limits

| Requirement | Implemented/evidenced slice | Remaining |
| --- | --- | --- |
| CH17 desktop layouts | Two actual independent price panes; explicit active context; separate settings/drawings | Full1/2/4/8 selection, linked-symbol groups, tested resource adaptation |
| CH17 mobile | One focused price pane, explicit switching, desktop profile retained | Comparison/full-screen family and actual native-device acceptance |
| S07 chart workspace | Existing synthetic source, studies/drawings/controls preserved in each pane | Production data/evidence and order-overlay authority; no order action added |
| S41 device layouts | Independent desktop/mobile local profiles; explicit save/reviewed load/conflict handling | Direct named-layout handoff, full grouping/sharing/link/version/revocation and broader privacy acceptance |
| Web accessibility target | Actual Enter, measured trusted browser touch hit target, named AX pane/focus controls, inactive context inert,320px outer/child reflow | Human screen-reader/assistive technology, physical touch/native devices, full WCAG2.2AA and16-locale/pilot acceptance remain unestablished |

The two-pane slice is not a customer or paid-tier cap and does not complete CH17, the complete release or Bark. Current creator/direct paths, approved economics/protection/recovery rights and independent study/account boundaries are untouched.

## Focused validation

- **18 Node checks pass:** six new strict-workspace/static-route/CSP cases plus the existing twelve presentation cases. Four maximal accepted presentations retain original per-layout bounds; malformed/extra/accessor/symbol input rejects. Source-integrity overlay is checked separately.
- **Focused browser scenario:** two side-by-side candlestick canvases; independent interval/scale/studies/drawing; mobile focus; saved device/reload roundtrip; legacy-key write guards; quota; malformed/conflicting storage; stale reviewed load; actual v1 pane import; held file/device race; rapid resize; native Enter;320px parent and child reflow; measured trusted CDP touch focus. New screenshots show actual desktop and mobile plots. Browser emulation is not physical/human acceptance.
- **Actual corrupt-startup/original-entry check:** corrupt new workspace bytes retained and clearly unavailable; legacy/named bytes untouched; original single-chart entry remains non-pane mode and reflows at320px.
- **Held startup render:** actual desktop→390px media change during an instrumented pending existing-pane render ends in latest mobile mode, preserves desktop defaults and makes no save.
- **Unchanged original drawings browser scenario passes.** Separate current-v4 compatibility overlays preserve the original historical studies/size checker sources and assertions for numeric behavior; current default flags/lock fields/schema overhead are explicit. A65,520-byte v1/300-drawing fixture restores, saves70,075-byte v4, reloads and exports/reimports without truncation.

Raw outputs and failures are under `implementation-evidence/`; current result JSON/captures are in `chart-study/DEVICE-*` and `chart-study/device-previews/`. The source/reuse and artifact receipts bind this candidate; earlier overnight receipt hashes are retained unchanged in history.

Failures retained: initial cross-realm plain-object rejection (corrected via JSON/parser bridge, not a relaxed validator); drawing test initially used an out-of-fixture midnight anchor (test fixed to actual first bar); a keyboard fixture initially omitted Enter text; actual two-pixel embedded320px drawing-control overflow (fixed only in pane CSS); historical studies runner expected v2 whereas the accepted baseline is already v4. The unchanged baseline reproduces that runner failure. The new explicitly named v4 overlays change only expected version/added default lock fields/schema byte overhead; numeric study and capacity conditions are not weakened. The initial walkthrough import-depth setup-error excerpt is preserved with its capture limitation.

## Authority, usage and next boundary

Read exact PS04 A1/B1 admission and PS05/PS06 owner updates through coordinator context. This is only the selected nonfinancial product integration; legal work remains owner-owned, no financial policies are implemented and no qualified external security appointment is inferred.

Conservative author lease11:55:25–12:55:25 UTC. Observed runtime implementation began11:57:30 and ended12:22:38 UTC; focused checks overlapped that phase, final proof/touch checks continued afterwards. Documentation/freezing began12:25:02 UTC. Final author stop and exact candidate are reported separately to the coordinator, which exclusively owns aggregate ledger/register updates. All contributor intervals debit the four aggregate product hours; no precise model/tool cash cost is observable. No new spend or resource expansion occurred.

Freeze for the existing independent reviewer; do not begin successor code from this document. Root's full first-release map governs the next meaningful requirement. Likely chart successors are4/8 panes or the actual named-layout→selected-pane seam, subject to remaining aggregate allowance and ownership; neither is activated here.
