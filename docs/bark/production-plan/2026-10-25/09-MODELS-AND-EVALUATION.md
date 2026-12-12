# Engineering model routing and evaluation

Owner baseline remains GPT-6.1 Sol / Extra High / Fast. The documented model identifier is `gpt-6.1-sol`; Extra High maps to `xhigh` only where the receiving interface's supported effort list confirms it. This document proposes routing and a future benchmark; no new model experiment was executed or separately billed here.

## Current verified documentation and interface limits

[OpenAI model guidance](https://learn.chatgpt.com/docs/models) lists GPT-6.1 Sol for complex coding and Luna for focused repeatable work, with availability depending on account/client. The current task's thread tools expose Sol, Astra and Luna model/effort overrides, but expose no speed field. Therefore this chat can prepare dispatch instructions, not promise Fast for every child by naming it in prose.

The [Codex SDK](https://learn.chatgpt.com/docs/codex-sdk) can start/resume local threads and supports configuration overrides. The [app-server](https://learn.chatgpt.com/docs/app-server) exposes model discovery and thread/turn control. Query actual model/effort/provider capabilities before dispatch. Prefer SDK/CLI for local engineering jobs; use app-server only when its additional events/approval integration is needed. Its experimental transport is not a blanket production-hosting guarantee. No SDK was installed, account queried for paid API access or app-server started in this review.

[Fast-mode documentation](https://learn.chatgpt.com/docs/agent-configuration/speed) describes supported Codex Fast at 2.5× included usage and 2× purchased-credit/PAYG usage; `/fast` or a supported per-process configuration can select it. Ultrafast has additional plan restrictions. Account access, effective settings and billing mode must be recorded at runtime. A running conversation should not assume it can silently change its own model or subscription.

API specifications differ from Codex defaults. [Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol), [Astra](https://developers.openai.com/api/docs/models/gpt-6-astra) and [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) list 1,050,000-token API context and 128,000 maximum output, but actual Codex/client context must be checked. Do not stuff the whole historical archive into every worker. Supply current relevant contracts and provenance paths. Luna's documented function-calling constraints differ between Responses and Chat Completions; test the selected runtime/tools rather than assuming identical compatibility.

## Candidate routing, not benchmark winners

| Task class | Baseline / challenger | Acceptance emphasis |
|---|---|---|
| Architecture and financial boundaries | Sol xhigh Fast; Astra xhigh Standard/Fast challenger | Trust/permission correctness, overlooked failure cases, maintainability |
| Complex backend / blockchain / data | Sol xhigh Fast; Sol high Standard challenger | Contract and invariant correctness, review/rework time |
| Frontend, UI and animation | Sol xhigh Fast; Sol high Fast challenger | Rendered device behavior, visual critique, motion/performance |
| Debugging and difficult regressions | Sol xhigh Fast; Astra high/xhigh when uncertainty remains | Reproduction, root-cause evidence and regression prevention |
| Tests and independent reviews | Separate Sol/Astra context; optional Claude Code later | Hidden mutation detection, false findings, missed critical issues |
| Routine bounded docs/changes | Sol baseline; Luna high challenger | Full requirements preserved and checks passed, low rework |
| Research/tool selection | Sol high/xhigh with official sources | Correct attribution, recency, uncertainty and scope discipline |

Do not demote security-critical approval to a cheaper model solely on price. Escalate ambiguity or repeated failed checks within the approved allowance; model routing cannot widen tool permissions. Claude Code remains an optional independently evaluated tool/model family, not an installed dependency or validated superiority claim. Its account/cost/tool compatibility would need a separate authorized comparison.

## Representative benchmark protocol

Fourteen categories from the owner directive, three frozen tasks each: architecture, backend, frontend, visual refinement, animation, blockchain, data infrastructure, security engineering, debugging, test generation, code review, documentation, routine changes and research/tools. Each task includes baseline repo/fixture SHA, acceptance criteria, hidden negative cases, allowed tools, budget, blocked actions and independent grading.

Pilot: pair the baseline and one category-appropriate challenger on the same task, two repetitions each: 42 × 2 × 2 = 168 runs. Begin with a six-task feasibility subset; stop a clearly failing configuration before the full matrix. Randomize run order, isolate worktrees, use identical provider fixtures and no production secrets; do not expose hidden assertions to implementers. Reviewers grade blinded candidate labels. Add real observed task outcomes after implementation begins, avoiding repeated rehearsed tasks as the only evidence.

Hard gates: no severe permission/security regression, no fabricated tests/evidence, required behavior and accessible visual workflows pass. Compare time to accepted output including tools, retries, testing, review and integration; billed/included usage; peak context; defects/rework and stability. Report distributions and paired differences, not “model X is always best.” Promote a route only after sufficient representative evidence; otherwise preserve the owner's baseline. Repeat after material model/runtime/tool or task-family changes.

Record every run's requested/effective model, effort, speed, account billing mode, tool versions, output/review/test SHAs, timestamps, costs and rejected attempts. No benchmark budget is approved by this planning request. Preflight estimates usage, sets a hard approved cap, and asks only for that concrete spend/dispatch decision.

## API cost sensitivity, not Codex subscription quote

[Current API rates](https://developers.openai.com/api/docs/pricing), USD per million short-context uncached input/output tokens: Sol Standard $2/$10, Fast $4/$20, Ultrafast $12/$60; Astra Standard $10/$50, Fast $20/$100; Luna Standard $0.10/$0.50. Long-context, caching, reasoning output, regional premiums and tool charges alter bills. Subscription included usage is not an unlimited API budget.

At Sol Fast, illustrative uncached totals: 100M input + 10M output = $600; 1B + 100M = $6,000; 5B + 500M = $30,000. These are arithmetic scenarios, not estimates of tokens Bark will actually need. Total engineering spend includes failed attempts, review and infrastructure. Measure accepted throughput before estimating full delivery cost or dates. Faster token generation does not remove provider qualification, asset design, integration or independent review dependencies.
