# Wave 2 — prompt 30: social profiles and posts

Runner checkout: `build/wave2-2026-12`, `066a3d0`, clean at entry.
All parallel edits were assigned and coordinated within this prompt;
no unrelated changes. No Git writes attempted. The runner owns the
single commit/push.

## Steps completed

1. **Profiles, relationships and authored posts.** Extended
   `@bark/community` (smaller than a new package: same identity, sanitizer,
   append-only journal and moderation concepts, no duplicated workspace
   plumbing). New `Profile`, `Follow`, `Friendship` and `Post` types;
   stable principal ownership, canonical unique handle, sanitized display
   data and links, directional follow, explicit request/recipient
   acceptance/either-side revocation of mutual friendship, private-by-default
   profiles and posts. Independent post and profile audiences. Processing
   opt-ins for transcription and translation default off and are visible
   only to the owner; no processing or transport. Typed Ruff/thesis text,
   asset/project reference and author-provided evidence refs.
   Immutable post identity/author/kind/target and ordered, append-only edit
   revisions. Owner-only history, not public raw journal export.
2. **Wallet association.** Each self-declared association must be explicitly
   opted in per wallet; false/unset never appears in a profile read,
   including the owner's normal profile projection. Visible associations
   remain user statements, not evidence of address control. Owner profile
   privacy, block/mute and moderation also apply. No wallet authentication,
   proof, keys, signing or address/provider lookup.
3. **Evidence and opinions.** All theses labelled author opinion (including
   price targets and predictions); Ruffs user statements, endorsement not
   implied. Unknown verification retained even with claimed evidence refs:
   an opaque author pointer is not substantiated Bark verification.
   Reputation, verified performance and subscription remain separate
   wave-1 types, not authorization or ranking inputs.
4. **Moderation.** Extracted common wave-1 append-only moderation transition
   engine, maintaining existing project moderation API and assertions.
   Social profile/post actions use the same closed grounds, actor/reviewer
   identity, reversals, pending/decided appeals and independent active
   actions. Global Bark moderator only; a project role does not grant
   global moderation. Affected owner can appeal even when hidden;
   separately assigned reviewer only, both original actor and appellant
   excluded by stable principal across credential rotation, and no
   conflicting role. Overturn reverses one action atomically; other active
   hides remain. Hidden profile suppresses the author's posts, post hide
   suppresses only that post. Case read metadata is scoped, not a raw
   profile/wallet export. Uncertain moderation persistence denies visibility
   until validated reopen. No actual reviewer roster or escalation policy.
5. **Pull feeds.** Home follows, profile and explicit asset-linked feeds
   apply current audience, bilateral block, viewer mute and active
   moderation before pagination; direct reads use the same predicates.
   Pending friendship not accepted; friends and followers distinct.
   Blocks suppress retained relations until unblocked; new blocked
   follow/request/accept denied. Own follows, friendship requests and
   mute/block preferences are scoped. Feed cursor uses
   `@bark/api` canonical position and viewer/list/target scope; invalid/
   wrong-scope cursor denied, valid stale cursor restarts. Append-order
   stable newest-created posts, edits never reorder, new entries before
   an existing position do not shift the next page. No snapshot-isolation
   claim; project ids are not silently matched as asset ids.
6. **Consent.** Owner-only explicit grant/revoke per exact post revision,
   append-only sequence and local time with idempotent same instruction.
   Edits invalidate a grant to the previous revision. Absent record is not
   consent; revocation remains in private audit history. Hidden content
   can still have consent revoked. Uncertain append denies current consent/
   further writes until validated reopen. Actual promotional publication
   is fail-closed, [F14 stub](../../packages/community/src/social-consent.ts)
   and named TODO test; no caller can reuse recording a grant as
   audience, moderation, eligibility or permission to publish.
7. **Repositories and SQL.** Domain, global moderation and consent use
   independent create-only `CommunityRepository` journals over
   `@bark/project.Repository`, memory/file replay validates all historical
   domain records/transitions including superseded revisions. Defensive
   copies, strict replay, persist-first and ambiguity poisoning tests.
   `SocialBackend` composes a single domain/moderation/consent instance
   with the same visibility and revision lookup; no accidental independent
   HTTP services. Two PostgreSQL-flavoured reference migrations for
   separate ordered journals, private table grants and append-only/
   no-truncate triggers. No DDL execution, DB choice, cross-store atomicity,
   production concurrency, fsync or recovery/retention claims. Paths must
   be distinct and host-owned, with no alias or other writer.
8. **HTTP.** Optional injected `/social/*` routes on the shared route/rate
   limit table, require exact existing read-key scope + host principal
   binding; POST additionally needs host's explicit social-write grant
   and single idempotency key. No implicit trade/admin/social/moderation
   permission or default binding. Stable principal namespaced fingerprint,
   replay returns only acknowledgement/record id, not old private content.
   Different payload/key conflict, pending/uncertain outcome deny retry.
   Recheck trusted binding after request body input. All responses
   no-store, redacted errors, unconfigured service returns unavailable.
   Strict DTOs never accept caller roles, verification or ownership.
   Existing protected auth implementation untouched. All declared routes
   (23 routes) in [surfaces.json](../surfaces.json) and generated [routes.md](../routes.md).
9. **Tests.** Synthetic domain visibility matrix, follow/friendship,
   wallet opt-in, own processing settings, bilateral block/viewer mute,
   append-only post edits, evidence/opinion labels, sanitizer reuse,
   scoped paging, historical validation, storage ambiguity, appeal
   independence/replay and consent revocation/revision invalidation.
   Added in-process request-dispatch HTTP tests (no sockets) plus route
   contract/docs agreement test, and a system test using all three durable
   journals through an actual user flow, moderation and independent appeal,
   consent revocation and edit/reopen. No prior test removed, skipped,
   weakened or expectation changed.

## Audit disposition

Read [FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and read-only finding-specific Git logs. This is new social functionality,
not an audit remediation prompt. No original audit ID newly closed and no
original finding status changed.

| ID | Disposition |
| --- | --- |
| AUD-003 / AUD-004 / AUD-063 | Existing fixes (`f428ee2`, `ab87cfb`, `0f4b216`) retained; reuse strict shared append-only repository and add social-specific historical replay, alias isolation, uncertain write privacy checks. |
| AUD-026 | Existing isolated caller/route budgets (`267080a`) retained for specialized social adapter; principal-bound reads and writes. |
| AUD-092 | Previously fixed in prompt 18 (`7498586`); reused bounded canonical scope-aware cursor contract with new feed tests. |
| AUD-084 / AUD-186 | Legacy dispositions unchanged; new social adapter redacts errors and includes a Bearer challenge on its own 401s. No legacy audit rewrite. |
| AUD-029 / AUD-086 / AUD-087 / AUD-183 / AUD-184 | Protected money-moving auth/wallet binding areas, out of scope; social association is a declaration, no wallet proof or signing. |
| AUD-016 / F17 | KEEP decision unchanged, protected keeper market adapter untouched. |
| AUD-177 | Existing synchronous history-read limitation outside this prompt; local social replay is a reference implementation, no bounded production-work or scalability qualification. |

All other findings retain their existing disposition. No financial frontier
implementation, network tests, real credentials/keys, transaction
construction, UI, runtime external dependencies or secret material added.

## Files changed

- `packages/community/src/{social-types,social,social-moderation,social-consent,social-backend,moderation-rules}.ts`
  (new), `{moderation,index}.ts` and package manifest.
- `packages/community/test/{social,social-moderation,social-consent}.synthetic.test.ts`.
- `packages/community/migrations/{001_social_journals,002_social_append_only}.sql`.
- `packages/api/src/routes.ts`, `packages/api/test/social-docs.synthetic.test.ts`.
- `packages/server/src/routes/social/http.ts`, `packages/server/src/{server,index}.ts`,
  `packages/server/test/social-http.synthetic.test.ts`, server package
  manifest/TS refs and `package-lock.json` for internal workspace edge.
- `packages/integration/test/social-store.synthetic.test.ts`.
- `docs/{social,community}.md`, `docs/surfaces.json`,
  `scripts/routes-doc.mjs`, generated `docs/routes.md`,
  `README.md`, `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`, the generated `docs/frontier-todos.md`,
  and this handoff.

## Verification and counts

Baseline from [prompt 29](wave2-29-marketplace-read-paths.md)'s exact
runner verification: 2,366 registered / 2,289 pass / 77 TODO / 0 fail,
39 system tests, 19/19 E2E and 28/28 aggregate gates.

The focused build and combined community/social API/server/system run
passed: 76 registered / 75 pass / 1 TODO / 0 fail. Added 40 registrations
(39 passing assertions and 1 named F14 TODO): 13 domain, 8 moderation,
4 consent passes + 1 consent TODO, 12 HTTP, 1 API route/docs, 1 system.
Static source declaration count regenerated from 2,354 to 2,394; existing
12 runtime loop registrations remain. The SQL gate recognizes 8 reference
files, and frontier registry contains 166 markers (2 new F14 sites).

| Suite | Before | After |
| --- | --- | --- |
| Workspace (runtime registered) | 2,366 registered / 2,289 pass / 77 TODO / 0 fail | 2,406 registered / 2,328 pass / 78 TODO / 0 fail |
| System (included in workspace) | 39 registered / 39 pass / 0 TODO / 0 fail | 40 registered / 40 pass / 0 TODO / 0 fail |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 28/28 | 28/28 |

No cancelled or skipped tests. Node v22.23.5 / npm 10.9.9.

Exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** The exact command passed build/typecheck, all 2,406
registered workspace tests (including 78 TODOs), 40 system tests,
19/19 offline E2E steps and all 28 aggregate gates.

## Open frontier work and STOP notes

- [F14 promotional reuse](../../packages/community/src/social-consent.ts)
  and [TODO test](../../packages/community/test/social-consent.synthetic.test.ts)
  remain fail-closed: consent record alone is not an approved publication/
  reuse permit or proof of eligibility. [F14 design](../frontier/compliance.md)
  Q05 includes collection, audience, use, retention, withdrawal and
  legal policy. Public/real-data deployment not qualified.
- [Q02/Q06/Q08](../frontier/README.md): reviewed stable identity/session host,
  moderation assignment/conflict/escalation policy, durable atomic
  idempotency/store, retention and privacy rights remain open. Q04
  content/link/identity safety policy is not decided by structural
  sanitizer admission. Existing [F12](../frontier/ui.md) UI/transport
  and [F13 independent review](../frontier/README.md#f13-independent-security-review)
  remain open; no frontier code implemented.
- No STOP condition. Protected money-moving inventory checked
  against every modified/untracked path. F17 KEEP retained. Code written
  and passing local tests do not imply independent review or production
  readiness.
