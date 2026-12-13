Bark Codex worker preparation audit — 7 November 2026

This is a new local, source-only audit and correction candidate. No live worker
configuration, context, access, task, lease or credential was changed. No model,
provider, prior pilot, probe, controller, worker or chat was started. V2 remains
inactive. The seven existing environments are retained; nothing was recreated.

The files CURRENT-STATIC-CHECK.json and CANDIDATE-STATIC-CHECK.json contain the
exact individual paths, source hashes, current base and checker findings. The
checker only reads known config/context/catalog files and fixed Git metadata.
CHECKER-TESTS.txt records nine meaningful wrong-role/model/provider/permission/
dispatch/environment mutation checks, all passing. These are checks of the
checker, never evidence of actual model execution or OS permission enforcement.

| Slot | Existing model selection | Live static setup | Runtime evidence retained | Remaining qualification |
|---|---|---|---|---|
| WORKING 1 | gpt-6.1-sol, medium; native Codex | Static pass | Task 001's finite native model/context, complete handoff and CONTROL integration, merged and verified | Current runtime refresh; WORKING 1 interruption/recovery; safe parallel capacity |
| WORKING 2 | deepseek-flash, high; Codex selected after existing comparison | Static pass, real-key admission blocked | Provider account/alias mapping and finite matched benchmark; not this complete individual profile | Repaired credential delivery; current individual auth/model/context; full handoff/recovery and CONTROL integration |
| WORKING 3 | deepseek-flash, high; Codex | Two catalog identity defects; candidate prepared | Existing finite OS/filesystem checks only | Apply reviewed role-only correction, plus the same DeepSeek family credential and individual qualification gates |
| WORKING 4 | deepseek-flash, high; Codex | Two catalog identity defects; candidate prepared | Existing finite OS/filesystem checks only | Apply reviewed role-only correction, plus the same DeepSeek family credential and individual qualification gates |
| WORKING 5 | deepseek-flash, high; Codex | Two catalog identity defects; candidate prepared | Existing finite OS/filesystem checks only | Apply reviewed role-only correction, plus the same DeepSeek family credential and individual qualification gates |
| WORKING 6 | deepseek-flash, high; Codex | Two catalog identity defects; candidate prepared | Existing finite OS/filesystem checks only | Apply reviewed role-only correction, plus the same DeepSeek family credential and individual qualification gates |
| ASTRA SPECIALIST | gpt-6-astra, medium; native Codex | Static pass | Prior finite native model/context check | Current runtime/auth refresh; complete uncommitted handoff/recovery; on-demand approved assignment and safe capacity |

All seven WORKER-ROSTER entries currently say environment_verified:false and
active:false. This audit does not query running model processes, so those are
recorded roster facts, not fresh process-quiescence evidence. Historical evidence
is identified from current versioned roster/source records and was not rerun.

Each slot has a separate state directory, temporary path, role context and
worktree. Every observed worktree HEAD is the explicitly fenced historical
preparation carrier d9d282f871a105c2c7944383d1fc9d46ab89f05c. The tracked trees
are clean and share work/bark-core/.git. Untracked and ignored material was not
enumerated by this static check. A dormant preparation base is not a new task's
admission base; retain it until an individually approved task names the actual
current exact base. Do not reset, rebase, clean or delete these worktrees.

CONTEXT.txt equals developer_instructions for all seven. They identify the right
role, latest authoritative context and dormant/manual-dispatch guard. They pin
Research 7f67981c1d038449305b614b1308242e18418998 as dated preparation evidence and
require future task preparation to refresh adopted material. Context does not
claim live Research synchronization or permission to resume historical tasks.

The concrete defect is confined to WORKING 3–6 models.json. Each copied catalog
still identifies WORKING 2 in base_instructions and instructions_template. Four
candidate-catalogs/working-N/models.json files change only those two role text
occurrences. Their original bytes are in before/, their exact differences are in
working-N-catalog-identity.patch, and before/after hashes are in
CATALOG-CORRECTIONS.json. No provider, model, feature, permission, effort, context
window or other catalog field changes. All seven static profiles pass when those
unapplied catalog candidates are substituted. Parent/CONTROL must review before
installing these identity corrections; installing them does not qualify workers.

All five DeepSeek configurations use the same environment-key mechanism. The
preserved WORKING 2 counterexample showed a fixed query could read a fake key in
an owned parent's startup environment. Clearing the shell child's environment or
passing the filesystem/network tests does not repair it. Treat real-key admission
to every equivalent DeepSeek profile as blocked pending a technically qualified
repair. The old WORKING 3–6 os_boundary_verified:true values describe earlier
finite tests and must not be interpreted as a complete credential boundary.
There is no evidence here that any real key was exposed or that a chat vanished
because of DeepSeek. See DEEPSEEK-SECRET-DELIVERY-DESIGN.md for the concrete next
candidate and its mandatory owner gate.

Owner launch and admission procedure

1. PROMPTS reads current authoritative GitHub task/decision state, checks worker
   availability, exact dependencies, approved scope and CONTROL capacity. No
   task number or assignment is allocated by this audit or independently by a
   worker. Keep old Task 001/002/CP/PS10 identities, receipts and leases intact.
2. For an approved task, reuse the existing state/worktree template, prepare a
   current pinned base/specification/reservation/epoch/revision, role/context
   references, bounded file scope, tests, risk and handoff destination. Resolve
   untracked/ignored work before altering any worktree. A new paid provider run,
   sensitive access change or unresolved security exception needs the owner's
   applicable concrete decision first.
3. CONTROL independently checks the prepared admission and current runtime
   permissions. Check the exact worker profile; another profile's pass or this
   checker cannot substitute. No general worker commit/push/source credential
   is granted. Task-status fallback remains manual owner/CONTROL unless a
   separately qualified minimal deterministic updater is adopted.
4. The owner manually dispatches the approved PROMPTS task through its reviewed
   one-time command. Do not launch generic unrestricted Codex directly from
   these dormant profiles to bypass admission, freshness or ownership guards.
5. Worker confirms identity/worktree/reservation/base/context, implements only
   approved scope, runs relevant tests, reviews once, checks every criterion,
   preserves tracked/untracked/ignored/binary/symlink/mode/deletion material and
   submits through the existing bark_handoff.py contract. No commit, push, PR,
   merge, other-chat contact, authority transfer or activation is permitted.
6. CONTROL validates the manifest and complete durable snapshot, captures and
   reviews independently, performs integration tests, requests correction or
   accepts, then uses the existing CI/human-review/merge gates. PROMPTS reads
   the authoritative status board; workers do not message other conversations.

Bounded offline verification to prepare next

Re-use bark_handoff.py; do not introduce a second inbox, allocator or task system.
A harmless fixture can exercise text, executable-bit change, deletion, binary,
untracked and explicitly in-scope ignored bytes, plus interruption after durable
capture and recovery from that exact snapshot. A test-only task contract stays
outside the live allocator/board and must be labeled non-product/no authority.
For each slot, validate profile identity/base, accessible current context and
read-only shared context, denied source/App credentials and integration writes,
no inherited credentials, exact complete captured bytes and owner-visible exit.
Use fresh paths; never replay consumed original probes or old model sessions.

An outside-profile utility test proves capture mechanics only. Individual
environment evidence requires executing the exact role's bounded permission
profile, with current runtime pins and legitimate outside controls. A real model
identity check or model interruption is a distinct owner-dispatched pilot. Use
existing Task 001/002/benchmark evidence where it genuinely applies; do not buy
five redundant runs simply to increase the worker count.

The expanded architecture is thirteen potential implementors, not thirteen
simultaneous model runs. Parent's fresh host inventory reports 8 GiB RAM, 8 CPUs
and about 31 GiB free disk. Demonstrate small independent parallelism first,
including separate task scope/temporary paths/ports and bounded CONTROL intake.
Measure actual memory, provider concurrency, review backlog and interruptions
before increasing capacity. No concurrency figure is established by this audit.
