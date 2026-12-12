# N42 — bounded local chart observations

Three disclosed synthetic layouts were observed in the existing headless Chromium/CDP harness. These are local measurements with instrumentation overhead, not production responsiveness, rendering FPS, native-device results or acceptance of a pilot target. The chart, renderer, application, source policy and launcher files were not edited. Independent methodology review remains pending.

## Frozen source and execution boundary

Base: `b0f657739919cd5bf9cf30a04fd3b439c4c20f3d`, after corrected N39 acceptance. The admitted Lightweight Charts 5.2.1 cache has SHA-256 `e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf`. It was supplied by local path, not installed, downloaded or redistributed. `performance-check/CONTRACT.json` records 14 frozen source pins, the runner/helper hashes, workload hashes and definitions before the first run. `RESUME-CONTRACT.json` records the one justified diagnostic repeat described below.

All profiles used 1440×1050, device scale 1 and the same 120 generated one-minute bars. Chrome reported `154.0.8037.57`. Profiles were new, local and headless. This was a shared host with other coordination/review activity, not isolated benchmark hardware. GPU acceleration, compositor/display timing, thermal/battery state and real device behavior were not measured.

| Scenario | Drawings / studies | Canonical bytes | Admitted legacy-equivalent bytes |
| --- | --- | ---: | ---: |
| Ordinary | 0; existing SMA/ROC only | 214 | 159 |
| Representative test mix | 12 distributed horizontal/trend/text; all existing studies on | 2,131 | 1,900 |
| Byte-boundary test | 515 visible text rows at overlapping midpoint anchors; all studies on | 73,312 | 65,536 |

The boundary case derives the largest admitted count for its fixed visible one-anchor text shape, then fills remaining text to the existing legacy byte envelope. The next row is rejected by the unchanged validator. It is not a universal maximum across all possible anchor/text shapes, an assumption of 1,000 usable drawings, or typical user behavior. The current global byte ceiling is 80,591; the retained legacy-content guard still applies. The representative mix is a disclosed test choice, not a production default.

## Definitions and observed values

Each scenario had one excluded native Zoom-in/Fit warm-up pair, followed by 10 alternating native Zoom-in/Fit pairs. Every measured action began from a distinct range and required a changed logical range and changed sampled main-chart canvas buffer.

Control start is browser `performance.now()` in click capture. Completion is the first animation callback after `chartStudy.whenSettled()` where a fixed-grid sample of the main-chart canvas buffer differs, followed by the recorded range/snapshot read. The elapsed value includes frame wait, full canvas readback, sampled hashing and snapshot overhead. It is a canvas-buffer response observation, **not a timestamp of physical display or compositor completion**. Baseline readback before the event is separately recorded and excluded. Median endpoint readback totals were approximately 4.0, 4.35 and 4.6 ms for the three scenarios; additional snapshot overhead remains included.

Values below are milliseconds. Each control column has **N=10**, so nearest-rank p95 equals the largest observed sample; this is a small sample, not a qualified tail-latency estimate.

| Scenario | Zoom-in median / p95 / max | Fit median / p95 / max |
| --- | --- | --- |
| Ordinary repeat | 27.05 / 53.60 / 53.60 | 26.75 / 56.80 / 56.80 |
| Representative | 23.75 / 37.00 / 37.00 | 30.30 / 50.60 / 50.60 |
| Byte boundary | 60.65 / 64.30 / 64.30 | 58.15 / 93.40 / 93.40 |

A separate 3,000 ms animation-callback window contained two opposing native drag/wheel sequences. Actual event timestamps are retained: 40 gesture events were observed inside each window. The remainder of each window includes settling/idle. Callback deltas are adjacent timestamp differences; **N callbacks yield N−1 intervals**, with no invented initial interval.

| Scenario | Callback intervals | Median / p95 / max delta, ms |
| --- | ---: | --- |
| Ordinary repeat | 180 | 16.70 / 16.70 / 16.80 |
| Representative | 180 | 16.70 / 16.70 / 16.80 |
| Byte boundary | 107 | 16.70 / 66.80 / 83.40 |

These are requestAnimationFrame callback intervals, not proven rendered frames or FPS. Different layouts/study flags and shared-host work prevent a causal claim that a single feature caused the differences. No regression threshold or optimization is proposed from this small campaign.

Load and script observations are separate. Initial empty-app navigation-to-first-ready observations were 329.90, 353.89 and 346.85 ms, including CDP/polling overhead. Browser load-event endpoints were 263.8, 273.8 and 272.8 ms from navigation start. These occur **before the scenario import**, so they do not measure loading a 515-row layout. Long Task API entries across each complete profile numbered 2, 2 and 27 (maximum durations 63, 65 and 121 ms). They include setup, rendering and instrumentation; only ≥50 ms tasks are exposed and they are not total script CPU time. No all-purpose performance score combines these different measurements.

## Preserved failed attempt and one repeat

The first ordinary attempt collected 20 changed-buffer/range samples and 180 callback intervals, then stopped at an overly strict `every URL starts with origin + '/'` audit assertion. The blocked-request and browser-error lists were empty, but that runner had not retained the raw URL list; the exact cause of that first failure cannot be proved from its receipt. The original runner, contract, attempt and results remain in `original-attempt/` and in their original top-level files. Its timing samples are retained but are not pooled into the table above.

One diagnostic repeat was admitted under the original bound. `resume.mjs` retains every URL and separately classifies network HTTP(S), same-origin blob, initial blank document and embedded data image. Foreign HTTP(S) remains rejected; the existing loopback interception and application CSP are unchanged. The repeat and remaining initial scenarios each observed the same embedded `data:image` calendar SVG, which performs no network request. That observation explains the repeat's classification; it is not retroactive proof of the first attempt's cause. All observed HTTP requests in the resumed campaign matched the exact loopback origin. No blocked remote request, browser exception or console error was observed.

There was exactly one ordinary repeat and no representative/boundary repeat. The logged active measurement intervals, including the failed attempt and cleanup, total **22.753 seconds**. The raw `aggregateRuntimeMs` starts after source/scenario preflight. A conservative full-run bound adds each saved contract-to-attempt interval, including preflight and idle time: **52.860 seconds**, below the 10-minute ceiling. Document preparation and later deterministic analysis are separate; no exact CPU-time claim is made. Browsers and servers were closed through their existing awaited cleanup functions; temporary scenario inputs/profiles were removed. No global process cleanup or unrelated process access was attempted.

## Reproduction and audit

`RESUMED-RESULTS.json` retains every sample, range, canvas hash, readback duration, frame timestamp/delta, gesture time, long-task entry, browser identity and URL classification. Three PNGs document the tested layouts; they are not timing proof. `AUDIT.json` records the read-only denominator/statistic/source audit. Two deterministic tests cover percentile conventions and scenario admission.

```sh
node --test phase-a/launchpad/overnight/performance-check/statistics.test.mjs
node phase-a/launchpad/overnight/performance-check/audit.mjs
```

The measurement runners deliberately refuse to run again when their attempt marker exists. No further performance run is requested. Independent review should audit definitions, source identity, sample accounting, the preserved failure/repeat and limits; it need not conduct another campaign.

The CH22 pilot targets remain goals. No production FPS, ≤100 ms input target, real trading latency, memory/battery guarantee or release gate is accepted by these observations. No package, provider, financial operation, new spending, deployment or merge occurred; actual model/runtime cash usage remains unmeasured. Work stayed within the existing offline window and protected-project boundaries.
