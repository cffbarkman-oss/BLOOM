# State snapshot

Taken **4 Dec 2026, 14:15 Europe/Stockholm**. Refresh after owner merges.

## Current trunk (updated 7 Dec 2026 19:30 Europe/Stockholm)

- Living base: `main` at `1066df40` — *Merge pull request #52 from cffbarkman-oss/docs/bark-rules-2026-12-07* (GitHub mergedAt 19:14:28 Europe/Stockholm). Owner decision 7 Dec 2026 17:26 #2: new `main` was cut from `workstreams/ps04-integration-2026-10-26`; old `main` is archived as `archive/bloom-old-main` (`a1eb2d0d`). Open new work against `main`.
- The context pack lives at `docs/bark/context/` on `main`. The netcup live copy `/home/bark/bark-context/` carries the newest dated decisions pending merge.
- Current runtime-assembly admission: `RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json` (previous: `RUNTIME-ASSEMBLY-CP-C03-CLOCK.json` @ `8719151e`).
- `chart-study/server.mjs` sha256 remains `065479f959d1586057abaadf40b35c2eb140d9b948f1a8b7ac6074a7be699627`.

## Recently merged

| PR | Title | Merged (Europe/Stockholm) |
| --- | --- | --- |
| #53 | ci: netcup self-hosted runner | 7 Dec 18:49 |
| #51 | ChatGPT-history decisions; CLAUDE.md/AGENTS.md wired to the pack | 7 Dec 19:14:10 |
| #52 | Short Bark rules; V2 cutover retired | 7 Dec 19:14:28 |
| #47 | Context pack | 4 Dec 14:56 (into integration, now on main) |
| #48 | DOCS-RESTORE | 4 Dec 14:59 |
| #49 | CH03-SUBSECOND | 4 Dec 15:01 |
| #46 | CH03 log-scale guard | 4 Dec 14:07:22 (into the clock branch) |
| #45 | CP-C03 display clock (carries #46) | 4 Dec 14:09:48 |
| #43, #44 | Docs / deferred-backlog review pilots | 4 Dec late morning |

## Open pull requests

| PR | Base | Status | Note |
| --- | --- | --- | --- |
| #50 | integration (`workstreams/ps04-integration-2026-10-26`) | draft, MERGEABLE | CH03-DST tests. Chart UI queue is paused (17:26 #4). Still aimed at the old integration branch, not `main`. |

Hygiene PRs #5–#9, #12, #23, #26, #28 and #29 were closed 7 Dec 17:30 after archive (see [ARCHIVE-SHAS.md](ARCHIVE-SHAS.md)). #10 was closed 7 Dec 19:14:30 after the new `main` landed.

## Open issues

| Issue | Title | Pipeline? |
| --- | --- | --- |
| #14 | Workflow V2 construction and readiness gates | Background only |
| #34 | 004 buy/sell recovery fixtures | **No** (money; folded into bark-recon by mapping only, 17:26 #5) |
| #39 | T008 workflow test discovery | **No** (frozen; archive-then-close was authorised 17:26 #5) |
| #40 | AUT-1 packet delivery | **No** (paused) |

## Pipeline (updated 7 Dec 2026)

- Workflow: `bark-pipeline` on netcup (`/home/bark/.t3/workflows/bark-pipeline.js`), project `/home/bark/code/BLOOM`.
- Pacing (owner decision 7 Dec 2026 22:29, supersedes 17:26 for the queue): no manual 75% stop; Claude items pause at Claude's limit and resume at reset; slots: Claude 3, OpenCode Go Plus 4. The old Pro session cap no longer applies.
- Effort routing (owner decision 7 Dec 2026 20:24, supersedes 19:31 and 19:05): Fable 5.2 and Opus 5.5 run at xhigh (max never used); Sonnet is no longer used; routine volume work uses OpenCode Go `opencode-go/kimi-k3.1-pro`, reviewed by Opus 5.5 xhigh. Queue: `~/code/bark-queue` (`bqueue`), claims in QUEUE.md, 10-PR brake and STOP file (20:18).

## Worktrees on netcup (do not delete others' trees)

Shared checkout: `/home/bark/code/BLOOM`. Feature trees exist for clock, log-scale, deferred-test, netcup-note, workflow-v3, rules, and others. New work uses a **new** worktree from current `main`.

## Update 7 Dec 2026 17:25 Europe/Stockholm

- Integration head at that time: `64bcd905` (#47 context pack, #48 DOCS-RESTORE and #49 CH03-SUBSECOND merged by Charlie). #50 CH03-DST was (and remains) an open draft.
- ChatGPT export ingested (t96u): BLOOM draft PR #51 (CHATGPT-HISTORY-DECISIONS.md, 5–7 Dec owner decisions in DECISIONS.md, CLAUDE.md/AGENTS.md wired to the pack). bark-recon draft PR #13 adds the pointer CLAUDE.md/AGENTS.md (base frontier/round3b-2026-12). The live pack was synced from #51.
- User-level `~/.claude/CLAUDE.md` imports README, DECISIONS and VISION from `/home/bark/bark-context/`; checked with a headless claude -p run.
- 7 Dec 2026 17:22: Charlie's conflict answers recorded on #51 (commit c903bba3): Solana then Base/BNB, BTC/ETH long-term; zero-fee from day one (0.68% / 6 Dec #5 under review, no fee-code change); H22 demo dropped; H26 eval-only; H25 no-overlap dropped; Ultra routing replaces the 60% Pro cap. Live pack re-synced.
- Superseded for trunk/PR status by the 19:30 update above: #51 and #52 have since merged to `main`.
