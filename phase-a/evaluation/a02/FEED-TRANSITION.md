# Finite synthetic feed-state qualification

25 October 2026. [FEED-REUSE-DECISION.md](FEED-REUSE-DECISION.md) records the A–E reuse rationale before the adapter was written. This reuses the exact reviewed React/grid/chart/build graph and current synthetic kernel. No new package, model/configuration change, source collector or application startup is introduced.

The data-only sequence in [synthetic-feed-cases.js](synthetic-feed-cases.js) supplies six predetermined events: empty → mock first point → mock append → stale → disconnected → empty reset. Every event explicitly labels source and observation time. Staleness/disconnection are fixture inputs; **no freshness threshold, market methodology or product policy is selected**. The button advances one finite event manually, stops at the last event and starts no feed timer, worker, reconnect or polling loop.

[FEED-TRANSITION.json](FEED-TRANSITION.json) verifies the actual chart's data: point counts are **0, 1, 2, 2, 2, 0**. The two mock events exercise actual append operations. Stale/disconnected retain labelled last-known mock points and their original observation timestamp; empty/reset display unavailable and remove points, rather than showing a zero price or safety result. Source/reason details are inspectable. A 390px disconnected-state screenshot was inspected; the technical panel leaves room for both explanation and chart. The original art previews are unchanged.

Before the events, the probe records a local synthetic receipt. It compares the **complete serialized journal** at every step and at EOF: feed presentation has no financial mutation. The frozen canonical fixture bytes are also unchanged. The browser ledger records zero external requests, no uncaught exceptions, a restrictive CSP, an ephemeral loopback listener and a fresh profile cleaned up after the finite probe.

## Actual integration rework

Two initial discovery runs failed when the published chart's `update` path tried to add an internal property to a frozen fixture bar. This is an observed library-input behavior, not proof that immutable source evidence may be mutated. The adapter now clones each bar at the chart-library boundary for both replacement and append. Canonical fixture objects remain frozen; the runtime verifies their serialized bytes before/after. No library patch, source-policy inference or weakened mutation assertion was used.

The technical chart panel also received a flex layout and additional height only for the feed fixture so its provenance/last-known state and chart remain visible together. This is a generic test fixture adjustment, not a Bark art redesign, palette choice or native-mobile qualification. All changes stay inside the isolated evaluation directory. Current model/effort/effective speed are unobserved; ULTRAFAST is recorded as intent only and no setting/provider is changed.

Reproduce using the already verified private package directories:

```sh
node phase-a/evaluation/a02/feed-transition.mjs /path/to/grid-packages /path/to/chart-packages phase-a/src/kernel.ts --verify
```

`--verify` reruns assertions and checks source/build hashes without overwriting evidence. Deliberate `--write` follows source review. The new source is re-proved under the three-root deterministic build test, and the existing 18 grid assertions plus 13 common economic/recovery checks remain applicable. This closes the selected finite feed-state task. It does not establish sustained-stream throughput, frame/input percentiles, production freshness methodology, whole-app framework delivery effort or a performance winner.
