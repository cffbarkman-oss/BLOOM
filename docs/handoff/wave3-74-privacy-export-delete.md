# Wave 3 — 74: Privacy export and deletion requests

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting
HEAD `43c29b9` (prompt 73), clean at entry. Runner owns the single
commit/push, `Prompt: wave3-74`. No Git writes. This work is offline,
synthetic-only and has no production subject or provider integration.

## Steps completed

1. **Data inventory.** [Privacy data map](../privacy-data-map.md)
   inventories 39 local memory/file/SQL reference store groups, projections,
   transient copies, external/provider boundaries and relevant personal
   fields, with a stable per-store retention configuration key and
   `TODO(Q05)` legal basis. The group dispositions describe the synthetic
   model, not actual lawful retention or approval. Existing quota, consent
   and message expiry clocks are not assumed legal retention schedules.
2. **Export request/job.** The compliance domain provides subject-bound
   request records, stable active-request coalescing, a trusted synchronous
   worker and explicit per-store adapters/coverage. Missing adapter or
   unknown configuration prevents a complete result. The JSON bundle
   contains only subject-scoped, explicitly classified scalar fields,
   canonical bigint strings, a versioned manifest with per-store row
   counts and SHA-256 digest, and a manifest digest. Shared/unclassified
   fields and other subjects' data are omitted *before* hashing. Bundle
   access is subject-bound with a configured availability window; no
   partial bundle is published as complete. Starting a deletion request
   withdraws cached exports and prevents later stale export regeneration.
   Adapter authors must qualify field classifications; a generic journal dump is not an adapter.
3. **Deletion.** The job consults a trusted clock and configured store
   retention window, explicit trigger and hold facts, then commits a
   tombstone before removing a subject's removable payload. Unknown
   triggers/durations, active/unknown holds and unavailable adapters are
   review-required/unavailable, not unconditional purge. Append-only
   financial/audit history is retained in the reference model with
   independently opaque subject references, identifying sidecar
   detachment and an explicit reason. The service-owned request/restore
   records are retained pending Q05/Q08. No immutable original or ledger
   row is rewritten or deleted. Current job outcomes distinguish
   retained, purged, partial and unresolved outcomes. All actual
   legal/protected effects and production durability remain unqualified.
4. **Managed projections and search.** Added an opt-in synthetic
   visibility sidecar that withholds unknown or tombstoned subjects from
   managed project views without altering the authoritative raw
   projection. Search binds the current sidecar once, checks it both
   before insertion and before scoring/counting/suggestions (even if
   refresh events are missed), removes subject-owned postings and
   cached ownership associations, and refuses to republish old events.
   A search-store adapter exposes only explicitly classified synthetic
   owner/kind/visibility data and requires the host to persist and
   confirm a deletion marker before withdrawal. Replay tests use a
   separate local synthetic marker journal and the actual file
   social/messaging stores plus replayed project observations: check
   current marker before purge, purge the actual derived index through
   the job, rebuild from old source records, reopen marker/source
   journals, withhold on unavailable marker authority, retain the
   other subject's results and verify original bytes/facts unchanged.
   The raw event journals and unmapped/shared chain facts are not
   erasure-qualified; the wrapper is a narrowing managed view, not
   a new public-visibility grant.
5. **HTTP and registration.** Explicit synthetic host injection, separate
   user/administrator request grants, current credential/principal
   checks, owner-only bundle/status routes, staff job/status routes,
   no-store and redacted responses, route budgets and typed OpenAPI/
   generated client contracts. Extended the existing all-route GET seed,
   scope, quota, and response-schema integration checks to include the
   new routes, with two additional privacy mutation/grant registrations.
   The map gate cross-checks runtime group
   definitions with the documented keys/dispositions and reviewed
   source/storage/SQL evidence (426 reviewed paths); four offline
   selftests pin registration drift.
   This is a review tripwire, not exhaustive proof of deployed storage
   coverage.

## Audit disposition

No original audit ID was assigned or newly remediated by this prompt;
all dispositions in [findings](../audit/findings.json),
[FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and the F16/F17 decisions are unchanged at `43c29b9`. F17/AUD-016
(`571d010` KEEP, frontier review pending) stays untouched. No protected
paths/regions, signing, real keys, money calculations, UI, transactions or
external runtime dependencies changed. No existing test was removed,
skipped or weakened. Existing route budget snapshots extend the set for
the additive privacy endpoints, not change existing route expectations.

## Files changed

- `packages/compliance/src/{index,privacy,privacy-inventory,privacy-reference}.ts`
  and `packages/compliance/test/privacy.synthetic.test.ts`.
- `packages/projection/src/{index,privacy-view}.ts`,
  `packages/search/src/{search,sources}.ts`,
  `packages/search/{package.json,tsconfig.json}` and
  `packages/search/test/privacy-replay.synthetic.test.ts`.
- `packages/api/src/{index,limit-policy,routes,wire,wire-privacy}.ts`,
  `packages/api/test/{limit-policy,privacy-docs}.synthetic.test.ts`;
  generated `packages/api-client/src/generated.ts` and
  `packages/api-client/test/privacy.synthetic.test.ts`.
- `packages/server/src/{index,server}.ts`,
  `packages/server/src/routes/privacy/http.ts`,
  `packages/server/test/privacy-http.synthetic.test.ts`,
  `packages/server/{package.json,tsconfig.json}`.
- `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts`,
  `packages/integration/test/fixtures/privacy-contract.synthetic.ts`,
  `packages/integration/{package.json,tsconfig.json}` and
  root `package-lock.json` (internal workspace references only).
- `docs/privacy-data-map.md`, `scripts/privacy-data-map.mjs`,
  `scripts/privacy-data-map.synthetic.test.mjs`,
  `scripts/{check-all,openapi,routes-doc}.mjs`,
  `docs/{surfaces,openapi,verification}.json`,
  `docs/{api-changelog,routes,verification}.md`.
- Generated `README.md`,
  `docs/{architecture,claims,frontier-todos,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`, this handoff and generated
  `docs/handoff/INDEX.md`.

## STOP notes and open boundaries

**Disposition: STOP — Q05 legal-basis, retention, holds, disclosure and
erasure decisions required; existing source records retained.**

This is not an authorization for real collection, export or destruction.
The data map lists the precise Q05 questions for every store, including
existing append-only financial and audit records containing raw subject
references, shared content, protected credential/wallet and execution
stores, legal holds, tombstone linkage, data-processing responsibility,
retention of request/audit records, backup/restore, secure delivery and
provider disposal. No period or permanent-retention conclusion was
invented. Preserve existing records securely pending the privacy
lead/counsel/owner decision; pause affected real-data processing rather
than assert legally complete erasure. Only the synthetic model and
qualified local derived-index withdrawal are exercised. No completed
all-store deletion/export of real data is claimed; protected paths stay
unmodified, and public chain/third-party/downstream copies remain out
of the local job's control.

The fail-closed [F14 compliance boundary](../frontier/compliance.md)
(Q05-H/F14-08, F14-21/27/30) and [frontier TODO registry](../frontier-todos.md)
remain open. Explicit new F14 markers and TODO tests are in
[compliance privacy](../../packages/compliance/src/privacy.ts),
[compliance tests](../../packages/compliance/test/privacy.synthetic.test.ts),
[managed projection](../../packages/projection/src/privacy-view.ts),
[replay tests](../../packages/search/test/privacy-replay.synthetic.test.ts),
[privacy HTTP](../../packages/server/src/routes/privacy/http.ts) and
[privacy HTTP tests](../../packages/server/test/privacy-http.synthetic.test.ts).
Q02 trusted subject/identity mapping, Q08 production
store/worker durability and restore fencing, Q09 provider attestations,
F13 independent review and release qualification are separate from local
model tests. Code written and tests passing are not independent review
or production readiness.

## Verification

Baseline from [prompt 73](wave3-73-rate-limit-abuse.md). Focused
compliance: 40 registered / 37 pass / 3 TODO / 0 fail; privacy replay:
3 / 2 / 1 / 0; API/client/privacy/auth challenge focused checks:
13 / 12 / 1 / 0 (including two existing tests). Four script-level map
selftests pass separately; these are not part of workspace counts.
The first full verification reached pretest and rejected a stale package
index because it had been rendered before the frontier registry.
Regenerated the index after the registry; local index/registry and
map checks passed. Two initial replay fixture failures were fixed by
using the existing canonical event identifier and handle formats; no
existing test assertions or validators changed.
The second aggregate attempt reached the full workspace suite and reported
four failures in existing exhaustive HTTP integration tests: missing privacy
seed GET cases, missing exact privacy scopes, legacy-route classification
including privacy routes, and the every-route quota test without a privacy
host fixture. Extended those tests and added privacy-specific positive and
negative integration checks while preserving every previous route check.
No production route behavior was relaxed.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,589 / 3,460 / 129 / 0 | 3,621 / 3,489 / 132 / 0 |
| System (included in workspace) | 74 / 74 / 0 / 0 | 76 / 76 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 50/50 | 52/52 |

Exact runner verify command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build, typecheck, all 3,621 workspace registrations (3,489
passed, 132 TODO, zero failed, cancelled or skipped), 76 system
tests, 19 offline E2E steps and all 52 aggregate gates passed. Both
new map gates passed; the existing protected-regions gate verified 89
regions and 12 whole-path protections. Secret scan, OpenAPI contract
and compatibility, audit-regressions, dependency/licence checks,
frontier-boundary and handoff-index checks passed. Generated source
declaration count: 3,582 (distinct from runtime registrations); frontier
registry: 279 markers. `git diff --check` passed.
The runner independently re-verifies and owns the commit.

STOP concerns the unresolved Q05 policy decisions, not a failed test
or gate.
