# Wave 3 — 67: Creator project content

Date: 2026-12-05 (Stockholm). Starting HEAD `e5c2676` on
`build/wave3-2026-12`, clean at entry. Runner owns the single commit and
push, trailer `Prompt: wave3-67`. No Git writes attempted; parallel work
was explicitly assigned within this prompt.

## Steps completed

1. **Versions and reports.** Added an explicit synthetic owner-private
   `CreatorContent` workspace in `@bark/community`, separate from project
   launch configuration. Immutable metadata versions, compare-and-set
   expected revision and bounded histories cover name, ticker, description,
   link records and media ids. Closed structural input fields, tighter
   local limits recorded as field/index issue codes, ASCII HTTPS reference
   validation, limited compatibility/case/lookalike ticker skeleton against
   the host's existing-project catalogue, unavailable coverage on missing
   or unsupported catalogue data, and a normalized whole-word list in
   `config/creator-content.synthetic.json` (synthetic placeholder only,
   TODO(Q04)). No disclosure of other project ids or comparison of other
   owners' private drafts; no ticker reservation, comprehensive identity
   check or safety assessment. Invalid bounded drafts stay private and
   inspectable with their original report. A current trusted principal
   owns the project; an ownership change cannot expose prior records.
2. **Media descriptors.** Defined `MediaStore` and bounded
   `InMemoryMediaStore`: scoped id, SHA-256 hex, allowed image MIME type,
   size only; no uploaded bytes, storage URL/path, fetch, external
   description or verified media claim. Deduplicate matching descriptors;
   conflicting descriptor metadata rejects. Cross-scope references do
   not validate. Injected stores must match this workspace's known
   descriptor fingerprints; no adoption of preexisting records, and
   missing, extra or divergent rows fail closed. Uncertain write
   outcomes quarantine the scoped local workspace.
3. **Announcement scheduling.** Owner-private append-only edits with
   nullable Unix-seconds publish-at and expected revision. Distinguish
   draft, scheduled, due, held and locally published; admission
   (structural allow, hold, deny, unavailable) is separate. Shared
   prompt-66 `ModerationWorkspace` hooks recheck active posting
   restrictions, hides and listing removal on each read and before an
   explicit due publication marker; missing workspace is unavailable,
   URL-like text held by conservative Q04 policy, labels or reports
   alone do not establish violations. Host-owned separate target ids
   support scoped synthetic moderator decisions and overturns, without
   exposing private drafts to the existing social report intake. A
   configured social/moderation HTTP workspace must be shared. No public
   feeds, timer jobs, delivery, uploads or external communications.
   Historic publications are immutable; subsequent communications use
   a new announcement id. Exact retries do not restore visibility
   after moderation. Private drafts/edits may remain held.
4. **Submit.** Current stored validated version plus fresh local
   revalidation, one immutable request per version, sole literal status
   `frontier-pending (F6/F8/F9)`. No launch/configuration, transaction,
   consent, signing, dispatch, migration, lifecycle effect or money
   port. No curve, fee, supply or allocation input fields (F1/F3,
   Q01/Q03); unknown and extra fields are rejected. Pending status is
   not permission, a launch or a receipt. Successful content mutations
   use principal-bound scoped retries, bounded process-local state,
   and current owner binding. A retry is not durable reconciliation.
5. **Routes, contract and tests.** Seven default-off private
   `/v1/creator/projects/:projectId` routes require exact ordinary read
   scope plus a trusted host principal/project owner; all five POSTs
   additionally require current creator write grant and idempotency key.
   Reverify credential and binding after bounded JSON body read;
   creator-only strict record parsing rejects duplicate JSON member
   names and imprecise integers, preserving previous parser defaults.
   Shared rate windows/process ceiling, closed output selection,
   redacted errors, no query fields, no-store/no-referrer. Generated
   OpenAPI, standalone read client (no creator mutation methods),
   surfaces and route contract; 12 synthetic response fixtures across
   draft/report/media/request/announcement states, plus in-process
   domain, transport and system contract tests. See
   [content contract](../creator-project-content.md),
   [routes](../routes.md) and [OpenAPI](../openapi.json).

## Files changed

- `config/creator-content.synthetic.json`;
  `packages/community/src/{creator-content,announcement-scheduler,index}.ts`,
  `packages/community/test/{creator-content,announcement-scheduler}.synthetic.test.ts`.
- `packages/api/src/{routes,wire,wire-creator,index}.ts`,
  `packages/api/test/creator-docs.synthetic.test.ts`, generated
  `packages/api-client/src/generated.ts`, client fixture tests and the
  12 `docs/fixtures/creator/*.synthetic.json` records.
- `packages/server/src/routes/creator/http.ts`,
  `packages/server/src/{server,index}.ts`,
  `packages/server/src/routes/launchpad/body.ts` (opt-in parser),
  `packages/server/test/creator-content-http.synthetic.test.ts`.
- `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts`,
  scoped synthetic creator fixture; `scripts/{openapi,routes-doc}.mjs`
  and generated `docs/{openapi.json,routes.md}`, surface inventory,
  API changelog, content contract, regenerated package/architecture/
  claims/frontier and checked counts (README, project state, bark-map),
  this handoff and generated handoff index.

## Audit disposition and STOP notes

No audit ID was assigned, closed, reopened or deferred by this feature
prompt. The existing 187 finding dispositions, including F16 deferrals
and AUD-016/F17 KEEP (`571d010`), remain unchanged from `e5c2676`.
No protected path/region or audit status changed. No prior test deleted,
skipped or weakened. Existing all-route inventories and scope matrices
extend coverage to the seven registered creator routes; the dedicated
creator conjunction matrix preserves the exact original scope
expectations for every existing route.

No STOP condition for this requested nonfinancial scaffold. Explicit
pending requests and local-only announcements are intentional boundaries,
not launch or public communications execution. Q04 content/identity/link
policy and Q05/F14 public communications, real-data handling and
retention remain open; Q06 moderation staffing, Q08 durable storage,
recovery and ownership transfer, and F13 independent review are not
established. See [F6/F8/F9 markers](../../packages/community/src/creator-content.ts),
[F14 marker](../../packages/community/src/announcement-scheduler.ts),
[metadata TODO tests](../../packages/community/test/creator-content.synthetic.test.ts)
and [publication TODO test](../../packages/community/test/announcement-scheduler.synthetic.test.ts)
in the [frontier registry](../frontier-todos.md). No UI, money maths,
real keys, secrets, new runtime dependencies, test network calls or
transaction construction. Code written, tests passing, independent
review and production readiness are distinct; this prompt reaches
only the first two states.

## Verification

Baseline from [prompt 66](wave3-66-moderation-workflow.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,363 / 3,250 / 113 / 0 | 3,408 / 3,291 / 117 / 0 |
| System (included in workspace) | 65 / 65 / 0 / 0 | 67 / 67 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Focused metadata tests 17 registered (14 pass, 3 TODO); announcement
tests 12 registered (11 pass, 1 TODO); server-focused suite 278
registered (268 pass, 10 existing TODO, zero fail), including nine
new HTTP tests. API/client focused tests 5/5; system OpenAPI and scope/
rate contract tests 22/22 (two new registrations); protected-region,
frontier-boundary, OpenAPI compatibility and route generator checks
passed. A preliminary secret scan identified two repeated-letter SHA-256
fixture placeholders and three new test titles as shape-only false
positives. Replaced the placeholders with the SHA-256 of the literal
synthetic media fixture label and shortened the three new titles; no
assertion or scanner changed. Rebuilt and reran both new domain test
files (29 registered / 25 pass / 4 TODO / 0 fail) and the four fixture
client tests after those nonfunctional changes. The full runtime suite
reported the counts above; the aggregate unit-test gate passed again
after the focused rebuild.

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Install, build and typecheck
passed; 3,408 workspace registrations (3,291 pass, 117 TODO, zero
failures, skips or cancellations), 67/67 system tests and 19/19 offline
E2E steps passed. All 49 aggregate gates passed, including protected
regions (89 regions, 12 whole-path protections), frontier boundary
and registry, audit regressions, tree/history secret scan and OpenAPI
compatibility. The generated registry has 254 frontier markers and
the route inventory has 138 routes. The runner independently verifies,
commits and pushes.
