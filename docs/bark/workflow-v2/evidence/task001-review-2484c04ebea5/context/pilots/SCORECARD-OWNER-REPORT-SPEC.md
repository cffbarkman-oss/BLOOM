# LOW-risk migration pilot — readable owner scorecard report

Planning specification prepared by PROMPTS, source turn `01a18cb1-d1af-7222-8f37-beeb52b86df4`; original public reply is preserved in `sources/PROMPTS-LOW-RISK-MAIN-PILOT-REPLY.json`. Owner decision V2-27 keeps the main pilot LOW risk. The earlier MEDIUM-risk native preflight checker remains deferred and unassigned.

This document does not allocate a task number, reserve files or launch a worker. The canonical Core Issue will bind the one allocator's number, exact starting commit, this specification hash, reservation and worktree. The assignment base must contain this tracked specification; PROMPTS' original source-code evaluation was at `373e4f824b33f6778b1cc634ab750b30809518eb`. Rebind preparation to the actual specification-containing checkpoint only after confirming the implementation/test baseline remains unchanged. Do not add an untracked specification outside the task scope or falsify its starting commit.

## Objective and scope

Implementor: WORKING 1, native GPT-6.1 Sol, Medium reasoning. Risk: LOW, because the change only formats an already supplied local export. No task admission, ownership, integration, permission, credential, network or model operation is added.

Complete existing requirements `COMP-S39-L0741`, `COMP-S39-L0735`, `COMP-S39-L0711`, `COMP-S55-L0840` and the valuable LOW-risk Pilot A requirement. Existing `scripts/bark_scorecard.py` validates an export and emits aggregate JSON; the genuine gap is its missing readable task-level owner report.

Only permitted implementation files:

- `scripts/bark_scorecard.py`
- `tests/test_bark_scorecard.py`
- New `docs/bark/workflow-v2/SCORECARD-REPORT.md`

Reuse existing `measure()` validation and arithmetic. Preserve default JSON behavior. Add an explicit Markdown output option. Do not add another task schema, queue, scheduler, polling service or task authority. If implementation requires changing acceptance, permissions or authoritative task state, stop and report that scope change.

## Required report

Present export source, retrieval time and coverage; merged-and-verified tasks with their supplied evidence; tasks **reported as implementing**; blocked tasks with recorded reasons; CONTROL intake/review tasks; outstanding owner decisions actually supplied in the export; and measured metrics with sample counts and explicit unmeasured limitations.

An export does not prove that a process is currently running. Missing titles, reasons or decision descriptions display **not supplied**. Missing usage/costs remain unavailable. Do not manufacture tasks, decisions, reasons, results or precision, and do not fetch additional data. Escape task-supplied formatting/HTML/newlines so they cannot forge headings, links or report sections. Ordering is deterministic. A fixture or empty export never establishes operational throughput.

## Acceptance and tests

1. Default JSON behavior remains semantically unchanged; the explicit Markdown mode categorizes supplied tasks correctly.
2. Missing data remains explicit; there are no invented decisions or implied live-process observations.
3. Merged & Verified retains existing merge-SHA/post-merge-evidence validation.
4. Existing sourced account-charge arithmetic is unchanged. List-price estimates never become actual charges.
5. Data renders as inert text, including embedded formatting, HTML and line breaks; report ordering is deterministic.
6. Reporting does not mutate input, task records or repository; no credentials, network or model calls.
7. Document invocation, provenance/coverage limits and the distinction between fixture output and observed throughput.

Extend representative mixed-state/missing-data fixtures and both CLI modes within the existing test file. Run `python3 -m unittest discover -s tests -p 'test_bark_scorecard.py'` and `git diff --check`. Investigate and repair relevant failures within scope. Broader required CI belongs to CONTROL on the exact integration commit.

## Admission, handoff and recovery

Before execution, bind one actual Core Issue/number through the existing allocator; pin this spec and exact source commit; verify current ownership/dependencies and isolated worktree. Verify the actual native session's model, Medium reasoning, workspace and effective restrictions. A generated config alone is insufficient. The owner manually delivers the PROMPTS assignment. General V2 activation stays off.

The worker implements, tests, checks every criterion or records exceptions, and completes one final self-review. Return a full uncommitted handoff through the existing capture/verify/restore/submission path, including modified and untracked files, test evidence, limitations, source/spec/reservation identity and a durable checkpoint. No worker commit, push, PR or merge. Preserve the worktree until CONTROL's capture/reconstruction receipt exists.

After interruption, the fresh session verifies checkpoint and file hashes and continues only unfinished work under the same task/reservation. Unknown submission effects require receipt readback rather than duplicate submission. CONTROL independently reviews/reconstructs, accepts or requests correction, and alone owns later commits, PR, CI, required human approval, separately authorized merge and post-merge verification. Only that complete lifecycle satisfies Pilot A.
