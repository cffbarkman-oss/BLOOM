# Backlog (Bark backend)

Ranked for the Bark queue (`bqueue`) as of **8 Dec 2026, 20:05 Europe/Stockholm**. Source: the research-06 grooming proposal (`/home/bark/code/bark-queue/reports/2026-12-08/research-06-backlog-grooming-proposal.md`, 8 Dec 2026), updated with the owner decisions of **8 Dec 2026 19:10**. Those rows are in the live pack `/home/bark/bark-context/DECISIONS.md` and in BLOOM draft PR #63; they are not yet in the git copy of `DECISIONS.md` (read 8 Dec 2026).

Backend first; the UI comes after most backend work (owner, 7 Dec 16:44). Trunks: `main` in BLOOM (new `main` cut 7 Dec, decision 17:26 #2) and `frontier/round3b-2026-12` in bark-recon. Work spans both repositories until the import lands (owner, 8 Dec 11:27: no duplicate work in BLOOM; BLOOM gets import planning and docs under `docs/bark/` only).

**This file ranks direction only.** Executable items, claims, areas and statuses live in [QUEUE.md](QUEUE.md) and in `~/code/bark-queue/queue.tsv`.

Priority key: P0 = next, P1 = soon, P2 = later, Hold = do not start.

## Start now (backend, in the queue)

| Rank | Direction | Priority | What it is | Gates and owner decisions |
| --- | --- | --- | --- | --- |
| 1 | Recon review-fix merges (bark-recon #18, #20, #21) | P0 | Charlie merges the three open review-fix batches: venue-quotes (#18), programs-wallet (#20), execution (#21). | Dispositions decided 8 Dec 19:10. N1: #18 — waive the two gate-forced doc lines outside its areas, merge. N2: #20 — waive the two test folders outside its areas and allow its one five-line `docs/review/attack-surface.md` regeneration (one-off exception to Q2 of 7 Dec 23:15, recorded as such). N3: #21 — merge now. N4 / I4: PRs that add protected-change rows use **Rebase and merge** until R1 makes the history gates merge-aware. |
| 2 | Gate redesign in bark-recon, before the import | P0 | One gate family per PR. G2–G6: one protected-changes file per protected scope; review registers pinned by symbol (no line numbers, no totals); large inventories built in CI with a short committed acknowledgement list; no test totals in prose; runner-era registers (handoff index, frontier status) frozen byte for byte after ci-01 merges. Plus: merge-aware history lookups (R1, I3); commit scope per declared areas (I7, D5); frontier-gates accepting answered owner-question rows that cite a dated owner decision (G7); merged-PR provenance for new "fixed" rows, existing rows frozen (G8). | G10: gate changes are made in bark-recon before the import, one gate family per PR; gates 11 and 39 are CRITICAL. G9: research-map gates keep running through the import. G1: a reviewed money-path change is recorded as a disposition naming the merged PR, with Charlie's merge as sign-off, labelled "same-model review plus owner sign-off, not an outside audit". G7 also records that the recon review gates numbered G1–G11 stay open (gate numbers, not these decision picks). |
| 3 | #11/#12 fold and recon PR hygiene | P0 | Archive refs first, then close bark-recon #1–#10 unmerged, close #13, merge #14 before the freeze, fold #11 and #12. | I8 (8 Dec 19:10). I9: bark-recon becomes read-only only after the import is merged, the recon checks are green on BLOOM, one protected-path PR has merged green in BLOOM, and every recon PR is closed or moved; never delete it. I10: T3 proposes the trunk SHA to import, Charlie confirms it. |
| 4 | execution-003 follow-up | P1 | The keeper must never fire one token's order on another token's price. | N5: queued now, released after #21 merges, CRITICAL on Fable, one at a time. N3: the finding is **never recorded as closed** until this follow-up merges. |
| 5 | Protected-path items, one at a time (prot-*) | P1 | Protected-path changes in bark-recon, each with its protected-change row. | Q4 order (7 Dec 23:15) is kept; N8: T3 releases the next protected item automatically when the previous one merges, and Charlie's merge of each PR stays the sign-off. N6: prot-03 and prot-04 are released with a hard criterion — a 0% configuration stays valid on every path, and no amount, rate or split changes. N7: slippage capped at 10,000 bps everywhere (`parsePolicy` included), inside prot-01. N4 / I4 merge method applies. |
| 6 | bark-recon → BLOOM import | P1 | Root-level merge that keeps history; the import PR merges with "Create a merge commit" only. | I1–I3: history-gate lookups become merge-aware (R1, CRITICAL) instead of a bypass or a regenerated baseline. I5: keep BLOOM's three required checks, add the eight recon checks as required once they are green on `main`. I6: take the recon root `README.md`, `package.json` and MIT `LICENSE` unchanged; ask the existing legal team now whether MIT at the root is fine next to BLOOM's retained research excerpts; do the `.gitattributes` guard first. I7: after the import, commit scope is checked per declared areas. I9, I10 as in rank 3. |
| 7 | Zero-fee configuration spec | P1 | Spec that applies the 8 Dec fee picks to the read-only inventory in `docs/bark/backend/ZERO-FEE-CONFIG-INVENTORY.md`. Docs only. | F1 (B): 0% is the default in every profile now; 0.68% stays only as a named "under review" profile (differs from the fees-01 report default). F2: zero every Bark-controlled component (service, restricted support, referral); creator fee defaults to 0; venue, LP and network fees are disclosed, not zeroed. F3: `checkFee` treats 0 as a valid fee, not "no attribution" (Z37). F4 (B): Z12 stays a medium finding, reworded to say there is no fee-based sniper protection — missing protection must never read as safety. F5: an unreported venue fee shows as "unknown", never as 0 bps. F6: zero-fee profile migration surplus is protocol 0% / creator 100%. F7: retire legacy `launch.splitFee` (AUD-050) during the import; the decision's wording is "the F3 waterfall becomes the single fee path". F8: referral, cashback and restricted-support code is kept; no programme runs, no treasury backfill. F9: no decaying anti-sniper fee in v1. F10: claim charges are 0 in the zero-fee profile, the cap mechanism stays. F11: the programs-008 fee-asset policy is unchanged. **F-all: implementing F1–F10 changes fee code and still needs Charlie's sign-off on the PR (his merge); until then no item changes any fee amount, rate or split.** |
| 8 | Queue runner work | P1 | Runner changes: `bqueue retry <id>`, persisted review rounds, routing and cost status, agent guardrails, docs. | Q1: the runner goes into a private `bark-queue` GitHub repo; runner changes go through a draft PR and fresh review (urgent fixes committed first, reviewed right after). Q2: queue all runner items queue-02 to queue-09, with queue-02, queue-06 and queue-08 first. Q3: add `bqueue retry <id>` for transient failures; no automatic retries. |
| 9 | STATE-REFRESH | P2 | After owner merges, refresh git `STATE.md`, `BACKLOG.md` and `VISION.md`; keep trunk, PR and routing wording in step with the newest dated decision. | Docs only. Bundle into one context-pack PR; no PR spam. |

## Held — owner decisions or import gates

| Direction | Why held |
| --- | --- |
| Devnet end-to-end rehearsal (script and run) | Runs in BLOOM after the import (R6). Settings fixed 8 Dec 19:10 (R1–R5): ≤1.5 SOL per run, ≤0.5 SOL per transaction, 2.0 SOL floor, plan file approved by digest; 0% Bark fees as configuration only; Meteora DBC → DAMM v2 devnet deployments invoked as deployed (no code copied) after legal confirms invocation, Raydium LaunchLab as fallback; devnet-scaled graduation target ≤0.5 SOL labelled "devnet-scaled: not Config A"; zero-amount claim drill. R6–R11: under the I7 commit rule, CRITICAL (Fable implements; fresh Fable + Opus reviewers; separate test-only money checks; Charlie signs off before the first `--send`); evidence reviewed by Charlie plus one fresh Fable session; raw evidence outside the repo, redacted summary via docs PR; the wallet address is pinned as a constant in reviewed source; register updates are not a prerequisite. The spec `docs/bark/backend/DEVNET-E2E-REHEARSAL.md` exists; nothing was run. |
| recovery-01 (Task 004 / BLOOM #34) | Approved (7 Dec 23:15 Q7: Fable, after rf-execution) but built in BLOOM after the import (Q6). Money path; isolated fixtures only. |
| mainnet-01 read gating | Public read-only mainnet data behind the explicit `BARK_MAINNET_READ` opt-in (Q8); waits for the #11/#12 fold and protected-region approval. Mainnet, custody and real funds stay out of scope until the outside audit and Charlie approve (7 Dec 16:44 #2). |
| gates-01 decisions register | Register wording approved (D1–D5, 8 Dec 19:10; BLOOM #59). `fenceRelease` stays false; answered assumptions are retired only by the implementing item; Q03 (fees) and Q17 stay unanswered with notes; `date` is renamed `answeredOn` in gates-01. D6 (B): five of the 6 Dec #19–#25 topic matches are confirmed; the private-alpha and incidents questions stay unanswered until their full text is in `DECISIONS.md`. D7–D8: partial answers are recorded with their open parts kept as open items; an unset profile variable refuses (no fallback to "test"). |
| gates-02 root test wiring | After #11 is folded (Q12); whether it becomes a required check is decided later. |
| prot-* beyond the released ones | Protected-path changes; T3 releases them one at a time in the listed order (Q4, N8). |
| Chart UI (CH46-A11Y, CH03-PCT, CH01-BARS, CH02-SYNTHETIC, CH04-COMPARE, CH05-STUDIES, CH11-PRIVACY, CH12-DRAWINGS, CH15/16/18/19) | UI queue paused (7 Dec 17:26 #4); resume only on Charlie's word. CH03-DST draft #50 is still open and bases on the old integration branch (read 8 Dec 2026); re-target `main` or archive and close before any merge. |
| T008 / BLOOM #39, AUT-1 / BLOOM #40 | T008 archive-then-close was authorised (17:26 #5); AUT-1 is paused (r16). Neither is pipeline work. #39 is not in BLOOM's open issues (read 8 Dec 2026); its closed state was not checked separately. |
| A-11a | Package lives on the HP, not in this repo; do not invent a BLOOM substitute. |
| Revenue model, marketing coin (H10), Vercel / Supabase (H26) | Open owner items; no work until Charlie assigns it. |

## Backend work implied by VISION (directions only)

Scope for each direction is set by PROMPTS or the owner; nothing in this table starts work. Queue items, if any, live in [QUEUE.md](QUEUE.md).

| Direction | Priority | What it is | Gate |
| --- | --- | --- | --- |
| Zero-fee configuration implementation | Hold | Make every launch and trade fee path accept a 0% configuration, following the spec. | Charlie's money-path sign-off first (F-all); no fee code change before it. |
| Launchpad readiness gaps | P2 | Read-only gap inventory: first-party informational alerts (6 Dec #14 / Q14), one free moderation appeal (6 Dec #12 / Q07), private-alpha measures (6 Dec #21), conduct-list enforcement (6 Dec #18 / Q04). | Spec first, no code. |
| Base and BNB qualification | P2 | Qualification plan for Base and BNB as Bark's own work (Solana first, then Base and BNB in parallel; 7 Dec 17:22 H09, 17:26 #1). | After the launchpad backend; public documentation only. |
| Consent-screen and order-contract specs | P2 | All-in cost disclosure before consent, and the typed Bark order contract mapped to venue adapters. | Specs first; custody questions go to Charlie. |
| Product wiring (VISION modules A/B/E/G) | Hold | Launchpad, marketplace, social and support-trail backend in BLOOM on the imported packages. | After the import lands; scope via PROMPTS, not invented here. |

## Owner hygiene (actions for Charlie / T3, not agent merges)

| ID | Action |
| --- | --- |
| bark-recon #18, #20, #21 | Dispositions are decided (N1–N3, 8 Dec 19:10); Charlie's merge is the sign-off. |
| BLOOM #50 | CH03-DST draft still bases on `workstreams/ps04-integration-2026-10-26` (read 8 Dec 2026); re-target `main` or archive and close before any chart resume. |
| BLOOM #63 | Draft PR that records the 8 Dec owner decisions in `DECISIONS.md` (base `main`, draft, read 8 Dec 2026). Until it merges, this backlog and `STATE.md` cite those decisions from the live pack. |
| Unmerged queue PRs | The brake is 25 unmerged queue-opened PRs (raised from 10 on 8 Dec 10:02). Runner status read 8 Dec 2026: 10 of 25. Owner merges are the relief. |
| Rules wording | `AGENTS.md` and `CLAUDE.md` in BLOOM still describe the 7 Dec 20:24 routing (xhigh; Opus xhigh) — read in this worktree 8 Dec 2026. The newest routing decisions are 8 Dec 10:30 (Fable 5.2 high or Opus 5.5 high, chosen per item), 8 Dec 11:51 (Fable items fall back to Opus 5.5 high when Fable is exhausted) and 8 Dec 19:10 (OpenCode items touching money, wallet, on-chain or login/auth get the Gemini Argon review **plus** an extra Opus 5.5 high review). Sync the rules files in a rules PR; they are outside this item's areas. |
| Queue ops (T3, not a PR) | research-06 F5–F7: encode the prot-03/prot-04 and prot-01 dependencies and the rf-execution / rf-messaging-gates overlap, strip stale hold text from released prot titles, and flip the held repo columns for recovery-01 and devnet-02 at release time. N6 (8 Dec) changed the prot-03/prot-04 gate; the exact depends columns are T3's call. |

## Already landed (do not re-open)

- BLOOM: docs pilots #43, #44; CP-C02; CP-C03 display clock #45; CH03 log-scale guard #46 (4 Dec).
- BLOOM: context pack #47; DOCS-RESTORE #48; CH03-SUBSECOND #49 (4 Dec).
- BLOOM: ChatGPT-history decisions #51; short rules / V2 cutover retired #52; netcup self-hosted runner #53 (7 Dec).
- BLOOM: queue decisions #54 (effort routing), #55 (slot pools and tiers), #56 (owner questions Q2–Q13) (7–8 Dec).
- BLOOM: import plan #57; gate inventory #58; question/answer map #59; zero-fee inventory #60; open-findings register #61; devnet rehearsal spec #62 (merged 8 Dec, 10:28–15:12 CET).
- bark-recon: CI runner #15, #16, #17; rf-ledger-curve #19; project-01 #22; harness-01 #23; cli-03 #24; honesty-01 #25; rf-lexical-filter #26; quote-01 #27; pnl-01 #28; venues-01 #29; intel-01 #30; runner-01 #31; cli-01 #33; venues-02 #34; server-01 #35; embed-01 #36; webhooks-01 #37; routes-01 #38; rf-messaging-gates #39 (7–8 Dec).
- Hygiene done 7 Dec: BLOOM #5–#9, #12, #23, #26, #28 and #29 archived then closed; #10 closed after the new `main` landed.

All PR states above were read with `gh` on 8 Dec 2026 between 20:00 and 20:05 Europe/Stockholm.
