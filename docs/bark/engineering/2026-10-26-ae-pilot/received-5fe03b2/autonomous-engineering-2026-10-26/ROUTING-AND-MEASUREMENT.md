# Proposed routing, evaluation and measurement protocol

Planning only. No inference benchmark, routing service, API credential or live settings change was performed. This replaces the earlier proposed 168-run starting experiment in section 09 for **engineering**. Product AI evaluation remains a separate staged programme.

## Supported mechanism and configuration contract

Baseline intent: `gpt-6.1-sol`, `xhigh`, Fast where available. Research observed npm `@openai/codex-sdk` and `@openai/codex` at **0.164.0**; these are candidate pins, not instructions to upgrade WORKING. The release's TypeScript types expose `model` and `modelReasoningEffort`, `workingDirectory`, `sandboxMode`, `approvalPolicy`, network/search controls and allowed extra directories. Its turn options include cancellation via `AbortSignal`; verify actual subprocess/turn termination in the pilot rather than assuming a thrown error stops every child process. [Pinned release source](https://github.com/openai/codex/tree/rust-v0.164.0/sdk/typescript).

Proposed adapter input, **descriptive data, not an active config**:

| Field | Baseline/policy |
|---|---|
| execution_interface | Official TypeScript SDK, current approved version first; proposed 0.164.0 qualification if a new adapter is approved |
| model / effort | `gpt-6.1-sol` / `xhigh`; must be supported by actual runtime/account |
| speed request | scoped `service_tier = "fast"` with `features.fast_mode = true` when supported and authorized |
| workspace | existing assigned worktree; never infer from coordinator working directory |
| permissions | role-specific least privilege within approved policy; no blanket `danger-full-access` or approval bypass |
| credentials | existing host-managed auth reference; never export tokens to task records or change billing path implicitly |
| outputs | streamed item/turn events, final structured result, usage fields, session identity, candidate/artifact references |
| fallback | unsupported model/tier produces an explicit configuration failure; no silent model, provider, effort or spending change |

SDK `startThread`/`runStreamed`/`resumeThread` provide bounded task execution and continuity. Threads persist in the runtime's own session store; actual host/session compatibility must be proven. App Server can expose model capability discovery and richer interaction, but is optional and subject to its experimental status. Its `model/list` should inform supported effort options; it is not evidence that the account completed a turn with that model. Do not hard-code an arbitrary SDK enum value as available for all models.

Observed options in this app include Sol, Astra and Luna, but host/account availability differs. Current app cross-thread tools expose model and reasoning overrides, not speed. The routing adapter must log requested versus observed values and whether observations come from runtime events, returned configuration or unavailable telemetry. Do not label Fast/Ultrafast effective just because it was requested.

[Official model controls](https://learn.chatgpt.com/docs/models) and [speed guidance](https://learn.chatgpt.com/docs/agent-configuration/speed) were fetched on 26 October. Fast is documented as consuming subscription allowance at 2.5× Standard and purchased/Enterprise pay-as-you-go at 2×; Ultrafast at 8× and 6× respectively, with plan eligibility restrictions. API authentication uses separate API pricing. These are documented multipliers, not measured charges or confirmation of Bark's plan. No new credits, subscription or paid API use is approved here.

## Proposed task-class routing trials

These are candidates for a later controlled comparison, not automatic production routing. Default remains the owner baseline until a comparison is authorized and accepted.

| Task class | Baseline and candidate comparison | Quality discriminator |
|---|---|---|
| Architecture/dependency design | Sol xhigh; compare Astra high/xhigh only for a concrete difficult decision | invariant coverage, source compatibility, independently found omissions; no security-certification claim |
| UI implementation | Sol xhigh vs Sol high/Standard, then Luna high for proven routine component changes | actual approved-reference rendering, interaction, responsive/accessibility defects and review rework |
| Animation | Sol xhigh vs Sol high | reduced-motion, interruption, frame/resource behavior and visual review; no token-speed proxy |
| Backend | Sol xhigh vs Sol high; Luna only for bounded repetitive adapters | contract correctness, permission checks, failure semantics and integration effort |
| Blockchain | Sol xhigh; stronger-model review challenger if authorized | exact state/numerical/authority behavior; specialist independent review still mandatory; no live calls in benchmark |
| Data pipelines | Sol xhigh vs Sol high | units/time/provenance, stale/unknown inputs, replay/deduplication and resource limits |
| Tests | Sol baseline vs Luna high on a known contract | defect-finding power and independent negative controls, not number of assertions |
| Debugging | Sol baseline; Astra for unresolved complex diagnosis | reproducer, causal fix, regression evidence, attempts and total time |
| Code review | Uninvolved Sol xhigh vs Astra challenger when warranted | confirmed findings, false positives, missed seeded/known defects, review latency |
| Security review | Sol/Astra assistance on threat model and code, never sole specialist verdict | exploit/invariant evidence, coverage and qualified reviewer closure |
| Documentation | Sol baseline vs Luna high | faithful source citations, supersession/authority accuracy and no invented claims |
| Research | Sol baseline vs Sol high/Luna for bounded source extraction | correct pinned sources, version/rights identification, traceable conclusions |

Independent reviewer means a separate context and accountable reviewer that did not author the candidate. A different model can help evaluate correlated blind spots, but no Claude/Grok coding or review provider is introduced in this assignment. Model independence is not specialist qualification.

## Lean benchmark design

1. First collect a real baseline from normal product tasks: lifecycle timestamps, acceptance, review findings, integration checks and observable usage. Do not interrupt working lanes for a benchmark.
2. Select the observed bottleneck: implementation, reasoning, test execution, review wait or integration. Faster inference cannot fix an unavailable reviewer or missing contract.
3. Freeze two representative real task packets in one affected class, including base/source, fixtures, acceptance, tools, environment and expected reviewer rubric. Exclude tasks blocked on external credentials, participants or financial permissions.
4. Run baseline and one challenger once per packet in separate disposable worktrees, only with approved compute/auth. This is four runs initially, not a required permanent matrix. Counterbalance ordering and keep the reviewer blind to routing where feasible. Integrate at most the accepted chosen result; competing candidates never race to publish.
5. Include full model/tool usage and wall time through acceptance, all failures/retries, review/rework/integration effort and escaped defects. Record cache state and account/load differences. If source/runtime/tool conditions differ, mark the comparison confounded.
6. Re-test only when the small pilot suggests a useful difference or a failure needs explanation. A four-run sample is directional. For routing adoption, obtain further independent task evidence with unchanged quality floors; publish uncertainty and fallback.

Promotion criterion: no unresolved critical/security/authority defects; all required acceptance passes; no worsening of meaningful quality measures; credible reduction in total accepted-delivery time or usage worth operational complexity. No fabricated percentage speedup. Speed/quality improvements that disappear after review/rework do not count. If results are inconclusive, retain the baseline. Each new routing policy has version, task classes, evidence, owner approval where required and rollback.

Do not use financial live transactions, repeated accepted feature campaigns or artificial filler work as benchmarks. The evaluation runs themselves are not authorized by approval of this planning document.

## Telemetry and dashboards without a platform project

Initially emit structured events into existing task/evidence records and produce one small report. Use OpenTelemetry-compatible IDs/parent relationships, not a mandatory exporter/collector installation. Example span hierarchy: requirement → task → attempt → execution/check/review/integration → tool call. Status is machine evidence plus explicit acceptance, not inferred sentiment from a final answer.

| Indicator | Definition / guard against misleading measurement |
|---|---|
| Accepted throughput | unique approved requirement outcomes integrated with evidence per reporting interval; separate size/class, never count duplicate benchmark candidates |
| Lead time | first approved-ready timestamp to integrated acceptance; show p50/p90 only with adequate sample and sample count |
| Active work and waits | distinguish author/tool active time, dependency wait, review queue, review work, integration queue/work and owner wait; concurrent contributor time separate from calendar time |
| Rework/escape/revert | material review revisions, post-acceptance defects and reverted integrations; include severity and attribution limits |
| Test reliability | first-run failures, retry-only passes, quarantined tests, flake causes; never hide failure with retry success |
| Useful utilization | accepted/relevant author/reviewer work relative to observed availability; unknown periods remain unknown; do not optimize agents to appear busy |
| Cost and usage | provider-reported input/cache/output, model/tier/auth class, tool/runner costs, known/estimated/unknown values; separate subscription usage from incremental cash |
| Reuse | candidate investigated, component actually consumed, wrapper/adapter, duplicate avoided, acceptance and maintenance cost; repository downloads are not reuse |
| Critical path | requirement dependency chain and aged blockers; tasks accepted off the release path do not automatically accelerate release |
| Tool value | calls/tokens/latency, useful result/artifact, failure rate, maintenance and external cost; disable unused access without reinstall churn |

Suggested report views: delivery and next blockers; quality/finding closure; model/tool usage; recovery incidents; reuse decisions. No real-time vanity dashboard is required. Unknown historical timing is not reconstructed from guesses. Preserve sampled current evidence and collect new events from normal checkpoints.

Langfuse is a conditional isolated trial for trace/evaluation queries that the simple report cannot answer. Send only approved redacted metadata initially; prompt bodies, sensitive code, user data, secrets and hidden reasoning are excluded. Define access, retention, deletion/export and regional destination before external transmission. Use one trace backend. Do not silently add LiteLLM, another proxy or a second telemetry database alongside it.

Concurrency increases require ready independent work, non-overlapping ownership, actual host capacity, reviewer/integrator headroom and improved accepted throughput. Compare equal task classes before/after. Reduce concurrency when conflicts, review waits, retries or total cost offset gains. The lack of work-time ceilings does not authorize unbounded spending or resource expansion.
