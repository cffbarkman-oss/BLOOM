# P13 — observed queued input during explicit eight-pane restore

26 October 2026. One finite browser observation on immutable combined runtime `6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66`, after root reported the I06 combined integration PASS. Chart runtime code was not edited. This measures the existing local fictional chart workload; it is not a production performance or CH22 verdict.

The observed restore includes actual trusted-keyboard delay, not only asynchronous settlement. The ordinary trusted typing clock control delivered in about3.6ms and actually inserted the synthetic control character in the existing view-name input. The key probe queued26ms after sending native Confirm Enter was timestamped inside the observed restore, and was delivered about424.0ms after that timestamp. A unique native Event Timing keydown independently recorded423.9ms of processing delay. Its target was the existing `views-confirm` button; this proves keyboard delivery timing, not successful text editing or any later product action.

| Observation | Recorded value |
| --- | ---: |
| Ordinary trusted typing timestamp → listener | about3.6ms |
| Probe schedule after native Confirm command | 26ms |
| Probe timestamp → listener | 424.0ms |
| Matching Event Timing `processingStart − startTime` | 423.9ms |
| Event Timing duration, including later presentation | 472ms |
| Restore click observer → qualified Loaded acknowledgement | 722.1ms |
| Overlapping normalized long-task interval union | 442.9ms |
| Elapsed not covered by those long-task intervals | 279.2ms |

The last row is not identified as idle or asynchronous time: shorter tasks, paint and scheduling are also unobserved by the long-task threshold. Root/iframe long-task intervals overlap, so the driver merges normalized intervals rather than summing duplicate entries. This result does not derive a p95, FPS, native-device result, human-perception threshold, general input-loss conclusion or exact causal speed ratio from one sample.

Timestamp attribution is explicit. The host/browser clock sandwich passed; normal native input established the DOM timestamp as relative to `performance.timeOrigin`. Its normalized timestamp differed from the actual supplied CDP epoch by−0.100ms. The probe passed the same mapping check. The2ms mapping allowance concerns epoch/relative timestamp precision, not a responsiveness target. Event Timing's optional/thresholded entries and unsupported protocol/observer metrics remain null/UNKNOWN, never filled with zero. All observers were available in this particular run; raw support flags, clocks, events, task entries and CDP metrics are retained.

Fixture setup used the unchanged UI/presentation engine to create eight actual price plots and a representable saved horizontal window for each. One pane's EMA visibility was changed after saving, so restore was not a no-op. Setup is labelled programmatic fixture preparation, outside the measured interval. Native CDP Enter activated Confirm. Without awaiting its response, the external driver scheduled a second native key25ms later; actual scheduling was26ms. The driver confirms the probe timestamp lies inside the observed click→acknowledgement interval. No artificial page busy loop, delayed response, CPU throttling, transport shim, package or renderer change was introduced.

All saved source/window/presentation content remained correct after the observation, and all browser profile bytes were identical to the pre-measurement snapshot. Harness traffic stayed GET-only. Browser/console/external-transport checks passed and browser/harness cleanup completed. [The raw source-bound observation](observation-01/RESPONSIVENESS.json) contains every consumed runtime hash, the browser version, observer records and source-integrity rechecks. The screenshot is an evidence artifact; no visual-baseline award follows.

Reproduce only against a coordinator-admitted immutable runtime:

```sh
node phase-a/launchpad/overnight/workspace-index/saved-view-responsiveness-check.mjs \
  --runtime-commit 6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66 \
  --output /absolute/new/evidence-directory \
  --chart-bundle /absolute/already-admitted/lightweight-charts.standalone.production.js
```

The driver and evidence are frozen for review; no integration journey, twelve-sample resource campaign, full renderer benchmark or P10/P06 correctness campaign was repeated. Existing v4 runtime/source history remains intact; P12 v5 work is separate. No runtime optimization has been made. The [source-only successor note](NATIVE-API-SUCCESSOR.md) describes why native resize is not yet a supported drop-in replacement for screenshot flushing.
