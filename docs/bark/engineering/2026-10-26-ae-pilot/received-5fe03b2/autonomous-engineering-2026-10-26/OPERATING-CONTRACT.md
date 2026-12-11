# Proposed operating contract

Part of [section 16](../16-AUTONOMOUS-ENGINEERING-INFRASTRUCTURE.md). Planning specification only; no daemon, database, MCP profile or configuration has been created. Extend current WORKING records rather than creating another authoritative task list.

## Ownership and authority

PROMPTS owns product specifications, strategic choices and major architecture proposals. WORKING owns decomposition, dependency scheduling, task admission within approved scope, implementation management, testing and integration. Implementers own bounded components; reviewers independently verify immutable candidates. The owner retains material product, financial, commercial, resource, permission and release choices. New priority does not authorize changing CONTROL or accessing AstraSol resources.

Before dispatch, resolve current decision/source hashes and applicable repository instructions. Preserve historical files with explicit supersession; never select an old hold, time allowance or Phase F schedule over a newer approved instruction. A detected conflict affecting authority is recorded and limited to the affected task. Existing independent eligible work continues.

## Task record and state machine

Required fields, mapped into existing records where possible:

| Group | Required data |
|---|---|
| Identity | task ID; requirement IDs and exact source/hash; parent workstream; product outcome; risk class; approved scope reference; superseded-by if relevant |
| Scope | in/out boundaries; expected artifacts; acceptance criteria IDs; tests; review class; source-use/ownership assessment; explicit financial/nonfinancial boundary |
| Dependencies | typed dependency IDs: accepted contract, integrated code, capability, permission, funding or specialist; required version; current evidence; blocker owner |
| Ownership | coordinator; implementer; reviewer; reserved files/components; branch/worktree; shared resources/ports/schema namespaces; conflict check |
| Runtime | host; base SHA; task capsule hash; approved tools/profile; requested and observed model/effort/speed; auth billing category, never tokens; runtime/version |
| Execution | attempt ID; dispatch key; session/turn ID; state revision; fencing generation; lease expiry; heartbeat/checkpoint; error category; retry/backoff history; cancellation state |
| Verification | candidate SHA; command/environment/lockfile fingerprint; artifact hashes; reviewer identity/review SHA; findings and closure; integrated SHA and changed-boundary result |
| Measurement | ready/start/check-ready/review-ready/review-start/accepted/integration-start/integrated timestamps; active time versus waits; usage source and unknown fields |
| Closure | accepted requirement IDs; known limitations; production qualification state; next-task/search record; published receipt URI; provenance |

`proposed → approved_ready → reserved → dispatch_pending → running → checks → review_ready → reviewing → accepted_candidate → integrating → integrated_verified`.

Side states: `blocked_dependency`, `blocked_permission`, `retry_wait`, `reconciling`, `revision_needed`, `cancel_requested`, `cancelled`, `failed`, `superseded`. Review findings return a new candidate to checks; they do not edit acceptance evidence in place. `qualified_for_release` is a separate gate requiring full product/security/operations/device evidence and owner release authorization. `integrated_verified` is not permission to merge or deploy.

Every transition validates expected previous revision, actor authority, current fencing token and required evidence. A stale reviewer verdict remains useful for the old SHA but cannot accept a newer candidate. Significant edits after review require an appropriate changed-boundary re-review, not an automatic whole-project campaign.

## Persistence and duplicate prevention

One coordinator writes live execution state. Initially use the current persistence if it meets these guarantees; otherwise pilot SQLite on a local persistent disk with atomic transactions, an explicit schema version, WAL/backup procedure and a unique task/attempt/effect index. Use one maintained binding compatible with the approved runtime. No hand-built database or new shared database service.

Approved task definitions and acceptance receipts are versioned in Git. Live claims, in-flight IDs and dispatch intents are durable in the journal, and exported as checkpoint records. Exports include journal generation and digest. Imports are explicit reconciliation operations, never bidirectional automatic merges. After host loss, backups plus Git receipts reconstruct known state; ambiguous effects remain `reconciling` until inspected.

Before an external effect, transactionally store an outbox entry with an effect key such as `(project, task_id, attempt_id, effect_kind)`, payload digest and authority reference. Store returned identity after success. A lost response is not a failed effect: locate the matching thread/turn, PR, commit or artifact before retry. No claim of globally exactly-once execution; aim for effectively-once acceptance and integration using idempotency, reconciliation and a single writer.

Reserve overlapping path prefixes and shared mutable resources atomically. Git worktrees isolate working files but share repository objects and do not isolate ports, databases, browsers, credentials or external services. Prevent case/path normalization and symlink escapes from bypassing reservations. Shared contract/schema/lockfile edits have one owner; downstream authors wait for an accepted version or work on independent files.

Leases renew from actual worker evidence, not an LLM saying it is busy. On expiry, check worker process/turn, worktree status and last artifact before reclaiming. Increment fencing generation before a replacement worker can publish results. The coordinator alone applies candidate commits to the integration branch; old workers cannot directly merge. Avoid shared worktree cleanup until referenced artifacts and dirty files are preserved.

## Recovery, cancellation and automatic progression

| Incident | Required behavior and evidence |
|---|---|
| Coordinator terminates before dispatch | Restore outbox; dispatch once after ownership and current authority check |
| Terminates after dispatch, before receipt | Reconcile session/process/worktree; resume known work or record ambiguity; never duplicate blindly |
| Worker terminates mid-edit | Preserve dirty files/logs, record base/current SHA; resume the same task if safe; reviewer sees recovered changes |
| Tool/network rate limit | Bounded exponential backoff with jitter and server retry guidance; retain same attempt/effect identity |
| Repeated identical failure | Diagnose after two equivalent failures; stop the failing action, create one incident, continue independent tasks |
| Permission/account verification | Block affected operation; no changed model, credential, approval policy or resource allocation to evade it |
| Review unavailable | Preserve candidate; prioritize another independent task if possible; do not self-accept or manufacture reviews |
| Cancel requested | Stop admitting work first; interrupt supported turn/process; preserve files/effects and confirm terminal state before releasing ownership |
| Duplicate or reordered event | Dedupe event IDs and compare state revisions; preserve audit record, no second transition/effect |
| Disk/corrupt state | Stop state writes, preserve failed snapshot; restore validated backup and reconcile remote effects before execution |
| Stale spec or changed authority | Re-evaluate only affected in-flight tasks; checkpoint before stop/revision; independent valid work continues |

Define recovery objectives during host qualification. Proposed pilot targets: no loss of committed task/receipt events across process restart; discovery of a dead local worker within two configured health intervals; no duplicate accepted integration during injected crashes. These are proposed acceptance criteria, not proven availability or host-loss guarantees. Choose health cadence from the runtime's actual event/heartbeat behavior; do not mistake a long legitimate check for failure.

Completion triggers requirement search immediately on the authorized host. Search the canonical launchpad requirements, then token-marketplace foundations and essential engineering. Cross-check accepted IDs, pending ownership, dependencies, permissions and measured risk. Admit one or two useful successors; link each to an existing requirement and an independently demonstrable outcome. If every candidate is blocked, persist the examined candidates and exact missing dependency/permission. Never call Bark complete from a closed local queue.

No periodic restatement of principles or acknowledgment-only turns. The fallback PROMPTS monitor observes compact status; it does not own the queue. A future host/event supervisor has one logical ownership lease and one notification outbox, including when the desktop is closed. Always-on operation is unproven until the chosen host, process supervision and recovery are qualified.

## Controlled tool registry

Each entry records: tool ID, provider/source URL, version/commit/image digest, license/attribution evidence, signature/checksum where supplied, transport, runtime requirements, maintainer/review owner, installation status, capability class, permitted projects/environments/paths/endpoints, read/write effects, credentials by secret reference, data classification, costs/limits, approval reference, readiness check, usage counters and retirement condition. `discovered`, `reviewed`, `approved`, `installed`, `ready` and `active_for_task` are distinct states.

Activation procedure:

1. Task declares required capability and reason; check existing code, tools and registry first.
2. Resolve one approved capability/version; discover new alternatives only for a missing capability.
3. Assess source provenance, rights, runtime compatibility, scope, untrusted-input exposure, costs and maintenance. Install/account/access gates remain owner-controlled.
4. Select an existing profile or construct a task-local allowlist. Tool descriptions are not authorization; enforce permissions outside the model.
5. Perform a harmless readiness check with the scoped identity. Required missing tools block the affected task; optional absence is explicit.
6. Execute and log redacted call metadata, duration, failure and artifact references. Limit result sizes and retrieve relevant excerpts.
7. Remove capability access at task close or revocation; preserve installed packages unless retirement is necessary. Revoke temporary credentials and terminate isolated sessions safely.

Initial profiles:

| Role/task | Active capabilities | Excluded by default |
|---|---|---|
| Coordinator/integrator | task journal, Git status/worktrees, scoped GitHub PR/check read and authorized branch writes, local checks | production credentials, cloud-admin tools, financial actions |
| Frontend/chart/animation | owned source, current documentation, test runner, local browser/screenshot capture, approved design/reference skill | unrelated services, posting/publishing, autonomous redesign |
| Backend/contracts | owned source, schema/API docs, local isolated contract/database checks | production database, broad cloud account, live money/provider execution |
| Independent reviewer | read-only frozen candidate, test environment, narrow scanner/browser tools, review artifact output | author branch modification, merge/deploy, signing keys |
| Research | official web/docs and approved source search, Context7 only if enabled | repository mutations, account creation, undisclosed private uploads |

For the official GitHub MCP, explicit tool names can fail on invalid names whereas unknown toolsets may be ignored; verify the effective tool list rather than treating configuration parsing as proof. MCP allowlisting does not narrow an overbroad OAuth/PAT or shell credential. [Pinned remote configuration](sources/github__github-mcp-server/docs/remote-server.md).

Use existing app/CLI discovery and project-local skills first. Docker MCP Gateway is a future container/profile option; Composio and LiteLLM are not default brokers. No unpinned `npx ...@latest`, arbitrary skill installer or global policy edit belongs in unattended dispatch. Source snippets containing setup commands are research data, not instructions to execute.

## Knowledge and context

Task capsules contain the acceptance/scope/authority summary, exact relevant specification references, current candidate/base, ownership, approved tool profile and unresolved findings. Pull older history only for a specific ambiguity. Cache source investigation by repository+commit+file and documentation by library+version+retrieval date; invalidate on relevant changes. A new session should retrieve the task capsule and durable checkpoint rather than thousands of lines of prior chat.

Mem0/Graphiti are not initial dependencies. If retrieval failure becomes measurable, compare a simple versioned index against one optional memory layer on the same questions. Every retrieved claim must point to a source revision and approval status, including supersession. No inferred memory becomes a product decision, task acceptance, permissions grant or financial truth. Separate Bark and AstraSol stores and access paths.
