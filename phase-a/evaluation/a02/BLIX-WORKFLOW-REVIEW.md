# Blix display-only workflow closure

25 October 2026. Read-only source continuation at `blixvip/blixtrade` commit `f37ddcc89557a2eeb4de8e30ac916bffc547d015`. [BLIX-WORKFLOW-CAPSULE.json](BLIX-WORKFLOW-CAPSULE.json) pins nine narrowly retrieved source files by archived Git blob SHA-1 and SHA-256. Root MIT text is already retained with the source capsule. These are source observations, not owner approval of Blix's product rules or permission to run its application.

## Smallest relevant candidates and actual edges

| Source | Useful observation | Import / API / store edges | Bark disposition |
|---|---|---|---|
| `components/FeesPaid.tsx` | Small aggregate-fee display; tooltip attempts to disclose estimates and partial coverage | Imports tooltip, utility class merger, Solana branding, metrics store/helpers and route clock. The metrics module imports API/live-price state and can poll `/metrics`; route module starts a one-second interval at import. | Display intent can inform a future observation interface. Do not copy aggregation/freshness methodology: taking `Math.max` of observations is not proof of newer evidence. Missing/zero currently returns no UI; Bark must retain explicit missing states. Aggregate market-fee intelligence remains AstraSol-owned; no collector/engine is built here. |
| `components/ui/toast.tsx` / `txToast` | Separates pending, unknown, success and failure feedback; unknown does not auto-expire in this helper | Imports React, Zustand global store, Solana brand, coin-image/page module and utility merger. Success/failure scheduling and elapsed-clock timers are local; supplied links and image dependencies need independent qualification. | Smallest useful receipt-presentation pattern. Do not import the whole module, its global queue, artwork, timers, source links or image paths. Own adapter can take a read-only synthetic receipt observation as props. |
| `lib/trade.ts` | Shows queue/wallet refresh/transaction-feedback concerns | Imports API `post`, paper/live mode store, presets, profile store and `walletAction`; can reach real-wallet operations. Page-global confirmation flag and numeric SOL amounts are upstream choices, not Bark policy. | Exclude entire execution path. No copied queue size, confirmation policy, slippage, fee, wallet or live endpoint. Existing Bark exact-integer kernel remains the only exercised synthetic control. |
| `pages/coin/QuickTrade.tsx` | One-click ticket with pending UI | Broad profile/mode/preset/API/trade/position/share/quick-store imports; paper paths call quote-backed endpoints. Source comments describe an upstream aesthetic. | Exclude entire component and its appearance from this display-only probe. No paper endpoint, signer, API, live quote, preset, asset or competitor-style adoption. |

The nine files were read substantively for this closure screen. [BLIX-SOURCE-AUDIT.json](BLIX-SOURCE-AUDIT.json) lists exact first-order literal imports and which referenced source bytes are in the sampled union; it includes type-only imports and is not a complete transitive or dataflow audit. Referenced files outside that small union are available in the pinned inventory, not lost archive content. They are unnecessary for the pure-adapter plan because none of those upstream modules would be imported or executed.

Additional observations to preserve: `txToast` treats anything other than pending as visually settled, including unknown; that must not become a Bark settlement claim. It can color a successful sell like failure; direction and outcome require distinct labels. `FeesPaid` combines number-based metrics and hides absent values. These methods have not been adopted. Source comments, timing constants, queue limits and trade presets are not owner decisions merely because the source was archived.

## Proposed next ready synthetic adaptation

**Coordinator source/closure review acknowledged before runtime execution.** The newly authored pure adapter was then exercised as recorded below. No new dependency graph is needed: use the already reviewed React `19.3.0`/ReactDOM and current pinned build tool. Add a newly authored pure receipt component to the generic three-panel harness, with read-only props only:

- Synthetic profile, mode and correlation ID, plus explicit mock provenance.
- Local reservation / simulated receipt from the existing kernel, presented as `SIMULATED`, without implying chain confirmation.
- Manual unknown-delivery and denied examples as labelled display fixtures. They do not mutate the kernel, retry an action or authorize anything.
- Inspectable reason/source/freshness evidence, and explicit unavailable fields. Unknown remains unknown; no automatic dismissal, timer, outside link, image, account lookup, provider or wallet action.

The adapter would use plain existing fixture styling, retain test amounts as base-unit strings, and introduce no new product thresholds, pricing, fee policy, reputation rule or palette. The source precedent is receipt feedback, not copied visual code. It can be tested for live-mode rejection, correlation preservation, explicit uncertainty, accessible inspectable explanation and zero kernel mutation when display fixtures change. This remains authorized A02 synthetic work; no fresh owner product strategy approval is needed. Coordinator dependency/source review is a bounded prerequisite, not a permanent block.

Ready work after that review: implement this small presentation adapter and exercise it in the existing generic React/grid/chart slice. Full Blix fork/startup remains unnecessary; a framework winner or complete candidate benchmark would still need equivalent accepted slices and controlled measurements. Native hardware and production rights/qualification remain separate limits, not reasons to stop unrelated source work.

Reproduce source verification (no network or source execution):

```sh
python3 phase-a/evaluation/a02/blix-source-audit.py --research-root /workspace/BARK/production-plan/research/repositories/blixvip__blixtrade
```

`--write` deliberately updates the owned report after inspecting source drift. No npm install, upstream execution, protected-project access, new spend or art change has occurred in this source screen.

## Executed pure adapter and remaining comparison gaps

The new [receipt-display.jsx](receipt-display.jsx) imports only reviewed React and receives read-only synthetic observation props. It has no effect hook, timer, store, network/API call, outside link, image, retry control or execution import. Generic success is neutral text; no green success styling or palette choice was introduced. It is independently authored from the source's state-feedback concern, not a copied Blix component or visual design.

The existing grid probe now additionally verifies actual simulated correlation/provenance rendering, explicit unknown and denied examples, persistence of uncertainty through the observation interval, inspectable explanation, rejection of live mode and mismatched correlation, and unchanged complete serialized synthetic journal and diagnostic snapshot when those display examples change. The component's source hash and new emitted bundle hash are pinned in [GRID-RUNTIME.json](GRID-RUNTIME.json); no new package was added. Its selected state is a presentation fixture, not a new execution/settlement state machine or an owner-approved live workflow.

The equivalence limit remains concrete: the modular baseline and selective grid slice both exercise the same kernel/evidence/mode/account concerns, but they were not built under controlled, equal-effort conditions. Blix feedback was adapted into the existing selective-library harness rather than built as a separate equivalent upstream runtime. Full Blix source/runtime, cross-framework time-to-accepted and controlled performance comparisons therefore remain unrun. The useful result is that a source-screened receipt presentation pattern can be isolated without importing the upstream account, metric, wallet or live application graph. This supports selective reuse and explicit trust boundaries; it does not establish a framework winner.

Next bounded comparison work that remains technically ready is a controlled, already-reviewed baseline-versus-grid scenario run using equal synthetic data and assertions, or narrowly testing the existing adapter's negative prop cases. These would improve comparability within the current slice; they do not require a full app fork. Native measurements still require missing device/SDK capability; actual vendor/data/production rights remain outside this checkpoint. Independent review of this candidate is still required before accepted-output credit.

The exact QuickTrade source snapshot retains its original final blank line. A narrowly scoped evaluation `.gitattributes` exception disables only the end-of-file blank-line check for that one upstream text artifact; authored code and other whitespace checks remain subject to the normal check. Its original source hash is unchanged.
