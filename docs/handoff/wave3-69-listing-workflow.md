# Wave 3 — 69: Listing workflow

Date: 2026-12-05 (Stockholm). Starting HEAD `565803b` on
`build/wave3-2026-12`, clean at entry. Runner owns commit and push,
`Prompt: wave3-69`. Parallel work coordinated within this prompt; no Git writes.

## Steps completed

1. Synthetic requests, explicit review and decision state, retained history,
   stable project/asset/requester binding and opaque evidence references.
   Strict local repository replay validates every revision, timestamp, transition
   and actor separation. Failed uncertain append acknowledgement blocks reads
   and further writes until validated reopen.
2. `barkOnlyAdmission` default unchanged. External origin rejected
   `policy-pending (Q07)`. Missing origin does not admit; review cannot supply
   a policy override. Legacy listing behavior retained for unmanaged assets.
3. Removal uses closed reason codes, redacted notices and independent appeal
   reviewers. Appeal outcomes never implicitly relist; no wider Q07 rule.
4. No fees, escrow or payments. Q07 interface only.
5. Immediate current-state filtering in market discovery/search and
   cross-entity search, including stale indexes and same-asset aliases.
   Scoped synthetic routes (six POSTs, three GETs), closed OpenAPI schemas
   and offline tests. Combined server composition rejects differing workflow
   authorities; cross-entity HTTP also intersects current source visibility
   before ranking. The old market listing contract remains wire-compatible.

See [listing workflow](../listing-workflow.md) and [marketplace](../market.md).

## Files changed

- `packages/market/src/{listing-workflow,index,service}.ts`, new synthetic
  workflow and visibility tests; `packages/search/src/sources.ts` and source
  tests.
- `packages/api/src/{routes,wire,wire-listing,index}.ts` and route contract
  test; `packages/server/src/{server,index}.ts`, listing HTTP adapter,
  market/R2/search composition ports, synthetic HTTP tests and one fixture
  type narrowing (no changed runtime expectation).
- `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts`
  and listing fixture; generated API-client and its response contract example
  generator.
- `docs/listing-workflow.md`, marketplace and admission options, API
  changelog, surfaces, route and OpenAPI generators, generated OpenAPI,
  routes, package/architecture/claims/frontier/count docs, and this handoff
  and index.

## Audit disposition and STOP notes

No original audit ID assigned, closed, reopened or deferred in this feature
prompt. All 187 existing dispositions and references remain as at `565803b`,
including existing F16 deferrals and AUD-016/F17 KEEP (`571d010`). No protected
path/region or money-moving behavior changed. No UI, real keys, signing,
transaction creation, network calls in tests or new runtime dependency.
No STOP condition for the requested synthetic workflow.
Q07 wider admission, relisting and payment policy remain unresolved; no such
rules were needed for this conservative synthetic workflow. F14/Q05 actual
identity, authorized processing/publication and retention, Q08 production
coordination and Q09 origin/source qualification remain open. See the [domain boundary](../../packages/market/src/listing-workflow.ts),
[HTTP boundary](../../packages/server/src/routes/listing/http.ts),
[domain TODO test](../../packages/market/test/listing-workflow.synthetic.test.ts),
[HTTP TODO test](../../packages/server/test/listing-http.synthetic.test.ts) and
[frontier registry](../frontier-todos.md). Independent review (F13) and
production readiness are not claimed.

No previous test deleted, skipped or weakened. Existing exhaustive route
inventories, scope/budget checks and standalone client examples were extended
for the new paths and exact timestamp pattern; previous expectations remain.

## Verification

Baseline from [prompt 68](wave3-68-support-extensions.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,452 / 3,330 / 122 / 0 | 3,485 / 3,361 / 124 / 0 |
| System (included in workspace) | 69 / 69 / 0 / 0 | 71 / 71 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

33 new registrations: 31 ordinary tests and two F14 TODOs. Focused domain
suite 16 registered / 15 pass / 1 TODO / 0 fail; market/search visibility
suite six new passing regressions, focused API/HTTP 9 registered / 8 pass /
1 TODO / 0 fail. Added system contract flow and scope/rate coverage. One
intermediate build during coordinated edits saw incomplete HTTP declarations;
subsequent focused builds and typechecks addressed these. Focused system and
standalone client contract tests: 29/29 passing. One changelog prose line
matched the mnemonic-shape scanner; clarified the wording without changing
scanner policy. Count docs regenerated, not hand-edited.

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Install, build and typecheck passed.
Workspace: 3,485 registered, 3,361 passed, 124 TODO, zero failures, skips
or cancellations. System: 71/71 passing. Offline E2E: 19/19 steps.
All 49 aggregate gates passed, including protected-regions (89 regions,
12 whole-path protections), frontier-boundary and TODO registry (265 markers),
audit regression map, secret scan and OpenAPI compatibility (153 routes).
The runner independently re-verifies, commits and pushes. Code written and
tests passing do not establish independent review or production readiness.
