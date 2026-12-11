# Technology evaluation and exact research basis

Part of the existing Bark production plan, section 16. Evaluated 26 October 2026. **Classifications are recommendations, not installation or spending approvals.** Adopt means preferred design choice; Improve means extend existing capability; Test means a future isolated, measurable trial; Defer means no current justified use; Reject means do not use that specific option.

27 repositories were inspected read-only through metadata, pinned README/license/manifests and selected configuration/source files. Release redirects and package registries were checked separately. HEAD is a reproducible research revision, **not the chosen production release**. Monorepo latest tags often refer to one package. Preserve existing qualified versions unless a demonstrated need justifies change. No build, execution, full source audit, dependency vulnerability campaign or benchmark was performed. Active development is evidence of maintenance activity, not reliability or safety certification. Source license observations are engineering intake evidence; interpretation/clearance remains with the owner's legal team where needed.

## openai/codex — Improve existing capability

**Research pin:** [970111f6cb62](https://github.com/openai/codex/tree/970111f6cb62cc02fe36a82ea7d71b37a2889c97); repository latest-release redirect: `rust-v0.164.0`; last pushed `2026-10-26T15:40:15Z`; archived `False`. [Preserved source record](sources/openai__codex/metadata.json).

Official primary runtime; retain current qualified version. CLI and SDK release observation 0.164.0, Apache-2.0. SDK package requires Node >=18; repository development tooling has higher requirements.

**Bark fit and maturity judgment:** Official interfaces and active releases are a stronger fit than browser-driving the desktop. Pilot the SDK adapter only after approval; compatibility with existing remote sessions, permissions, cancellation and observable configuration remains untested.

## gastownhall/gastown — Defer

**Research pin:** [de2ce8efa7aa](https://github.com/gastownhall/gastown/tree/de2ce8efa7aa3b1ca942b39319c5f4bd5aeac1b1); repository latest-release redirect: `v1.2.1`; last pushed `2026-10-25T21:39:39Z`; archived `False`. [Preserved source record](sources/gastownhall__gastown/metadata.json).

Persistent hooks, worktrees, Beads ledger, recovery supervisors and merge queue; current source requires Go 1.26.2+ for source builds, Beads 0.57+, Dolt and commonly tmux. Codex runtime configuration exists, but default runtime/role setup is Claude-oriented.

**Bark fit and maturity judgment:** Useful comprehensive alternative if the thin pipeline cannot meet recovery needs. More roles/services and a merge queue increase migration and authority risk. Codex startup fallback is not identical to full hook support. No evidence its advertised agent scale improves Bark throughput.

## gastownhall/beads — Test in isolation

**Research pin:** [249d7cde74db](https://github.com/gastownhall/beads/tree/249d7cde74dbda36a0cd90296e0e4c61c8806c23); repository latest-release redirect: `v1.3.2`; last pushed `2026-10-26T15:50:34Z`; archived `False`. [Preserved source record](sources/gastownhall__beads/metadata.json).

Current dependency tracker uses Dolt: embedded single-writer or server multi-writer. JSONL is an export, not the source of truth. Current source Go 1.27.3; MIT.

**Bark fit and maturity judgment:** Can replace cumbersome task-state administration if measured. Do not layer another authoritative task database beside the register. Init/setup can modify agent instructions and hooks; installation, migration, backup and rollback must be reviewed.

## langchain-ai/open-swe — Defer

**Research pin:** [3323ecf20065](https://github.com/langchain-ai/open-swe/tree/3323ecf200659f9eedefe67d1c2610157b97b47a); repository latest-release redirect: `desktop-v0.3.9`; last pushed `2026-10-26T16:14:57Z`; archived `False`. [Preserved source record](sources/langchain-ai__open-swe/metadata.json).

Current README describes Deep Agents/LangGraph, persistent sandboxes and PR/review/CI integration. As-is deployment requires Managed Deep Agents; current Python package requires >=3.14. MIT code.

**Bark fit and maturity judgment:** Feature-rich but not a drop-in Codex SDK coordinator. Codex-only adaptation, sandbox integration, hosted dependencies and installation-wide GitHub App credentials require work. Repository bindings are not a credential boundary. No comparative Bark runtime test.

## triggerdotdev/trigger.dev — Defer

**Research pin:** [ae728ebfb09e](https://github.com/triggerdotdev/trigger.dev/tree/ae728ebfb09e88cc20dd9bfe3aac2ee4c9bc55da); repository latest-release redirect: `v4.8.1`; last pushed `2026-10-26T16:35:40Z`; archived `False`. [Preserved source record](sources/triggerdotdev__trigger.dev/metadata.json).

TypeScript durable tasks, queues, retries and waitpoints; managed or self-hosted. SDK 4.8.1 requires Node >=18.20.0. Root platform Apache-2.0, sampled SDK MIT.

**Bark fit and maturity judgment:** Good TypeScript alternative, but runtime/session/auth and sandbox persistence must fit Codex. Self-hosting adds infrastructure; waitpoint authorization and side-effect idempotency remain application responsibilities. Do not adopt alongside Temporal.

## temporalio/temporal — Defer

**Research pin:** [cde13dc1e73d](https://github.com/temporalio/temporal/tree/cde13dc1e73dd0ff7ccbc2349b5c21383cbc2339); repository latest-release redirect: `v1.32.1`; last pushed `2026-10-26T16:43:37Z`; archived `False`. [Preserved source record](sources/temporalio__temporal/metadata.json).

Server 1.32.1 observed; MIT. Workers use language SDKs and a Temporal service with persistence/operations, not just this server repo. Current source Go 1.27.0.

**Bark fit and maturity judgment:** Preferred single future durable engine if multi-host/long-wait recovery outgrows a local supervisor. Keep nondeterministic Codex execution in Activities. Replay does not make arbitrary external effects exactly-once; idempotency and versioning remain required.

## docker/mcp-gateway — Defer

**Research pin:** [bc92beaca5b5](https://github.com/docker/mcp-gateway/tree/bc92beaca5b53022f85d15e0f781b6db4c132002); repository latest-release redirect: `unresolved/no release redirect`; last pushed `2026-10-26T16:46:14Z`; archived `False`. [Preserved source record](sources/docker__mcp-gateway/metadata.json).

MIT; current README specifies Docker Desktop 4.59+ with MCP Toolkit, profiles, tool allowlists, catalogs, OAuth/secrets and call tracing. Current source Go 1.26.10. No latest release tag resolved; exact HEAD is recorded.

**Bark fit and maturity judgment:** Adopt only if multiple approved container tools need one lifecycle/profile layer. Docker privileges, catalog/image trust and the actual durable-host environment must be qualified. Do not change global Docker settings or mount its socket into arbitrary agent workloads.

## composiohq/composio — Defer

**Research pin:** [5d1ae06af5d6](https://github.com/ComposioHQ/composio/tree/5d1ae06af5d6875e6d7f69c6b5af18491feb52ad); repository latest-release redirect: `@composio/anthropic@0.11.6`; last pushed `2026-10-26T16:45:04Z`; archived `False`. [Preserved source record](sources/composiohq__composio/metadata.json).

Hosted integration/session broker and SDKs; root MIT, sampled @composio/core package ISC 0.27.0 with Node >=22.22.3. Monorepo latest release points to a different provider adapter, not the whole platform.

**Bark fit and maturity judgment:** Existing direct GitHub and browser tools cover immediate needs. Adds account/OAuth/data-flow/cost complexity. Evaluate only when a specific missing integration saves more effort than a direct scoped connector; no credential brokerage is currently needed.

## github/github-mcp-server — Improve existing capability

**Research pin:** [f38526264abb](https://github.com/github/github-mcp-server/tree/f38526264abb14961b32cea386e38ec6d3cf674f); repository latest-release redirect: `v2.0.3`; last pushed `2026-10-23T21:21:33Z`; archived `False`. [Preserved source record](sources/github__github-mcp-server/metadata.json).

Official server v2.0.3, MIT. Remote toolsets/individual allowlists/read-only headers or local binary/container; OAuth/PAT and host support matter. Current source Go 1.27.3, not necessarily the prebuilt-binary requirement.

**Bark fit and maturity judgment:** Keep existing connector first; add only a missing capability. Verify actual enabled tools and narrowly scoped repository identity. Separate author/check/reviewer permissions; no main merge, release or deployment tools. Do not duplicate existing connector definitions.

## upstash/context7 — Test in isolation

**Research pin:** [d9561600ad50](https://github.com/upstash/context7/tree/d9561600ad502cd72ab8bae4f9172f434aadf4d1); repository latest-release redirect: `@upstash/context7-sdk@0.6.0`; last pushed `2026-10-26T15:52:25Z`; archived `False`. [Preserved source record](sources/upstash__context7/metadata.json).

MIT; MCP package 4.4.4 Node >=20.18.1. CLI setup has a different Node minimum (22.13+). Version-specific library retrieval and direct library IDs reduce ambiguous lookup.

**Bark fit and maturity judgment:** Useful for exact Next.js/auth/DB/SDK docs when official source search is insufficient. Validate version and citations, API key/limits and permitted query data; no private source upload. No need for both CLI and MCP. Benefits are unmeasured on Bark.

## mem0ai/mem0 — Defer

**Research pin:** [26cdefb46600](https://github.com/mem0ai/mem0/tree/26cdefb46600c0fa5953c4b5ee5003c125539fc4); repository latest-release redirect: `ts-v3.3.1`; last pushed `2026-10-26T14:51:55Z`; archived `False`. [Preserved source record](sources/mem0ai__mem0/metadata.json).

Apache-2.0 SDK; Python source 2.2.1 requires >=3.10. Latest repo release ts-v3.3.1 is a different package. Extraction/retrieval uses models/embeddings and storage; managed optimizations differ from open source.

**Bark fit and maturity judgment:** Potential retrieval aid only after a measured continuity problem survives versioned-index fixes. Do not inherit marketing benchmark results or auto-create an account. Additional inference, privacy, deletion and stale-fact handling can outweigh saved context.

## getzep/graphiti — Defer

**Research pin:** [5c27edfa8d3e](https://github.com/getzep/graphiti/tree/5c27edfa8d3e0f49b2571bcebb4261bcc89ee037); repository latest-release redirect: `v0.31.2`; last pushed `2026-10-26T15:38:13Z`; archived `False`. [Preserved source record](sources/getzep__graphiti/metadata.json).

Apache-2.0; Python 0.31.2, >=3.10. Temporal knowledge graph requires graph storage plus LLM/embedding integration; README names Neo4j/FalkorDB/Neptune and deprecates Kuzu.

**Bark fit and maturity judgment:** Too much storage/ingestion/tenant logic for an engineering task register. Compare only for a real temporal retrieval problem. Zep hosted-service capabilities and latency claims are not guarantees of self-hosted Graphiti; memory cannot grant approval.

## langfuse/langfuse — Test in isolation

**Research pin:** [7506b4ddf77c](https://github.com/langfuse/langfuse/tree/7506b4ddf77cf754e75ac2c47cdc6d590f1f3f1b); repository latest-release redirect: `v4.70.1`; last pushed `2026-10-26T16:41:47Z`; archived `False`. [Preserved source record](sources/langfuse__langfuse/metadata.json).

v4.70.1; MIT outside specified enterprise directories and third-party components. Source Node24/pnpm12.8.2. Sample compose uses web/worker, PostgreSQL, ClickHouse, Redis and object storage.

**Bark fit and maturity judgment:** Preferred optional engineering trace/evaluation trial once simple reports fail a concrete query. Pin exact ingest/runtime versions; choose cloud or self-host only after data/cost approval. No raw sensitive prompt export; no claim of zero operations.

## BerriAI/litellm — Defer

**Research pin:** [ebf829c2faf6](https://github.com/BerriAI/litellm/tree/ebf829c2faf672caa01cf1019c3920c8d3704011); repository latest-release redirect: `v1.106.4`; last pushed `2026-10-26T16:36:06Z`; archived `False`. [Preserved source record](sources/BerriAI__litellm/metadata.json).

Latest release v1.106.4 vs HEAD Python manifest 1.108.0. MIT outside enterprise directory; Python >=3.10,<3.16 in sampled source. API proxy/routing and monitoring, not a Codex session scheduler.

**Bark fit and maturity judgment:** No initial need in single-provider Codex workflow. Do not treat ChatGPT subscription auth as API gateway credit. Reconsider only for separately authorized API traffic with a concrete routing/usage requirement; another proxy adds secrets and failure modes.

## microsoft/playwright — Improve existing capability

**Research pin:** [e14be57ce616](https://github.com/microsoft/playwright/tree/e14be57ce6162c2ef588a8e63238f1d07c470712); repository latest-release redirect: `v1.64.1`; last pushed `2026-10-26T16:28:31Z`; archived `False`. [Preserved source record](sources/microsoft__playwright/metadata.json).

Stable package/release 1.64.1, Node >=20; HEAD is 1.65.0-next and is not the selected release. Apache-2.0. Chromium/Firefox/WebKit, isolated tests, traces and screenshots.

**Bark fit and maturity judgment:** Use current qualified version where possible. Add changed-journey and exact-build visual evidence; lock browser binaries and environment. Deterministic tests are the backbone, not repeated agent browser exploration. Browser emulation does not qualify native devices.

## microsoft/playwright-mcp — Test in isolation

**Research pin:** [0c4107acbecb](https://github.com/microsoft/playwright-mcp/tree/0c4107acbecb75472b23c05c0e42471a0011874f); repository latest-release redirect: `v0.0.83`; last pushed `2026-10-22T17:43:26Z`; archived `False`. [Preserved source record](sources/microsoft__playwright-mcp/metadata.json).

v0.0.83, Apache-2.0, Node >=18. Structured browser accessibility/state tools. README now explicitly compares CLI+skills for coding-agent context efficiency.

**Bark fit and maturity judgment:** Only for exploratory tasks that need persistent interactive browser state. Restrict origins/files/profile and isolate credentials. Accessibility snapshots are not a visual judgment or a security sandbox. Convert stable discoveries into reproducible test scripts.

## semgrep/mcp — Reject

**Research pin:** [cade782501e6](https://github.com/semgrep/mcp/tree/cade782501e611373844696edc2ceef31eb7e1f7); repository latest-release redirect: `v0.4.0`; last pushed `2025-10-28T22:32:31Z`; archived `True`. [Preserved source record](sources/semgrep__mcp/metadata.json).

Archived on 2025-10-28; README directs users to maintained Semgrep binary/integrated MCP. Latest release tag v0.4.0 lags deprecated HEAD manifest 0.9.0; MIT historical code.

**Bark fit and maturity judgment:** Do not install the standalone semgrep-mcp package/old endpoint. Use maintained Semgrep scan tooling after qualification; a docs MCP endpoint is not the source scanner.

## renovatebot/renovate — Test in isolation

**Research pin:** [2dc18caadbe5](https://github.com/renovatebot/renovate/tree/2dc18caadbe5f0846c08f2c3317507e5dab334cc); repository latest-release redirect: `44.184.1`; last pushed `2026-10-26T16:28:06Z`; archived `False`. [Preserved source record](sources/renovatebot__renovate/metadata.json).

Release 44.184.1; AGPL-3.0-only; root 0.0.0-semantic-release is not a usable version. Source Node ^24.11.0; hosted app or scheduled runner requires repository access.

**Bark fit and maturity judgment:** Useful for grouped lockfile updates once CI and review are reliable. Prefer existing Dependabot if it already covers the need. One bot only, no automerge, pin/risk-group updates, avoid PR noise and review starvation.

## github/spec-kit — Defer

**Research pin:** [9783b49ed66c](https://github.com/github/spec-kit/tree/9783b49ed66c26935cf7ef5ccc6ae5a296316eb7); repository latest-release redirect: `v1.2.3`; last pushed `2026-10-26T16:27:00Z`; archived `False`. [Preserved source record](sources/github__spec-kit/metadata.json).

MIT; release1.2.3 vs source1.2.4.dev0; Python>=3.11 and uv. Provides specification/planning/task processes plus optional extensions.

**Bark fit and maturity judgment:** Do not initialize a second constitution/spec hierarchy over Bark decisions. Reuse testable requirement/task patterns without installing. Trial only if spec-to-task defects remain measurable and outputs can reference canonical IDs.

## Fission-AI/openspec — Test in isolation

**Research pin:** [6d04a1b58ded](https://github.com/Fission-AI/OpenSpec/tree/6d04a1b58dedc95729d34e4f223d9d483aae210a); repository latest-release redirect: `v1.15.0`; last pushed `2026-10-26T01:47:05Z`; archived `False`. [Preserved source record](sources/Fission-AI__openspec/metadata.json).

MIT; v1.15.0; binary or npm (Node>=20.19). Change proposals, requirements/scenarios, tasks and shared spec stores.

**Bark fit and maturity judgment:** More natural small-change candidate than a full new planning hierarchy, but existing sources stay authoritative. Optional isolated trial on one real change: fewer ambiguous requirements/rework, no duplicated approvals or competing spec store. Not required initially.

## getsentry/sentry-mcp — Test in isolation

**Research pin:** [d659bc585910](https://github.com/getsentry/toolkit/tree/d659bc5859103ba35c4d6c724c4afd54d865a7cc); repository latest-release redirect: `cli@0.47.0`; last pushed `2026-10-26T16:14:20Z`; archived `False`. [Preserved source record](sources/getsentry__sentry-mcp/metadata.json).

Requested repo redirects to getsentry/toolkit. MCP package0.42.0 differs from latest monorepo CLI tag0.47.0. FSL-1.1-Apache-2.0; Node>=22.13. Hosted or work-in-progress stdio; AI search can need a separate LLM provider.

**Bark fit and maturity judgment:** Useful only with real instrumented Bark staging errors. Project-scoped read-only diagnosis first. Inspect scrubbed payloads and optional AI costs. Do not enable Seer/autofix/publishing by implication, or treat source-available license as plain MIT.

## open-telemetry/opentelemetry-js — Adopt

**Research pin:** [44be44c2ed8a](https://github.com/open-telemetry/opentelemetry-js/tree/44be44c2ed8a1e0fb0fd06a2142fca49c0ebbec3); repository latest-release redirect: `v3.0.0`; last pushed `2026-10-26T02:51:50Z`; archived `False`. [Preserved source record](sources/open-telemetry__opentelemetry-js/metadata.json).

Apache-2.0; repo release3.0.0, API package1.10.0 and sdk-node0.300.0 are different release lines. sdk-node requires Node>=22.15.0; supported LTS and package compatibility matrix matter.

**Bark fit and maturity judgment:** Adopt the interoperable event/span shape first; no collector or package installation in this assignment. Use a compatible pinned SDK only when export is needed. Avoid coupled upgrades or experimental browser instrumentation in the initial coordinator.

## dequelabs/axe-core — Adopt

**Research pin:** [6b52b841461b](https://github.com/dequelabs/axe-core/tree/6b52b841461bd23345970b91ec75fdaff6bad31a); repository latest-release redirect: `v4.14.0`; last pushed `2026-10-26T14:48:59Z`; archived `False`. [Preserved source record](sources/dequelabs__axe-core/metadata.json).

MPL-2.0;4.14.0. Established automated accessibility engine, integrates with browser tests; package engine minimum alone is not browser compatibility evidence.

**Bark fit and maturity judgment:** Add targeted automated WCAG2.2 checks if missing, through a separately approved install. Always retain manual keyboard, screen-reader, zoom, touch and visual assessment. Automated pass is not complete AA certification.

## vitest-dev/vitest — Test in isolation

**Research pin:** [1a77c6cbcb30](https://github.com/vitest-dev/vitest/tree/1a77c6cbcb30fb7abf3a16bdbd5396c19c6cef46); repository latest-release redirect: `v5.0.5`; last pushed `2026-10-26T16:14:34Z`; archived `False`. [Preserved source record](sources/vitest-dev__vitest/metadata.json).

MIT; stable5.0.5 vs HEAD5.1.0-beta.1; package Node^22.12.0 or^24 or>=26; sampled README specifies Vite>=6.4.0.

**Bark fit and maturity judgment:** Use only if a new TypeScript/Vite module benefits; no migration of working node/Python tests merely for standardization. Pin stable compatible versions and keep existing checks. Runtime upgrade could cost more than the testing benefit.

## aquasecurity/trivy — Test in isolation

**Research pin:** [4e948808830a](https://github.com/aquasecurity/trivy/tree/4e948808830af7bc0f02c9f8107ab0e9d2d4efce); repository latest-release redirect: `v0.76.1`; last pushed `2026-10-26T09:17:46Z`; archived `False`. [Preserved source record](sources/aquasecurity__trivy/metadata.json).

Apache-2.0;v0.76.1; current source Go1.27.0. Filesystem/container/dependency/secret/configuration scanning and SBOM support; vulnerability database freshness matters.

**Bark fit and maturity judgment:** Use when packaging/container/IaC creates a real coverage gap. Verify binary/action provenance, DB date, egress and rule scope; no duplicate scanner campaign or claim that a clean scan proves secure Solana logic.

## microsoft/playwright-cli — Test in isolation

**Research pin:** [b1a5903c5b63](https://github.com/microsoft/playwright-cli/tree/b1a5903c5b633b8c9f843ad7b629c2a78437040c); repository latest-release redirect: `v0.1.22`; last pushed `2026-10-19T21:35:05Z`; archived `False`. [Preserved source record](sources/microsoft__playwright-cli/metadata.json).

Additional maintained Microsoft candidate:0.1.22, Apache-2.0, Node>=18. CLI+skills intended for lower context overhead than full MCP schemas.

**Bark fit and maturity judgment:** Compare on one actual debugging task if browser-tool context is a bottleneck. Keep deterministic Playwright Test regardless. Do not install globally or maintain both CLI/MCP profiles without evidence.

## semgrep/semgrep — Test in isolation

**Research pin:** [087e93b3a1fd](https://github.com/semgrep/semgrep/tree/087e93b3a1fdf44f97bc92b5b9c2ba221cb2488b); repository latest-release redirect: `v1.182.0`; last pushed `2026-10-26T00:04:50Z`; archived `False`. [Preserved source record](sources/semgrep__semgrep/metadata.json).

Maintained replacement source pinned;release1.182.0, LGPL-2.1 core. Integrated MCP server source inspected; rules and commercial features have their own terms.

**Bark fit and maturity judgment:** Prefer deterministic CLI scans with pinned relevant rules and independent review. Optional integrated MCP for findings exploration, not default. Confirm language/rule coverage, data transmission and token requirements before use; no platform account required by this plan.

## Official interfaces and service documentation

- Codex TypeScript SDK and Python SDK: [official documentation](https://learn.chatgpt.com/docs/codex-sdk). TypeScript is preferred to avoid a second runtime; Python is a viable alternative if existing coordinator code is Python. App Server is a separate interface, not a separate model: [official protocol/status](https://learn.chatgpt.com/docs/app-server). Do not resurrect removed codex mcp-server interfaces.
- [Model availability](https://learn.chatgpt.com/docs/models) and [Fast/Ultrafast](https://learn.chatgpt.com/docs/agent-configuration/speed): account/client/runtime qualification required; no billing inference from a requested setting.
- [Temporal execution](https://docs.temporal.io/workflow-execution), [retry/idempotency](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/activities/activity-definition.mdx), [Trigger self-hosting](https://trigger.dev/docs/self-hosting/overview), [Trigger approval waitpoints](https://trigger.dev/human-in-the-loop-ai-agents). Neither framework automatically authorizes side effects or guarantees no duplicates.
- [Langfuse self-hosting](https://langfuse.com/self-hosting): operational stack and optional enterprise features must be counted, not just SDK setup.
- [GitHub Actions security](https://docs.github.com/en/actions/reference/security/secure-use), [Playwright screenshot environment constraints](https://playwright.dev/docs/test-snapshots).
- [Vercel MCP](https://vercel.com/docs/agent-resources/vercel-mcp), [Supabase MCP](https://supabase.com/docs/guides/ai-tools/mcp), [Cloudflare MCP](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/), [PostHog MCP](https://posthog.com/docs/model-context-protocol), [Figma MCP](https://developers.figma.com/docs/figma-mcp-server/). Hosted interfaces have current service documentation rather than an assumed customer-controlled server version. Record effective tool schema/version and permissions during actual setup.

## Further additions considered without expanding the stack

Use existing ripgrep/Git/source indexes for repository understanding before a semantic database. Use current component/design skills and approved visual references before another UI generator. Use Playwright timing/resource instrumentation before a separate performance platform; consider a dedicated load tool only when an actual service and workload need it. Keep existing dependency alerts if adequate before introducing Renovate. Do not add a second CI provider, MCP broker, memory engine or database solely for symmetry. Each optional tool must have a named unmet capability, source/permission review, measurable test, maintenance owner and removal condition.

## Evidence limits and refresh rule

The inventory includes failed lookups rather than hiding them (including two guessed optional documentation paths returning404). Correct capabilities were established from fetched primary README/source or official docs; unavailable fields remain unknown. Some HEAD manifests are prereleases or placeholders; the report labels them. The source snapshots are text research artifacts, not installed packages. Registry integrity values were observed, not verified against downloaded package archives. Refresh selected package release, compatible runtime, signatures/checksums, advisories and source-use rights before any future install; do not automatically upgrade all27 projects.
