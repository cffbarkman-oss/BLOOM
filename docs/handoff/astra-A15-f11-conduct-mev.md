# A15 concentrated starts and conduct measurement

Date: 2026-12-04

Disposition: pass — Implement the parts of F11 that do not need Q04: hypothesis and policy types, a

G8 remains open. This offline measurement harness uses ASSUME-Q04-NONE. Charlie must approve the versioned conduct policy, exceptions, windows, thresholds and appeals in writing before enabling a control. Q14 remains off. There is no operational rule content or trader-facing feature.

## Implementation and evidence

The private F6 workspace contains the policy and appeal types, per-option Q04 gate, projection-event and reconciled-receipt replay, and common-cohort fixture. Its existing argument-inspection entry accepts the options. A08 and A09 stopped before implementing a qualified native planner. The F11 package flag also requires Q04. A future planner must use the same gate before constructing any instructions. [F6 workspace](../../packages/frontier-solana/src) · [A08 qualification](astra-A08-f6-meteora-plans.md) · [A09 qualification](astra-A09-f6-raydium-plans.md)

Run `node scripts/frontier-f11-measurement.mjs` after building to regenerate Charlie's JSON report. In the synthetic opening window [100,110), the three acquiring addresses received 5, 3 and 2 base units. Top-two share is 4/5 and HHI is 19/50. One ordered triple matches the observational pattern. Five intents were assigned, three eligible, one eligibility unknown. Full reconciled availability was 1/5 assigned and 1/3 eligible. Partial and failed intents remain in both denominators. Each candidate compares the same five assignments. The early fixture plan precedes the public opening, exceeds the fixture scheduled-fee ceiling, lacks native admission and uses ordinary RPC. It would be held under each corresponding hypothetical prerequisite. The public fixture matches all four. Three assignments lack paired plan evidence. Paired outcomes are scripted and do not estimate causal changes in fills. [Measurement runner](../../scripts/frontier-f11-measurement.mjs)

Devnet transaction evidence is unavailable. The runner reports 0 devnet SOL, A08 supplies read-only deployment observations, and A09's instruction arguments do not identify actual spendable receipts. Neither provides an execution corpus. There are no signatures or explorer links for this work. Simulation evidence is synthetic. No outside-fixture control activation was needed.

## Threats and independent review

| Threat | Invariant and review evidence |
| --- | --- |
| Silent sanction or lane change | Each omitted or false option preserves the entire F6 decoder result. Every true option and the enabled F11 root throw. Test, localnet, devnet and unsupported production profiles are exercised. |
| Duplicate, conflicting or incomplete receipts | Replay tests permute and duplicate evidence, mutate the market and slot, remove the receipt and inject missing coverage. Exact address buy flow uses receipt amounts and excludes the right window edge. Unknown order withholds pattern counts. |
| Selection bias and false attribution | Cohort tests retain pre-submit, partial, unresolved and failed assignments, undefined empty ratios and unknown eligibility. Duplicate intent evidence must agree. Stable report bytes and limitations are checked. |

Property seeds 20261203, 1, 42, 314159 and 2147483647 each cover 100 replay permutations. Release holdout seeds 7, 29 and 271828 remain reserved pending pre-registration. A different reviewer must recalculate V8, assess evidence identity and attribution across direct trades and migration, inspect every control gate and verify the report's limitations. [Offline tests](../../packages/frontier-solana/test/conduct.test.ts)

F11-01–34 remain open for release. Principal blockers include written Q04, route/ABI and fee parity under Q01/Q03, receipt reconciliation and evidence coverage, licensed historical data, privacy/eligibility and moderation owners, lane contracts and cost limits, durable effect fencing, displacement-window comparison, independent detector calibration and pre-registered harm/availability thresholds. The synthetic window does not qualify a venue, fee schedule, relay or defense. G7, G8 and F13 independent review remain outstanding. [Full OPEN register and red-team log](../frontier/anti-snipe-mev.md#8-open-items-and-sources)

## STOP notes

None. All candidate comparisons used detached synthetic evidence.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,657 / 2,571 / 86 / 0 | 2,662 / 2,576 / 86 / 0 |
| Focused F11 | 0 / 0 / 0 / 0 | 5 / 5 / 0 / 0 |

The full runner sequence exited 0, including 44 system tests, 19 offline end-to-end steps and 46 repository checks. Both existing launchpad harness configurations ran successfully with their qualification gaps preserved. The focused F11 suite and report generator exited 0. The emitted JSON including its terminal newline has SHA-256 `0a5cbf1ce12fc86a6e2ae73f43e7c0cd20249153824391b25871fef6c22af6d0`.
