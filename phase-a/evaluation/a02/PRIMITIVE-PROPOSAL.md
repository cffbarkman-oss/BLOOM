# Narrow actual-library runtime proposal

25 October 2026. Coordinator dependency review acknowledged for this private local synthetic experiment only; the recorded runtime probe below subsequently passed. This proposes evaluating the actual chart primitive used by OpenTerminal rather than executing either upstream application or substituting a layout variant for a runtime comparison.

| Exact package | Runtime closure | Tarball integrity from both upstream lock and npm metadata |
|---|---|---|
| `lightweight-charts@5.2.1` | Apache-2.0; one dependency, no peers/optional dependencies or package scripts | `sha512-IVwoK1RLFiLPubaKIjNbtjWLnpPMqiABSrTay6whmNa8L1+19292VtHJ+BWyPUuLCwF0tcQlhEWd1CLB2a1nsQ==` |
| `fancy-canvas@2.1.0` | MIT in package/registry metadata; no further dependencies, peers, optional dependencies or scripts | `sha512-nifxXJ95JNLFR2NgRV4/MxVP45G9909wJTEKz5fg/TZS20JJZA6hfgRVh/bC9bwl2zBtBNcYPjiBE4njQHVBwQ==` |

Two packages total, one transitive package; no lifecycle hooks declared in the inspected published manifests. The two tarballs total 622,551 compressed bytes and contain 39 ordinary files. Safe-path/type checks precede extraction into `.package-review/`, ignored and project-local; every extracted file hash is recorded in [PRIMITIVE-PACKAGE-REVIEW.json](PRIMITIVE-PACKAGE-REVIEW.json). During the initial package-byte review, no install or package/sample execution had occurred. The subsequent authorized library execution is recorded below.

Lightweight Charts' npm metadata identifies source Git head `b2ce010e4ad59f6556c9ed60e2b2b30feccdd2d1`; this is a distinct pin from the upstream application pin. Its README requires TradingView attribution notice and link, and acknowledges incorporated tslib fragments under BSD-0-Clause. Its Apache license accompanies the tarball; its `NOTICE` is absent from that tarball and was retrieved at this exact Git head, preserved as [LIGHTWEIGHT-CHARTS-NOTICE.txt](LIGHTWEIGHT-CHARTS-NOTICE.txt). Fancy-canvas' published tarball contains no license text and metadata gives no source repository/Git head. MIT metadata is observed, not complete source/redistribution clearance. This remains an explicit redistribution/production reuse gap; no supplier contact or public distribution is proposed.

The published chart package includes standalone builds that bundle its dependency. The development module imports only `fancy-canvas`; that package's source uses local relative imports. A literal network/storage token screen found no `fetch(`, `XMLHttpRequest`, `WebSocket` or `localStorage` in the inspected runtime files. The chart contains an attribution link and optional image APIs; this is not a full security audit. No assumption of zero network behavior follows from that token scan.

Reviewed bounded execution protocol (coordinator accepted the exact pins and bytes before execution):

1. Verify the package integrity and selected standalone bundle hash again. Serve only that bundle plus a newly authored minimal synthetic fixture and visible TradingView notice/link, bound to ephemeral loopback. Use a fresh browser profile and CSP with `connect-src 'none'`, no external fonts/images, and block/record all non-loopback page requests.
2. Load actual Lightweight Charts, create a candlestick series from deterministic synthetic OHLC data, update the latest point and append a new point, fit content, resize to desktop/mobile widths, inspect API state/data/coordinate output, capture a technical screenshot, and remove the chart. No existing art or preview is changed.
3. Exercise empty data and replacement/disposal. Check no uncaught errors, no external page requests and container fit. Record exact package/browser/harness hashes and results, then stop browser/server and remove the ephemeral profile.
4. Keep chart-display JavaScript numbers separate from exact-integer financial fixtures. No live adapter, streaming source, signer, money mutation, upstream application startup or prototype integration.

The completed [runtime record](CHART-RUNTIME.json) establishes this narrowly reproducible real-library render/update/disposal feasibility result. It would not establish an upstream application winner, a production framework selection, native/device performance, accessibility completeness, chart trading correctness, or production qualification. If local use is held pending the absent fancy-canvas license text, only this dependency-bound probe is blocked; the source conclusions remain usable. No automatic install, model switch or future gate progression is implied.

## Recorded result and reproduction

Actual library probe passed in the existing headless Chromium: empty data, 200 synthetic OHLC points, update-in-place and append (201 total), finite time/price coordinates, widths 1000 and 390 without overflow, visible attribution, and disposal from seven canvas elements to zero. Two same-profile lifecycle executions were observed with zero uncaught page exceptions and zero external page requests; requests were intercepted and restricted to the ephemeral loopback origin. Both lifecycles start at the same desktop viewport. Timings include frame waits and describe these runs only; no speed or cold/warm performance conclusion follows. A technical mobile screenshot is included; all six existing art previews remain unchanged.

Explicit read-only preparation, if verified local package bytes are unavailable (new directory required; no installation):

```sh
python3 phase-a/evaluation/a02/prepare-chart-package.py --root /tmp/bark-chart-review-new --download
python3 phase-a/evaluation/a02/prepare-chart-package.py --root /tmp/bark-chart-review-new --verify
node phase-a/evaluation/a02/chart-runtime.mjs /tmp/bark-chart-review-new --verify
```

`--verify` checks recorded package/source hashes and reruns assertions without overwriting evidence. `--write` intentionally updates the tracked runtime report/screenshot and must follow review of a changed harness/package. The browser, listener and temporary profile are stopped/removed on success or failure. Package extraction remains project-local or in the explicitly chosen temporary directory; no npm/system install, lifecycle hook, archived sample, upstream app or provider is run. The downloaded package bytes are ignored and not redistributed in this commit. The absent fancy-canvas license text remains an unresolved distribution/production reuse gate.
