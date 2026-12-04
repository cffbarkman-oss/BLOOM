# State snapshot

Taken **4 Dec 2026, 14:15 Europe/Stockholm**. Refresh after owner merges.

## Integration

- Branch: `workstreams/ps04-integration-2026-10-26`
- Tip: `438d4b6d6b937451bac5ef59cf5ed19d07e62821` — *Merge pull request #45 from cffbarkman-oss/feat/cp-c03-display-clock-v2* (commit time 14:09:46 Europe/Stockholm; GitHub mergedAt 14:09:48 Europe/Stockholm).
- #46 was merged into `feat/cp-c03-display-clock-v2` at `feed0a56` (14:07:22 Europe/Stockholm), so both the clock and the log-scale guard are on this tip.
- Current runtime-assembly admission: `RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json` (previous: `RUNTIME-ASSEMBLY-CP-C03-CLOCK.json` @ `8719151e`).
- `chart-study/server.mjs` sha256 remains `065479f959d1586057abaadf40b35c2eb140d9b948f1a8b7ac6074a7be699627`.

Do not treat `main` as current.

## Recently merged

| PR | Title | Merged (Europe/Stockholm) |
| --- | --- | --- |
| #43, #44 | Docs / deferred-backlog review pilots | 4 Dec late morning |
| #46 | CH03 log-scale guard | 4 Dec 14:07:22 (into the clock branch) |
| #45 | CP-C03 display clock (carries #46) | 4 Dec 14:09:48 |

## Open pull requests

| PR | Base | Status | Note |
| --- | --- | --- | --- |
| #29 | integration | draft | T008-related CI Python 3.14. Hold. |
| #28 | integration | draft | T008-related generator parity. Hold. |
| #26 | integration | draft | Isolated CI imports. Hold. |
| #23 | integration | ready, historically conflicting | Hold. |
| #12 | integration | draft | Superseded CP-C03 candidate. Recommend Charlie close. |
| #10 | `phase-a/bark-foundations-2026-10-25` | draft, MERGEABLE | Living stack. Do not merge to `main`. |
| #5–#9 | historical docs stack | draft | Leave. |

This context-pack PR, once opened, should be added here.

## Open issues

| Issue | Title | Pipeline? |
| --- | --- | --- |
| #14 | Workflow V2 construction and readiness gates | Background only |
| #34 | 004 buy/sell recovery fixtures | **No** (money) |
| #39 | T008 workflow test discovery | **No** (frozen) |
| #40 | AUT-1 packet delivery | **No** (paused) |

## Pipeline / Pro (at pack authoring)

- Workflow: `bark-pipeline` on netcup (`/home/bark/.t3/workflows/bark-pipeline.js`), project `/home/bark/code/BLOOM`.
- Waiting owner-merge asks (do not approve): `914e05a9…` (#45 amendment) and `66b700c8…` (#46). Charlie already merged both PRs; `hold` is the only non-approval cleanup if an ask is cleared.
- Claude Pro (netcup, just before this pack): session 50%, week 14%. Session reset 4 Dec 2026 15:20 Europe/Stockholm; week reset 10 Dec 2026 07:00 Europe/Stockholm. Do not launch new runs above 60% session.

## Worktrees on netcup (do not delete others' trees)

Shared checkout: `/home/bark/code/BLOOM` (keep on integration; was behind origin until a later fast-forward). Feature trees exist for clock, log-scale, deferred-test, netcup-note, workflow-v3. New work uses a **new** worktree.
