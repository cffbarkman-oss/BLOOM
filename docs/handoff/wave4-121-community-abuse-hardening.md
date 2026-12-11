# Wave 4 — 121: Community abuse hardening

Date: 2026-12-07 (Stockholm). Starting HEAD `c9bfa95` on runner branch
`frontier/round3b-2026-12`, clean at entry. No Git writes. Runner owns commit
and push. Scope: offline, synthetic test profile, no real-data or money
path. No UI, new network calls, external source data, keys, or runtime
dependencies.

Disposition: pass-with-limitations — synthetic content review, room throttling, sticky holds, pending appeals and restricted review metrics implemented; production conduct, adjudication, age/identity, privacy and durable-store policies remain unapproved.

## Step evidence

| Step | Implementation and test files / witnesses |
| --- | --- |
| 1 — content heuristics | `packages/community/src/abuse.ts`: normalized repeated content, shortener and resemblance hints, lexical address-edge comparison of distinct visible tokens, mass mentions. `packages/community/test/abuse.synthetic.test.ts`: “synthetic abuse corpus labels and repeat detection”, “synthetic links use offline host hints, not safety verdicts”, “synthetic address lookalikes use distinct visible recent tokens”, “synthetic mass mentions are lexical review signals”. Social and room suites prove same-thread visibility isolation and unchanged link admission. |
| 2 — raid / slow mode | Explicit host fixture policy; room rolling and age-cohort windows plus per-stable-principal room slow mode. Unknown age is not known-old. Accepted holds count; repeated throttled requests are coalesced without extending quotas. `packages/messaging/test/abuse.synthetic.test.ts`: “room throttle evidence coalesces across rotation and replay”; `packages/community/test/project-abuse.synthetic.test.ts`: “synthetic project throttle persists evidence without publishing”; guard suite “synthetic room and new-account budgets and slow mode”. |
| 3 — hide / appeal | `packages/community/src/{social,social-types,social-backend,posting,moderation,queries,types}.ts`, `packages/messaging/src/{service,types,backend}.ts`: metadata atomic with domain event, strict replay, persistent adoption (no guard-removal bypass); hide before normal selection, no heuristic deletion or auto-release. Owner-only existing pending appeal shape (no fabricated staff action). `social-abuse.synthetic.test.ts`: holds survive replay, independent edit hold, owner-bound pending appeal, consent/manual reversal cannot release hold, durable adoption. `project-abuse.synthetic.test.ts`: hold before projection, owner-only pending appeal and reopen. Messaging: “abuse hold stays private and pending across replay”, “edit undo and restore cannot bypass a newly configured room guard”, “file replay rejects malformed or omitted adopted guard evidence”. Notification adapter rejects held records even with stale supplied audience (`packages/notify/test/sources.synthetic.test.ts`: “synthetic heuristic hold produces no social notice”). |
| 4 — metrics / false-positive review | Shared closed reason counts, appeal count, redacted pending review rows and staff role/scope/privacy gates; owner-only views separate. Evidence IDs bind domain occurrences. `abuse.synthetic.test.ts`: “synthetic metrics and pending review exports are redacted and role-checked”, “synthetic policy and evidence fail closed”; social, project and messaging appeal/queue tests exercise the composed journals. Metrics count accepted evidence and coalesced denials rather than raw request counts, and are not misconduct findings. |
| 5 — corpus and threat map | `packages/community/test/fixtures/abuse.synthetic.ts` (synthetic: true, reserved domains and inert lexical address-like strings), synthetic policy fixtures and domain cases; [social-threats](../social-threats.md) S121 coverage table. `abuse.synthetic.test.ts`: “synthetic guard cannot run in non-test profiles”; explicit profile refusal in social and room suites. Privacy inventory covers domain journal metadata under existing Q05 retention groups. |

Project announcements/chat and social Ruffs/theses are covered along with
messaging rooms. The guard is opt-in trusted host configuration in the test
profile, not a client request field or default production policy. No
threshold candidates or policy answers are selected. Existing admission,
authorization, quota and compliance gates still take precedence. Structurally
inadmissible input is denied rather than written as a retrievable post.
Private DMs retain the existing authorization/moderation paths without new
heuristic collection. Existing historical originals and owner history
are not erased; private audit access is unchanged. Actual adjudication is
unavailable; pending appeals do not remove a hold.

## Failing-first and scope

- Project chat: test-first compiled witness
  “synthetic project chat holds flagged content before projection” failed
  (1 registered / 0 passed / 0 TODO / 1 failed) under the previous
  constructor (Reflect.construct allowed the prior API to run); previously
  the flagged post appeared in the chat projection.
- Social: first three focused cases ran against previous implementation,
  3 registered / 0 pass / 0 TODO / 3 fail on normal visibility. Final
  nine social cases pass, including adoption and corrupt replay.
- Room: old compiled service witness failed on mass-mention visibility
  (true versus false). Seven new messaging cases exercise guard, replay,
  privacy and throttling.
- Shared guard: test-first build cannot resolve new assessment/export
  declarations (no prior callable API). Eight passing cases and a named
  F14 TODO; no runtime witness possible before API exists.
- Notification: independent assertion extends stale audience coverage for
  held content; pre-change adapter had no held-record distinction.

All old assertions retain their exact meaning; no existing tests deleted,
skipped or weakened. Code written and tests passing are not independent
review or qualification. No original audit IDs or frontier items closed;
all prior dispositions retained. New F14 TODO/test for approved real-data
review export and retention.

## Limitations / decisions

decision-needed: Q04 Approve conduct, supported locale/domain and address-review rules, rate/slow-mode and escalation policy. Require written scoped policy and representative independently reviewed false-positive/negative evidence; fixture rules are not approved.

decision-needed: Q07 Which appeal policy applies to heuristic holds? Require approved outcome/authority, notice and appeal policy; only owner-bound pending intake exists, no release or adjudication.

decision-needed: Q06 Who owns moderation triage and independent review? Require named reviewer grants and approved queue/SLA/escalation; host-only review worklist is not a deployed moderation service.

decision-needed: Q02 Which trusted account-creation and principal binding is qualified? Require independently verified identity/age evidence. Missing, malformed or future age stays unknown under the stricter fixture budget.

decision-needed: Q05 Which counsel-approved collection, DM inspection, retention, export and appeal data rules apply? Require approved privacy scopes and retention/erasure adapter plus independent G10 review. No real-data export, private-DM classifier or new staff raw-content read.

decision-needed: Q08 Which durable journal and recovery/multi-writer contract is qualified? Require independent persistence and load/recovery verification; synchronous synthetic replay and bounded heuristic inputs do not qualify real operational throughput.

blocked: External moderation workflow / public HTTP presentation remain unavailable; need Q04/Q05/Q06/Q07-approved roles, actual reviewer assignments, policy and scoped API review. Existing pending appeal and staff-only host review/export are implemented without granting a new network path.

## Verification

Baseline from S120. Exact command with fetch omitted per runner:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4307 / 4164 / 143 / 0 | 4336 / 4192 / 144 / 0 |
| System (included in workspace) | 88 / 88 / 0 / 0 | 88 / 88 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Generated registers refreshed: `docs/handoff/INDEX.md`, `docs/frontier/STATUS.md`,
`docs/frontier-todos.md`, `docs/compliance-hook-sites.md` and package/count
`docs/review/attack-surface.md`, plus tables in `README.md`, `docs/package-index.md`, `docs/architecture.md`,
`docs/research/bark-map.md`, `docs/state-of-the-project.md`. Review inventory:
`docs/privacy-data-map.md`. No package/dependency or route inventory changes.

Workspace and system totals above are observed, with zero skips or cancellations.
A standalone secret scan flagged descriptive prose in the threat map.
Reworded the prose; the aggregate secret scan passed with the scanner unchanged.
The first full run reached the stale attack-surface inventory gate after
passing workspace, system, E2E and all preceding gates. Regenerated with
`node scripts/review-surface.mjs`: profile test sites and parser inventory
only. The remaining 16 gates passed on a targeted rerun.
No opt-in command applies. Runner independently re-verifies and commits.

**Final full verification: exit 0.** Exact second execution passed.
Locked install, build and typecheck passed. Workspace: 4,336 registered,
4,192 pass, 144 TODO, 0 fail, 0 skipped, 0 cancelled. System: 88/88.
Offline E2E: 19/19. Aggregate gates: 73/73.
