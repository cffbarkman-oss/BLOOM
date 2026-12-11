# Wave 2 — prompt 31: social rooms and messages

Runner checkout: `build/wave2-2026-12` at `8d02cc5`, clean at entry.
All parallel edits were coordinated within this prompt with disjoint
ownership; no unrelated uncommitted work. No Git writes performed. The
runner owns the single commit and push.

## Steps completed

1. **Types and append-only storage.** Added internal workspace
   `@bark/messaging` to avoid a TypeScript reference cycle between
   `@bark/community` and wave-1 support tests; no external runtime dependency.
   Typed room kinds, owner, invited/active/left membership, message revisions
   and tombstones, two-party conversations and explicit message requests.
   Memory/file create-only journals reuse the strict shared CommunityRepository
   adapter. Persist-first, complete historical replay, copy isolation and
   uncertainty poisoning. A request acceptance and the conversation creation
   are one record. Project/channel creation is creator-scoped, self-accept
   of an owner invitation requires eligibility; room ownership is not a
   content, financial or global moderation grant.
2. **Read-only eligibility.** Holder gate consumes the actual
   `@bark/evidence` holder distribution with source, reference, timestamp,
   scope-bound owner attribution and explicit freshness config. Only a
   positive observed account in fresh evidence can grant the gate; missing
   source/mapping, future, unavailable, unknown, contradictory, incomplete
   negative or stale evidence denies with a reason. Complete attributed
   negative coverage is scoped to supplied owners. Self-declared wallet
   association is never binding. Tier gate consumes the existing
   SubscriptionStatus type with fresh, observed subscription state only;
   no payments, tier math, roles or trading authority. Ordinary project
   chat requires an explicit project grant. All gated reads and content
   mutations re-evaluate gate and active membership.
3. **Safety.** Reuse support's conservative detector and wave-1 markup/link
   sanitizer for user-authored message content, edits, room title and
   report/moderation reasons. No secret echo, live key, link fetch or HTML.
   Explicit positive configurable rate windows; shared per-stable-account
   budget across rooms/DMs and credential rotation, aggregate per-room budget
   across members and a stricter additional request budget. Safety withdrawal
   remains available independently of the send budget. HTTP uses existing
   route budgets in addition to domain budgets; unauthorized and malformed
   body fields cannot supply identity or eligibility.
4. **Privacy and request lifecycle.** Compose with the same existing
   SocialBackend's live accepted-friendship and bilateral block state.
   Only friends can directly open a conversation; nonfriends submit a
   content-free request, then recipient accepts/declines/blocks.
   Accepted requests independently grant participant-only DM access; a
   blocked request is terminal even across future friendship changes.
   Participant reads, writes, conversation lists and events recheck current
   access. No moderation role or subscription bypass. No staff bulk export
   or arbitrary DM reader. Only an individually recorded participant report
   for a specific revision with closed ground permits moderator inspection,
   with a persisted metadata-only report-access record before disclosure.
   Reviewed content must be current, active and match report revision;
   changed, deleted or expired content is unavailable.
5. **Retention.** Immutable expiry per message from trusted config;
   no extension on edit. Author edit, revision reversion, withdrawal and
   restoration are audited transitions (current access and content policy
   for reversion/restoration, author may withdraw after loss of access).
   Read paths and trusted host sweep record permanent expired tombstones.
   Original text remains only in the private append-only store: expiry is
   not physical deletion/legal erasure. Explicit TODO(Q05) and
   fail-closed F14 release status, named TODO test; no public real-data
   deployment or retention/hold/erasure policy inferred.
6. **Moderation and appeals.** Reuse the closed grounds and shared
   wave-1 append-only ModerationProjection. Owner can moderate only their
   room, not other rooms (even same project) or DMs. Global moderator needs
   a matching specific report/ground/revision. Independent active hides
   survive reversal of other actions. Affected-author appeal and separate
   assigned reviewer with role/actor/appellant/participation conflict checks;
   default no assignments. Case metadata only, no additional content grant.
7. **Pull API/event feed.** Optional injected messaging backend on the
   shared social route/rate table, bound to exactly the same social backend.
   Verified read credential + host stable principal; POST additionally
   explicit social-write and single Idempotency-Key. Same principal/route
   payload fingerprints, redacted errors, no-store, recheck binding after
   body read, acknowledgements only, fail closed missing config/uncertain
   outcomes. Strict DTOs and preflight message text before reservation.
   Viewer/scope/list-bound paged pull messages and metadata-only event feeds;
   feeds apply current visibility, not a change-complete notification log.
   39 routes under `/social/rooms/*`, `/social/dm/*` documented in
   [surface inventory](../surfaces.json), generated [routes](../routes.md)
   and [messaging backend guide](../social-messaging.md). No real-time
   transport, push, voice, video, livestreams or UI.
8. **Tests.** Synthetic tests for domain, evidence gates, assembled file
   reopen, moderation/report audit and in-process HTTP dispatch; no new
   network calls, real credentials or real keys. Original social route
   contract assertions preserved, expected union of social paths extended
   to include messaging paths (expected inventory expansion, not weakening).
   No previous test skipped, deleted or weakened.

## Audit disposition

Read [FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and finding-associated read-only Git logs. This is new feature work, not
an audit-ID remediation prompt; no original audit ID newly closed or status
changed.

| ID | Disposition |
| --- | --- |
| AUD-003 / AUD-004 / AUD-063 | Existing fixes retained; reuse strict append-only repository, test uncertain writes/replay for new domain and moderation records. |
| AUD-026 | Existing isolated caller/route budgets retained; add independent account/room/request budgets in messaging. |
| AUD-092 | Existing cursor contract retained; reuse canonical scoped cursor and add room/DM message and event list tests. |
| AUD-131 | Already fixed (a2424de, later residual addressed); consume holder evidence and deny contradictory observations in the new gate without changing evidence or financial paths. |
| AUD-177 | Synchronous history reads remain a local single-writer reference, not bounded production-work qualification; out of scope. |
| AUD-016 / F17 | KEEP decision unchanged; protected keeper-facing adapter untouched. |
| All other audit IDs | Existing dispositions unchanged; no audit remediation or financial frontier code in this prompt. |

## Files changed

- New `packages/messaging/{package.json,tsconfig.json,src/*.ts,test/*.synthetic.test.ts}`.
- `packages/community/src/{social,index}.ts` (narrow trusted relationship
  query and common moderation transition exports);
  `packages/support/src/index.ts` (existing detector export).
- `packages/api/src/routes.ts` and
  `packages/api/test/social-docs.synthetic.test.ts`;
  `packages/server/src/routes/social/http.ts` and
  `packages/server/test/messaging-http.synthetic.test.ts`;
  server manifest and TS reference.
- Root `package.json`, `package-lock.json`, `tsconfig.json`.
- `docs/{community,social,social-messaging}.md`,
  `docs/surfaces.json` and generated routes/count/index/claims/frontier docs;
  this handoff.

## Verification and counts

Baseline from [prompt 30](wave2-30-social-profiles-posts.md)'s exact runner
verification: 2,406 registered / 2,328 pass / 78 TODO / 0 fail;
40 system tests, 19/19 E2E and 28/28 aggregate gates.

Added 45 registrations: 15 domain passes; 10 moderation passes; 6
evidence-gate passes; 3 composed backend passes and 1 F14 TODO; 9
in-process HTTP passes and 1 additional API route-contract pass. Static
source declarations regenerated from 2,394 to 2,439 (the existing 12
runtime loop registrations remain). Package count regenerated 48 to 49;
route docs 57 to 96; frontier registry 166 to 168 markers.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime registered | 2,406 registered / 2,328 pass / 78 TODO / 0 fail | 2,451 registered / 2,372 pass / 79 TODO / 0 fail |
| System (included in workspace) | 40 registered / 40 pass / 0 TODO / 0 fail | 40 registered / 40 pass / 0 TODO / 0 fail |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 28/28 | 28/28 |

No skipped or cancelled tests. Node v22.23.5 / npm 10.9.9.
Exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** Build and typecheck succeeded; all workspace and system
registrations accounted for; 19/19 offline E2E steps and all 28 aggregate
gates passed. The runner independently re-verifies after handoff.

## Open frontier work and STOP notes

- [F14 Compliance-sensitive features](../frontier/compliance.md): Q05
  retention, legal erasure/holds/minimization, notice and processing/public
  deployment policy are unresolved; [fail-closed release status](../../packages/messaging/src/backend.ts)
  and [named TODO test](../../packages/messaging/test/backend.synthetic.test.ts).
  Real user data is not qualified.
- [Q02/Q06/Q08/Q09](../frontier/README.md): host identity/session and holder
  owner/asset bindings, review roster, moderator scope/assignment and
  escalation, actual field source/freshness and retention choices, qualified
  atomic/idempotent storage and pagination/work budgets remain open.
  No qualified membership/identity or subscription/payment provider.
  [F12 UI](../frontier/ui.md) and [F13 independent review](../frontier/README.md#f13-independent-security-review)
  remain open; no implementation of financial or UI frontier work.
- No STOP condition observed. Protected money-moving inventory checked
  against changed paths. No network/signing/payment effects.
  Code written and local tests passing do not imply independent review
  or production readiness.
