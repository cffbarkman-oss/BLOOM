# Decisions log

Binding for every pipeline seat. Newer owner messages supersede older rows when they conflict. Times are Europe/Stockholm.

How Charlie records new decisions: Charlie tells T3 (his Grok Bot orchestrator) in chat; T3 adds a dated entry here via draft PR and syncs the netcup live copy the same day; one-off task details may go in a T3 Code prompt, but anything that should outlive the session goes here.

## Standing engineering rules

| Date | Decision | Reason / source |
| --- | --- | --- |
| Standing | The living base is `workstreams/ps04-integration-2026-10-26`, never stale `origin/main`. | Integration is the admitted history. `main` is not the merge target for this work. **Superseded 7 Dec 2026 17:26 (see the owner decision below).** |
| Standing | Agents never merge pull requests, never approve an owner-merge ask, and never push to `main` or to the integration branch. | Only Charlie merges. Pipeline stops at the owner-merge ask and leaves it waiting, or answers only with non-approval (for example `hold`). |
| Standing | Implementer opens a **draft** PR with a short summary. Charlie's merge is the approval. | Established implementer-PR flow, reconfirmed 4 Dec 2026 as Charlie merged #43, #44, #45 and #46 himself. |
| Standing | Do not close stale PRs unless Charlie already did. | Owner hygiene. Charlie closed #11 and #22 on 4 Dec 2026. Leave #5–#10, #12, #23, #26, #28, #29 unless he acts. **Superseded 7 Dec 2026 17:26 (see the owner decision below).** |
| Standing | Do not invent GitHub Issues. | Existing issues are the record. |
| Standing | Do not use CONTROL App credentials. Netcup T3 is the CONTROL seat. | Separate from the historical CONTROL App. **Superseded 7 Dec 2026 17:26 (see the owner decision below).** |
| Standing | Do not touch bark-recon, or Codex jobs on this server, from the BLOOM pipeline. | Different repo / different jobs. |
| Standing | No custody, live trading, signing, seed or private-key access, and no silent mock-as-live data. AstraSol and FootballOS stay out of this repo. | Product and safety boundary. **Superseded 7 Dec 2026 17:26 (see the owner decision below).** |
| 2026-12-04 13:12 | Charlie approved a chained RUNTIME-ASSEMBLY for #45 (new `app.js` / `index.html` bytes; `server.mjs` left at integration-tip bytes). | One-time amendment that unblocked the clock PR. |
| 2026-12-04 13:32 | **Standing chart-manifest rule:** chart-study PRs may add their own new chained RUNTIME-ASSEMBLY manifest re-pinning changed chart files; Charlie's merge of that PR is the approval. Record the rule in the new manifest `ownerDecision` / `reason` and in the PR body. Do not edit historical manifests or `REUSE-RECORD.json`. Leave `server.mjs` unchanged unless a later owner decision says otherwise. Prefer a testable module inlined into already-served `app.js` rather than a new static route. | Owner standing rule, 4 Dec 2026 13:32 Europe/Stockholm. First used on #46 (`RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json`). |
| 2026-12-04 14:09 | Broad permission (pt70u) to set up the T3 workflow so every worker that needs it has context and decisions, ready for high-quality, high-volume, high-speed engineering. A full ChatGPT export will arrive later and should be ingested through `imports/`. | Owner message t70u. This does **not** lift money-path, frontier, T008, or AUT-1 holds, and does not authorise agents to merge. |
| 2026-12-04 14:09–14:10 | Charlie marked #45 ready and merged it into integration (merge commit `438d4b6d`). #46 had already been merged into the clock branch (`feed0a56` at 14:07:22), so the clock and the log-scale guard are both on integration. | pt71u; `gh pr merge 45`. |
| 2026-12-04 | **Stacked PRs must re-target `workstreams/ps04-integration-2026-10-26` once their base merges.** Avoid stacking where possible. Prefer independent branches from current integration, each in its own worktree. | Volume rule, recorded with the context pack. |
| 2026-12-07 17:22 | **Ultra usage routing** (replaces the 4 Dec "Pro pacing above 60%" session cap): pause a lane at ≥70% weekly usage with ≥2 days left; add a lane if under 40% at mid-week; Fable at most ~50% of the weekly pool. In-flight work may finish. Check `claude -p "/usage"` on netcup. | Owner, 7 Dec 2026 17:22 Europe/Stockholm. The routing rule is recorded here; runner scripts (`run.sh`, `usage.sh`) are not changed while the Claude review run is using the server. |
| Standing | One automatic fix round when CI is red (implementer waits for required checks and, if red, pushes one fix; if CONTROL still sees red CI, the pipeline runs one `implement-ci-fix` plus re-review). Review-driven fixes remain max two rounds, then stop. | Volume pipeline rule, 4 Dec 2026. |

## Owner decisions 5–6 Dec 2026

Source: Charlie's answers to the 26-question list, 6 Dec 2026 22:26, relayed word for word by T3 (Bark Research `decisions/OWNER-DECISIONS-2026-12-06.md`). Charlie's letters refer to his own A/B/C option sets. Closing note (verbatim): "These are product and research directions. Procurement, mainnet execution, custody and public release retain their existing approvals." Where 7 Dec changes an item, the 7 Dec section below wins.

| # | Topic | Decision (short) |
| --- | --- | --- |
| N8 (5 Dec 18:32) | Money oracles | Yes. Independently authored, test-only checks are allowed. They are not qualification artefacts in themselves. |
| N9 (5 Dec 18:32) | Unattributed simulation verdict | Yes. Conservative semantic correction ("unattributed" stays high severity, never safe). The warning is not weakened. |
| 1 | Q01 curve | R, with venue-exact atomic-unit qualification. Exact fractions in the model; balances and venue params in representable units. Disclose any integer-init difference before admitting a config. Test small trades, the final curve trade and graduation against 1bn max supply / 200m net pool tokens / 25k net quote target. |
| 2 | Q01/N4 controller | A, per funded launch. Protected rights fixed before the first deposit. Keep migration, claims and recovery, incl. the approved 11% timed / 89% controller-protected design. Verify upgrade keys and venue authorities. |
| 3 | Devnet SOL | B: start at 5, cap at 10 free devnet SOL, only after verifying the full address and the devnet cluster. No auto-replenishing. (7 Dec: Charlie reports the 5 SOL airdrop succeeded.) |
| 4 | N6 mainnet reads | B: public read-only data only. Keep signature/program ID, slot, finality and observation date. Minimise unrelated wallet history. A detected program change pauses that integration. |
| 5 | Q03 fees | B: publish rounding and preserve earned claims. Bark keeps a disclosed residual only within its approved allocation. Accrued creator/beneficiary claims are preserved, even when too small to pay out. 0.68% gross stays provisional until a fee sheet is approved. **UNDER REVIEW as of 7 Dec 17:22 (not removed):** see the zero-fee goal in the 7 Dec evening rows. |
| 6 | N2 program copies | B: programme-specific licence clearance. The Meteora DBC copy is held for legal (non-commercial licence). Raydium is cleared per program and version. Record licence and artefact hash before copying. |
| 7 | N1/AUD-006 unknown outcome | B: show "Outcome unknown. Don't retry." Prove it cannot still land AND did not already execute (expiry alone is not enough). Show remaining quantity and cost, and ask for fresh consent. |
| 8 | N5 | B: independent reproduction plus named human sign-off. |
| 9 | Q06 accountability | B: named human coverage before live operations. No agent may be the only on-call backup. A payments owner plus an independent approver are needed before payments go live. (7 Dec #2 names Charlie up to devnet.) |
| 10 | Q05 legal | B: use the existing legal team, now. |
| 11 | N3 CC-BY docs | A: factual reference with attribution and exact licence verification. |
| 12 | Q07 moderation appeals | B: listing moderation gets one free independent appeal plus material-error correction. Separately approved financial-claim and transaction-dispute rights stay. |
| 13 | A14 | A: Option 3 primary, Option 2 dormant. |
| 14 | Q14 scope | A: preserve research code. First-party informational alerts allowed ("your transaction finalized", "your claim is available"). Third-party wallet-following alerts, copy/sniper execution and perps are deferred. |
| 15 | Q08 | B: frontier stays in bark-recon frontier packages; MIT UI deps in `apps/`. |
| 16 | Q02 wallets | B: external-wallet pilot first. The approved public release keeps BOTH embedded and linked wallets. |
| 17 | N7 review policy | B: the December risk-based policy (two independent reviewers for critical work; qualified humans on fund-moving, authority and recovery boundaries). **The cross-family requirement was dropped on 7 Dec (see below).** |
| 18 | Q04 launch conduct | B: published conduct list (phishing/wallet-draining links; impersonation/fake official announcements; undisclosed paid promotion or fabricated performance claims; threats, doxxing, targeted harassment; spam, coordinated raids, appeals abuse), with corroborated enforcement. Speed, wallet size or buying early alone never counts as misconduct. |
| 19 | Data providers | B: evaluate Helius and QuickNode with AstraSol, outside the v1 critical path. |
| 20 | Chains | B: Solana first, then qualify Base and BNB in parallel. **7 Dec 17:22:** BTC and ETH go on the long-term roadmap. |
| 21 | Private alpha | B: adopt the proposed private-alpha measures. |
| 22 | Audience | B: creators plus active traders and beginners. Financial rankings come later. |
| 23 | UI | B: accessible, dark-first, responsive web, with original art on key surfaces. |
| 24 | Milestones | B: gated public milestones. |
| 25 | Incidents | B: eligibility and security gates, with imminent user harm first in incidents. |
| 26 | Roadmap | B: preserve the interfaces needed for the wider Home of DeFi roadmap. |

## Owner decisions 7 Dec 2026

Source: T3 relay of Charlie's messages, 7 Dec 2026 16:14 and 16:44 (Bark Research `decisions/OWNER-DECISIONS-2026-12-07.md`), approval t96u at 17:07, and Charlie's answers to the ChatGPT-history conflict questions at 17:22 (H17 fee goal updated in pt101u, newer than the widget answer).

| Time | Decision |
| --- | --- |
| 16:14 | The team uses **one Claude Ultra plan**. ChatGPT/Codex is dropped. |
| 16:14 | The policy-17 **cross-family reviewer requirement is dropped**. Claude-only review counts as same-model review (fresh sessions, separately written money checks). |
| 16:14 | All bark-recon work (#10 with #11/#12, plus #5–#9) is reviewed by Claude, fixed where needed, merged, and consolidated into the real Bark repo (believed to be BLOOM). |
| 16:14 | Workflow: 2–3 server batch lanes for volume, plus the T3 Code loop for hard work. T3 orchestrates. |
| 16:14 | The ChatGPT export moves into shared context so every implementer has all decisions (done: [CHATGPT-HISTORY-DECISIONS.md](CHATGPT-HISTORY-DECISIONS.md)). |
| 16:44 #1 | Review and merge in bark-recon first, then move into BLOOM. **Bark is prioritised FAR over AstraSol.** Charlie wants a keep/change/drop review of all BLOOM rules (AGENTS.md/CLAUDE.md, rulesets, CONTROL app, docs/bark policies, AstraSol-first/no-duplication) against Bark's vision and the new workflow. |
| 16:44 #2 | **Charlie is the named human reviewer and payments owner up to devnet.** An external security audit is required before mainnet or real funds. Mainnet stays out of scope until then. |
| 16:44 #3 | The Claude review of bark-recon round3b `74c3c9a5` runs on netcup: Fable 5.2 for money/wallet/C programs, Opus 5.5 elsewhere. |
| 16:44 #4 | Superseded PRs and old tooling are closed only if no valuable work is lost. Archive tags come first. |
| 16:44 #5 | Helius: Charlie already has a key (never copy it into repos or context). |
| 16:44 #6 | **On conflicts, the latest dated decision wins.** |
| 16:44 | The UI comes later, after most backend work. |
| 17:07 (t96u) | Ingest the ChatGPT export. Raw files stay only on the T3 box, never in git, on netcup or in shared context. |
| 17:22 H09 | **Chains:** Solana first, then Base and BNB. BTC and ETH go on the long-term roadmap. |
| 17:22 H10 | A Bark marketing coin stays a later go/no-go (venue and creator-fee split remain open). |
| 17:22 H17 (pt101u) | **Zero-fee goal, updated (newer than the widget answer):** "We should work toward the zero-fee from day one, both for launchpads and trades." Zero fees on launchpad and trading are the product goal from day one. Fee code and interfaces must support a 0% fee configuration from the start. The provisional 0.68% gross fee and the 6 Dec #5 fee residual become **UNDER REVIEW (not removed)**. **Do not change any fee code.** Any change to the money path needs Charlie's sign-off. Open item: the revenue model needs a non-fee alternative (e.g. creator fees, premium tiers). |
| 17:22 H22 | The 25 Oct licence-ignoring investor demo is **dropped for good**. Licence clearance (6 Dec #6/#11) stands. |
| 17:22 H25 | The AstraSol no-overlap / no-duplication rule is **dropped**. Bark comes first. |
| 17:22 H26 | Vercel/Supabase (and similar coding infra) is **approved for evaluation only**: no spending, no sign-ups, no work now. Open item only. |
| 17:22 Ultra | **Usage routing** (replaces "Pro pacing above 60%"): pause a lane at ≥70% weekly usage with ≥2 days left; add a lane if under 40% at mid-week; Fable at most ~50% of the weekly pool. |

Effects on earlier rows (newest wins): the 4 Dec Pro session cap is replaced by the Ultra routing rule above. The "Do not touch bark-recon" row still separates the BLOOM pipeline from bark-recon jobs, but bark-recon review and consolidation is now owner-directed work in its own lanes. The 6 Dec #5 fee residual and 0.68% gross figure are under review, not removed; no fee code is changed in this update. None of this lifts the mainnet, custody or merge rules.

## Owner decision 7 Dec 2026 17:26 (one dated decision on the BLOOM rules)

Source: Charlie's answers to the BLOOM-rules questions of 7 Dec 2026 17:26, after Bark Research's recommendation (`BLOOM-RULES-RECOMMENDATION-2026-12-07.md`) and T3's audit. This one record retires the V2 cutover and adopts the short root rules. Where it conflicts with an older row, this row wins.

| # | Decision |
| --- | --- |
| 1 | **AstraSol is a separate project.** Bark builds its own intelligence and its own Base/BNB support, and uses AstraSol only through an approved interface, never on the v1 critical path. The AstraSol "#1 priority", isolation-as-priority and no-duplication rules are retired. |
| 2 | **New main.** Cut a new `main` from the current integration branch (`workstreams/ps04-integration-2026-10-26`) and archive the old `main` first (`archive/bloom-old-main` = `a1eb2d0d`). Charlie does the GitHub admin steps; until a new `main` exists, the integration branch stays the trunk. |
| 3 | **Retire the V2 cutover.** `CUTOVER.md`, `SUPERSESSIONS.md` and the V2 "inactive until cutover" rule are history. The short root rules in `AGENTS.md` / `CLAUDE.md` are adopted: same-model review (Sonnet 5.5 high for normal review; Fable 5.2 xhigh for money, wallet and on-chain, fallback Opus xhigh); devnet signing only with the capped test wallet; Charlie is the only merger and the payments owner up to devnet; an outside audit is required before mainnet or real funds. Pacing: stop starting batch lanes at 75% of weekly usage, at most 3 lanes. Netcup is primary, the HP is backup. |
| 4 | **Pause the chart UI work queue** once its running items finish (UI comes later). See `QUEUE.md`. |
| 5 | **Archive first, then close** BLOOM PRs #5-#9, #12, #23, #26, #28, #29 and issue T008 (#39). #10 is the integration branch itself and stays open until the new `main` exists. #34 (buy/sell recovery fixtures) is folded into bark-recon's matching work, by mapping only, with no code move now. See `ARCHIVE-SHAS.md`. |
| 6 | **Uninstall the CONTROL GitHub App** (id 5541072) after archiving, and remove its ruleset bypass. Netcup T3 is the CONTROL seat. |

Effects on earlier rows (newest wins): the "Do not close stale PRs" row is replaced by decision 5; "Do not use CONTROL App credentials" is now moot after decision 6; the "No custody, live trading, signing" row now carries the capped devnet-wallet exception and keeps the ban for mainnet and real funds; the AstraSol exclusion is replaced by decision 1 (Bark still does not read or run AstraSol code unless Charlie assigns a task that names it); the 4 Dec "Pro session" pacing stays replaced by the Ultra routing rule and the 75% lane-start limit. Product, money-path and mainnet decisions are not changed by this record.

## Owner decision 7 Dec 2026 19:31 (supersedes 19:05) — SUPERSEDED by the 20:24 decision below

> Superseded 7 Dec 2026 20:24: xhigh is back for Fable 5.2 and Opus 5.5, and Sonnet is no longer used. Kept for history only.

Source: Charlie, 7 Dec 2026 19:31 Europe/Stockholm, superseding the 19:05 effort-routing recommendation.

All Claude work runs at **high** effort, including Fable 5.2 money, wallet and on-chain implementation and review and fix rounds. Sonnet 5.5 **high** for normal work (medium allowed for docs-only). **xhigh** and **max** are not used.

Basis: public benchmarks show xhigh uses about 2.3x medium output tokens versus about 1.3x for high, with no measured quality gain on tested tasks.

Effects on earlier rows (newest wins): the 19:05 split (Fable implementers at high, reviewers at xhigh) is replaced, and the 17:26 models wording that used Fable 5.2 xhigh / Opus xhigh is superseded. Money, wallet and on-chain implementation, review and fix rounds use Fable 5.2 high, with Opus 5.5 high as fallback.

## Owner decision 7 Dec 2026 20:18 (queue: not fully autonomous)

Source: Charlie, 7 Dec 2026 20:18 Europe/Stockholm.

- The Bark queue (`~/code/bark-queue/`, command `bqueue`, how-to in `HOWTO.md` there) runs a list of prompts that someone gives it. It is **not fully autonomous**: when the list is empty it stops and does not generate new prompts. T3 or Charlie (through a T3 Code session) adds more.
- **Claim rule.** `QUEUE.md` is the shared to-do list. Every session (T3, Charlie's T3 Code sessions, the queue runner) must, before starting an item: check `QUEUE.md` and the open PRs; skip anything claimed or whose files an open PR touches; write `claimed by <who> <time>` on the item; and mark it done with the PR link when finished. The runner does this automatically. Areas are declared per item; no two items may touch the same files at once.
- **Two brakes.** (a) No new queue starts while 10 or more queue-opened PRs are unmerged. (b) The `STOP` file: Charlie touches it, or tells T3 when weekly Claude usage passes about 75% and T3 touches it (the runner cannot read the weekly percentage itself). A Claude 5-hour or weekly limit pauses the whole queue until the reset time and then resumes.
- At most 3 items at once; each starts from the current trunk head (no stacking), has a fresh-session review, at most 2 fix rounds, and ends as one draft PR. Charlie merges.

## Owner decision 7 Dec 2026 20:24 (effort and models; supersedes 19:31 and 19:05)

Source: Charlie, 7 Dec 2026 20:24 Europe/Stockholm.

- **Fable 5.2 and Opus 5.5 run at xhigh** for implementation, review and fix rounds. **max is never used** (the server's `claude` wrapper clamps max to xhigh).
- **Claude Sonnet 5.5 is no longer used for high-volume work.** The volume model is OpenCode Go `opencode-go/kimi-k3.1-pro`, run as `opencode run --model opencode-go/kimi-k3.1-pro --auto --format json --archived --title <id> "<prompt>"` in the item's worktree (added 7 Dec 20:27; Charlie logged OpenCode in on the server at 20:33). Volume items wait while `opencode auth list` shows no login. Optional usage brake: `GET https://opencode.ai/inference/go/v1/usage` with the Go key, used only when the key is set in the environment.
- **Routing:** money, wallet, signing, on-chain program and authority work: Fable 5.2 xhigh (fallback Opus xhigh). Specs, design, cross-module reasoning and all reviews of non-money work: Opus 5.5 xhigh. Routine high-volume work: OpenCode Go volume model, with its review done by Opus 5.5 xhigh through Claude. Haiku for triage.
- This replaces the 19:31 "high everywhere" wording and the earlier Sonnet-for-normal-work rows (17:26 #3 and ROLES.md). Pacing is unchanged: stop starting work at about 75% of weekly Claude usage, at most 3 at once.

## Owner decision 7 Dec 2026 22:29 (use the whole OpenCode Go Plus allowance and the server; supersedes the 75% STOP rule)

Source: Charlie, 7 Dec 2026 22:29 and 22:33 Europe/Stockholm.

- **No more manual "75% Claude usage, then STOP" rule for the queue.** Claude-model items simply pause when Claude reports a limit (5-hour or weekly) and resume automatically at the reset time. That pause applies only to the Claude pool: OpenCode (Go Plus) items keep running. Earlier rows that say "stop starting work at about 75% of weekly Claude usage" (17:26, 20:18 brake (b), 20:24) are superseded for the queue.
- **The `STOP` file** (`~/code/bark-queue/STOP`) stays as a **manual off switch only**.
- **Two slot pools.** Claude pool: 3 slots (Fable 5.2 / Opus 5.5, xhigh). OpenCode Go Plus pool: 4 slots (server check 22:30: 16 CPUs, 31 GB RAM with 24 GB available, disk 6% used; load average 11-16 because the three self-hosted GitHub Actions runners and test runs use the CPUs, so 4 rather than 6). The OpenCode pool also holds new starts while the 1-minute load is above 2.0 per CPU.
- **Model mix by task tier (OpenCode Go Plus).** The model is a per-item column in the queue TSV; tier names are defaults in `models.json`:
  - `hard` (= `volume`): Kimi K3.1 Pro, for harder code items and money-adjacent audits.
  - `standard`: Qwen4 Max, for normal code, tests and research/audit.
  - `simple`: MiniMax M4, for simple code, tests, docs and low-stakes audits.
  - review of OpenCode items: Gemini 4 Argon. Opus xhigh via Claude reviews an OpenCode item only if it touches money/wallet/on-chain/auth paths.
  - Not usable yet: DeepSeek V4.1 Flash (hosted outside EU/US; needs the "Global" region setting in the OpenCode console) and the free models beam/iceman/subq (providers train on request data; needs an opt-in). Both are Charlie's console settings.
- **Research/audit item type.** `kind` = `research` in the TSV. It runs on a Go model, writes a Markdown report to `~/code/bark-queue/reports/<date>/<id>.md`, and opens no PR, so it does not count toward the 10-PR brake.
- **Go Plus brake.** No Go key is reachable in the environment, so the usage endpoint is not polled. The runner detects OpenCode limit errors and pauses only the OpenCode pool until the reset (fallback 30 minutes).
- Unchanged: not fully autonomous (the list is given by Charlie or T3), draft PRs only, Charlie merges, the 10-PR brake, devnet/localnet only.

## Owner decisions 7 Dec 2026 23:15 — queue owner questions

Source: Charlie, 7 Dec 2026 23:15 Europe/Stockholm. He accepted the recommended option for every question Q2-Q13 in `~/code/bark-queue/proposals/2026-12-07/OWNER-QUESTIONS.md` (Q1, Q14 and Q15 were already done).

- **Q2 (a), then (b):** keep the rule that queue items do not touch the generated documents that open PRs #11/#12 also change. Revisit (b) once #11/#12 are decided (T-7); not now.
- **Q3 (a):** `docs/audit/protected-changes.md` is added to the areas of rf-ledger-curve, rf-programs-wallet, rf-execution and rf-messaging-gates, so the queue runs them one at a time on that file.
- **Q4 (a):** protected-path follow-ups are released one at a time in the listed order. prot-01 and prot-02 are released now and keep their depends on the rf merges. The rest stay held; T3 releases each next one later.
- **Q5 (b):** prot-03 and prot-04 (fee-adjacent validation) wait for the fees-01 report.
- **Q6 (b):** new feature work goes to BLOOM after the bark-recon import. recovery-01 and devnet-02 stay held until the import.
- **Q7 (a):** recovery-01 (Task 004 buy/sell recovery fixtures) is approved, Fable, after rf-execution merges, but built in BLOOM after the import (per Q6).
- **Q8 (a):** the CLI defaults to devnet; mainnet reads need the explicit opt-in (`BARK_MAINNET_READ`). mainnet-01 stays gated by Q2/Q4.
- **Q9 (a):** the wording for bark-recon's decision register is approved after decisions-01 lands.
- **Q10 (a):** one unregistered holder's exact share is kept as a held lot bound to that holder; the rest is distributed. prot-09 stays gated by Q2/Q4.
- **Q11 (a):** document the fee-mint limit of the liquidity-controller program now; the fee asset policy is decided together with the venue-exact qualification.
- **Q12 (a):** gates-02 (CI for the on-chain programs) runs after #11 is folded. Whether it becomes a required check is decided later.
- **Q13 (a):** the devnet end-to-end rehearsal uses 0% fees, as configuration only; capped wallet 5 SOL start, 10 SOL cap, no auto-top-up.

## From ChatGPT history (additive)

Full table with quotes and statuses: [CHATGPT-HISTORY-DECISIONS.md](CHATGPT-HISTORY-DECISIONS.md).

| Date | Rule |
| --- | --- |
| 2026-10-25 | Naming: the product is **Bark** (formerly Bloom). A post unit is a **Ruff** (formerly "Bloop"). The repo stays `BLOOM`. |
| 2026-10-25 | Reuse principle: "Build originally where originality creates value. Reuse intelligently wherever existing solutions can achieve equal or better results faster." Always within licence clearance (6 Dec #6/#11). The 25 Oct 16:05 licence-ignoring investor demo was **dropped for good** on 7 Dec 2026. |
| 2026-10-25 | Tooling per seat: add MCP servers/skills/plug-ins only as required ("it shouldn't have any more than required"). |
| 2026-10-28 | Never invent tasks to keep seats busy, but use capacity to the max on real independent work. |
| 2026-10-29 | Review triage: "Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone." (also in `docs/bark/workflow-v2/REVIEW-PROTOCOL.md`) |
| 2026-12-03 | "Let's not do anything unnecessary … However, let's not cheap out." Minimum necessary work, at full quality. |


## Open items (no work until Charlie assigns it)

| Item | Status |
| --- | --- |
| Revenue model | Zero fees on launchpad and trading are the product goal from day one, so a non-fee alternative is needed (e.g. creator fees, premium tiers). Any change to the money path needs Charlie's sign-off. Do not change any fee code. |
| Vercel / Supabase | Approved for evaluation only (7 Dec 17:22). No spending, no sign-ups, no work now. |
| Marketing coin (H10) | Later go/no-go. Venue and creator-fee split remain open. |

## Money-path and frontier boundaries

| Item | Rule |
| --- | --- |
| Task 004 / issue #34 | Isolated buy/sell recovery contract fixtures. Money path. **Skip** unless Charlie later authorises it in a new message. |
| T008 / issue #39 | Repair Bark workflow test discovery. HIGH-risk CI, frozen spec. **Not** for this freelance / volume pipeline. |
| AUT-1 / issue #40 | Verified packet delivery. **Paused** (owner r16) unless native T3 workflows cannot meet a demonstrated need. |
| A-11a | Package is not in this repo (lives on the HP). Do not invent a BLOOM substitute. |
| Frontier F1–F16 | Curve engine, fills, fees, ledger, tx building, wallets/signing, settlement, MEV, all UI, security review, compliance, money-moving audit remediation. Stay on the frontier path in bark-recon. Not started from this BLOOM pipeline. |
| F17 / AUD-016 | **Keep** (Charlie, 4 Dec 2026): keep the audit's change to bark-recon `packages/runner/src/market.ts` (keeper market input) after review; do not revert. This is a recon disposition, not a BLOOM coding task, and it does not authorise other money-path work. |
| GitHub rulesets | Protected integration and `main` require the recorded checks. Agents must not weaken rulesets or merge around them. |

## Runtime-assembly practice (chart-study)

- Current admitted manifest after #45+#46: `RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json`.
- New chart-study PRs that change pinned `app.js` / `index.html` add a new chained manifest after the current one, with `previousManifest` path + commit + sha256, and matching `source-check.mjs` / `index.test.mjs` updates.
- `python3 scripts/restore_bark_source_objects.py --destination <empty dir>` is required before `index.test.mjs`; then `GIT_ALTERNATE_OBJECT_DIRECTORIES=<dir>/objects`. The `--destination` flag is required.

## Historical notes (still in force unless superseded)

- r8 / r16: involve the owner only for genuine decisions; AUT-1 paused; T3-native work.
- r14: standing PROMPTS ↔ CONTROL communication for routine engineering; agent text cannot impersonate owner decisions.
- r17 and later survey: product work after cleanup; no money; nothing onto `main`.

- 2026-12-08 00:13 (Charlie): ALL Claude work (implement, review, fix, specs) runs on Fable 5.2 at HIGH effort, not xhigh, not Opus. Enforced by ~/.local/bin/claude wrapper. Supersedes 2026-12-07 20:24.

- 2026-12-08 10:02 (Charlie wants max throughput): unmerged-PR brake raised 10 -> 25.

- 2026-12-08 10:30 (Charlie, supersedes 00:13): Claude work uses Fable 5.2 high (money/on-chain/hardest engineering) or Opus 5.5 high (specs, detail-heavy, rest), chosen per item. Reviews: Claude items reviewed by the same Claude model at high; OpenCode items reviewed by Gemini Argon, escalated to Opus high if they touch money/wallet/on-chain/auth. OpenCode tiers unchanged (Kimi hard, Qwen standard, MiniMax simple).

- 2026-12-08 10:35 (Charlie): queue PRs are marked ready + labeled ready-to-merge when clean; only merge those. ci-01 added to fix the handoff-index gate.

- 2026-12-08 11:27 (Charlie): NO duplicate work in BLOOM. Until the bark-recon -> BLOOM import is done, BLOOM only gets import planning/docs (docs/bark/...). Any code, fix or feature that exists or is planned in bark-recon is done in bark-recon only and arrives in BLOOM via the import. Before starting BLOOM work, check bark-recon (branches, PRs, queue) first. Queue enforces: BLOOM items with non-docs areas are held.

- 2026-12-08 11:51 (Charlie): when Fable 5.2 usage is exhausted, Fable items (implement/review/fix) automatically run on Opus 5.5 high until the Fable limit resets; only if Opus is also limited does the Claude pool pause. Enforced in bqueue.py.

## Owner decisions 8 Dec 2026 (queue, import, gates, zero-fee, devnet, register, runner)

Source: Charlie, 8 Dec 2026 19:10 Europe/Stockholm ("approve the 8 Dec picks"), approving every pick in the doc "Bark owner decisions: 8 Dec" (https://claude.ai/artifact/AFE4uZ8abYzd8RvjPW7uXc). Picks: N1–N8 A · I1–I10 A · G1–G10 A · F1 B · F2–F3 A · F4 B · F5–F11 A · R1–R11 A · D1–D5 A · D6 B · D7–D8 A · Q1–Q3 A. These are product, process and engineering directions. They change no fee code by themselves. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| N1 | bark-recon #18: waive the two gate-forced doc lines outside its areas; merge. |
| N2 | bark-recon #20: waive the two test folders outside its areas and allow its one five-line `docs/review/attack-surface.md` regeneration. **One-off exception to Q2 (7 Dec 23:15), recorded as such.** |
| N3 | bark-recon #21: merge now; execution-003 (keeper fires one token's order on another token's price) is tracked in a follow-up and is **never recorded as closed** until that follow-up merges. |
| N4 / I4 | PRs that add protected-change rows use **Rebase and merge** (not squash, not merge commit) until R1 makes the history gates merge-aware. |
| N5 | The execution-003 follow-up is queued now, released after #21 merges, CRITICAL on Fable, one at a time. |
| N6 | prot-03 and prot-04 are released with a hard criterion: a 0% configuration stays valid on every path; no amount, rate or split changes. |
| N7 | Slippage: cap at 10,000 bps everywhere (`parsePolicy` included), inside prot-01. |
| N8 | T3 releases the next protected item automatically when the previous one merges (keeps Q4's one-at-a-time order). Charlie's merge of each PR stays the sign-off. |
| I1–I3 | Import: root-level merge; keep history (the import PR merges with "Create a merge commit" only); make the history-gate lookups merge-aware (R1, CRITICAL) instead of a bypass or a regenerated baseline. |
| I5 | After the import keep BLOOM's three required checks; add the eight recon checks as required once they are green on `main`. |
| I6 | Take the recon root README.md, package.json and MIT LICENSE unchanged; ask the existing legal team now whether MIT at the root is fine next to BLOOM's retained research excerpts. Do the `.gitattributes` guard (R5) first. |
| I7 | After the import, commit-scope checks each PR against its queue item's declared areas (gate inventory D5). |
| I8 | Archive refs first, then close bark-recon #1–#10 unmerged, close #13, merge #14 before the freeze, fold #11/#12. |
| I9 | bark-recon becomes read-only only after: import merged, recon checks green on BLOOM, one protected-path PR merged green in BLOOM, every recon PR closed or moved. Never delete it. |
| I10 | T3 proposes the bark-recon trunk SHA to import once steps 1–5 are done; Charlie confirms it. |
| G1 | A reviewed money-path change is recorded as a disposition naming the merged PR, with Charlie's merge as sign-off, labelled "same-model review plus owner sign-off, not an outside audit". |
| G2–G6 | Gate redesign: one protected-changes file per protected scope; review registers pin by symbol (no line numbers, no totals); large inventories built in CI with a short committed acknowledgement list; no test totals in prose; runner-era registers (handoff index, frontier status) frozen byte for byte after ci-01 merges. |
| G7 | The frontier-gates check accepts answered owner-question rows that cite a dated owner decision; review gates G1–G11 stay open. |
| G8 | New "fixed" finding rows may cite a merged PR as provenance; existing rows are frozen. |
| G9 | Research-map gates keep running through the import. |
| G10 | Gate changes are made in bark-recon before the import, one gate family per PR; gates 11 and 39 as CRITICAL. |
| F1 (B) | **0% is the default in every profile now**; 0.68% is kept only as a named "under review" profile. (Differs from the fees-01 report default.) |
| F2 | Zero every Bark-controlled component (service, restricted support, referral); creator fee defaults to 0, creator-set fees decided with the revenue model; venue, LP and network fees are disclosed, not zeroed. |
| F3 | Z37: `checkFee` treats 0 as a valid fee, not "no attribution". |
| F4 (B) | Z12: keep a **medium** finding, reworded to say there is no fee-based sniper protection. Missing protection must never read as safety. (Differs from the report default.) |
| F5 | An unreported venue fee shows as "unknown", never as 0 bps. |
| F6 | Zero-fee profile: migration surplus goes protocol 0% / creator 100%. |
| F7 | Retire legacy `launch.splitFee` (AUD-050) during the import; the F3 waterfall becomes the single fee path. |
| F8 | Referral, cashback and restricted-support code is kept, no programme runs, no treasury backfill. |
| F9 | No decaying anti-sniper fee in v1; sniper protection is solved without fees. |
| F10 | Claim charges are 0 in the zero-fee profile; the cap mechanism stays. |
| F11 | Zero-fee does not change the programs-008 fee-asset policy (Q11 a stands). |
| F-all | **Implementing F1–F10 changes fee code and still needs Charlie's sign-off on the PR (his merge).** Until then no item changes fee amounts, rates or splits. |
| R1–R5 | Devnet rehearsal: ≤1.5 SOL per run, ≤0.5 SOL per transaction, 2.0 SOL floor, plan file approved by digest; 0% Bark fees as configuration only; Meteora DBC → DAMM v2 devnet deployments invoked as deployed (no code copied) after legal confirms invocation, Raydium LaunchLab as fallback; devnet-scaled graduation target ≤0.5 SOL labelled "devnet-scaled: not Config A"; zero-amount claim drill. |
| R6–R11 | It runs in BLOOM after the import, under the I7 commit rule, CRITICAL (Fable implements; fresh Fable + Opus reviewers; separate test-only money checks; Charlie signs off before the first `--send`). Evidence reviewed by Charlie plus one fresh Fable session; raw evidence outside the repo, redacted summary via docs PR. The wallet address is pinned as a constant in reviewed source. Register updates are not a prerequisite. |
| D1–D5 | Register wording (BLOOM #59) approved. Answered assumptions keep resolving while `fenceRelease: false` and are retired only by the implementing item. Q03 (fees) and Q17 stay unanswered with notes. Rename `date` → `answeredOn` in gates-01. |
| D6 (B) | Confirm five of the 6 Dec #19–#25 topic matches; leave Q11 (private alpha) and Q16 (incidents) unanswered until their full text is in DECISIONS.md. |
| D7–D8 | Partial answers (Q05, Q07, Q12, Q15) are recorded as answered with open parts kept as open items. money-curve-012: an unset profile variable refuses (no fallback to "test"); fixed in gates-01. |
| Q1 | The queue runner goes into a private `bark-queue` GitHub repo; runner changes go through a draft PR and fresh review (urgent fixes committed first, reviewed right after). |
| Q2 | Queue all runner items queue-02 to queue-09; queue-02, queue-06 and queue-08 first. |
| Q3 | Add `bqueue retry <id>` for transient failures; no automatic retries. |

Effects on earlier rows (newest wins): 6 Dec #5 and the 0.68% gross figure stay under review and now live only as a named profile (F1); the Task 004 / #34 row is unchanged (recovery-01 is built in BLOOM after the import, Q6 b / R6); Q2's no-touch rule keeps applying except the N2 one-off.

- 2026-12-08 19:10 (Charlie): every OpenCode item that touches money, wallet, on-chain or login/auth code gets the Gemini Argon review **plus** an extra Opus 5.5 high review (not instead of Argon). Claude lanes are prioritised; keep each pool busy while work exists.

- 2026-12-08 22:18 (Charlie): every open PR in every Bark repo (bark-recon, BLOOM, bark-queue and any later repo) carries exactly one status label, so Charlie knows what to do without asking: `ready-to-merge` (Charlie merges it), `needs-owner-decision` (Charlie answers the question in the PR's queue comment; do not merge yet), `in-progress` (agents are working; nothing for Charlie), `needs-attention` (T3 or an agent must fix it; nothing for Charlie), `on-hold` (parked on purpose or kept for history; do not merge). The queue runner labels queue PRs; any session that opens a PR by hand labels it and keeps the label current. `bqueue labels` creates the labels in each repo and lists open PRs that have none.

## Owner decisions 8 Dec 2026 evening (open PRs, research questions)

Source: Charlie, 8 Dec 2026 23:10 Europe/Stockholm ("I approve ALL the 'Bark owner decisions: 8 Dec evening', approve the evening picks"), approving option A of every question in the doc "Bark owner decisions: 8 Dec evening" (https://claude.ai/artifact/4TgGZ9Vy4nbkij1wRefqQi), and its section C ("Settled without you"). Picks: A1–A8 A · B1–B11 A. They change no fee code by themselves. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| A1 | bark-recon #46 (merge-aware history gates): merge it once the second (Opus) review is clean (it is: blocking 0, high 0). The one remaining red line (`whole:packages/execution/`, digest unrecorded because #21 and #39 were merged with merge commits) is cleared by the next change to that folder recording its digest in its own commit. **No baseline reset.** |
| A2 | #12 fee rounding: **keep the trunk rule live.** A66's notional rule lands only as a non-default candidate labelled "not approved". The fold changes no fee amount; the rule is chosen with the zero-fee work (F1–F10). |
| A3 | #12's nine out-of-scope commits (A65, A66, A68): a separate reviewed gate PR lists them as accepted, by hash, with the reason. Two reviewers; Charlie's merge is the sign-off. |
| A4 | #11 and #12 reach the trunk by a fold item that merges the trunk into each branch (after #46 merges), resolves the conflicts, records the merged digests and regenerates the two status registers. Charlie merges with "Create a merge commit". History is kept (I2). |
| A5 | The fold items for #11 and #12 may regenerate the generated documents those PRs change (part of I8). Q2 (7 Dec 23:15) keeps applying to every other item until both folds merge, then ends. |
| A6 | Gate 11: one-off exception to Q2, like N2: `docs/env.md` (one row), `docs/review/attack-surface.md` (about five lines) and `docs/privacy-data-map.md` (one digest), exactly the lines its new input forces. |
| A7 | Gate 11 learns each item's allowed areas from a file the queue runner writes on the server, read by CI on the netcup runner; a missing file fails the gate. A PR cannot widen its own scope. |
| A8 | An unknown ("extended-unknown") pump.fun or PumpSwap layout: on real mainnet-read data, pause that venue and show "unavailable: venue program changed" until a reviewed decoder update; in tests and on devnet, count and flag it (6 Dec #4). |
| B1 | **Bark never uses a venue mode that takes custody of a user's funds** (for example Jupiter Trigger V2). Bark's keeper watches the condition and alerts; the order waits as "triggered" until the user signs or it expires. Bark says plainly that a stop is not protection. Unattended execution without custody would need its own decision. |
| B2 | A wallet that never answers: Bark proves the transaction can no longer land (validity window passed, checked at finality) **and** did not execute (no matching transaction on the user's address in that window); only then may the user close the attempt and place a new order, with fresh consent (6 Dec #7). |
| B3 | Jupiter under zero fees: default to the route with no platform fee (Router build). Offer the Meta-Aggregator route only when the user receives more after its fee, with the fee shown. |
| B4 | Jupiter rate limits: design within the free limit (pooled quotes, caching, backoff). No spend. Revisit with numbers from the private alpha. |
| B5 | Base and BNB: first trade and read through existing venues with their fees disclosed. Bark's own zero-fee launch contracts there come later as a separate critical build with an outside audit, after the Solana launchpad ships. |
| B6 | Base and BNB research dossiers (docs only) for the proposed set. Primary: Clanker v5 (both chains), Four.meme (BNB), Uniswap v4 (both), PancakeSwap v2 and Infinity (BNB), Aerodrome (Base). Secondary: Zora (read only), Flaunch, Virtuals. |
| B7 | Base and BNB data: qualify on free sources first. No spend. |
| B8 | Base and BNB code: one pinned, reviewed library (viem) inside a separate package, applied when that code starts after the import. The no-dependency rule stays for Solana and the money core. |
| B9 | Legal answers gate anything that makes the repository or product public (private alpha onward), not the import between two private repositories. The Meteora invocation answer gates the devnet rehearsal (R1–R5). The twelve questions are in `res-import-licence-inventory` section 6; Charlie sends them. |
| B10 | T3 drafts the private-alpha measures (Q11) and the incident rules (Q16) from the vision and the 6 Dec answers; Charlie edits and approves. Until then both stay unanswered (D6 B). |
| B11 | Conduct enforcement (6 Dec #18): one reviewer-verified piece of hard evidence is enough for a protective action (hide a link, add a warning). A lasting penalty (delisting, ban) needs two independent items and stays appealable. |
| C | Approved as settled by T3: #18 rebased; #32 and #41 marked ready on T3's note and merged by Charlie; critical Claude items get a second reviewer from the other Claude model; `gates-01` owns Q03; round-4 findings marked owner "astra" belong to the Bark queue; the cross-family reviewer wording in the gates is replaced by "two reviewers from different Claude models for critical work". |

- 2026-12-08 23:10 (Charlie): add as many Claude lanes as the server can take without slowing the work down. Priority order: Claude work first, then the harder OpenCode work (Kimi), then other OpenCode work. T3's server check 8 Dec 23:15 (16 CPUs, 31 GB RAM with 21 GB free, 5-hour Claude window 42% used, week 57%, Fable week 99%): **Claude lanes 3 → 5**; OpenCode stays at 4, starts in the order hard, standard, simple, and holds new starts while the 1-minute load is above 1.0 per CPU (16).
- 2026-12-08 23:10 (Charlie), confirming 11:51: when Fable usage is out, the queue stays exactly the same and does the same tasks on Opus 5.5 high. T3 switched Fable work to Opus at 23:16 (Fable week at 99%) until the Fable reset on 10 Dec 07:00. Review headers and cost rows name the model that really ran.
- 2026-12-08 23:10 (T3 process rule, from the fresh review of the runner): a T3 `cleared` note never turns a PR that waits on Charlie's decision into `ready-to-merge`; only a dated owner decision does.

## Owner decisions 9 Dec 2026 (gates, liquidity controller, private alpha, licence gate)

Source: Charlie, 9 Dec 2026 00:16 Europe/Stockholm ("Approve all picks"), approving option A of every question in the doc "Bark owner decisions: 8 Dec night" (https://claude.ai/artifact/Eq5b3nXnXnHMRRb4uPdh8J), and its "Settled without you" section. Picks: O1–O7 A. They change no fee code by themselves. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| O1 | Unrecorded combined digests: the queue never runs two items on the same protected folder at once (`docs/audit/protected-changes.md` stays in every protected item's areas); fold items record the combined digest in their own merge commit. No GitHub "require up to date" setting for now; it can be switched on later if a red line recurs. By-hand protected PRs follow the same rule. |
| O2 | A merge resolution that drops a recorded protected change is fixed in the gate (gate-39b, CRITICAL, two reviewers) before the import. |
| O3 | Liquidity-controller seal-to-deposit window (rev12d-w-003): now, document that seal and deposit go in one transaction; before any devnet use, a CRITICAL program item adds a creator-signed cancel while the launch is unfunded (Fable, two reviewers, Charlie's merge is the sign-off). The deposit's empty-vault check stays. |
| O4 | The 25-hour delay (90,000 s) and floor rounding of the 11/89 timed release are confirmed for the localnet fixture; parameter versus constant is decided with the venue-exact qualification (6 Dec #1). |
| O5 | Lifetime fee cap fixed at seal (rev12d-w-008): fixture-only now. Requirement recorded: **no earned fee may be stranded**; the fix is designed with the fee-asset policy (Q11 a of 7 Dec) and the zero-fee work, and needs Charlie's sign-off as fee code. |
| O6 | Private alpha: two questions. T3 drafts the access measures (invite, waitlist, eligibility; B10) for Charlie's approval. Metric targets are set after the first alpha cohort gives real numbers; until then metrics are recorded and labelled "no target set". |
| O7 | After the import the licence gate covers the whole combined tree and fails closed. Retained research excerpts are listed by path and licence in a "retained, not shipped" register that only Charlie's merge changes; anything unknown fails. Built in bark-recon before the import (G10); legal answers (B9) then decide which retained items may stay. |
| Settled | Approved as settled by T3: D1 by A1 (exec-01 records the execution digest); w-001 tests in fold-12b (A4); BLOOM #66 follows B1/B2; the #11/#12 review questions by A2–A8, B11, C; fold items skip the overlap wait and record the combined digest in their merge commit; the runner's session resume and cron watchdog; BACKLOG.md rewritten backend-first with the chart-UI items listed as paused. |

## Owner decisions 9 Dec 2026 02:00 (server audit follow-ups)

Source: Charlie, 9 Dec 2026 about 01:50 Europe/Stockholm, answering T3's server audit.

- **Idle sessions and the Codex watcher:** close the 14 idle tmux sessions from earlier lanes and stop `usage-watch` (`recon-jobs/auto-reset.sh`, the Codex usage-reset watcher; Codex was dropped 7 Dec). Done 01:52; scrollback saved under `~/code/recon-jobs/tmux-archive/2026-12-09/`.
- **bq2-004 (who may write the areas file):** Charlie delegated the choice to T3 ("whatever gives the most high-quality engineering at high speed and volume"). T3 moved the three GitHub Actions runners to a new user `bark-ci` (no sudo, cannot read `/home/bark`), under `/srv/actions-runners/`. The queue runner publishes a read-only copy of the areas file at `/srv/bark-queue/commit-scope-areas.tsv`; the runner services set `BARK_COMMIT_SCOPE_AREAS_FILE` to it, and the runner restores the copy and logs a warning if anyone else edits it. Before this, CI ran PR code as `bark`, which has password-free sudo and holds the Claude and GitHub credentials. Agents still run as `bark`; separating them is a later infra item.
- **OpenCode paused until 14 Dec (weekly limit):** OpenCode-tier items that do not need an OpenCode model run on **Haiku 5.5** in their own 3-lane pool (Claude account limits; Haiku review, plus an extra Opus review on money, wallet, on-chain, auth and runner paths). Items that need the stronger OpenCode models (hard tier; curve, fees, ledger, launch, execution, orders and pump-quote tests; the secret scan) wait for the OpenCode reset. No OpenCode extra usage is bought.

## Owner decisions 9 Dec 2026 (night picks P1–P12)

Source: Charlie, 9 Dec 2026 about 02:45 Europe/Stockholm ("Approve all picks"), approving option A of every question in the doc "Bark owner decisions: 9 Dec" (https://claude.ai/artifact/AAKLSRKqkExoZ7rjvsGK92). They change no fee code. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| P1 | bark-recon #11: one-off, generator-only commit of `docs/claims.md` in the fold (same kind of exception as N2/A6). P1b: when O16 is decided, keep the merged fail-closed refusal (money-curve-001) and make the test-only oracle follow it. |
| P2 | Gate 11 keeps checking `review(...)` commits. #14 merges before #50 (I8). If #14 must wait, the runner adds #14's lane ids to the areas file. |
| P3 | The runner writes each dated waiver's exact paths into that item's row of the areas file. A follow-up (gate-11c) skips the areas check for commits reachable from one fixed trunk boundary commit, done before the import PR's CI runs. |
| P4 | During the Fable fallback: gate, docs and runner items reviewed Opus + Opus count as clean. Items touching money, wallet, on-chain programs or authority get one extra Fable review after the Fable reset (10 Dec 07:02) and stay `in-progress` until it is clean. |
| P5 | Fold items skip the overlap wait; other items still wait for a running fold on the same protected file (O1). |
| P6 | BNB rehearsal: local BSC forks from public bytecode and verified source, plus BSC-testnet rehearsals on PancakeSwap v2 and Infinity. No spend, no sign-ups. Read-only qualification is the fallback for closed Four.meme parts. Any first send needs an R1–R6-style plan and Charlie's sign-off. |
| P7 | GPL venues (PancakeSwap v2 periphery, Infinity): invoke only; no GPL code copied into Bark. |
| P8 | Four.meme: read-only coverage now (fees unknown, never 0); trading only after a read-only authority probe and a net-receipt preview pass CRITICAL review. |
| P9 | BNB event data: qualify free third-party RPC endpoints plus DexScreener/GeckoTerminal free tiers in one measured research item. A paid plan comes back to Charlie with a price only if free paths fail. |
| P10 | Revenue model: one Opus research item compares premium tiers, AI-intelligence plans, creator tools, API access and partner rebates, with numbers. Charlie decides from that report. No fee code changes. |
| P11 | bark-recon #52 merges as is (after its P4 Fable review). A protected follow-up (Fable, two reviewers) records the creating key on each order and returns the same 404 to every other key; server-api-008 stays open until it merges. |
| P12 | Gate 39 stays fail-closed (a dropped protected change keeps it red for good). Merge #52 first so the trunk check is green. Until then a PR whose protected-regions output shows a line the trunk does not is blocking. An acknowledgement-row item is ordered only if a drop ever reaches the trunk. |

## Owner decisions 9 Dec 2026 (morning picks A1–C7)

Source: Charlie, 9 Dec 2026 about 12:30 Europe/Stockholm ("Approve all picks"), approving option A of every question in the doc "Bark owner decisions: 9 Dec morning" (https://claude.ai/artifact/UYTujDGZ78EibYB8yxsgi6) and its "Settled without you" list. They change no fee code. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| A1 | bark-recon #54, #55, #57 (docs items whose `docs(<id>)` subjects gate 11 rejects): T3 recreates each as one `ci(<id>)` commit from the trunk holding exactly the reviewed bytes, closes the old PR after an archive ref. No force-push; the gate stays strict. Done 12:30: #58, #59, #60. |
| A2 | #14 fold: one-off `--force-with-lease` re-creating the two fold commits as `fix(review-fold-14-review-r3b)` with identical trees, archive ref first. Done 12:37 (`refs/tags/archive/pr14-before-a2-33aab05a`). |
| A3 | #14: one-off waiver like N2/A6: two secret-scan allowlist entries (public Ed25519 small-order point; a 12-word test title in history) and four URL allowlist entries exactly as the parser reports them; a CI item then fixes the URL host parser and removes the three quirk entries. No finding text is reworded (G8). |
| A4 | #56 licence gate: one-off, generator-only update of two `docs/privacy-data-map.md` digest cells and three `docs/review/attack-surface.md` rows (like A6); `docs/runbooks/licence-gate.md` and the gate-22 row of `docs/verification.md` join #56's areas for a runbook update. |
| A5 | #53 (CI docs) merges as is. CI moves to ephemeral runners (fresh runner per job) as part of the import, before the combined repo goes public; until then one `bark-ci` account. |
| B1 | Queue agents move to a new user `bark-agent` with no sudo, its own Claude login and its own fine-grained GitHub token (contents and pull requests on the Bark repos, no admin, no workflow edits). Charlie creates the token and the Claude login (only he can); T3 does the rest while the queue is idle, with a rollback. |
| B2 | The runner removes a runner-made worktree 7 days after its PR merges or closes, or after a research item ends. Branches stay on GitHub. |
| B3 | Charlie signs up for one free Etherscan v2 key (covers BNB Chain and Base), stored in `~/.config/bark/` (never in repos or context); research items may use it read-only within the free limits. |
| C1 | Four.meme: read-only coverage stays. Curve trading only with a pinned disclosure on every curve token ("Venue admin: a 3-of-7 multisig can upgrade this contract and withdraw the BNB in the curve, with no delay"), the pause-on-change watcher live and the P8 net-receipt preview; first the probe passes CRITICAL review (fresh Opus plus Fable) and an EVM authority-watch spec is written. |
| C2 | The private alpha stays free and measures willingness to pay ("no target set", O6). The first paid product is a "Bark Pro" subscription with an AI research quota inside, tested at about $15 and $30 a month; creator add-ons second; API access to Bark's own data later under module J. Nothing is charged before a payment rail is decided at the public-launch gate. |
| C3 | Any share Bark takes of a creator fee, venue partner/platform fee or LP Fee Key is a Bark fee under F2: 0 by default; changing it is fee code that needs Charlie's sign-off. |
| C4 | Venue rebates are allowed only when they add no cost to the user, are disclosed and never affect routing (e.g. Meteora DBC referral paid out of the protocol fee). |
| C5 | Always free: warnings, evidence states (unknown, unavailable, observed), recovery, support, first-party alerts, creator AI assistance, basic trading and charting. A paid plan never gives rank, badges or trust signals. |
| C6 | Paid promotion: later, after launch, one separate, clearly labelled "Sponsored" slot, conduct-reviewed, never in organic, trending or risk surfaces. No paid ranking or boosts. |
| C7 | Queue now (docs/research only, no fee code): launch-venue fee config (DBC/LaunchLab 0 shares; decides the DBC minimum-fee question), alpha willingness-to-pay metrics, one legal question pack, the Four.meme follow-ups; the entitlement spec follows C5. |
| Settled | Approved as settled by T3: #57 relabelled `needs-attention`; the runner labels `ready-to-merge` only when CI fails on nothing but the trunk's known red gates (and keeps a PR `in-progress` while CI runs); bark-recon queue subjects limited to what gate 11 accepts; `bqueue start` in its own systemd scope; rev-bq-03 re-review of runner PR #1; BLOOM #66 and #68 `on-hold`; OpenCode paused until 14 Dec 01:02; #11 and #52 wait for their Fable reviews (P4); payment rail and the DBC fee floor deferred. |

- 2026-12-09 12:30 (Charlie): with no Fable 5.2 usage left this week, new queue items that would run on Fable run on **Opus 5.5 high**; their second reviewer stays Fable (it runs on Opus while the Fable limit lasts, then on Fable). Items already marked Fable-only (P4 re-reviews) still wait for the reset.

## Owner decisions 9 Dec 2026 (afternoon picks K1–K10)

Source: Charlie, 9 Dec 2026 about 14:00 Europe/Stockholm ("I approve all picks"), approving option A of every question in the doc "Bark owner decisions: 9 Dec afternoon" (https://claude.ai/artifact/KRqJ5t6pNUeAka3AZ4TBZE; its Q1–Q10 are K1–K10 here) and its "Settled without you" list. They change no fee code. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| K1 | BLOOM #84 (alpha metrics): the "interested in Bark Pro" opt-in is a separate, purpose-specific record with its own privacy-map row and notice; the alpha waitlist stays access-only. Settled together with legal Q05. |
| K2 | Meteora DBC under zero Bark fees: the creator takes the whole non-protocol share, shown as "creator fee 0.20% (venue minimum)"; F2's creator default of 0 applies wherever a venue allows it; Bark's share stays 0 (C3). Condition: first read Raydium LaunchLab's real `trade_fee_rate` on devnet (read-only); if it is not higher than DBC's, the question comes back. Configuration only. |
| K3 | OpenFour (Four.meme's newer product): the same gates as C1. Read-only now; trading only with a pinned authority disclosure on each token, the pause-on-change watcher and the P8 net-receipt preview, after CRITICAL review. |
| K4 | Four.meme disclosure text (replaces the C1 wording): "Venue admin: a 3-of-7 multisig can upgrade this contract and withdraw the BNB and tokens held by the curve, with no delay." |
| K5 | No equity, SAFE, convertible or token terms from grants, accelerators or funds for now. Only equity-free programmes, after their terms are verified. |
| K6 | Equity-free grants: prepare now, apply later. One research item verifies the unreadable terms (Superteam Earn, Solana, BNB) and drafts applications; Charlie applies after the B9 legal answers. |
| K7 | The legal question pack (BLOOM #85) gets one MiCA question (crypto-asset offers and white papers when users launch tokens) and one AML/KYC/sanctions-screening question before Charlie sends it. |
| K8 | No RPC-provider sign-ups now. Measure on keyless public endpoints and the Etherscan key first (B7, P9); revisit only if free paths fail. |
| K9 | bark-recon #48 (exec-01, merged before P4) gets a post-merge Fable review (`rev-fable-exec-01`) after the Fable reset; findings become normal follow-up PRs. |
| K10 | Reboot for the pending kernel update tonight at a quiet point: T3 stops new starts about 30 minutes before, reboots, and checks that the runner, CI runners and agents are back. |
| Settled | Approved as settled by T3: the staged `bark-agent` rollout (B1) without stopping the queue; the bark-agent token also covering bark-research; the Etherscan free-plan limits (B3); the rev-bq-03 runner fixes with rev-bq-04 queued; the CI areas-file test fix; fix items for BLOOM #84 and #85. |

## Owner decisions 9 Dec 2026 evening (D1–D6, CI runners, allowance)

Source: Charlie, 9 Dec 2026 about 15:40 Europe/Stockholm ("I approve all picks"), approving option A of every question in the doc "Bark owner decisions: 9 Dec evening" (https://claude.ai/artifact/5SYKLEygpYjT6QwvByvxbS) and its "Settled without you" list, plus three directions in the same message. They change no fee code. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| D1 | After a detected Four.meme (or any EVM venue) upgrade, read-only data (prices, charts, history) resumes right away with the banner "upgraded at <time>, under review". Quotes and trading stay paused until a CRITICAL-reviewed re-baseline merges. An authority change (owner, Safe owners or threshold, roles) pauses read-only coverage too. |
| D2 | The pinned Four.meme / OpenFour disclosure (replaces K4): "Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells, with no delay." |
| D3 | The legal question pack (BLOOM #85) also asks about the free RPC providers' terms (Pocket, Sentio, Tenderly, dRPC, NodeFlare; PublicNode "no standalone resale") and the Virtuals licence gap, before Charlie sends it. |
| D4 | T3 applies the free CPU fixes and brings an exact price for a larger netcup server. Nothing is bought without Charlie's yes. |
| D5 | Charlie adds **Actions: read** to the `bark-agent` fine-grained token, so agents can read CI logs and artifacts (read-only). |
| D6 | T3 removes leftover temp folders of finished items from RAM-backed `/tmp`; the runner sweeps such folders once they are 24 h idle. |
| GitHub | GitHub's own (hosted) runners are not used: the monthly GitHub usage limit is reached and Charlie does not add more. All CI runs on Bark's self-hosted runners on netcup (owner, 9 Dec ~15:40). |
| Allowance | **No Claude allowance may go unused before a weekly reset.** Use it for real value (more lanes, higher reasoning effort, work that otherwise waits), never to burn it. Run as many Claude lanes as the server takes without slowing the work; reduce lanes if it slows (owner, 9 Dec ~15:40). T3's implementation until 10 Dec 06:55: 10 Claude lanes, Opus and Fable at **xhigh** (temporarily lifting the 8 Dec 10:30 "high" rule until the reset), each agent limited to 8 CPUs, OpenCode-tier items waiting for the 14 Dec OpenCode reset run on Opus with a Fable second review. |

## Owner decisions 9 Dec 2026 late (Q1–Q5, lanes)

Source: Charlie, 9 Dec 2026 about 16:50 Europe/Stockholm ("I approve all picks"), approving option A of every question in the doc "Bark owner decisions: 9 Dec late" (https://claude.ai/artifact/PWow2Zw3xadRPkyx5fLkgd) and its "Settled without you" list, plus a lanes direction in the same message. They change no fee code. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| Q1 | BLOOM #93 (legal brief Q8/Q9) merges as is. A docs-only follow-up (`legal-01c-notice-draft`) brings `NOTICE-DRAFT.md` in line (reconstruction wording with the Wayback link, `public-docs/` split into the four Q9 groups, a CC-BY attribution placeholder); it merges before Charlie sends the pack to legal. |
| Q2 | Buy one netcup **RS 8000 G12.5** (16 dedicated cores, 64 GB, 1 TB NVMe, EUR 170.69/month on a 12-month term) as a CI-only server. Charlie orders it (only he can buy); T3 then moves all six CI runners onto it and gives the current server's CPUs to agent lanes. |
| Q3 | bark-recon CI: pull requests run Node 22 only and skip perf-budgets; trunk pushes and one nightly run keep Node 22 + 24 and perf-budgets. Every gate still runs on every PR. T3 makes the workflow change by hand (the agent token has no workflow rights), two reviewers (G10), Charlie's merge is the sign-off. |
| Q4 | bark-recon trunk (`frontier/round3b-2026-12`) gets a ruleset: no force-push, no deletion, changes only through a pull request (no required approvals, no required checks while the trunk is red). Done 16:52 (ruleset 29116905). Required checks follow with I5 after the import. |
| Q5 | From the 10 Dec 07:00 reset, Claude usage is **paced to the reset**: lanes (3 to 10) and effort move so weekly usage follows a straight line to about 100% at the next reset. Effort is high by default (8 Dec 10:30), xhigh for CRITICAL money, wallet and on-chain items and for everything in the last day if allowance is left. Fable stays on money and on-chain work. A runner item (queue-21) builds it; until it merges, T3 paces by hand. |
| Lanes | Run as many Claude and work lanes as the server takes **without slowing the work**; lower lanes (Opus or Haiku) if it slows. Priority: the most high-quality engineering output, in high volume and at high speed (owner, 9 Dec ~16:50; repeats 9 Dec ~15:40). |
| Settled | Approved as settled by T3: the rev-bq-04 runner fixes (`b9c2dc4`) with rev-bq-05 re-review; runner follow-ups queue-17, -18, -20; the hourly `/tmp` sweep (D6); no extra runners or lanes while CPU-bound; D5 verified; bark-recon #10 keeps its trunk CI. |

## Owner decisions 9 Dec 2026 night (M1–M14)

Source: Charlie, 9 Dec 2026 about 17:30 Europe/Stockholm ("I approve all picks"), approving option A of every question in the doc "Bark owner decisions: 9 Dec night" (https://claude.ai/artifact/K4MXqQ15YgYwRTKdxkoxrL) and its "Settled without you" list. They change no fee code. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision |
| --- | --- |
| M1 | Locked liquidity on a token page: **facts only**. Each lock or burn is listed with pool, share, unlock time, whether it can be cancelled and who holds the fee rights. No "safe" or "protected" badge (F4, C5). |
| M2 | Mint authority and Token-2022 facts (transfer fee, hook, delegate): **Bark's own slot-stamped mint-account read is primary**; GoPlus, RugCheck and Jupiter show as labelled second sources. Until private alpha these mainnet reads stay behind the `BARK_MAINNET_READ` opt-in (7 Dec Q8). |
| M3 | A provider's "malicious address" flag on a token authority shows as a **labelled provider warning** with its observation time, never as a Bark verdict, and with no automatic penalty (B11 governs penalties). |
| M4 | RugCheck becomes a second free Solana safety provider, shown as a labelled provider view. Bark's decoder takes facts only from its raw on-chain fields. Its terms go into the legal pack; nothing user-facing uses it before legal answers (B9). |
| M5 | Nothing outward about Bark's liquidity controller now. When the controller qualifies (F7), the token page publishes Bark's own on-chain way to verify the lock. Asking GoPlus or RugCheck to recognise it waits for the outside audit and Charlie's go-ahead. |
| M6 | Public EVM testnets (Base Sepolia, BSC testnet) count as devnet, with the Solana devnet discipline: caps, a plan approved by digest, Charlie's sign-off before the first send. Extends P6 to Base. |
| M7 | EVM test wallets are funded by Charlie by hand from official faucets: start 0.3 tBNB and 0.01 Sepolia ETH, cap twice the start, no automatic top-up, no sign-ups (K8). A wallet is made only when the EVM execution item is queued. |
| M8 | Venues with no testnet (Clanker v5, Four.meme, Aerodrome, Uniswap v4 on BNB): read-only on mainnet now (quotes, `tryBuy`/`trySell`, state, observed trades). Local mainnet forks come with the CRITICAL EVM execution build after the import, with the fork tool added through a supply-chain-checked PR. No Bark-deployed venue copies (P7). |
| M9 | Free keyless sources with unclear commercial terms (GeckoTerminal public API, GoPlus, the Clanker public API, public RPCs such as Pocket and Sentio) may be used for **internal research and qualification only**: nothing shown to users, every source recorded, no product code depending on them. Legal confirms each before private alpha (B9). |
| M10 | P4 scope: **every PR that changes money, wallet, on-chain or authority code, or the tests and review tests for them, gets one Fable review, whatever its routing.** The runner decides by the files the PR really changes, from one shared path list. |
| M11 | Fable is **paced to its weekly reset** like the main pool. Order: P4 re-reviews, then CRITICAL money, wallet and on-chain work, then second reviews. About 15% is kept for CRITICAL items until the last day, then used. The 7 Dec 17:22 "Fable at most ~50% of the weekly pool" rule is retired (Fable has its own weekly meter). |
| M12 | bark-queue `main` gets a ruleset like bark-recon's (Q4): no force-push, no deletion, changes only by PR. A small CI workflow runs the runner's tests on one extra self-hosted runner (user `bark-ci`); T3 writes it by hand, two reviewers, Charlie's merge is the sign-off. |
| M13 | The new CI server starts with a **fresh throwaway container per job** from day one; a service outside the containers registers them. Job types that cannot run in a container yet (for example Solana localnet) stay on one persistent runner until the import (A5). |
| M14 | OpenCode console: DeepSeek's Global region and the free models (training opt-in) both **stay off**. Nothing to change in the console. |
| Settled | Approved as settled by T3: Four.meme after an upgrade follows D1, and the newly found operator address goes into the authority-watch spec and the CRITICAL probe review; routing to a multisig-drainable curve follows C1/K3/D2; Base/BNB production data follows P9/K8 (sizing at alpha, like B4); no further free-key sign-ups (K8); bark-recon's secret scan keeps re-scanning the whole trunk history until the import; the API changelog base is fixed by the import; rev-bq-05's must-fix closed in `1cab78a` with rev-bq-06 re-reviewing; the runner ignores Python cache folders in its stray-file check (queue-17); lane pacing per Q5; the stale #11/#52 queue notes corrected; BLOOM #96 merged. |

## Ops changes 9 Dec 2026, 21:10-21:45 (server audit executor, for Charlie's 21:04 requests)

Charlie's rule from 21:04 (agreed T3 proposal, recorded here as asked): **decision batches stay small (at most about 5 questions per batch) and every money-path choice (fees, prices, plans, spend, custody, signing, on-chain authority) is put to Charlie one by one, never inside an "approve all picks" batch.** Option A is a recommendation, not a default; a pick that Charlie did not read is not an approval.

| # | Change (all backed up first; the runner code change reaches the running runner at its next start, the 10 Dec 06:56 reboot drain) | Where |
|---|---|---|
| L1 | **Load guard v2.** Root cause of the 9 Dec stall: the queue ran out of runnable items at 04:08 (all later items waited on merges, overlaps or Fable), and the old guard, which held every Claude start at over 1.5 load per CPU (1-minute load average, no hysteresis, checked before the real blocker), overwrote the real reasons with "server load very high" and wrote 25,000 log lines; from 07:18 to 12:21 nothing changed and nothing was runnable. New guard: real CPU pressure (PSI) and measured busy%, with hysteresis; holds only items that are otherwise ready; a throttle (one start per pool every 4 min still passes), memory under 1.2 GB the only hard stop; stable reason text. Setting `host_guard.enabled=false` restores the old one. | `bqueue.py` (branch `ops/2026-12-09-load-guard`, bark-queue PR #2, draft), backup `bqueue.py.bak-*-loadfix*` |
| L2 | **Start watchdog.** STATUS.md and `bqueue status` show host numbers, minutes since the last start and what each waiting item waits on; a STALL line after 30 min without a start while runnable items wait; `bqueue health`; cron watchdog flags a hung loop (heartbeat older than 10 min). | same |
| L3 | **cgroups.** `bark.slice` (weight 300), `bark-agents.slice` (MemoryHigh 12G, Max 16G), `bark-ci.slice` (10 CPUs, High 9G, Max 11G); new agent units run in `bark-agents.slice` with Nice=5, I/O priority 6, MemoryHigh 7G (settings `agent_user.extra_properties`, live now); the 7 CI runner services get `Slice=bark-ci.slice` drop-ins (30-slice.conf), which apply when they restart (the reboot). Backup of /etc/systemd/system in /root/bark-backups/20261209-2117. | /etc/systemd/system, settings.json |
| A1 | **OpenCode at highest reasoning:** kimi-k3.1-pro max, qwen4-max xhigh, minimax-m4 max, gemini-4-argon high (`provider/model#variant`; invalid variants are rejected, valid ones reach the provider; tested without spending: the OpenCode Go weekly limit answered). | bqueue.py OC_MAX_VARIANT, settings.opencode_variant |
| A2 | **No fast mode anywhere:** no `fastMode` setting for bark or bark-agent, no `--fast`, no fast env or managed settings; the runner passes only `--model fable|opus` and `--effort`. Verified. Effort is unchanged: the xhigh boost still runs until 10 Dec 06:55; Charlie has not decided xhigh vs high. | read-only check |
| A3 | **gh guard v2:** read-only allowlist; the old guard let `gh api -XPUT .../merge`, `--method=PUT` and `pr review --approve` through. Now bind-mounted over /usr/bin/gh inside the bark-agent sandbox and first on PATH for unsandboxed agents; real binary at /usr/local/libexec/bark-gh-real. Tested with harmless commands and a stub; nothing merged or approved. | /usr/local/libexec/bark-guard/gh, guard/gh, guard-gh/, settings |
| A4 | **More agents as bark-agent:** a clean, fully pushed adopted worktree continues as bark-agent (`agent_user.adopted`); programs/Cargo/Anchor items stay as bark until a smoke build passes (`agent_user.programs_enabled`, toolchain bound read-only, prepared); OpenCode items need the OpenCode service and bark-agent's own login (Charlie). Sudo for bark is untouched. | bqueue.py, settings |
| A5 | **K10 reboot** (10 Dec 06:56) now also waits (up to 60 min) for queue items and agents that run as `bark`, not only sandboxed units and CI jobs. Backup `/usr/local/sbin/bark-k10-reboot.sh.bak-20261209-2120`. | /usr/local/sbin/bark-k10-reboot.sh |
| A6 | **BLOOM routing:** the 8 Dec rule blocked all BLOOM code. Now `bloom_guard.mode=area`: BLOOM code is allowed except in trees bark-recon covers (packages/, programs/, apps/, review-tests/) until the import. `mode=docs-only` restores the old rule. | settings.bloom_guard |
| A7 | **Owners for the needs-attention PRs:** queued secrets-01-fix3 (#44), test-runner-01-fix3 (#65, now on Opus), docs-06-fix3 (#66, now on Opus), spec-evm-fee-disclosure-fix3 (BLOOM #94), rpc-01c-fix3 (#62). #12 is owned by fold-12b-astra-trunk-merge (waits for the #11 merge). | queue.tsv, prompts/, settings.overlap_ignore_by_item |

## Owner decisions 9 Dec 2026 22:28 (Charlie): model routing, Haiku, task ledger

| # | Decision | Where |
|---|---|---|
| R1 | **Fable only for hard money code and very hard engineering.** Slightly hard work goes to Opus 5.5 high. 14 unfinished Fable rows moved to Opus (gate-g2, prot-07, prot-08, prot-10, prot-11, rpc-01c-fix3, rev-fable-bq-07, both rev-fable-fourmeme, rev-fable-test-exec-02, rev-fable-fold-14, rev-fable-exec-01, rev-fable-fold-11b, rev-fable-prot-01); 9 kept on Fable (prot-02..06, prot-09, prog-01, fold-12b, prot-01b), plus held recovery-01 and devnet-02. Reasons per row in TASK-LEDGER.md. Running jobs keep their model. | queue.tsv (live 22:34, backup queue.tsv.bak-20261209-2234-owner2228-routing) |
| R2 | **Same-model review.** Claude work is reviewed by the Claude model that implemented it (Opus-built -> Opus, Fable-built -> Fable with the Opus stand-in while Fable is out). settings.second_review rows get a second fresh session of the implementing model instead of a Fable reviewer; M10's automatic extra Fable review is off. OpenCode work keeps Gemini Argon (owner 9 Dec, t164), plus Opus on money paths. All Claude runs on high (the xhigh boost set 9 Dec 15:40 still ends by itself 10 Dec 06:55). | code prepared: bark-queue branch ops/2026-12-09-owner2228-routing (settings review_same_model); NOT live until the post-restart apply |
| R3 | **Haiku retired.** 12 queued Haiku rows moved to Opus 5.5 high (live). New rows: Haiku refused; any Haiku row resolves to Opus (settings haiku_retired). No Haiku job was running at 22:30. | queue.tsv live; code prepared (same branch) |
| R4 | **Task ledger adopted** (append-only TASK-LEDGER.md + ledger/ledger.csv + TASK-LEDGER-RULES.md). Nothing is deleted; reuse before create; unique IDs; done needs a merged PR or a report; findings and proposals get a verdict within 24 h. The daily check (ledger/ledger_check.py) is not wired yet. | ~/bark-context/TASK-LEDGER.md, TASK-LEDGER-RULES.md, ledger/ |
| R5 | **v1 transaction read gap (BR-020) queued** as `v1read-01-tx-version` (Opus high, bark-recon, draft PR). `scripts/frontier/launchlab-observed.mjs` left out (open PR #12 changes it; ledger BR-020c). The transactionConfig reader (EOB-034) is ledger BR-020b, not queued. | queue.tsv, prompts/v1read-01-tx-version.md |
| R6 | **Pacer bq6-001 fix prepared:** claude runs with `--setting-sources user` in a bark-owned 0700 `state/pace-cwd` with its own TMPDIR; unit drop-in WorkingDirectory=/home/bark, PrivateTmp=yes. Not live yet. | branch ops/2026-12-09-owner2228-routing, OWNER-2228-APPLY.md |
| R7 | **36 unqueued report proposals:** triage proposed (keep 8, defer 26, drop 2), awaiting Charlie's confirmation; nothing queued. | ~/bark-context/ledger/PROPOSALS-TRIAGE-20261209.md |
| R8 | **Round-3 findings re-check** waits until #11 and #12 are folded; ledger row T:r3-findings-recheck. 7 queue rows that say done while their PR is open (recon #14, #58, #59, #60, #62, #68, BLOOM #94) are `open-pr` in the ledger; PRs and queue state untouched. | ledger.csv |

| R7 | **9 Dec 23:26 (Charlie): everything on Opus high right now.** The rev-fable reviews of #48 (rev-fable-exec-01), #11 (rev-fable-fold-11b) and #52 (rev-fable-prot-01), and all other rev-fable rows, run on Opus 5.5 high and count; the same-model review rule is disregarded for this time. Remaining queued Fable rows (prot-02..06, prot-09, prog-01, fold-12b, prot-01b) and held recovery-01 and devnet-02 moved to Opus. settings: review_same_model, haiku_retired and opus_for_fable_while_out = true; boost effort xhigh -> high (extra lanes unchanged until 06:55). rev-fable prompts got an owner note to review on Opus now. Backups: queue.tsv.bak-*-owner2326, settings.json.bak-*-owner2326, prompts-bak-20261209-2331-owner2326/. | live 23:28 |
| R8 | **9 Dec 23:26 (Charlie): proposal triage split approved** (8 keep, 26 defer, 2 drop). Nothing queued from it yet. | ~/bark-context/ledger/PROPOSALS-TRIAGE-20261209.md |
| R9 | **10 Dec 2026 00:00 (Charlie, t173u), recorded by T3.** (1) **#67 waiver approved** (decision one): one-off generator-only exception to Q2 for exactly the `BARK_BASE_REF` and `BARK_COMMIT_SCOPE_BASE` cells of `docs/review/attack-surface.md` (like N2/A6/A4). Applied 10 Dec 00:12 the way #69 was: settings `area_waivers["gate-rows-append-only"]` = that one path (gate 11), T3 commit `0c3b2a33` on #67 (generator output only, 2 lines; review-surface --check and commit scope pass locally), research review `rev-gate-rows-0c3b2a33` queued (Opus high, report only). Answers ledger OQ:1 (ledger not edited). (2) **#69 re-approved** (decision two): 60-min gates timeout + `docs/verification-local.md` sentence (waiver already recorded 9 Dec 21:45); rev-ci-04-869d4de8 found the code ready but CI at 869d4de8 red on gate 11 from before the waiver was published (F1): T3 re-ran the failed gates jobs of run 48407820687 at 00:13 (queued at 00:19). (3) **#14 and #56 "owner decision" labels:** Charlie asked how to answer. Answer: always in chat with T3; T3 records it here and applies it (the PR comment says the same). Both were already decided (#14: A2/A3; #56: A4); what is left on each is queue work, not a new question. (4) **Question 4 agreed:** cut the CI jobs per PR after the import; no second Claude plan until there is a new server. (5) **The two smaller questions are delegated to T3** (research-15 reading GitHub CI artifacts; keep or remove the unused `quoteBuyForBase`). (6) **Fix all open PRs**, including #44, the #11/#12 folds and getting #52 mergeable. Charlie still merges every PR. | settings.json (bak settings.json.bak-20261210-0010-t173), queue.tsv (bak queue.tsv.bak-20261210-0012-t173), prompts/rev-gate-rows-0c3b2a33.md, bark-recon #67 @0c3b2a33 |
| R10 | **10 Dec 2026 00:20-01:05, T3 applications of Charlie's t173u "fix all open PRs" (no new owner decision; all reversible; Charlie still merges everything).** (1) **Overlap rules:** settings `overlap_ignore_by_item` gets `"rev-fable-prot-*": [11, 12]` and `"rev-fable-fold-*": ["*"]`, mirroring the owner-approved `prot-*` and `fold-*` exemptions for the same PRs (the `rev-fable-` review items did not match them). Remove those two keys to undo. Effect: rev-fable-prot-01 (#52) started at 00:21; rev-fable-fold-11b and rev-fable-fold-14 are no longer held by PRs but wait for the running item rpc-01c-fix3 (#62). (2) **#44:** archive tag `archive/pr44-before-trunk-merge-f1e2d262` pushed, trunk `51446839` merged in with a plain merge commit `29efa4f6` (no rebase, no force-push, no conflicts, PR diff unchanged); local `check-all --from audit-status` on Node 22 at that head: all 41 gates ok, documentation selftests pass (the earlier failure was the old base, which lacked the ci-02 schema fix). state/secrets-01-fix3 reviewed-sha and pushed-sha rebound to `29efa4f6` (backups `*.bak-20261210-t173`). (3) **#61:** queued `spec-evm-authority-fix3` (Opus high, adopts #61's branch) for the round-2 blocking finding of spec-evm-authority-k3k4. (4) **research-15** queued as `research-15-gate-elapsed-from-artifacts` (Opus high, report only, `gh api` GET only); it ran and its report shows the artifact read access works. (5) **quoteBuyForBase: keep, queue nothing.** On the trunk it includes the LP fee (rf-venue-quotes, #18), is tested in packages/pumpswap/test/buy.test.ts and math.test.ts and pinned by review test CLAUDE-decoders-003; it has no production caller but is a public export. research-03 F2 is out of date. (6) **bark-queue:** no change to the live runner. Its bqueue.py and hooks/pace.py are byte-identical to the pushed branch `ops/2026-12-09-owner2228-routing` (6fcbc1c), which contains #1's head `0cfbdb20` and #2's load-guard; only settings.json, queue.tsv, queue-held.tsv and prompts are uncommitted live state. | settings.json (bak settings.json.bak-20261210-0020-t173b), queue.tsv (baks ...-0024-t173b, ...-0026-t173c), prompts/spec-evm-authority-fix3.md, prompts/research-15-gate-elapsed-from-artifacts.md |

## Owner decisions 10 Dec 2026 01:05-01:10 (batch 1, Money 1, #52; server and App held)

Source: Charlie in chat with T3, 10 Dec 2026 about 01:05-01:10 Europe/Stockholm. He answered each question in the doc "Bark owner decisions: 10 Dec" (https://claude.ai/artifact/58ix54whLWGZxgjTjQb6yD). Batch 1 (four non-money questions) came in one message. Each money question came in its own message, as the 9 Dec 21:04 rule requires. No fee code changes. Mainnet, custody, real funds and the merge rule are unchanged.

| # | Decision | Applied |
|---|---|---|
| Q1 (A) | bark-queue PR #1 (runner): **fix, then merge.** One fix item closes the open must-fixes from rev-bq-07 and rev-fable-bq-07. One fresh review checks it, then #1 is labelled `ready-to-merge`. #2 (load guard) and the 22:28 routing branch follow as their own small PRs. Nothing more is added to #1. | Queued `queue-22-pr1-mustfix` (Opus high; base `runner/2026-12-08-batch2`, so its draft PR holds only the fixes; overlap ignore [1, 2]). |
| Q2 (C) | Finding web-embed-cli-006: bark-recon's browser tests (`test:browser`) run **in the nightly trunk run only**, after the #11 fold. If they need a browser download, it comes in a supply-chain-checked PR (as M8). | T3 task, done by hand together with the 9 Dec late Q3 nightly-run workflow change (agents have no workflow rights). Ledger T:ci-browser-nightly. |
| Q3 (A) | Grant open-source component (Q-GV2): **only the token-facts reader** (a slot-stamped mint and Token-2022 fact reader with observed, unknown and unavailable states). It is released only after the B9 legal answers and a clean O7 licence gate. The "Outcome unknown. Don't retry." checker is not published before the outside audit. | Recorded; the grant drafts name the reader. |
| Q4 (A) | CI runner registration (Q-a, for M13): **a GitHub App** with only Administration and Metadata permissions, 1-hour tokens, and its key only on the CI server. **Not created yet** (Charlie, 10 Dec): the App is made only when the CI server plan goes ahead. | Recorded only. |
| Server | **Do not buy or order any server.** Charlie and T3 plan the server together later. The 9 Dec late Q2 purchase (RS 8000 G12.5) is **on hold** until that plan. M13 and the container design (res-ci-container-runners) wait with it. | Recorded; nothing ordered. |
| Money 1 (A) | Launch venue under zero Bark fees (K2, which came back because LaunchLab's devnet fee is 0.25%, equal to DBC's floor): **Meteora DBC is the default**. The creator fee is shown as "creator fee 0.20% (venue minimum)". Raydium LaunchLab (platform 0, creator 0, full burn) is the fallback, as in R3. Condition: DBC is invoked as deployed, with no code copied, and only after legal confirms invocation (R3, B9). If legal says no, LaunchLab becomes the default. This is configuration only; Bark's share stays 0 (F1, C3). | Recorded. Specs follow K2 as approved. |
| #52 (A) | bark-recon #52 **merges as is**. The sniper slippage cap (`packages/execution/src/sniper.ts` accepts up to 100,000 bps; N7 says 10,000 bps everywhere) is fixed in **prot-01b** before the Q14 fence can ever open. | #52 marked ready and labelled `ready-to-merge` (Rebase and merge, N4). prot-01b got `sniper.ts` in its areas and a prompt section (refuse 10,001 bps, accept 10,000, protected-changes row). |

Still open, each to be asked one at a time: money questions 2-10 in the doc. Question 11 (the server purchase) is replaced by the hold above. After those come the non-money batches (private alpha parts 1 and 2, then the leftovers).

## Owner decision 15 Dec 2026 (open-source code may be copied)

Source: Charlie, 15 Dec 2026 (message t250u, relayed by T3): "let's change that rule that doesn't allow us to automatically take code from open source projects. We should be able to do that. Any code that could be applicable, either with or without change, depending on what we deem it needs to have, should be able to be automatically added if it's open source." Full rule: [ADR 0015](../../adr/0015-open-source-code-adoption.md).

| # | Decision |
| --- | --- |
| OS1 | Copying source is not adding a dependency. ADR 0001, AGENTS.md and the "no new package dependencies" line in queue prompts limit the npm dependency closure only; they never banned copied source. Copied code must not bring a new third-party package with it. |
| OS2 | Applicable code under MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0 or 0BSD (the licence gate's list) may be copied or adapted in an ordinary task PR without asking Charlie. Conditions: licence read from the upstream licence file at a pinned commit, https source and commit pin and file hashes recorded, upstream notice kept (Apache-2.0: NOTICE text and a statement of changes), register entry (a `vendor/` directory with a JSON `NOTICE` row per file until a gate lane exists), no network or telemetry or secrets, only what the task needs. |
| OS3 | No review discount: adopted code is reviewed at the tier of what it does (money, wallet, on-chain and security stay CRITICAL), and the reviewer checks the pin, the licence file and the register entry. |
| OS4 | Stop and ask Charlie: MPL-2.0, LGPL, EPL, Ms-PL, CC-BY (code), Unlicense, CC0, a declared licence with no licence file, custom licences (for example Orca Whirlpools, Metaplex), unknown provenance. |
| OS5 | Never copied: GPL and AGPL (Raydium SDK V2, Yellowstone gRPC, PancakeSwap GPL venues stay invoke-only, P7), SSPL, BUSL and other source-available licences, non-commercial and no-derivatives licences (the Meteora on-chain program repositories stay held, 6 Dec N2), leaked or proprietary code, AstraSol source. Copyleft would force Bark to publish its source; non-commercial terms forbid its business. Reading such code stays allowed. The forbidden-source gate is unchanged. |
| OS6 | Replaces the case-by-case licence clearance of 6 Dec decision N2 (#6) for the six licences in OS2 only. 6 Dec N3 (#11, CC-BY documentation) and the B9 legal gate for any public release are unchanged. Own code stays all rights reserved. No gate script, workflow or CI file changes with this decision; a licence-gate lane for adopted code next to package source is a separate follow-up item. |

## Owner decision 24 Dec 2026 06:50 (bridge custody and provider order)

Source: Charlie, 24 Dec 2026 06:50 CET (relayed by T3).

| # | Decision |
| --- | --- |
| BRIDGE1 | Bridging may use only bridge escrow the user can recover. Bark takes no custody. Whether escrow that needs validator signatures to unlock counts as recoverable, and whether a refund in a different token is acceptable, remain open. |
| BRIDGE2 | Mayan Swift is the first bridge provider, and deBridge DLN is the second. This approves scope only: live bridging, signing, custody and mainnet sends stay gated, and provider terms need the B9 legal gate before anything user-facing. |

## Owner decisions 10, 19, 23 and 27 Dec 2026 (merge permission, queue prompts, models)

Source: Charlie, on the dates below, relayed by T3 through queue item `claude-md-decisions-index` and recorded here on 29 Dec 2026. The relay gave dates and times but no exact quotes, so the rows are summaries and not Charlie's own words.

| # | Date | Decision |
| --- | --- | --- |
| MERGE1 | 10 Dec 2026 01:21 | T3 may merge any PR labelled `ready-to-merge` with green CI. If T3 is unsure, it leaves the PR to Charlie. |
| PROMPT1 | 19 Dec 2026 19:15 CET | Only T3 and Bark — Research & Engineering Intelligence write bark-queue prompts. Claude Code, Codex and OpenCode never write them. |
| MODEL1 | 23 Dec 2026 06:21 and 06:24 CET | Zero Sonnet 5.6. Claude lanes use Opus 5.6 only: C1 and C2 at `high`, C3 and C4 at `xhigh`. Selective `max` is only for tagged security, protected-region or deep-architecture C4, with max_tokens 128k and a lane timeout of at least 90 minutes. Verification and review run on Opus 5.6 `xhigh`. |
| MODEL2 | 27 Dec 2026 | Zero Fable. C5 gets an Opus 5.6 `xhigh` review. C6 and CRITICAL get a double review: Opus 5.6 `xhigh`, then Astra 6.3 `xhigh`. |

Effects on earlier rows (newest wins):

- **Merging.** MERGE1 replaces "only Charlie merges" (standing rows, 7 Dec 17:26 #3) for T3 only. The rules files also ask T3 for clean reviews on the exact head. For CRITICAL work, a T3 merge on those terms can stand in for Charlie's named sign-off. It never covers fee changes (F-all, 8 Dec), mainnet, custody, real funds or spending money, which still need Charlie. Every other agent still never merges, and no agent approves an owner-merge ask or pushes to `main`.
- **Models.** MODEL1 and MODEL2 replace every earlier choice of Fable, Sonnet, Haiku or Opus 5.5 for a seat, the 22 Dec seat table and the "`max` is never used" rule of 7 Dec 20:24. Only the model changes. The steps those rows require stay: two independent reviewers for CRITICAL work, separate test-only money checks and the named sign-off.
- **Rules files.** `CLAUDE.md` no longer imports this log. It carries an active decisions index that links here, and `scripts/bark_rules_contract.py` checks the index. A new decision that every session must know goes into both.
