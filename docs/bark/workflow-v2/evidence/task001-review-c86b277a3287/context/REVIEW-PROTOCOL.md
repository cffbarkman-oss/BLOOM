# CONTROL review and adjudication

CONTROL alone accepts and integrates. CODE REVIEWER, SECURITY & FINANCIAL REVIEWER, and FRONTEND & UX REVIEWER are reusable read-only capabilities. Use native review or temporary read-only subagents; do not create equal-privilege controllers. Technical sandbox tests must establish denied source writes and no merge credentials before claiming enforced reviewer isolation.

Classify actual changed behavior as LOW, MEDIUM or HIGH. LOW requires worker self-review, deterministic checks, CONTROL review and CI. MEDIUM adds relevant specialist review where useful, with the choice recorded. HIGH requires independent security/domain review, stronger relevant tests and human approval. Generic AI review alone is insufficient for security or financially consequential behavior.

"Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone."

This rule applies to ordinary noncritical findings. Mandatory security, authorization, accounting, settlement, asset-integrity, financial-loss and data-loss invariants override low scores. A score at least5 warrants evaluation, not automatic rewriting. No imagined defect becomes confirmed without evidence; do not manipulate scores.

Every finding records stable ID, file/code, description, evidence/reproduction, frequency/severity1–10, product, confidence, invariant/critical classification, disposition and decision. The same task Issue owns linked findings. Use scripts/bark_review.py to validate exact task/base/handoff binding and admissible adjudication; the checker does not establish truth or human independence.

Dispositions: Fix required before integration; Fix accepted and verified; Needs investigation; Deferred to backlog; Not reproducible; Rejected with rationale; Accepted exception with owner approval when required. Deferral requires a durable backlog reference; accepted fixes require verification; exceptions require actual owner evidence. Reopening requires new evidence or materially changed implementation. Escalate evidence-free repeated disagreement rather than endlessly rewriting.

"Do not design for rare or future cases nobody asked about."

Preserve realistic failure modes and required financial recovery. Distinguish necessary correction, useful maintainability, optional style and speculative generalization. Prefer the smallest reliable approved change. Ordinary scoped correction stays with the original implementor or authorized minor CONTROL repair. PROMPTS/owner must assign substantial Opus repairs; Code Architect returns complete uncommitted changes for independent CONTROL review.

Record selected reviewers, their evidence and access qualification, CONTROL adjudication, CI and human approvals on the task. Recover from the same Issue and pinned artifacts; no duplicate task queue or independent reviewer assignments. AI findings never replace required GitHub approval.
