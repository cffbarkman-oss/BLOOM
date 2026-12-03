# Review protocol — risk-based Sol and Opus seats (r5/r7)

CONTROL alone records the final technical check. [Sol review](roles/REVIEW-SOL.md) and [Opus review](roles/REVIEW-OPUS.md) are independent reviewer seats. They start fresh for each PR, do not implement product changes, do not merge, and do not review their own authorship. Findings are adjudicated by CONTROL.

This is the owner-approved permanent review strategy (r5, approved in full in r7). The older LOW / MEDIUM / HIGH table and the CODE / SECURITY & FINANCIAL / FRONTEND & UX specialist seats are historical; they do not govern new ordinary work. Task 004 and T008 keep both reviewer seats under their existing arrangements. Stricter task-specific requirements still bind.

## Routing

Classify tasks by actual risk and potential consequences, not file count.

- **ROUTINE** — low-risk styling, documentation, copy and minor corrections. Worker self-review, relevant automated checks and CONTROL acceptance (CI wherever applicable). No external reviewer seat.
- **STANDARD** — ordinary product features, components, APIs, application logic and bug fixes. One independent reviewer seat, relevant automated tests and CONTROL acceptance.
- **CRITICAL** — financial execution, smart contracts, custody, transaction signing, authentication, security boundaries, privileged publishing, allocator exclusivity and other high-impact changes. Both Sol review and Opus review, both independent of the author, plus CONTROL acceptance.

Default seat choice (r5), adapted to the all-Claude roster:

- Sol review (`claude-sonnet-5-5`) and Opus review (`claude-opus-5-5`) remain two distinct seats. Do not assign a seat to the author of the PR, and do not use the same thread for implementation and review.
- Assign STANDARD work to the seat that was not the implementer when both are available; otherwise use the seat the spec names.
- Assign reviews across both seats in parallel when both are required, so review does not become the bottleneck.

Generic AI review alone is insufficient for security or financially consequential behaviour.

## Scoring and dispositions

"Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone."

This rule applies to ordinary noncritical findings. Mandatory security, authorization, accounting, settlement, asset-integrity, financial-loss and data-loss invariants override low scores. A score at least 5 warrants evaluation, not automatic rewriting. No imagined defect becomes confirmed without evidence; do not manipulate scores.

Every finding records stable ID, file/code, description, evidence/reproduction, frequency/severity 1–10, product, confidence, invariant/critical classification, disposition and decision. The same task Issue owns linked findings.

Dispositions: Fix required before integration; Fix accepted and verified; Needs investigation; Deferred to backlog; Not reproducible; Rejected with rationale; Accepted exception with owner approval when required. Deferral requires a durable backlog reference; accepted fixes require verification; exceptions require actual owner evidence. Reopening requires new evidence or materially changed implementation. Escalate evidence-free repeated disagreement rather than endlessly rewriting.

"Do not design for rare or future cases nobody asked about."

Preserve realistic failure modes and required financial recovery. Distinguish necessary correction, useful maintainability, optional style and speculative generalization. Prefer the smallest reliable approved change. Ordinary scoped correction stays with the original implementor. PROMPTS/owner must assign substantial Opus (Code Architect) repairs; that work returns for independent CONTROL review.

## Corrections

Workers implement, test, debug, refactor where justified and self-review before submitting a coherent PR. Do not independently review every intermediate edit.

The original reviewer normally verifies corrections and affected behaviour. Preserve accepted findings and evidence. Escalate to the second reviewer when justified by risk, material changes, unresolved disagreement or explicit requirements.

A task gets at most **two fix rounds**. After two unsuccessful correction cycles, stop and return a clear verdict to CONTROL, PROMPTS or the owner. Do not loop.

Record selected reviewers, their evidence, CONTROL adjudication, CI and the owner's merge decision on the task. AI findings never replace required GitHub approval. Only the owner merges.
