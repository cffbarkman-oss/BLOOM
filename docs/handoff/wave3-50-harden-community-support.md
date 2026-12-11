# Wave 3 — 50: Harden community and support

Date: 2026-12-04

Starting commit `b20622a` on `build/wave3-2026-12`, clean at entry.
Runner owns the single commit and push (`Prompt: wave3-50`); no Git
writes. Work is limited to offline backend contracts, local persistence,
input screening and moderation projection, not publication or payment effects.

## 1. Inventory and baseline

Read the [handoff index](INDEX.md), [wave1-08](08-announcements-and-project-chat.md),
[wave1-09](09-support-trail.md), [harden-05](05-projection-and-discovery.md#harden-notes-codex-2026-12-04),
[wave2-14](wave2-14-integrate-wave1-and-audit.md) (harden-loop waiver),
[wave2-23](wave2-23-harden-gap-sweep.md) (store and parser sweep), and the
later [social additions](wave2-30-social-profiles-posts.md). The inherited
store/codec tests remain; they are not a replacement for the missing
per-package properties. Also checked the audit catalog, status and review
and the post40 protected-region manifest; neither package has a directly
associated audit finding or protected-region entry.

Runtime export inventory, including internal validation and journal helpers:

| Module | Runtime surface |
| --- | --- |
| Community `repository` | `InMemoryCommunityRepository`, `FileCommunityRepository` (create-only journal). |
| Community `types`, `attribution` | `validXPost`, `MODERATION_GROUNDS`, `attribute`; other exports are DTOs and evidence types. |
| Community `sanitize`, `policy` | `InvalidContent`, `validateAllowedHosts`, `allowedHttpsUrl`, `sanitize`, `parseChatPolicy`, `loadChatPolicy`, `conservativeContentPolicy`. |
| Community `moderation`, `moderation-rules` | Permission tables, `requireRead`, `hasRole`, `canPublish`, `permitsModeration`, `replayCommunity`, `isVisible`, `isRestricted`, `ModerationService`, `ModerationProjection`, `assertId`, `assertReason`, `assertTime`, internal `activeAction`. |
| Community `posting`, `preferences`, `queries` | `PostingService`, `PostingDenied`, `PreferenceStore`, `CommunityQueries`; profile declarations are type-only. |
| Community `social`, `social-types` | `SocialService`, `socialFeedScope`, `SocialInputError`, `SocialDeniedError`, `SocialConflictError`; social DTOs are type-only. |
| Community `social-moderation`, `social-consent`, `social-backend` | `SocialModerationService`, `SocialModerationDenied`, `replaySocialModeration`, `SocialConsentService`, `SocialConsentDenied`, `promotionalReuseStatus`, `SocialBackend`. |
| Support `index`, `types`, `case` | `SUPPORT_SCHEMA_VERSION`, `CASE_CATEGORIES`, `replayCase`, `inMemoryCaseRepository`, `fileCaseRepository`; case DTOs and references describe facts, not authority. |
| Support `repository`, `validate` (internal) | `CaseJournal`, `memoryJournal`, `fileJournal`, `timestamp`, `validateEntry`. |
| Support `secrets`, `sla`, `payments` | `detectSecret`, `assertNoSecrets`, `SecretInputError`, `redactForLog`, `PREFERRED_SUPPORT_POLICY`, `responseSla`, `approvePayment`, `executePayment`, `NotImplementedError` (alias). |

Baseline compiled tests under Node v22.23.5:

```sh
node --test --experimental-test-coverage packages/community/dist/test/*.test.js packages/support/dist/test/*.test.js
```

Combined baseline was 93 registered / 89 pass / 4 TODO / 0 fail.
Branch coverage and uncovered line locations (compiled JS, not source line
numbers) show the main gaps:

| Module | Line % | Branch % | Uncovered compiled lines |
| --- | ---: | ---: | --- |
| Community moderation-rules | 94.39 | 78.95 | 29–30, 37–38, 40–41 |
| Community moderation | 97.27 | 91.96 | 46–47, 76–77, 171–172 |
| Community posting | 97.87 | 93.85 | 40–41 |
| Community preferences | 96.92 | 94.29 | 47–48 |
| Community queries | 99.14 | 87.23 | 24 |
| Community repository | 94.29 | 92.31 | 11–12 |
| Community sanitize | 94.67 | 95.12 | 30–31, 34–35 |
| Community types | 100 | 92.86 | — |
| Community social-backend | 20.00 | 50.00 | 10–49 |
| Community social-consent | 97.04 | 94.44 | 54–55, 82–83 |
| Community social-moderation | 99.19 | 95.12 | 54–55 |
| Community social | 97.92 | 89.75 | 440–447, 499–500, 521 |
| Support case | 96.53 | 95.00 | 49–50, 86–90 |
| Support repository | 100 | 90.91 | — |
| Support secrets | 100 | 98.44 | — |
| Support sla | 93.33 | 86.96 | 28–29, 46–47 |
| Support validate | 96.67 | 80.00 | 93–98, 207 |

Other package source modules measured 100% line/branch coverage (including
type-only or re-export modules). These are execution metrics rather than
proof of correctness. Gaps include moderation transition/appeal/reversal
validation, posting rejection, preference rejection, reversal query time,
repository revision refusal, URL parsing, social composition and relationship
lookup, consent replay checks, duplicate support references, policy clock
range and case-entry field validation.

## 2–4. Seeded properties, adversarial tests and frontier denials

Added 51 registered tests, including 40 new seeded fast-check properties
(13 wave-1 community at 250 runs, 7 social and 20 support at 200 runs).
Existing dev-only fast-check is used with fixed recorded seeds and at least
200 runs per new property; failure diagnostics include the seed and shrink
path. All fixtures are bounded and synthetic. Temporary files are isolated
and `.synthetic.`-named; closed schema records do not acquire unsupported fields.

- Social (seeds 50101–50107): generated profile/post input shapes, edit
  revisions, invalid size/Unicode/identifier/reference bounds, independent
  directed-follow and friendship model with mute/block, visible pagination
  and cursor exhaustion across moderation and profile visibility, assigned
  review decisions and replay, revision-bound local promotional instructions,
  and scoped cursor identity. The combined backend test reopens three local
  journals, checks hidden content remains absent, preserves owner history,
  and refuses a truncated moderation journal without rewriting bytes. An
  unavailable moderation observation does not return a visible post/profile.
- F14 remains `unavailable` even with a current explicit author instruction;
  the separate existing promotional publication TODO stays open.

- Wave-1 community (seeds 50081–50093, 250 each): generated policy
  integers and raw-token validation, host canonicalization and inert Unicode,
  bounded ID/reason/time validation, external reference attribution,
  least-privilege grant matrix, posting replay/rate/duplicate/clock model,
  structural-only content policy, visibility-filtered pages and refresh
  metadata, independent appeal and reversal replay, memory/file journals
  and private preferences. Existing moderation model seed 809 now runs
  250 instead of 100 iterations (assertions unchanged). Higher revisions,
  malformed and truncated files are refused and bytes retained. Queued
  concurrent callers share one repository owner; a duplicate create has
  exactly one successful append. This is not cross-process locking.

- Support (seeds 501001–501008, 501010–501012, 501020–501026 and
  501030–501031): canonical UTC time and entry shapes, rejected malformed
  fields, opaque Unicode reference identities, recursive plain data and
  log omission, elapsed first-response SLA model, case replay and status model,
  memory/file public case contracts and underlying journal contract.
  Includes duplicate IDs/references, wrong chronology, stale optimistic
  versions, isolated snapshots, malformed/truncated journals and competing
  append promises on one local owner. The detector checks fabricated lexical
  shapes across multiple scripts and inert fixed-width byte markers; no
  credential derivation, decoding or validation is performed. UTC edge cases
  span leap days, daylight-saving transitions and supported year limits.
- F15: each existing payment entry point independently asserts the exact
  `FrontierPendingError` type, frontier item, site and Q06 question, and
  that supplied synthetic payment-record snapshots remain unchanged.
  The existing three role-separation TODOs remain, not passing assertions
  about approval or execution eligibility.

Focused final coverage (144 registered, 140 passing, 4 TODO, zero fail):
community composition increased from 20.00%/50.00% to 100%/92.31%
line/branch; shared moderation rules reached 98.13%/93.18%, preferences
and repository 100%/100%, social 99.43%/92.26%, social moderation
99.19%/95.24%, consent 97.04%/94.55%, and policy 100%/97.44%.
All support source modules reached 100% line coverage: case, repository,
SLA, payments and re-export/constant modules also reached 100% branch;
screening 98.61% branch and entry validation 94.05% branch. Remaining
branches include defensive exceptional paths and individual malformed
variant checks; coverage is neither exhaustive input-domain proof nor a
new trust guarantee.

## 5. HB findings and audit disposition

The new guards are in non-protected input/clock validation only. These
regression names identify the isolated, ordinary offline tests; each was
observed failing before the corresponding source correction.

| ID | Status / file | Regression and correction | Fix commit reference |
| --- | --- | --- | --- |
| HB-01 | Fixed, `community/src/sanitize.ts` (`allowedHttpsUrl`) | `URL validator requires a literal string, not a JSON container`: the required literal-string guard was missing; validation now rejects non-string inputs before coercion. | `Prompt: wave3-50` |
| HB-02 | Fixed, `community/src/policy.ts` (`loadChatPolicy`) | Raw policy integer and duplicate-field property (seed 50093): validates original integer-value tokens and unique field names in addition to decoded schema, avoiding ambiguous numeric rounding and repeated configuration values. Canonical values and exact integer-valued decimal notation still accepted. Community half of HG-03 only. | `Prompt: wave3-50` |
| HB-03 | Fixed, `support/src/secrets.ts` | Synthetic multilingual detector and fixed-width lexical/byte-array checks: broadened conservative screening to the additional shapes with fixed generic errors and omission from logs. No comprehensive detection claim; ordinary data and public references can also match. | `Prompt: wave3-50` |
| HB-04 | Fixed, `support/src/sla.ts` (`responseSla`) | `support SLA rejects deadlines outside the supported UTC timestamp domain`: computed deadlines now must satisfy the same canonical four-digit-year UTC contract as supplied timestamps. Existing elapsed-time and deadline equality semantics unchanged. | `Prompt: wave3-50` |

No existing assertion was weakened, deleted, skipped or given a changed
expected value. Runner override requires one commit for this prompt, so
all HB fix references resolve to the same future runner commit. The
[harden-gap inventory](../wave1-hardening.md) records the HG-03 community
follow-up; its harness half is outside this pass.

No direct audit IDs apply to these package-local HB findings. Reviewed
original audit entries, histories and both status files for the analogous
already-fixed store behaviors, including AUD-081/156 recorded in wave 2
rather than the original medium/high table. No original audit fix or
status changed, and no audit finding is newly closed by these tests:

| ID | Status | Additional analogous contract evidence | Existing recorded fix |
| --- | --- | --- | --- |
| AUD-003 | Fixed | Successful append then detached state; inherited uncertain-write contract kept. | `f428ee2` |
| AUD-004 | Fixed | Corrupt/torn tail refusal with bytes preserved. | `ab87cfb` |
| AUD-063 | Fixed | Duplicate journal/replay refusal; optimistic version enforcement. | `0f4b216`, residual `d008e1b` |
| AUD-081 | Fixed | Detached records and nested snapshots, including reopening stores. | `8536837` |
| AUD-156 | Fixed | In-memory and persisted histories do not alias caller data. | `de8cb41` |

All other audit findings are outside this pass; no F16/F17 disposition
changed. See [catalog](../audit/findings.json), [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md) and [OPEN](../audit/OPEN.md).

## 6. Visibility, support screening and durability boundaries

The generated community permission model compares grants with allowed
roles and project scope; local moderator claims do not supply global
reviewer authority. Appeal decisions require an independent, assigned
reviewer and preserve independently active moderation records. All feed
checks apply visibility before pagination and count only eligible items;
refresh events retain only the project refresh signal, never hidden
originals or private moderation reasons. Owner-only original retention
is distinct from public read behavior. Both community and support test
concurrent callers on **one** synchronous local writer, not multiple
processes or independently opened writing handles. Corrupt tails are
rejected without file repair. Existing Q08 production persistence and
recovery choices remain outside this contract.

The support screening tests are lexical and deliberately conservative;
absence of a match cannot certify input as safe. No real credentials are
used. SLA computes elapsed UTC time using an injected clock, not a local
wall clock or business-hours calendar. Payment instruction data in these
tests are supplied synthetic snapshots, not financial calculation or
an approval or execution capability.

## Files changed

- `packages/community/src/{policy,sanitize}.ts`.
- `packages/community/test/{harden-wave1, social-hardening}.synthetic.test.ts`
  and `packages/community/test/replay.test.ts` (stronger run count).
- `packages/support/src/{secrets,sla}.ts`.
- `packages/support/test/{validation-properties,sla-properties,state-store-properties,payment-boundaries}.synthetic.test.ts`.
- `docs/support.md`, `docs/wave1-hardening.md`, this handoff and the generated
  `docs/handoff/INDEX.md`.
- Regenerated source counts/index: `README.md`, `docs/architecture.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`, `docs/state-of-the-project.md`.

## STOP notes and open boundaries

No STOP condition. Existing [F14](../frontier/compliance.md) promotional
publication policy and [F15](../frontier/README.md#f15-small-boundary-items)
independent support payment authorization remain fail-closed, registered
in the [frontier TODO registry](../frontier-todos.md), with TODO tests
retained. No frontier logic, money-moving logic, protected source, UI,
external calls, real key material or runtime dependencies added. No
Git writes. F17 remains untouched. This reaches state 2 of 4 only:
code written and tests passing, not independent review or production readiness.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,752 / 2,683 / 69 / 0 | 2,803 / 2,734 / 69 / 0 |
| Community focused | 62 / 61 / 1 / 0 | 88 / 87 / 1 / 0 |
| Support focused | 31 / 28 / 3 / 0 | 56 / 53 / 3 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Workspace baseline is the verified prompt 49 handoff. The runner command
(the runner-owned fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, full workspace and system runtime tests,
all 19 offline E2E steps, and all 47 aggregate gates passed. The workspace
registration/pass totals above reconcile the recorded entry baseline with
the 51 additional passing focused tests; no preexisting TODO classification
changed. The source-declaration count is 2,779 (distinct from runtime
registrations). Protected-region checks (89 region hashes and 12 whole-path
protections), frontier boundary/registry (162 markers), audit regression
map, secret scan, handoff index and OpenAPI compatibility all passed.
`git diff --check` passed. During iteration, the new literal-string, exact
policy, detector and clock-domain regression assertions failed as intended
before their guards were added. A generated-record test needed normalizing
the test input's object prototype, and new test titles were clarified
to avoid prose-only scanner matches; the existing gates and their allowlists
were unchanged. No independent review or production readiness is claimed.
