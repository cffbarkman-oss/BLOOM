# Decisions log

Binding for every pipeline seat. Newer owner messages supersede older rows when they conflict. Times are Europe/Stockholm.

## Standing engineering rules

| Date | Decision | Reason / source |
| --- | --- | --- |
| Standing | The living base is `workstreams/ps04-integration-2026-10-26`, never stale `origin/main`. | Integration is the admitted history. `main` is not the merge target for this work. |
| Standing | Agents never merge pull requests, never approve an owner-merge ask, and never push to `main` or to the integration branch. | Only Charlie merges. Pipeline stops at the owner-merge ask and leaves it waiting, or answers only with non-approval (for example `hold`). |
| Standing | Implementer opens a **draft** PR with a short summary. Charlie's merge is the approval. | Established implementer-PR flow, reconfirmed 4 Dec 2026 as Charlie merged #43, #44, #45 and #46 himself. |
| Standing | Do not close stale PRs unless Charlie already did. | Owner hygiene. Charlie closed #11 and #22 on 4 Dec 2026. Leave #5–#10, #12, #23, #26, #28, #29 unless he acts. |
| Standing | Do not invent GitHub Issues. | Existing issues are the record. |
| Standing | Do not use CONTROL App credentials. Netcup T3 is the CONTROL seat. | Separate from the historical CONTROL App. |
| Standing | Do not touch bark-recon, or Codex jobs on this server, from the BLOOM pipeline. | Different repo / different jobs. |
| Standing | No custody, live trading, signing, seed or private-key access, and no silent mock-as-live data. AstraSol and FootballOS stay out of this repo. | Product and safety boundary. |
| 2026-12-04 13:12 | Charlie approved a chained RUNTIME-ASSEMBLY for #45 (new `app.js` / `index.html` bytes; `server.mjs` left at integration-tip bytes). | One-time amendment that unblocked the clock PR. |
| 2026-12-04 13:32 | **Standing chart-manifest rule:** chart-study PRs may add their own new chained RUNTIME-ASSEMBLY manifest re-pinning changed chart files; Charlie's merge of that PR is the approval. Record the rule in the new manifest `ownerDecision` / `reason` and in the PR body. Do not edit historical manifests or `REUSE-RECORD.json`. Leave `server.mjs` unchanged unless a later owner decision says otherwise. Prefer a testable module inlined into already-served `app.js` rather than a new static route. | Owner standing rule, 4 Dec 2026 13:32 Europe/Stockholm. First used on #46 (`RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json`). |
| 2026-12-04 14:09 | Broad permission (pt70u) to set up the T3 workflow so every worker that needs it has context and decisions, ready for high-quality, high-volume, high-speed engineering. A full ChatGPT export will arrive later and should be ingested through `imports/`. | Owner message t70u. This does **not** lift money-path, frontier, T008, or AUT-1 holds, and does not authorise agents to merge. |
| 2026-12-04 14:09–14:10 | Charlie marked #45 ready and merged it into integration (merge commit `438d4b6d`). #46 had already been merged into the clock branch (`feed0a56` at 14:07:22), so the clock and the log-scale guard are both on integration. | pt71u; `gh pr merge 45`. |
| 2026-12-04 | **Stacked PRs must re-target `workstreams/ps04-integration-2026-10-26` once their base merges.** Avoid stacking where possible. Prefer independent branches from current integration, each in its own worktree. | Volume rule, recorded with the context pack. |
| Standing | Pro pacing: do not **launch** a new pipeline run when the Claude Pro session is above 60%. In-flight runs may finish. Resume launching after the session reset. Check `claude -p "/usage"` on netcup. | Owner cap for this bot. 4 Dec 2026 session reset 15:20 Europe/Stockholm; week reset 10 Dec 2026 07:00 Europe/Stockholm. |
| Standing | One automatic fix round when CI is red (implementer waits for required checks and, if red, pushes one fix; if CONTROL still sees red CI, the pipeline runs one `implement-ci-fix` plus re-review). Review-driven fixes remain max two rounds, then stop. | Volume pipeline rule, 4 Dec 2026. |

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
