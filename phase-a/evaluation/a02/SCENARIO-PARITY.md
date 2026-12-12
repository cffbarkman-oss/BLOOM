# Controlled common-scenario parity

25 October 2026. This closes a defined functional comparison item between the preserved baseline interface and the generic React/grid/chart slice. It does not turn their different chart/catalogue/layout implementations into equivalent whole applications or establish a delivery/performance winner.

## Controlled inputs and observed result

[COMMON-SCENARIO.json](COMMON-SCENARIO.json) fixes one synthetic profile, all three modes, a 1,000 TEST starting fixture balance, a 100 TEST reservation plus 0.01 TEST synthetic cost, the same intent ID/expiry/policy version, canonical frozen clock and six evidence states. These amounts are existing baseline test inputs, not selected product fees or trading policy. Both candidates use the same current kernel source bytes. The baseline HTML/JS/CSS/art are served byte-identically from its public directory and hashed in the report. The newly authored grid fixture accepts explicit synthetic HTML data attributes for the common inputs; its default scenario remains unchanged.

Each candidate runs in a separate fresh Chromium profile at the same desktop/mobile dimensions and reduced-motion setting. Browser requests are restricted to the same ephemeral loopback origin (plus an explicitly recorded embedded CSS SVG). [SCENARIO-PARITY.json](SCENARIO-PARITY.json) records 13 common checks:

- Honest mock/missing evidence labels and expiry denial without persistence.
- One reservation, one simulated receipt and one economic effect after duplicate replay.
- Independent demo/practice/event-paper accounts, failed-storage denial without hidden reservation, and denial of a receipt after the failed write.
- Exact journal and visible balance restored after reload, nondefault layout restored through each candidate's own controls, and no horizontal overflow at 390px.
- Revoking the policy before a new simulated receipt denies that transition and retains the pending journal. An already-recorded historical receipt remains readable/replayable after revocation without creating another economic effect.
- A corrupt stored live-mode record is rejected for display and a fresh synthetic state is shown. The original corrupt record is **not** silently claimed erased; the test records that distinction and restores the valid fixture explicitly.

Reserved, simulated, restored and revoked journals are deep-equal across both interfaces, as are recovery observations and normalized visible base-unit balances. The report contains the actual full journals; chart prices remain display numbers, separate from exact financial units. A new document marker prevents reload checks from accidentally inspecting the previous page.

The separate receipt probe now includes the **complete serialized synthetic journal** in its diagnostic snapshot and compares that snapshot before/after presentation-only uncertainty/denial changes. This strengthens the earlier selected-fields test and closes the independent review's wording precision finding; source review still separately establishes the props-only component has no execution import.

## Limits and rework

Charts and catalogue contents differ: the baseline has an illustrated SVG path while the grid uses the actual chart library. Layout selection and freeform resize differ. Only one common synthetic profile is compared here; the grid's second profile is tested in its own probe. No production identity/authentication, whole-fork parity, native device, frame/input percentile, cold/warm benchmark or equal delivery effort is established.

One early verification run hit a temporary browser-profile cleanup `ENOTEMPTY` race after browser exit. The new session helper uses bounded filesystem-removal retries; the known failed-run directory was removed. A subsequent intentional write and two consecutive verification runs passed, including cleanup. This is test-harness rework, not a production reliability claim. All listeners, browser sessions and generated build/profile directories are bounded and cleaned up; the package input trees stay unchanged.

## Reproduce

Using previously verified package directories and the current kernel/public source:

```sh
node phase-a/evaluation/a02/scenario-parity.mjs /path/to/grid-packages /path/to/chart-packages phase-a/src/kernel.ts phase-a/public --verify
```

`--verify` reruns functional checks and enforces source/package/build hashes without overwriting evidence. `--write` deliberately updates the report after reviewed changes. The grid's source extension and serialized-journal diagnostic changed its bundle content; three-root build determinism and the full grid probe were intentionally refreshed/verified for those actual source changes before this comparison was recorded. No bundle mismatch was hidden, no baseline art was rewritten, and no new package, hook, upstream server, paid service or live integration was used.

This selected source/runtime/workflow/parity queue is ready for independent review. [EVALUATION-DISPOSITION.json](EVALUATION-DISPOSITION.json) distinguishes completed selected tasks, actual evidence/environment gaps and technically ready further desktop work. The complete A02 foundation qualification is still partial.
