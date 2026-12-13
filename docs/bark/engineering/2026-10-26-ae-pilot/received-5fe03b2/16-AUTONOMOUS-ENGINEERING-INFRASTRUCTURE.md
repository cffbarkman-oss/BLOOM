# Autonomous engineering infrastructure — integrated strategy addendum

26 October 2026. **Planning completed; proposed infrastructure is not implemented, installed, deployed or benchmarked.** This is section 16 of the existing production plan, not a replacement product roadmap. [Exact owner request](autonomous-engineering-2026-10-26/OWNER-REQUEST.txt).

## Decision and current authority

**Improve the existing WORKING pipeline and add a thin official Codex SDK execution adapter only after approval. Do not adopt a complete agent framework now.** Keep one coordinator/integrator, up to two implementers when independent work exists, and an independent reviewer. Reuse existing task IDs, branches, tests, accepted components and source records. Do not build a new dashboard, generic agent marketplace or second queue.

The immediate delivery problem is reliable progression from accepted work to the next eligible requirement, including recovery and evidence capture. More tools or agents do not establish that capability. Start with transactional ownership, observable execution, meaningful tests and exact-commit acceptance. Add infrastructure only when an identified failure or measured bottleneck justifies it.

Current precedence:

- Bark is the owner's primary autonomous product priority. Preserve AstraSol's code, services, credentials, data, experiments, ownership and permissions. Check authorized shared-capability descriptions before any overlapping intelligence work; unknown ownership blocks that subsystem, not unrelated Bark work.
- **Capable standalone launchpad first, token marketplace second; research/tools store much later.** Preserve both curve and direct-funded launch paths, full creator-to-trader requirements, Candidate A protections, provisional Configuration A, accrued beneficiary rights and existing pilots. The older Phase F deferral elsewhere in this package is historical and superseded by the [launchpad-first direction](../../OWNER-DIRECTION-2026-10-25-LAUNCHPAD-FIRST.md) and [first-release approval](../../first-release-sequencing-approval-2026-10-26/README.md).
- [PS10](../../owner-decision-reconciliation-2026-10-26/PS10-HANDOFF.txt) removes product/architecture/engineering time ceilings and their associated outer stop. Estimates guide delivery; they are not stopping allowances. Spending, new resources, sensitive financial execution, deployments, merges and other material permissions are still distinct.
- This assignment authorizes planning edits only. Existing authorized product engineering continues; proposed infrastructure tasks below remain unadmitted. No model switches, inference experiments, installation, service provisioning, credential handling or execution migration occurs here.
- Legal work remains with the hired team. Neodyme/Sec3 are a shortlist, not an appointed security reviewer. Three months is the operating-runway planning target, with a six-month comparison. No funding, prices, signer arrangements or live-readiness evidence is inferred.
- Codex/GPT is the engineering platform for this assignment. Claude Code and Grok coding collaboration are excluded, including the older optional cross-provider benchmark proposal.

## A. What exists, and what this adds

The [current engineering audit](../../owner-decision-reconciliation-2026-10-26/AUTONOMOUS-ENGINEERING-AUDIT-2026-10-26.txt) records a published dependency queue, two owned worktrees, separate review, meaningful local tests and accepted integration evidence. It also records premature stopping, capacity incidents, incomplete lifecycle/usage telemetry and unproven fully unattended recovery. Absence of PR-triggered runs in a limited query does not establish absence of CI.

At this planning check, WORKING's existing turn was active, reporting a frozen context contract ready for independent review and continuing chart failure/resource checks. This is current activity evidence, not acceptance of those candidates. Published reference: [PR10 at 91b5efb6](https://github.com/cffbarkman-oss/BLOOM/blob/91b5efb6a36db894c7bf6d45a97400213def7821/docs/bark/workstreams/2026-10-26-ps10/TASK-REGISTER.json). Do not interrupt those owners or replace their in-flight queue.

Recommended architecture:

```mermaid
flowchart TD
  S[Approved versioned requirements and decisions] --> W[WORKING: sole coordinator and integrator]
  W <--> Q[Existing task register plus durable execution journal]
  W --> C[Official Codex SDK adapter]
  C --> A[Owned worktree A]
  C --> B[Owned worktree B when independent]
  A --> T[Deterministic checks and frozen artifacts]
  B --> T
  T --> R[Independent reviewer on exact candidate]
  R --> I[Integration branch and changed-boundary checks]
  I --> Q
  Q --> W
  W --> G[Owner decision only for material authority or scope]
  Q --> E[Small event and usage reports]
```

There is one logical queue. Git remains authoritative for approved specifications, decisions, task definitions and published acceptance evidence. Initially WORKING is the single state writer. The proposed runtime journal supplies transactional claims, attempts, leases and an outbox on the same approved host; task IDs and published receipts are projections of that journal, not independently editable competing records. A local SQLite journal is a bounded starting design for one host, using a maintained existing binding compatible with the selected Node runtime. Do not place it on shared network storage or use Git pull/push as a distributed lock. If existing persistence already satisfies the contract, extend it instead of adding SQLite.

**Interface choice:** use the TypeScript Codex SDK for bounded coding jobs, streamed events and resumed local threads. Official docs distinguish this from App Server, which supports richer clients with approvals, history and events. The SDK fits a small coordinator without a custom chat interface. Python is also officially available; do not add a second runtime just for it. [Official SDK documentation](https://learn.chatgpt.com/docs/codex-sdk).

App Server is an optional adapter for a demonstrated SDK gap, not another daemon to install by default. Its documented command/WebSocket interface is experimental; do not expose a remote unauthenticated listener or build an unattended production dependency around it without separate qualification. `thread/read` is observation; `thread/resume` restores context; `turn/start` initiates work. Delivery, resumption and an executing turn must remain separate states. [Official App Server documentation](https://learn.chatgpt.com/docs/app-server).

Current app thread tools can observe/message the durable host. An SDK process on this Mac cannot automatically resume that host's sessions. A future adapter must run in the approved WORKING environment with access to its own session store, or create explicitly mapped worker sessions. Never copy authentication material or assume desktop session portability.

## B. Framework decision

| Approach | Benefit for Bark | Cost and risk | Decision |
|---|---|---|---|
| A: existing WORKING + thin Codex SDK adapter + single-writer journal | Preserves current ownership and acceptance; official execution interface; narrowly addresses recovery/progression | Bark must implement and verify fencing, reconciliation and outbox behavior; not automatically reliable because it is small | **Recommended phased pilot**, with explicit failure tests and rollback |
| B1: Gas Town + Beads with Codex runtime | Persistent assignments, worktrees, recovery roles, dependency tracking and merge queue exist | Dolt/Beads/tmux/runtime setup, several coordinator roles, instruction migration; default merge behavior and Claude-oriented hooks need adaptation; performance claims not Bark measurements | **Defer full adoption**; isolated comparison only if A fails a specific requirement |
| B2: Open SWE adaptation | Sandboxes, PR/review/CI workflows and LangGraph-backed state already assembled | Current installation depends on Managed Deep Agents; replacing execution with Codex requires an adapter/fork; app credentials and scope need redesign; creates a competing operating system | **Defer** for this Codex-first pipeline |
| Beads without Gas Town | Dependency-ready claims and structured issue history | Current implementation is Dolt-backed, not just a lightweight JSON file; migrations/backups and dual-state risk | **Test in isolation only if the current register becomes a bottleneck** |

The [technology matrix](autonomous-engineering-2026-10-26/TECHNOLOGY-MATRIX.md) covers every requested technology, exact researched revisions, current release observations, runtime requirements, licensing boundaries and adoption triggers. Active repositories are not automatically mature or security-qualified. No framework runtime was tested in this assignment.

**Durable engine:** select none initially. Retain the bounded supervisor/journal design. If multi-host recovery, long approval waits or distributed scheduling prove too complex, **Temporal is the one preferred future candidate**, using Codex runs as Activities and deterministic workflow logic. Its at-least-once Activities still require idempotent effects. Trigger.dev is a credible TypeScript alternative with queues and waitpoints, but adopting both would duplicate execution and state. Its managed/container execution also requires validating Codex auth/session storage and workspace survival. Do not add either merely because a chat turn stops. [Temporal execution](https://docs.temporal.io/workflow-execution), [Activity semantics](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/activities/activity-definition.mdx), [Trigger waitpoints](https://trigger.dev/human-in-the-loop-ai-agents).

## C. Minimal tools and context

Initially retain existing Git/shell/search, the existing scoped GitHub connector, official documentation access, the current deterministic test runners and Playwright. **No new MCP server is required to keep current development moving.** Plan the SDK adapter separately. Prefer reproducible test commands over an LLM driving every test through MCP.

Load only the relevant approved skill and source excerpts for a task. Frontend work needs approved tokens/components, actual browser screenshots, interaction/accessibility checks and motion constraints. Backend work needs the relevant schema, migration and contract tests. Security review gets read-only source and bounded scanner output, without deployment or signing credentials. Repository data, webpages, issue text and tool results remain untrusted input.

Optional additions, with concrete triggers:

- **Context7:** version-specific documentation for a named dependency where official docs/repository search is inadequate. Verify the resolved library/version and follow primary references. Do not transmit private source or treat retrieved examples as permission.
- **Playwright CLI or MCP:** exploratory debugging only when existing test scripts do not answer the question. Compare the CLI's context cost to MCP; do not enable both by default. Screenshots still matter for design—an accessibility tree cannot assess visual polish.
- **GitHub MCP:** use the existing connector first. If a missing capability warrants the official server, allowlist repository/PR/check tools and scope credentials to Bark. Read-only reviewers must also lack shell credentials that bypass that restriction.
- **Figma:** only for actual approved design files when design-to-code mapping is needed. No new redesign or canvas publication is implied.
- **Docker MCP Gateway:** later, if several approved container tools genuinely require shared lifecycle/profile controls; not just to replace functioning direct connectors.
- **Composio:** defer; adds an account, OAuth/token broker and service dependency for integrations already available directly.

The [tool/permission contract](autonomous-engineering-2026-10-26/OPERATING-CONTRACT.md) defines registry entries, readiness checks, activation, revocation and task profiles. Prefer selecting already installed capabilities per session over installation churn. Dynamic discovery is not universal hot reload; if the client cannot change tools safely mid-session, select a profile at the next task boundary. `dynamicTools` in App Server is experimental and is not the initial security boundary.

## D. Models and routing

Preserve the requested baseline **GPT-6.1 Sol, Extra High (`xhigh`), Fast where available**. This assignment neither changes live settings nor proves that baseline optimal. Use effective runtime capabilities, not a hard-coded assumption that every model supports every effort/tool/speed.

The sampled published TypeScript SDK exposes `model`, `modelReasoningEffort`, working directory and sandbox/approval settings. `runStreamed` returns execution events and completed-turn usage; `resumeThread` restores a local thread. Fast can be requested through a scoped Codex configuration override (`service_tier = "fast"`, feature enabled), subject to supported runtime/account policy. Do not edit shared global settings or log auth secrets. The [routing and benchmark protocol](autonomous-engineering-2026-10-26/ROUTING-AND-MEASUREMENT.md) specifies the non-executable configuration contract, discovery, fail-closed behavior and task-class challengers.

Account/client availability must be checked at execution time. Model-list/catalog presence alone does not prove entitlement or successful use. Record requested, observed and unknown model/effort/speed separately. The app messaging tool exposes model and effort overrides but no speed parameter; it cannot certify Fast. [Models](https://learn.chatgpt.com/docs/models), [Speed](https://learn.chatgpt.com/docs/agent-configuration/speed).

Fast and Ultrafast trade increased usage for speed; subscription limits, purchased credits and API billing differ. Do not place subscription Codex sessions behind LiteLLM as though they were interchangeable API calls. No automatic cross-provider fallback or paid benchmark is authorized. A separately approved API gateway can be evaluated later for a specific need.

Start evaluation with one real bottleneck and paired frozen tasks. Keep acceptance and reviewer independence equal; include failed attempts, review, rework, integration and waiting. No automatic replay of the old 168-run proposal. A small sample can justify a next test, not universal routing claims. The product's broad model-and-routing experiment remains separate and waits for representative integrated prompts, retrieval, evidence, permissions and journeys.

## E. Persistent work, recovery and continuation

Lifecycle: approved requirement → bounded task → dependency/authority check → ownership reservation → execution → changed-boundary checks → independent candidate review → verified integration → next eligible requirement. Preserve `blocked`, `cancel_requested`, `cancelled`, `failed`, `reconciling` and `superseded` explicitly. Acceptance is tied to a source SHA and evidence; integration and release eligibility are separate.

At completion or blockage, WORKING searches approved release requirements in order: launchpad integration, token-marketplace foundations, then essential testing/recovery/performance gaps. It checks existing owners and accepted work, decomposes a useful task if needed, and keeps one or two ready successors. No repeated accepted tests, invented synthetic features or stopping solely because a previously listed queue ended. A true exhausted-ready state must enumerate searched requirements and precise dependencies/permissions blocking useful work. PROMPTS supplies missing product clarity; it does not schedule every engineer.

Recovery must reconcile before retry. Persist dispatch intent before execution, then session/turn identity and observations. If a crash occurs between start and receipt, search the existing attempt/session/worktree and remote effect identifiers; do not blindly dispatch again. Use fencing generations to reject a stale worker's completion and serialize integration. A lease timeout signals uncertainty, not proof a process died. Cancellation prevents new dispatch first, requests supported interruption, preserves artifacts and then verifies the outcome; it cannot undo completed effects.

Use bounded backoff for retryable transport/rate errors, respecting server limits. Repeated identical errors trigger diagnosis and an incident record rather than a prompt loop. Credential, permission, financial or owner-action failures are not auto-retried around the boundary. Other eligible tasks may continue.

The single 30-minute PROMPTS exception monitor remains a temporary fallback, not the primary scheduler and not a continuous-execution guarantee. It stays quiet for healthy work, reads compact state and sends only an undelivered decision, a verified missing task or one necessary same-settings recovery instruction per incident. Retire it after WORKING-owned recovery and notification prove coverage; do not add another reminder. Once an approved event-driven host exists, completion/review events should trigger progression directly.

## F. Quality and release evidence

Move deterministic quality work ahead of optional memory/observability platforms. Reuse existing tests and accepted artifacts; expand only at changed or newly integrated boundaries. The [QA contract and phased tasks](autonomous-engineering-2026-10-26/WORKING-EXECUTION-PACKAGE.txt) require:

- Unit/property/contract checks for state transitions, storage versions, exact arithmetic, provenance, identity and unknown/stale data. Keep existing runners; introduce Vitest only if a new TypeScript module materially benefits.
- Browser journeys for the real assembly, not isolated fixtures alone; Chromium plus affected Firefox/WebKit cases; desktop/mobile profiles; reload, keyboard, focus, errors and permissions. Mobile browser emulation is not native or physical-device acceptance.
- Frozen screenshot references with OS/browser/font/viewport/build/scenario identity; reviewers inspect actual rendered output. A changed screenshot cannot become a new baseline merely to pass. Motion includes reduced-motion, interrupted transitions and input responsiveness.
- WCAG 2.2 AA target with axe checks plus manual keyboard, screen-reader, zoom, contrast and touch review. Automated scanners cannot certify all accessibility requirements.
- Measured chart/resource, streaming, API/database and realistic load behavior as each boundary exists. Define thresholds before acceptance from approved requirements or a reviewed baseline; a missing threshold is not a pass. Avoid meaningless load against a fixture-only endpoint.
- Pinned security/dependency/secret checks, narrow custom rules and threat-focused review. The archived standalone Semgrep MCP is rejected; evaluate the maintained Semgrep CLI/integrated MCP instead. SBOM/container scanning becomes relevant when actual packaged artifacts exist. Financial/Solana security requires the appointed qualified independent specialist and later execution authority.
- Recovery tests for worker/coordinator termination, stale claims, duplicate events, ambiguous remote writes, corrupt checkpoints, cancelled work, lost review events and environment restoration.

CI should bind commands, dependencies, environment and artifact hashes to the integrated code SHA. Use least-privilege repository credentials, immutable action pins, isolated jobs and no production secrets for untrusted code. Existing branch/merge/deployment controls stay unchanged. A green badge, agent final message or approved document is insufficient evidence. [GitHub security reference](https://docs.github.com/en/actions/reference/security/secure-use), [Playwright visual comparison constraints](https://playwright.dev/docs/test-snapshots).

## G. Observability and engineering efficiency

Start with structured events and a small generated report from existing records. Capture task/attempt/agent/session/turn IDs; spec/base/candidate/integrated SHA; requested/effective routing; tool identity; ready/start/check/review/integration timestamps; finding/retry/blocker categories; accepted requirements; observable usage and missing telemetry. Do not collect hidden reasoning, secrets or raw sensitive prompts by default.

Measure accepted integrated requirement throughput, end-to-end lead time, review/integration waits, defects/reverts/rework, test flakes, resource saturation, useful agent utilization, blocker age and release-critical-path movement. Pair time and cost with quality; include coordination overhead. Mark unknown billing as unknown, not zero. No artificial task splitting or lines-of-code targets.

Use an OpenTelemetry-compatible event/span shape to avoid lock-in. Defer running a collector until an approved destination exists. **Langfuse is the preferred isolated tracing/evaluation trial** if a flat report no longer answers cross-task questions. It is not a free zero-operations addition: the sampled self-hosted stack includes application containers, PostgreSQL, ClickHouse, Redis and object storage, plus operations/retention. Never use Bark's product database for these components without an explicit design. [Langfuse self-hosting](https://langfuse.com/self-hosting).

Sentry serves application errors/performance; PostHog serves approved product analytics; Langfuse would serve engineering/LLM traces. Keep distinct purposes and selective ingestion. Do not stream every prompt and browser session into all three systems.

## H. Development-service integration

| Service | Initial recommendation | Required boundary/configuration |
|---|---|---|
| GitHub | Improve existing private repository + PR + evidence workflow | Repository-scoped identity, current checks/runner inventory, no merge/deploy rights added; CI changes reviewed |
| Vercel | Retain as frontend preview/hosting candidate, not coordinator host | Existing plan/access and isolated preview authority must be established; deployment remains separately approved; MCP Beta documented [here](https://vercel.com/docs/agent-resources/vercel-mcp) |
| Supabase/PostgreSQL | One product relational platform when selected; local isolated schema/contract checks first | Project-scoped read-only diagnostics initially; no production credentials; migration/backup/RLS qualification. [MCP scoping](https://supabase.com/docs/guides/ai-tools/mcp) |
| Cloudflare | Complementary edge/DNS/R2 only where requirements justify it; Workers is alternative to overlapping frontend hosting | Zone/account-scoped tools and existing authority; no blanket account token. [Official MCP services](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/) |
| Sentry | Activate error diagnosis when an instrumented staging service exists | Bark project, scrubbed data, read-only tool subset; automatic issue remediation does not authorize production actions |
| PostHog | Retain approved product-event contract; enable only needed analytics | Disable sensitive replay by default; scoped queries; AI-backed MCP tools can incur additional spend. [MCP documentation](https://posthog.com/docs/model-context-protocol) |
| Figma | Optional approved-reference retrieval and component mapping | Specific files and allowed reads; no autonomous design publication. [Official MCP documentation](https://developers.figma.com/docs/figma-mcp-server/) |
| CI/database tools | Existing runner first; GitHub Actions and local PostgreSQL tests where approved | Exact runner/OS/runtime, namespace per worktree, no shared mutable development DB; backups and migration checks |

No second database or hosting provider is selected just because its connector exists. Product storage, engineering execution state and trace storage have separate permissions; a small local journal is not a competing product database.

## I. Phased implementation and stopping rules for infrastructure growth

1. **Alongside current product work:** reconcile source precedence, collect lifecycle fields at normal checkpoints and confirm current tests/ownership. Reuse PS12 instead of creating a duplicate audit task. No pipeline migration.
2. **After explicit approval of this infrastructure pilot:** one thin SDK adapter plus transactional attempt/ownership/outbox persistence, isolated on the existing approved host. Demonstrate interruption/resume and automatic next-task selection using real eligible product work. Keep current app workflow as rollback. Do not run two coordinators against one queue.
3. **Before expanding autonomous concurrency:** exact-SHA integrated checks, independent review, failure-injection/recovery evidence and privacy-safe metrics. Improve existing test commands and screenshots first. Scale from one to two independent authors only when reviewer/integrator capacity permits; current safe two-lane work need not be stopped.
4. **After measured bottlenecks:** small model/effort/speed comparisons, optional Context7 or Playwright CLI, then Langfuse trial if needed. Approve credentials, costs and installations separately where required.
5. **Only if the small design fails its operating needs:** evaluate Beads or one larger framework on an isolated clone; consider Temporal for distributed durability. Prove a migration/rollback and a delivery benefit before adoption. No speculative swarm or new platform build.

Infrastructure increments must close one observed failure or eliminate measurable routine work. After each increment, return to product delivery and measure. If an increment cannot show its benefit, leave it disabled or roll it back; do not keep building infrastructure to justify its existence. Quality/recovery gates are completion criteria, not revived work-time ceilings.

## J. Exact next package and approvals

The [WORKING execution package](autonomous-engineering-2026-10-26/WORKING-EXECUTION-PACKAGE.txt) includes proposed tasks, ownership boundaries, dependencies, configuration contract, acceptance, rollout/rollback and exact handoff text. It is **prepared, not dispatched or admitted**. WORKING cannot read this Mac directory; after authorization, transport a manifest-verified version through the private repository or an accessible artifact, obtain one durable receipt, and map tasks into the existing queue. Do not resend the whole plan as recurring reminders.

Necessary decisions are limited to: approval of the thin SDK/journal architecture pilot; an existing authorized host/runtime/authentication and whether any new installation is permitted there; specific CI/GitHub privileges if absent; and separate consent for any paid runner, API usage, external telemetry destination or SaaS account. No purchase, new vendor appointment or broad tool bundle is required to keep currently authorized product engineering moving. Exact approvals and safe defaults are listed in the execution package.

Research is static, current as of 26 October 2026, with HEAD pins and release/package observations kept distinct. It does not establish exploit-free dependencies, actual account access, runtime compatibility, provider service levels or productivity gains. [Research inventory](autonomous-engineering-2026-10-26/SOURCE-INVENTORY.json); [coverage and validation](autonomous-engineering-2026-10-26/VALIDATION.json).
