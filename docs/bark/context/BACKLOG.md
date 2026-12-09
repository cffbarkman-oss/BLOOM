# Backlog (Bark: bark-recon and BLOOM)

Ranked as of **9 Dec 2026, 00:30 Europe/Stockholm** (owner picks O1-O7 applied 00:20) by T3. Replaces the 4 Dec chart-UI list. Basis: 7 Dec 17:26 #4 (UI comes later, after most backend work), 8 Dec 11:27 (no duplicate work: code in bark-recon, BLOOM docs only until the import), the 8 Dec and 8 Dec evening picks, and the 8 Dec research reports in `~/code/bark-queue/reports/2026-12-08/`. The executable list is the Bark queue (`bqueue status`, `QUEUE.md`); this file says what matters and in which order.

Priority key: P0 = now, P1 = next, P2 = later this campaign, Held = waits on a named gate.

## P0: trunk health and the import path

| ID | Repo | What | Gate / note |
| --- | --- | --- | --- |
| fold-11b, fold-12b | bark-recon | Merge the trunk into #11 and #12 (picks A4/A5), then Charlie merges each with "Create a merge commit". | fold-12b after fold-11b, gate-11b and #46. |
| prog-01-seal-deposit-cancel | bark-recon | Creator-signed cancel while unfunded (pick O3). | CRITICAL; after fold-12b; before any devnet use. |
| exec-01 | bark-recon | execution-003 follow-up (N3/N5); records the `whole:packages/execution/` digest (A1). | CRITICAL. |
| gate-11b, gate-39b, gate-40, gate-rows-append-only | bark-recon | Gate redesign (G2-G10, A3, A6, A7, F6 of the #46 review). | One gate family per PR (G10). |
| prot-01 ... prot-11 | bark-recon | Protected-path follow-ups, one at a time (Q4, N8). | prot-03/04 keep 0% valid on every path (N6). |
| import-02b, import-04 | bark-recon / BLOOM | Combined gate compatibility, then a full import rehearsal. | Then T3 proposes the trunk SHA (I10). |

## P1: launchpad readiness specs (BLOOM docs, Opus)

| ID | What | Owner basis |
| --- | --- | --- |
| spec-alerts-first-party | First-party informational alerts on the notify engine. | 6 Dec #14, B1 |
| spec-support-trail-wiring | One support trail (module G), incl. the B2 close flow. | VISION G, 6 Dec #9, B2 |
| spec-appeals-operations | Reviewer roster, correction route, abuse holds. | 6 Dec #12, B11 |
| spec-conduct-enforcement | Conduct list to grounds, evidence and effects. | 6 Dec #18, B11 |
| spec-risk-flag-state-mapping | Observed / unknown / unavailable per safety flag. | N9, F4 B, F5 |
| spec-jupiter-zero-fee-paths | Zero-Bark-fee routing and disclosure. | B3, B4, F1-F5 |
| spec-all-in-cost-disclosure | All-in cost on the consent screen. | F1-F5 |
| spec-66-apply-b1-b2 | Order contract (#66) updated to B1/B2. | B1, B2 |
| spec-private-alpha-incident-texts | Draft Q11/Q16 texts for Charlie. | B10, 6 Dec #21/#25 |
| spec-multichain-chain-identity | Chain identity for Base and BNB. | B5-B8 |

## P1: research (reports, no PR)

res-base-venue-dossiers, res-bnb-venue-dossiers (B6), res-evm-testnet-survey, res-evm-free-data-qualification (B7), res-licence-evidence-gaps and legal-01-mit-root-brief (I6, B9), research-lp-locker-coverage, res-safety-live-shape-verification, research-13-base-ref-trunk-alignment.

## P2: CI and docs hygiene (bark-recon)

docs-protected-merge-rule (O1), gate-licence-combined-scope (O7, before the import), docs-04-manual-script-register, docs-05-runner-execution-policy, gates-04-mutation-suite-cadence, gates-03-review-policy-wording and f2-02-evidence-resolution (both after fold-12b), the OpenCode test and docs items already queued.

## Held

| Item | Waits on |
| --- | --- |
| recovery-01 (Task 004 / #34), devnet-02 (rehearsal R1-R11) | The import (Q6); devnet rehearsal also on the legal Meteora answer (B9). |
| w-007 parameters vs constants; w-008 fee-cap fix | Venue-exact qualification (O4) and the fee-asset policy plus zero-fee work (O5). |
| Fee code changes (F1-F10 implementation) | Charlie's sign-off on each PR. |
| Mainnet anything, custody, real funds | Outside audit (7 Dec 16:44 #2). |

## Paused: chart UI (UI comes later, 7 Dec 17:26 #4)

CH46-A11Y, CH03-PCT, CH01-BARS, CH02-SYNTHETIC, CH04-COMPARE, CH05-STUDIES, CH11-PRIVACY, CH12-DRAWINGS (descriptions in git history of this file, 4 Dec). CH03-SUBSECOND landed; CH03-DST is BLOOM #50 (on hold). DOCS-RESTORE and STATE-REFRESH are folded into the context-pack refresh items.

## Added 9 Dec 2026 12:40 (queue batch 12, 45 items; owner picks A1–C7)

Executable list: `bqueue status`. Fable-class items run on Opus 5.5 high (second reviewer Fable); OpenCode-tier items on Haiku 5.5.

- **P0, open PRs:** fold-14-r3b-waivers (#14, A3), ci-urls-host-parse, gate-licence-r2 (#56, A4).
- **P1, Base/BNB and Four.meme (B5–B8, P6–P9, C1):** rev-fourmeme-authority-probe (+ Fable second), spec-evm-venue-authority-watch, res-fourmeme-impl-bytecode, res-evm-free-log-sources, res-evm-address-pin, res-base-licence-register, res-bnb-licence-register, spec-evm-fee-disclosure, spec-evm-finality-outcome, res-openfour-terms, res-evm-data-costs, res-base-watchlist-recheck, res-evm-source-coverage-sample, res-bsc-testnet-read-path.
- **P1, revenue and product (C2–C7):** res-launch-venue-fee-config, spec-alpha-wtp-metrics, legal-02-question-pack, spec-entitlements-free-floor, res-grants-programmes.
- **P1, licences (O7, B9):** licence-evidence-record, legal-01b-q8-q9-evidence, licence-retained-register-rows, bags-venues-idl-notice-ccby, spec-bnb-licence-gate-rules.
- **P1, review follow-ups after the folds:** pumpswap-01, oracle-01, oracle-02 (after fold-11b); exec-aud006, ledger-trade-witness-required, reconcile-alert-outcome, test-solana-01, web-01, localnet-02, localnet-03, localnet-12-rerun (after fold-12b); prot-12 (after prog-01).
- **P2, CI and docs:** secrets-03-url-error-redaction, test-runner-01-evidence-faults, research-14-hosted-ci-durations, docs-06-base-ref-recipes, docs-05c-readme-example-boundary.
