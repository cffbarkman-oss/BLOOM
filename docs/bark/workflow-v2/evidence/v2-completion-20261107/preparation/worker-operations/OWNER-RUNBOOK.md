# Using and maintaining Bark's implementers

The thirteen existing slots are prepared local environments. They are capacity
you can use progressively; they are not thirteen running development sessions.
You do not need the old WORKING or SDK chat to create a new session from preserved
context. Their preserved work and ownership still need reconciliation before
retirement. A missing chat does not establish that its writer has stopped.

PROMPTS plans and prepares assignments. You deliver them manually. Implementers
produce uncommitted work. CONTROL independently reviews, tests and integrates it.
GitHub holds current tasks, decisions and evidence. A new chat or directory does
not appoint another coordinator or transfer integration authority.

## Existing slots

| Slots | Approved model and environment | Existing role directories |
|---|---|---|
| WORKING 1 | GPT-6.1 Sol Medium, native Codex | `state/working-1`, `worktrees/codex-working-1` |
| WORKING 2–6 | DeepSeek V4.1 Flash-1017 through the selected Codex setup | `state/working-N`, `worktrees/codex-working-N` |
| CLAUDE 1–6 | Sonnet 5.5, native Claude Code | `state/claude-N`, `worktrees/claude-N` |
| ASTRA SPECIALIST | GPT-6 Astra Medium, native Codex, used when warranted | `state/astra-specialist`, `worktrees/astra-specialist` |

Those directory references sit under
`/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/`.
The dormant worktrees use preserved carrier `d9d282f8`. Keep that history;
an actual task must name and verify its own current exact starting commit.

The fresh combined checker sees thirteen static profile passes. It does not
establish thirteen current authenticated, fully qualified or concurrent workers.
Task 001, Task 002 and earlier finite boundary/model results remain preserved
within their recorded scope. DeepSeek's environment-based credential mechanism
remains blocked for real-key admission pending a qualified repair and your access
decision. The five affected profiles are not made operational by a static pass.

## Normal use

1. Ask PROMPTS for the next approved task. It reads the current GitHub board,
   dependencies, decisions, worker availability and CONTROL's review capacity.
2. PROMPTS prepares one task number and descriptive title, canonical Issue URL,
   exact base, approved specification, file scope, sole worker reservation,
   acceptance criteria, tests and handoff destination. Corrections retain the
   same task number. Workers do not choose the next number or claim another task.
3. CONTROL checks the current assignment, workspace, source/runtime/profile
   hashes, reservation and scope. Any access change is shown to you before it is
   applied. Existing tests/fixtures and consumed commands are never blindly rerun.
4. You manually deliver the concise assignment and run that task's reviewed,
   one-time dispatch command. A new chat is created only if you ask for one.
   Do not substitute a generic unrestricted Codex/Claude launch command.
5. The worker confirms task/worktree/base/reservation/context/dependencies, works
   only within scope, tests, fixes within scope and performs one full final
   self-review. It records every acceptance criterion and limitation, captures
   all uncommitted changes and submits the durable handoff, then stops.
6. CONTROL validates the complete handoff, reviews independently, tests the
   integration and accepts or requests correction. Only CONTROL creates the
   integration commit/PR and proceeds through CI, human review and authorized
   merge gates. Merge completion and production release are separate.
7. PROMPTS reads the board for progress. Implementers do not need to send messages
   into PROMPTS or CONTROL chats. No agent contacts another conversation without
   your specific instruction. A manual owner/CONTROL status update is the
   fallback until an approved minimal deterministic updater is qualified.

## Add or replace a worker

For another session in an existing verified slot, reuse its role and context;
do not rebuild the infrastructure. Check there is no active or unresolved task
using it, preserve any previous files/receipts, then prepare the new task binding.
A fresh chat does not inherit the old session's task authority automatically.

For a genuinely new slot or a different model, first record the owner-approved
roster/model decision through PROMPTS. Prepare a new, separate context, profile,
temporary directory and worktree from the existing templates. Review the exact
differences; ask you before any access change, credential connection, paid
commitment or installation. Never overwrite a live profile with the old
`bark_environments.py prepare` generator: it rewrites existing context/settings
and permissions. The existing checker knows exactly the approved thirteen slots;
new capacity needs a reviewed checker/roster update rather than silently counting
an unknown directory as a worker.

Qualify the new slot on a harmless admitted task: observe its actual model and
context, finite permissions, complete uncommitted handoff and recovery. CONTROL
reviews the result. A folder, login or self-test is not complete qualification.
Reuse finite existing evidence where applicable; do not invent product features
to occupy agents. Workspaces share approved context, with separate execution
state and task ownership.

## Pause a worker

Stop admitting new work to that slot. If a task is running, use its documented
checkpoint procedure and record intent before signalling its specifically owned
process. Preserve tracked, untracked, ignored in-scope, binary, mode and symlink
material plus journals, task/lease IDs and evidence. Confirm the actual process
outcome; chat inactivity is insufficient. Record the paused/blocked state and
retain the reservation until explicitly reconciled. No broad process kill,
deletion, automatic restart or lease reassignment is implied by a pause.

## Retire or remove a worker

First pause and capture it, resolve uncertain effects and independently verify
the export/restoration. Record the explicit authority/lease disposition and
effective fence. Ask you before changing repository, account, token, App or other
access. Do not delete chats, worktrees, branches or original receipts to make the
system appear clean. Retiring a slot does not remove its historical decisions or
accepted implementation. Reusing a role later needs a fresh current reservation.

The old-writer proposal is separate:
`/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/v2-completion-20261107/old-writer-retirement/RETIREMENT-PROPOSAL.md`.
Its access fences are candidates for your decision, not changes already made.

## Recreate after interruption or a lost chat

Verify the preserved export and its hashes, current GitHub task state and exact
handoff/checkpoint first. Preserve incomplete local work before preparing a new
environment. Fence the old attempt under the approved process; do not infer
revocation from age. Prepare a new session from the approved permanent context,
task/reservation/base and preserved checkpoint. You dispatch the reviewed recovery
manually. Reuse operation IDs/acknowledgements where required, reconcile uncertain
effects and retain all failure evidence. Do not initialize an old controller
database or replay SDK queues to inspect them.

Task 002's exact-command sequence failure and your Task 002-only exception stay
on record. That exception does not waive future worker or recovery requirements.
Do not rerun its old launch/recover/correction commands or clear its markers.

## Check setup without starting anything

This command needs no key and only prints a report. It invokes no worker/model,
contacts no service, changes no access and writes no file:

```bash
/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 -I -B /Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/v2-completion-20261107/worker-operations/check_worker_setup.py
```

It reuses the existing seven-slot checker, verifies the six Claude source pins
and known runtime bytes, and inspects fixed Git metadata. It reports thirteen
static slots separately from actual environment qualification and concurrency.
The admission template in `admissions/ADMISSION-TEMPLATE.json` is intentionally
incomplete. An operator may stage a non-secret current local snapshot there for
additional consistency checks. Even a consistent snapshot never grants launch
permission: the task-specific one-shot launcher must refresh authority, source,
ownership, marker, checkout and your manual dispatch before effects.

Use the project-pinned Claude executable, not generic PATH `claude`:
`/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/tools/claude-2.1.312/node_modules/.bin/claude`.
The native Codex executable remains
`/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`.
Executable hashes are in `CHECKER-BINDINGS.json`. These are source identity checks,
not permission to launch either program directly.

The existing durable handoff is
`/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/scripts/bark_handoff.py`.
Its `capture`, `verify`, `restore` and submission-validation operations remain
task-bound. The allocator/inbox stays
`/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/scripts/bark_task_records.py`;
do not initialize or allocate merely to inspect it. This runbook adds neither
another inbox nor another planner/scheduler.

## Increase parallel work gradually

The inspected Mac has 8 GiB RAM and eight CPU cores. That does not establish a
fixed safe number of simultaneous agents. Start with small independently scoped
work, measure actual overlap, memory pressure, provider/model allowances,
terminals/testing resources and CONTROL's backlog, then expand when evidence and
real tasks support it. Separate temporary resources, ports and reservations.
Thirteen configured slots do not require thirteen simultaneous sessions. There
is no arbitrary model-time ceiling; source freshness checks serve a different
purpose. Record configured, authenticated-observed, individually verified, ready,
active, proven concurrent and blocked separately.
