# Wave 3 — 61: Release-one read models

Date: 2026-12-04 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `a77a697` (prompt 60); clean worktree at entry. Runner owns the
single commit/push: `Prompt: wave3-61`. No Git writes.

## Steps completed

1. **View contracts.** Added pure, dependency-free DTOs, selection functions
   and closed wire schemas for all ten screens R1-01–10 in
   `packages/api/src/views/r1/`. Reviewed UI-SPEC §§2–3, the existing
   launchpad/projection, ledger, lifecycle, community, support and evidence
   contracts and their handoffs. The common state contract includes
   loading, empty, partial, stale, blocked, error, frontier-pending and
   observed; the data-state, freshness and action dimensions are distinct.
   Unknown/unavailable evidence is not an observed empty result; timestamps
   and coverage are retained without a freshness threshold. Studio and
   project preserve the four disclosure regions even with absent data.
2. **Financial boundaries.** No monetary values are calculated or inferred.
   All monetary fields in these views are explicit frontier-pending objects.
   Stored draft identity/configuration, stage and finality observations,
   and beneficiary-filtered claim/receipt record presence are read facts
   only. Quote review never reads/computes a quote; quote and claims stay
   pending end to end. No legacy wallet/order lookup, default balance,
   implied claimability, settlement, protection, actual fees or migration
   success. Missing keyed evidence, actual effect-attempt history and
   qualified source/asset/policy terms are unavailable or frontier pending.
3. **GET routes and client contract.** Added ten private
   `/v1/views/r1/...` GETs with exact ordinary read scope AND bound
   `launchpad:read` grant, matching single mode, no-store, scoped cursors
   and the shared rate/error contract. Explicit synthetic-only host
   configuration is required; no implicit legacy or real-data fallback.
   Existing scoped launchpad ports and safe serializer are reused without
   adding a write/quote/effect port. Optional panel errors preserve unrelated
   authorized facts. Discovery commitment tracks remain separate.
   Community uses viewer-specific existing queries and preferences, with
   bounded first snapshots, suppression-safe feed metadata and no author/
   actor IDs or link targets. Support reads only explicitly bound synthetic
   requester cases/history; links remain unresolved and recorded payment
   state is not settlement. Account has no wallet/session proof. Added
   surface registry entries, generated OpenAPI, standalone client contract,
   route reference and additive API changelog. Existing paths and schemas
   are unchanged semantically.
4. **Mock data and tests.** Added 71 JSON fixtures in
   `docs/fixtures/r1/` (seven required presentation states per screen,
   plus observed discovery); each is explicitly synthetic and validated
   against generated OpenAPI. Tests cover exact pending shapes, independent
   source/age/coverage, required regions, no money or effect escalation,
   identity/scope/event partition, request validation, optional panel
   isolation, pagination, safe errors, quote/claim denial, suppression,
   synthetic support projection and route/client contracts. All new
   tests are offline/in-process. Extended the existing integration
   all-route tests without weakening prior assertions: the new view
   routes use a dedicated conjunction matrix rather than the legacy
   single-scope matrix because R1 requires both grants; coverage also
   includes the existing every-route rate-window and generated-client
   properties.
5. **Documentation.** [Field/source mapping and limitations](../views-r1.md)
   maps UI-SPEC fields to existing read facts or unavailable/pending
   reasons; explains fixture/state contract and the private synthetic
   boundary. Regenerated checked counts, package/export inventory,
   frontier registry and handoff index.

## Files changed

- `packages/api/src/views/r1/{common,core,discovery,studio,project,quote,activity,lifecycle,receipts,claims,account,community,support,wire}.ts`,
  `packages/api/src/{index,routes,wire}.ts`, new
  `packages/api/test/r1-{core,peripheral}.synthetic.test.ts`.
- `packages/server/src/routes/r1/{http,peripheral}.ts`,
  `packages/server/src/{index,server}.ts`,
  `packages/server/src/routes/launchpad/{read,view}.ts` (reuse existing
  query and allowlist helpers with route-specific cursors, preserving
  legacy defaults); new `packages/server/test/r1-{views,peripheral}.synthetic.test.ts`.
- `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts`
  (all-route coverage extended; no existing expectation weakened);
  `packages/api-client/test/r1-fixtures.synthetic.test.ts`,
  generated `packages/api-client/src/generated.ts`.
- `scripts/{routes-doc,openapi}.mjs`, `docs/{surfaces,openapi}.json`,
  generated `docs/routes.md`, `docs/api-changelog.md`, `docs/views-r1.md`
  and 71 `docs/fixtures/r1/*.synthetic.json` files.
- Generated `README.md`, `docs/{architecture,claims,package-index,state-of-the-project,frontier-todos}.md`,
  `docs/research/bark-map.md`, this handoff and generated
  `docs/handoff/INDEX.md`.

No existing test was removed, skipped or weakened. No new runtime
dependency, money-moving code, protected path/region or audit status
changed. F17 remains kept; no wallet, transaction, signer, fee/curve,
claim, settlement or migration computation, UI, or external provider
calls were added. Collaborators worked on disjoint, explicitly assigned
files for this same prompt; no pre-existing uncommitted work was present.

## Audit disposition and STOP notes

No audit ID was assigned or remediated by this prompt. All existing audit
dispositions in [findings](../audit/findings.json),
[FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and F16/F17 remain unchanged from `a77a697`; no new audit ID is closed
or deferred.

No STOP condition for the prompt as a whole: the requested deliverable is the
read-only, fail-closed scaffold. Field-level stops are the explicit
frontier-pending values and unavailable sources, not implemented
financial logic. The intentional unresolved boundaries are covered by
[core TODO tests](../../packages/api/test/r1-core.synthetic.test.ts)
(F1/F2/F3/F4/F5/F7/F8/F9),
[peripheral TODO tests](../../packages/api/test/r1-peripheral.synthetic.test.ts)
(F9/F14/F15) and the [real-purpose read TODO](../../packages/server/test/r1-views.synthetic.test.ts)
(F14). See [frontier registry](../frontier-todos.md) and
[field map](../views-r1.md): no authoritative quote or entitlement,
provider/curve/final-fill, migration/protection, reconciliation,
wallet/session/recovery, payment or real-data/privacy acceptance.
The host must establish exact project/account/event and viewer scope;
production identity binding, broader private link/cursor transports,
source qualification, F12 UI, F13 independent review and F14 counsel/
owner approval remain open. Code written and tests passing are the only
achieved states.

## Verification

Baseline from [prompt 60](wave3-60-compliance-plumbing.md). Added
51 registered workspace tests (39 ordinary and 12 explicit TODOs).
Focused API/server/client suites and extended all-route integration
suites passed after build.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,102 / 3,022 / 80 / 0 | 3,153 / 3,061 / 92 / 0 |
| System (included in workspace) | 55 / 55 / 0 / 0 | 56 / 56 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full run reached the secret-scan gate after passing workspace,
system and E2E tests. Three newly added natural-language test titles
matched the mnemonic-shape heuristic; shortened only those titles,
without changing test bodies or the scanner/allowlist. The final full
verification is recorded below.

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build, typecheck, all 3,153 registered workspace tests
(3,061 pass, 92 TODO, zero failures, skipped or cancelled), all 56
system tests, all 19 offline E2E steps and all 49 aggregate gates
passed. This includes the protected-regions, frontier-boundary,
secret-scan, audit-regression, generated-documentation and OpenAPI
compatibility gates. The registry contains 208 markers. The runner
independently re-verifies, commits and pushes; no Git write was attempted.
