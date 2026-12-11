# State snapshot

Taken **8 Dec 2026, 20:05 Europe/Stockholm**. Refresh after owner merges. GitHub reads below were made with `gh` on 8 Dec 2026 between 20:00 and 20:05 Europe/Stockholm; every PR and issue state in this file is as of that read.

## Current trunks

- **BLOOM trunk: `main`** at `d94fce84` — *Merge pull request #62 from cffbarkman-oss/queue/devnet-01-e2e-rehearsal-spec-2026-12-08* (GitHub mergedAt 8 Dec 2026 15:12:18 Europe/Stockholm). Owner decision 7 Dec 2026 17:26 #2: the new `main` was cut from `workstreams/ps04-integration-2026-10-26`; the old `main` is archived as `archive/bloom-old-main` (`a1eb2d0d`). Open new work against `main`.
- **bark-recon trunk: `frontier/round3b-2026-12`** at `765cf3f4` — *Merge pull request #39 from cffbarkman-oss/fix/review-messaging-gates-2026-12-07* (read from `origin` 8 Dec 2026). Owner decision 8 Dec 2026 19:10 I10: T3 proposes the trunk SHA to import and Charlie confirms it; this SHA is a read, not an import decision.
- The context pack lives at `docs/bark/context/` on `main`. The netcup live copy `/home/bark/bark-context/` carries the newest dated decisions pending merge.
- The 8 Dec 2026 19:10 owner decisions are in the live `DECISIONS.md` and in BLOOM draft PR #63 (base `main`, draft); they are not yet in the git copy of `DECISIONS.md` (read 8 Dec 2026). This file and `BACKLOG.md` cite them from the live pack.
- Until the bark-recon → BLOOM import lands, BLOOM gets import planning and docs under `docs/bark/` only (owner, 8 Dec 2026 11:27).
- Current runtime-assembly admission: `RUNTIME-ASSEMBLY-CH03-SUBSECOND.json` (previous: `RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json` @ `1b51f718`), checked in this worktree 8 Dec 2026: it is the default manifest in `phase-a/launchpad/overnight/workspace-index/source-check.mjs`, the one `index.test.mjs` asserts, and no other manifest names it as `previousManifest`. `DECISIONS.md` still names `RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json` as the current admitted manifest (read 8 Dec 2026); `DECISIONS.md` belongs to PR #63 and was not changed here.
- `chart-study/server.mjs` sha256 remains `065479f959d1586057abaadf40b35c2eb140d9b948f1a8b7ac6074a7be699627` (recomputed 8 Dec 2026).

## Recently merged

BLOOM (GitHub mergedAt, converted to Europe/Stockholm):

| PR | Title | Merged |
| --- | --- | --- |
| #62 | queue: devnet-01-e2e-rehearsal-spec | 8 Dec 15:12:18 |
| #61 | queue: import-03-open-findings-register | 8 Dec 15:12:05 |
| #60 | queue: fees-01-zero-fee-inventory | 8 Dec 11:24:32 |
| #59 | queue: decisions-01-question-answer-map | 8 Dec 11:24:45 |
| #58 | queue: import-02-gate-inventory | 8 Dec 10:28:01 |
| #57 | queue: import-01-recon-import-plan | 8 Dec 10:28:20 |
| #56 | docs: owner decisions 7 Dec 2026 23:15 — queue owner questions Q2–Q13 | 7 Dec 23:24:09 |
| #55 | docs: 22:29 queue decision (slot pools, Go model tiers, research items) | 7 Dec 22:47:55 |
| #54 | docs: 7 Dec 19:31 effort routing and how Charlie records decisions | 7 Dec 22:20:03 |
| #53 | ci: run checks on netcup self-hosted runner | 7 Dec 18:49:49 |
| #52 | docs: adopt the short Bark rules, retire the V2 cutover | 7 Dec 19:14:28 |
| #51 | docs: ChatGPT history decisions, 5–7 Dec owner decisions, CLAUDE.md/AGENTS.md wired to the pack | 7 Dec 19:14:10 |
| #49 | CH03-SUBSECOND: no invented subsecond history | 4 Dec 15:01:15 |
| #48 | DOCS-RESTORE | 4 Dec 14:59:37 |
| #47 | docs: Bark context pack, decisions log, backlog and ingest | 4 Dec 14:56:16 |
| #46 | CH03: log-scale guard — non-positive data must not enter log scale | 4 Dec 14:07:22 |
| #45 | CP-C03: UTC / browser-local display clock | 4 Dec 14:09:48 |
| #44 | Test: pin Deferred-to-backlog requires backlog_reference (bark_review) | 4 Dec 11:46:47 |
| #43 | Add netcup T3 operating note | 4 Dec 11:40:02 |

bark-recon, merged 7–8 Dec (read 8 Dec 2026): #15, #16, #17, #19, #22, #23, #24, #25, #26, #27, #28, #29, #30, #31, #33, #34, #35, #36, #37, #38, #39. The three review-fix batches still open are #18, #20 and #21; their dispositions are decided (8 Dec 19:10 N1–N3) and Charlie's merge is the sign-off.

Hygiene done 7 Dec (read 8 Dec 2026): BLOOM #5–#9, #12, #23, #26, #28 and #29 were closed unmerged at 17:30:35–17:31:00 CET after archive; #10 was closed unmerged at 19:14:30 CET after the new `main` landed. See [ARCHIVE-SHAS.md](ARCHIVE-SHAS.md).

## Open pull requests

Numbers and titles only, as returned by `gh pr list` on 8 Dec 2026.

BLOOM (`cffbarkman-oss/BLOOM`):

| PR | Title |
| --- | --- |
| #63 | docs(bark): record 8 Dec 2026 owner decisions |
| #50 | CH03-DST: DST display vs event-order tests (no app.js change) |

bark-recon (`cffbarkman-oss/bark-recon`):

| PR | Title |
| --- | --- |
| #41 | queue: rpc-01b-rpc-allowlist-strict - SolanaRpc read-method allow-list and strict replies (decoders-014/017; split from rpc-01) |
| #40 | queue: test-exec-03-runner-evidence-faults - Runner: evidence sanitization table, fetch gaps, loop failure, stop-with-failed-write |
| #32 | ci(ci-01-handoff-index-gate): regenerate stale handoff index |
| #21 | queue: rf-execution - Review-fix batch execution (re-queued after 5h limit) |
| #20 | queue: rf-programs-wallet - Review-fix batch programs-wallet (re-queued after 5h limit) |
| #18 | queue: rf-venue-quotes - Review-fix batch venue-quotes (re-queued after 5h limit) |
| #14 | Claude review of round3b (74c3c9a5): findings by slice (review only, draft) |
| #13 | docs: CLAUDE.md/AGENTS.md pointer to the Bark context pack |
| #12 | Bark round 4 lane B: Astra A41-A72 (devnet/localnet; public read-only mainnet data) [DRAFT, base round3b] |
| #11 | Bark round 4 lane A: Sol S132-S161 (devnet/localnet; public read-only mainnet data) [DRAFT, base round3b] |
| #10 | Bark round 3: Sol wave 4 (S83-S131) + Astra round 3 (devnet/localnet only) [DRAFT, stacked on #8] |
| #9 | Bark round 3: Sol wave 4 (S83-S131) + Astra round 3 (devnet/localnet only) [DRAFT, stacked on #8] |
| #8 | Astra 6.2 frontier r2: round-1 A01-A21 rebased onto final wave 3 + A02b-A23 (devnet/localnet only) [DRAFT, base build/wave3-2026-12] |
| #7 | Astra 6.2 frontier batch A01-A21 (devnet only) [DRAFT, base build/wave3-2026-12] |
| #6 | wave 3 integration: wave 2 + prompts 39-79 (Codex Sol) [DRAFT] |
| #5 | wave 2 integration: wave 1 + harden + audit + prompts 14-38 (Codex Sol) [DRAFT] |
| #4 | test hardening of recon-loop prompts 00-13 (Codex Sol) |
| #3 | bark frontier design docs (Codex Sol research, docs only) |
| #2 | bark-recon security and bug audit (Codex Sol, multi-pass) |
| #1 | bark-recon build loop: prompts 00-13 (Codex Sol) |

Owner decision 8 Dec 2026 19:10 I8 covers several of these: archive refs first, then close #1–#10 unmerged, close #13, merge #14 before the freeze, fold #11/#12. None of that had happened at the time of this read.

## Open issues

Read 8 Dec 2026.

| Repo | Issue | Title | Pipeline? |
| --- | --- | --- | --- |
| BLOOM | #40 | AUT-1 — Verified packet delivery and acknowledgment | **No** (paused, r16) |
| BLOOM | #34 | 004 — Add isolated buy/sell recovery contract fixtures | **No** (money; recovery-01 is built in BLOOM after the import, Q6/Q7) |
| BLOOM | #14 | [BARK-MIGRATION] Workflow V2 construction and readiness gates | Background only |
| bark-recon | none | `gh issue list` returned no open issues | — |

BLOOM issue #39 (T008, workflow test discovery) is not in the open-issue list; its closed state was not checked separately.

## Pipeline (updated 8 Dec 2026)

- Runner: `bqueue` in `/home/bark/code/bark-queue/` (claims in `QUEUE.md`, items in `queue.tsv`). Runner status read 8 Dec 2026: slots Claude 3 and OpenCode 4, fix rounds max 2, no pool pause, brake at 10 of 25 unmerged queue-opened PRs.
- Pacing: owner decision 7 Dec 2026 22:29 (no manual 75% stop; Claude items pause at Claude's limit and resume at reset; the `STOP` file is a manual off switch). Unmerged-PR brake raised from 10 to 25 on 8 Dec 2026 10:02.
- Model routing, newest first: 8 Dec 2026 19:10 — every OpenCode item touching money, wallet, on-chain or login/auth code gets the Gemini Argon review **plus** an extra Opus 5.5 high review; Claude lanes are prioritised and each pool is kept busy while work exists. 8 Dec 2026 11:51 — when Fable 5.2 usage is exhausted, Fable items run on Opus 5.5 high until the Fable limit resets. 8 Dec 2026 10:30 (supersedes 00:13) — Claude work uses Fable 5.2 high (money, on-chain, hardest engineering) or Opus 5.5 high (specs, detail-heavy, rest), chosen per item; Claude items are reviewed by the same Claude model at high; OpenCode items are reviewed by Gemini Argon, escalated to Opus high if they touch money, wallet, on-chain or auth. OpenCode tiers are unchanged (Kimi K3.1 Pro hard, Qwen4 Max standard, MiniMax M4 simple).
- `~/code/bark-queue/models.json`, read 8 Dec 2026: `fable` and `opus` run at effort `high`; OpenCode tiers `hard` = `kimi-k3.1-pro`, `standard` = `qwen4-max`, `simple` = `minimax-m4`, `research` = `qwen4-max`, review = `gemini-4-argon`.
- Owner decision 8 Dec 2026 19:10 Q1: the queue runner goes into a private `bark-queue` GitHub repo, and runner changes go through a draft PR and fresh review.
- BLOOM `AGENTS.md` and `CLAUDE.md` still carry the 7 Dec 20:24 routing wording (xhigh; Opus xhigh) — read in this worktree 8 Dec 2026. Syncing them is a rules PR outside this item's areas.
- The older T3 workflow `bark-pipeline` (`/home/bark/.t3/workflows/bark-pipeline.js`, project `/home/bark/code/BLOOM`) is recorded in the 7 Dec snapshot; whether it still runs was not checked in this refresh (unverified, 8 Dec 2026).

## Worktrees on netcup (do not delete others' trees)

Shared checkout: `/home/bark/code/BLOOM`. Feature trees exist for clock, log-scale, deferred-test, netcup-note, workflow-v3, rules, and others. New work uses a **new** worktree from current `main`.

## Earlier snapshots (superseded by the sections above)

- **7 Dec 2026 19:30:** living base `main` at `1066df40` (merge of #52, 19:14:28 CET); new `main` cut from the integration branch, old `main` archived as `archive/bloom-old-main`; #50 open as a draft; hygiene PRs closed.
- **7 Dec 2026 17:25:** integration head at that time `64bcd905` (#47, #48, #49 merged by Charlie). ChatGPT export ingested; BLOOM draft PR #51 and bark-recon draft PR #13 added the pointer files; user-level `~/.claude/CLAUDE.md` imports README, DECISIONS and VISION from `/home/bark/bark-context/`. Charlie's 17:22 conflict answers were recorded on #51 (commit `c903bba3`).
- **4 Dec 2026 14:15:** first snapshot; chart-UI backlog ranking, since replaced by `BACKLOG.md` on 8 Dec 2026.
