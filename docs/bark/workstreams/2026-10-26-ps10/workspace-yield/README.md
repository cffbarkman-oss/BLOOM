# P14 mounted workspace restore responsiveness correction

The existing workspace current-view transaction now yields browser tasks between per-pane preparation and serial atomic apply/settle operations **only for an established workspace with all required target panes already mounted**. It validates every owned mounted pane, including hidden and future panes, as well as parent epoch/device/desired device and outer geometry. It does not replace native flushing, exact representability checks or full working-state rollback. Cold/new-mount restores retain the existing unoptimized path.

Tested runtime code: `0af42147a155a80e18994e904453fb94c3bd8799`, following accepted P12 correction `31d254b9ec03c675a9ccb9076256c8f4b0d6ea23`. Independent review is required; this report does not accept its own implementation. No model, provider/financial call, renderer/vendor/data/math change, install or resource/settings change occurred.

## Concrete behavior and safety

`workspace-v2.js` is the only changed runtime file. The established-path fixed roster binds frame/bridge identity and exact generations for **all** ready mounted panes before preparation. It validates that roster before/after task boundaries and settlement, before every next candidate apply and before final success. Busy parent events do not substitute for child-generation checks. Expected generations advance only through this operation’s synchronous claim/apply or typed own-rollback receipt, never by adopting a later read after a yield.

Preparation flushes/checkpoints use original geometry. A newer intent detected before target installation aborts without rolling an old checkpoint over it. Target visibility/geometry is staged before native child transactions. Each existing `applyView` still performs its synchronous install/native-flush/window-check transaction and existing asynchronous settlement; those internals and the public native renderer are unchanged. A real task is yielded after a settled pane before any next apply. An own settlement error or invalid context rejects the action.

On rejection after candidate work, prior parent state/cache/assignments/geometry are restored and complete pane checkpoints restore controls, drawings, native ranges, editor/selection/undo/redo only while that pane remains owned. A newer pane refuses rollback, stays inspectable/dirty and is captured through the existing slot model. Other owned panes still roll back. Prior-window-unconfirmed semantics remain for changed geometry that cannot represent the old window. Rejection rollback remains synchronous. Cold/new-mount cleanup is not broadened into a new recovery model and receives no new yield points.

No schemas, storage keys, library budgets, data sources, active price-series binding, account/permission/order state or financial engine are changed. Original P10/P12 source guards remain historical; use the explicitly versioned P14 successor for current bytes.

## One comparable local observation per version

The unchanged accepted P13 driver was executed once per version with the same representable 1440×1050 eight-price-pane fixture, existing cached5.2.1 production bundle and one trusted key probe queued25ms after native Confirm. The baseline was accepted31d, rather than assuming historical6c/v4 was equivalent to P12/v5. Original P13 proof/evidence remains byte-identical and is not relabelled current.

| Observed item | Accepted31d baseline | Candidate0af |
| --- | ---: | ---: |
| Ordinary trusted typing control |1.70ms|1.70ms|
| Probe timestamp→listener |321.10ms|8.00ms|
| Matching Event Timing processing delay |320.90ms|7.90ms|
| Restore click→qualified acknowledgement |657.90ms|1141.20ms|
| Normalized/clipped overlapping long-task union |337.90ms|0.00ms|

The observed probe was delivered sooner; **full restore took longer**. No recorded threshold-eligible long-task interval in the candidate run does not mean zero work, zero CPU or idle time. The candidate still does synchronous work per pane. Probe delivery is not another successful product action. This pair is not a randomized/repeated or hardware-isolated experiment, a p95/FPS/production target, or an estimate of causal renderer share. Root held overlapping browser workloads for this pair; other shared-host/source work was not excluded. Event Timing, task thresholds, normalized clock controls and raw traces are retained in [COMPARISON.json](COMPARISON.json), `baseline-31d/RESPONSIVENESS.json` and `after-0af/RESPONSIVENESS.json`.

Both runs assert exact reviewed content/windows for all target desktop panes, all ten retained slots, unchanged storage/profile bytes, GET-only harness access, no browser/console/external errors and cleanup. The after screenshot was inspected: four-column/eight-pane arrangement, native charts/studies/markers and labelled controls remain coherent. No physical-device or visual-regression qualification is inferred from that inspection.

## Focused verification

- Seven real-renderer transaction groups pass: future pane edit; already-applied pane edit; hidden pane edit; injected asynchronous settlement failure with complete prior working-state rollback; preparation-phase edit before candidate installation; actual desktop→mobile media change; actual same-device outer resize. The scheduled child-control edits explicitly model newer intent under parent busy and are **programmatic adversarial controls**, not trusted user gestures. They prove task execution between pane operations and no next overwrite. The unchanged P13 probe separately supplies actual trusted input-delivery evidence without per-pane boundary instrumentation.
- The unchanged P10 natural rejection driver passes its three groups: complete rich single-chart rejection, normal restore with later trusted native wheel retained across late frames, and real native-width workspace rejection preserving visible/hidden pane working state and all ten slots.
- The unchanged P12 device-profile driver passes its three groups: original two-pane explicit v5 save/reload, eight desktop/hidden panes and independent two-mobile/eight-desktop current-view roundtrip. Native Bar/Candlestick mode, drawings/windows and legacy bytes remain correct. These also exercise existing cold/new-mount setup paths; no responsiveness improvement is claimed for those paths.
- The successor source checker verifies exact candidate/runtime, historical31d guard, unchanged P13 driver/proof, all source/evidence hashes and two corruption controls. No unchanged codec/model/security campaign is rerun.

Initial failures remain in `attempt-01`, `attempt-02` and `attempt-03`: an unsafe unqualified global name in a startup wait; clearing storage after library initialization without reloading its read baseline; and counting the legitimate follow-on mobile profile applies as if they were the canceled desktop restore. Those driver assumptions were corrected. The third attempt had already passed five safety groups before its trace assertion failed. The final seven-group run passes; no failed result is overwritten or called a runtime success. During source preparation, the nonyielding checkpoint loop was kept outside the transaction catch, matching its previous cold-path failure semantics; this conservative adjustment precedes final source-bound tests and the observation pair.

## Reproduction and exact integration

- `node phase-a/launchpad/overnight/chart-study/workspace-yield-source-check.mjs` validates current successor bytes; `--runtime-commit <final-evidence-commit>` validates immutable integration bytes.
- Focused controls: `workspace-yield-check.mjs --output <new-absolute-empty-directory> --bundle <existing-absolute-bundle>`.
- Original unchanged drivers and exact options are recorded by source pins/results. Do not repeat observations to seek a preferred number. Any further measured run needs a concrete changed-boundary reason.

Code commit0af contains only `workspace-v2.js` and its focused test driver. Its ancestry includes design cherry `d2485ae`, unchanged P13 driver `8a49d1c` and unchanged original P13 evidence `fd8e8b4`; these are duplicates of already-preserved source commits, not new runtime work to replay into root. The final documentation/guard child binds this exact code without changing measured runtime. Root owns source manifest/runtime assembly and independent reviewer assignment. Server bytes and routes are unchanged.

Remaining limits: cold/new-mount responsiveness is unoptimized; per-pane and rollback work can still block; one pair supplies no general latency guarantee; no native/production/full CH22/security acceptance follows. The safe default on a newer intent or unrepresentable target remains rejection with retained work.
