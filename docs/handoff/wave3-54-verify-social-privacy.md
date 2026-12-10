# Wave 3 — 54: Verify social privacy

Date: 2026-12-04

Starting HEAD `632b133` on `build/wave3-2026-12`, clean at entry.
The runner owns the single commit/push (`Prompt: wave3-54`); no Git
writes. Read the handoff index, wave2-30 and wave2-31 handoffs, social
backend guides, current audit dispositions and Q04/Q05 frontier design.
The full external vision text is not in this checkout; used the supplied
Social scope (profiles, follows, Ruffs, rooms, friend DMs, message requests,
holder and tier channels) and the existing documented backend contracts,
not new product assumptions. All parallel edits coordinated within this
prompt.

## Steps completed

1. **Threat table:** [social-threats.md](../social-threats.md) covers all
   seven specified threats, write-route abuse and cross-cutting consent.
   It records required invariants, regression evidence and unresolved
   Q04/Q05 decisions.
2. **Regressions and hardening:** normal private-profile and absent
   projections (direct, feed and HTTP) agree; current bilateral blocks
   suppress both participant views and sends, including established
   request/friend conversations. Request budgets persist by principal
   through credential rotation and replay. Existing consent semantics
   remain explicit and revision-bound. New local presentation and
   content admission uses printable ASCII display names (not identity
   proof), the shared conservative content decision for URL-like text,
   exact typed-link allowlist only, no media processing. Community
   validates historical data structurally, then holds unsupported
   profiles/posts from normal read views before paging; owner-only post
   history and consent lookup retain their narrow purposes. Correction
   and allowlist withdrawal tested. Messaging checks current policy for
   new authoring/restoration, validates historical content structurally,
   and retains the existing no-autolink, text-only read contract.
3. **Eligibility:** missing, stale, unknown, future, conflicting or
   unqualified required holder/tier evidence is denied with
   `eligibility-unknown`. Explicit unavailable sources and known
   negatives remain denials with distinct causes. Recheck on each
   relevant content read/write; membership and self-declared wallets
   cannot confer eligibility. Both real composed channel kinds tested
   before and after loss of fresh evidence; no evidence/financial maths
   changes. Updated the typed wire schema, regenerated OpenAPI and
   standalone client and recorded the exact breaking-contract digest
   and migration in the [API changelog](../api-changelog.md).
4. **Retention and replay:** immutable message deadlines continue to
   come only from required trusted config, now explicitly annotated
   TODO(Q05). No new retention term. Social moderation removal remains
   absent from direct/home/profile/asset normal views after file replay,
   including old cursor positions. For nonactive messages, current
   content-free tombstones stay; prior active/edit event positions no
   longer occur in event feeds before pagination. Expiry and deletion
   strip content and deny report inspection. Projection replay tests
   cover pages and stale cursors. Existing reversible moderation,
   author restoration, owner-only history and tombstone metadata are
   not legal erasure; no author post-erasure API or deletion terms
   invented. All five independent social/messaging journals reopened
   together in new system consent regression; wallet opt-out, private
   processing settings, promotional revocation and block remain effective.
5. **Rate limiting:** shared limiter already consumes each social
   route's configured window for the bound stable principal. Hardened
   quota subject validation and separation from verified-but-unbound
   credential fallback, with no new thresholds. Regression exercises
   all 33 declared writes (12 social + 21 messaging) using the existing
   table and ordinary in-process requests; credential rotation retains
   the same window. Existing domain account/room/request limits,
   process safety ceiling, idempotency and authorization preserved.
   [Rate limits](../rate-limits.md), [profiles](../social.md) and
   [messaging](../social-messaging.md) documentation updated.

## Failing-first and other regression evidence

| Area | Evidence before correction | Correction / final focused evidence |
| --- | --- | --- |
| Community privacy and content | Initial four new tests: 2 pass, 2 fail (conservative name and link admission). Direct privacy and removal replay already held. | Shared conservative admission; historical structural replay separated from current projections; six new tests, community 94 registered / 93 pass / 1 TODO / 0 fail. |
| Messaging | Test-first run: 39 registered / 29 pass / 1 TODO / 9 fail (new explicit reason, old event metadata, content holds). | Deny unknown reason, remove historical event positions for nonactive messages, hold URL-like new input; 40 registered / 39 pass / 1 TODO / 0 fail after five new registrations. |
| HTTP | Four focused tests: 3 pass, 1 fail (quota subject separation). | Disjoint principal/credential quota namespaces; combined social/messaging HTTP 24 registered / 24 pass / 0 TODO / 0 fail, three new registrations and expanded privacy assertion. |
| API client | New mock-transport explicit unknown-denial response test failed closed against old schema. | Corrected wire reason and regenerated contract; client 8 registered / 5 pass / 3 TODO / 0 fail. |
| Cross-store consent | Existing state contracts already held. | Both social-store system tests pass, including one new five-journal reopen test. |

Existing expectations changed only from the old `unknown` / `stale`
eligibility reasons to the prompt-mandated `eligibility-unknown`
(denial assertions preserved). Existing tests were not deleted, skipped
or weakened. All newly added fixtures are synthetic and offline. No
attack tooling, external network tests, real keys or secrets.

## Audit dispositions

No original audit ID newly closed; this review concerns later social
functionality. Existing fixes retained, new scoped tests only (and
social-specific hardening). Read entries in the [audit catalog](../audit/2026-12-AUDIT.md),
[FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and finding-specific read-only history. No findings or audit-status file
changed; reference for the new work is `Prompt: wave3-54`.

| Audit ID | Current disposition | Reason / existing fix reference |
| --- | --- | --- |
| AUD-003 | Fixed | `f428ee2`; shared persist-first local repository unchanged, scoped replay evidence. |
| AUD-004 | Fixed | `ab87cfb`; strict journal handling retained. |
| AUD-026 | Fixed | `267080a`; route/caller isolation retained, additional social stable-principal regressions. |
| AUD-063 | Fixed | `0f4b216`, residual `d008e1b`; validated replay retained. |
| AUD-084 | Fixed | `7498586`; redacted error response parity, no legacy changes. |
| AUD-092 | Fixed | `7498586`; canonical scope-aware paging retained, stale removed positions checked. |
| AUD-131 | Fixed | `a2424de`, residual `bbcc18f`; no holder conservation/economic changes, content-only eligibility denial tested. |
| AUD-177 | Fixed | `Prompt: wave3-47`; historical indexed history fix unchanged. Local social synchronous journal replay remains a reference, not production bounded-work qualification. |
| AUD-186 | Fixed | `Prompt: wave3-43`; prior 401 challenge retained. |
| AUD-016 | Frontier review | `571d010` KEEP, read residual `d008e1b`; F17 protected runner market adapter untouched. |

All other findings retain their dispositions; no new F16 deferral.

## Files changed

- `packages/community/src/{policy,social}.ts`,
  `packages/community/test/social-privacy.synthetic.test.ts`.
- `packages/messaging/src/{backend,gates,service,types}.ts`,
  `packages/messaging/test/{backend,domain,gates}.synthetic.test.ts`.
- `packages/server/src/routes/social/http.ts`,
  `packages/server/test/{social-http,messaging-http}.synthetic.test.ts`.
- `packages/api/src/wire-social.ts`, generated `docs/openapi.json`,
  `packages/api-client/src/generated.ts`, client regression
  `packages/api-client/test/client.synthetic.test.ts`.
- `packages/integration/test/social-store.synthetic.test.ts`.
- `docs/{social-threats,social,social-messaging,rate-limits,api-changelog}.md`,
  this handoff, generated `docs/handoff/INDEX.md`,
  `docs/frontier-todos.md`, `README.md`,
  `docs/{architecture,claims,package-index,state-of-the-project}.md`
  and `docs/research/bark-map.md`.

## STOP notes and open boundaries

**Disposition: STOP — Q04 identity/link/media and abuse policy; Q05 discovery/retention/deletion policy unresolved.**
Kept the conservative local defaults and completed all permitted work.
Known-principal addressing and unique handles are existing intentional
contracts, not an anonymous discovery or existence-concealment promise.
Owner-approved Q04 Unicode/locale/impersonation and approved link/media
rules, historical disclosure, repeat abuse and escalation remain open;
the local ASCII rule and structural sanitizer are not a classifier or
production policy. Q05 must decide discoverability, author deletion,
retention and holds, whether even content-free tombstone metadata or
cursor positions may survive, and private history/backup erasure.
Existing tombstone and append-only owner history contracts were not
removed or their tests weakened. No legal duration, new quota,
real-data publication or policy conclusion inferred.

Existing [frontier registry](../frontier-todos.md) and
[F14 compliance design](../frontier/compliance.md) remain open.
The [promotional-reuse stub](../../packages/community/src/social-consent.ts)
and [TODO test](../../packages/community/test/social-consent.synthetic.test.ts),
and [messaging release/retention stub](../../packages/messaging/src/backend.ts)
and [TODO test](../../packages/messaging/test/backend.synthetic.test.ts)
remain fail-closed. Q02 identity/evidence binding, Q06 moderation
reviewer workflow, Q08 durable store and idempotency, and F13 independent
security review are not qualified. No protected file or region, money
path, signing, wallet proof, UI, runtime dependency or real-data
processing changed. State 2 of 4: code written and tests passing, not
independent review or production readiness.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,972 / 2,903 / 69 / 0 | 2,988 / 2,919 / 69 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 45 / 45 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Baseline from the verified prompt 53 handoff. Six community, five
messaging, three HTTP, one API-client and one system test registrations
added; all existing TODOs retained. Exact runner verify command
(fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full command passed build/typecheck, workspace and system tests
and all 19 E2E steps, then the secret-scan gate reported four false
positives on long new synthetic test titles. Shortened only those
titles, preserving every assertion and the scanner unchanged.
The exact full rerun exited **0**, with observed totals as above and
no skipped or cancelled tests. Node v22.23.5 / npm 10.9.9. All 47
offline aggregate gates passed, including the protected-regions,
frontier-boundary, frontier TODO registry, handoff index, secret scan,
audit regression map and OpenAPI compatibility gates. Generated
source-declaration count: 2,964 (distinct from runtime registration).
Frontier registry: 163 markers, unchanged dispositions and updated
messaging line references. `git diff --check` passed.

**Final full verification: exit 0.** STOP concerns only the unresolved
Q04/Q05 product-policy decisions, not a failing test or gate.
