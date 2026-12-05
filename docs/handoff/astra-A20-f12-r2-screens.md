# A20 · Release-two fixture screens

Date: 2026-12-04

**Disposition: STOP at R2-10 listing appeal disposition. Q07 covers admission only.**

## Scope and evidence

Base `c8bf2e5`. Eleven navigable screens live in `apps/web/src/release-two.tsx`. The app and screen registry wire them into the R1 shell. The loopback preview supplies read-only responses from `release-two-fixture.ts`, with synthetic projection events, observed Bark-origin listing decisions, a scoped community backend and a private reference paper ledger. The web workspace manifest, TypeScript references and lockfile declare these local packages. The two register screenshot digests reflect the Marketplace navigation entry.

| Screens | Fixture journey and boundary |
| --- | --- |
| R2-01–03 | Search and sort the admitted snapshot, open by stable identity, inspect one-minute candles and holder coverage, and request a simulation-only exact-input preview. Output, charges and expiry stay unknown where the venue has no observation. The launchpad terminal is the only onward trade-intent path. |
| R2-04 | Watchlist access unknown without owner binding. Q14 disables alert evaluation and delivery. |
| R2-05–07 | Read the visible project feed and profile. Private and hidden originals stay on the host. Affected-reader moderation and appeal views show active action and pending independent review. Writes need separate grants. |
| R2-08–09 | Inspect isolated fictional cash, the archived naive order, the acknowledged fill and the retained account after reset. Every paper route retains its mode banner through loading, denial, error and empty states. New paper review needs a trusted expiry and single-use binding. |
| R2-10–11 | Restricted listing workspace shows the authorization and Q07 block. Conditional embed shows policy denial. The server forbids framing. |

## Threat model and invariants

A catalog match, truncated token-account sample, creator statement or partial route could be mistaken for authority. Browser-side filtering could expose suppressed originals. A paper receipt could be confused with real settlement. Review the per-field method, timestamp and coverage, project/amount binding and invalidation on input change, detached mode and access checks, server-side viewer projection, and separate old/new paper history. The normal package entry still calls `requireDecision("Q13")`. G9 and G10 remain open.

`apps/web/test/release-two.test.ts` checks observed empty versus unknown, Bark-only catalog selection, exact large quote input, absent economic terms, wrong mint/network denial and visibility at the response boundary. `apps/web/test/release-two.mjs` walks all eleven screens in Chromium, checks headings, labels, disclosures and reflow at 320, 768 and 1440 CSS pixels, edits a quote and inspects a recorded paper fill. A second journey checks all fifteen read conditions on each screen at 320 CSS pixels, including expired session and wrong scope. The inherited exact-display property uses seeds 20261203, 42 and 314159 with 1,000 runs each. The reference paper latency uses model seed 42.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,677 / 2,591 / 86 / 0 | 2,679 / 2,593 / 86 / 0 |
| System | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

The complete runner verification exited 0, including 19 end-to-end steps and all 46 repository checks. The five browser tests passed using the A18 pinned headless Chromium and fonts. Run `npm run test:browser -w @bark/web` with that environment. The item-specific smoke command is `BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F12=devnet node scripts/frontier/r2-devnet-smoke.mjs`. It verified devnet genesis, the R1 consent refusal and loopback synthetic catalog reads. The runner reports 0 devnet SOL. Transaction evidence and explorer links are unavailable. The smoke did not access a wallet.

## Assumptions and outstanding review

ASSUME-Q07-BARK-LAUNCHED-ONLY governs catalog admission. ASSUME-Q14-OFF disables alerts and embedding. ASSUME-Q09-NO-CALIBRATION-SOURCE applies because A17 lacks a qualified fill corpus. ASSUME-Q13-NIGHT-ORCHARD-DARK governs the synthetic preview. The flagged devnet smoke also uses ASSUME-Q05-DENY-EFFECTFUL.

G9 needs independent manual accessibility, focus, zoom, touch, assistive-technology and disclosure review against approved art. G10 requires the F14 counsel/owner decision on data use, eligibility, moderation, promotion and listing. The complete UI-SPEC S01–S19 and UI-01–UI-32 registers remain open. In particular S07 requires listing authority, S09 evidence and calibration, S12 paper competition policy, S16/S18 authenticated visibility, transport, paper quote binding and durable recovery, and S19 device qualification. G11 and F13 are independent. The injected read conditions exercise presentation. They do not prove authenticated session restoration, real 429 scheduling, moderation staffing, interactive single-use paper orders or durable reset recovery. The paper journey inspects an immutable example. Live case edits, notification delivery, externally embedded charts and retained listing visibility after an appeal remain unqualified. The full §5a qualification matrix and independent audit are outstanding.

The protected-change register records the exact `whole:apps/` digest against the runner base with independent review pending.

## STOP notes

The public history projection can describe an existing administrative decision. The Sol listing scaffold records admission and delisting, rejects reopening a delisted record and offers no listing appeal disposition contract. ASSUME-Q07-BARK-LAUNCHED-ONLY supplies an origin criterion. It leaves appeal eligibility, permitted grounds, reviewer assignment, consequences and public visibility undecided. No listing operation or appeal was submitted. Resume that workflow after Charlie and counsel supply the missing policy and scope contract. Q12 grants no leaderboard or reward behavior. Q14 grants no tracking or distribution behavior.
