# Wave 3 — 62: Release-two read models

Date: 2026-12-04 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `f1af0eb` (prompt 61); clean worktree at entry. Runner owns the
single commit and push, `Prompt: wave3-62`. No Git writes.

## Steps completed

1. Added pure read-only view DTOs, builders and closed wire schemas for
   all 11 screens R2-01–11. Common envelope distinguishes presentation,
   freshness and action state; synthetic is explicit, actions always
   blocked. Marketplace reads reuse the existing search, listing,
   projection and chart ports, maintaining result ordering and commitment.
   Terminal has separate non-binding preview and F3/F6 executable denial;
   only captured exact-request preview observations from the existing
   read-only service are presented. No listing review, delisting or
   broader policy. Paper reads a bound account's stored snapshot and
   separately supplied report, not a quote, simulator or PnL computation.
   Every paper view carries the ReferenceSimulator/reference-naive label.
2. Added typed host flags `watchlistAlerts` and `embed`, both default off
   (TODO Q14). Watchlist reads explicitly bound private account partitions;
   alert rules, dry-run results and dispatch are unavailable/pending.
   Embed is a key-gated, demo-only chart data scaffold with a host
   synthetic grant for the precise project, origin and expiry. It is not a
   public frame or signature/partner-policy implementation.
3. Added 11 GET routes with exact read scope (admin for listing ops),
   no-store, existing route budgets and sanitized errors. Explicit
   synthetic host configuration is required; private reads separately
   enforce the relevant bound identities. Added route/surface contracts,
   generated OpenAPI, generated standalone read client and 78 synthetic
   fixtures (seven states per screen plus observed discovery). New focused tests cover source
   observations, exact amounts, non-binding previews, private access,
   paper reports, conditional flags and pending fields. Extended existing
   every-route success, exact-scope, rate-window and seeded request tests
   to include R2; no old assertions removed or weakened.
4. Research uses independent evidence/provenance/observed time/confidence/
   coverage, a narrow explicit method/value projection, and separate
   holder sources matched by chain/commitment/token. No general score,
   prediction, person or developer attribution, safety verdict or raw
   provider payload. Social reads use existing per-viewer community
   visibility and affected-user moderation; profiles/preferences remain
   own-scoped where private, and staff queues, private links and mutations
   are disabled.
5. Added [field-source mapping and limitations](../views-r2.md). Regenerated
   checked package/count/route/contract/frontier and handoff documentation.

## Files changed

- New `packages/api/src/views/r2/{common,conditional,market,social,paper,wire}.ts`,
  `packages/api/test/r2-{conditional,market,social,paper}.synthetic.test.ts`;
  additive API exports, route and wire tables.
- New `packages/server/src/routes/r2/{errors,http,conditional,market,social,paper}.ts`,
  `packages/server/test/r2-{market,social,paper}.synthetic.test.ts`,
  server option/export and dispatch glue.
- `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts`;
  `packages/api-client/test/r2-fixtures.synthetic.test.ts` and generated
  `packages/api-client/src/generated.ts`.
- `docs/fixtures/r2/*.synthetic.json` (78); `scripts/{openapi,routes-doc}.mjs`,
  `docs/{surfaces,openapi}.json`, generated routes, API changelog, views-r2,
  this handoff and generated documentation/counts and handoff index.

No protected path/region, frontier implementation, dependency or existing
test expectation changed. Collaborators worked on explicitly assigned
disjoint files in this same prompt; no pre-existing uncommitted work.
All tests are local/in-process with synthetic data and no network calls.

## Audit disposition and STOP notes

No audit ID assigned or remediated; all prior audit dispositions remain
unchanged from `f1af0eb`, including F16/F17. No STOP condition for the
requested synthetic read-only deliverable: no broader admission policy
or fill/fee computation was needed. Unqualified operations are
fail-closed, with explicit TODO tests for [F3/F6](../../packages/api/test/r2-market.synthetic.test.ts),
[F14 conditionals](../../packages/api/test/r2-conditional.synthetic.test.ts),
[F14 social](../../packages/api/test/r2-social.synthetic.test.ts) and
[F15 paper](../../packages/api/test/r2-paper.synthetic.test.ts).
See [frontier registry](../frontier-todos.md) and
[field-source table](../views-r2.md). No existing audit ID is closed
or newly deferred. Q02/Q04/Q05/Q06/Q07/Q08/Q09/Q14 and applicable
frontier gates remain open for broader or real-purpose service approval.

## Verification

Baseline from [prompt 61](wave3-61-r1-read-models.md). Added 47
registered workspace tests (41 ordinary and six explicit TODOs).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,153 / 3,061 / 92 / 0 | 3,200 / 3,102 / 98 / 0 |
| System (included in workspace) | 56 / 56 / 0 / 0 | 58 / 58 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command without Git fetch, per runner override:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focused compiled API/server/client and system contract tests passed after
integration. Type declaration and generated-client fixture issues during
iteration were fixed without changing existing expectations.
The first full invocation reached the package-index pretest gate after an
additive schema refinement changed compiled exports. Regenerated OpenAPI,
client and package/count/frontier documentation, rebuilt and reran the
exact command without modifying any existing test or gate.

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build and typecheck passed. All 3,200 registered workspace tests
(3,102 pass, 98 TODO, zero failures, skips or cancellations), 58 system
tests, 19 offline E2E steps and 49 aggregate gates passed, including
protected-regions, frontier-boundary, secret-scan, audit-regression,
generated documentation and OpenAPI compatibility. Frontier registry
contains 220 markers. Code written and tests passing are distinct from
independent review and production readiness; no release approval. The
runner independently re-verifies, commits and pushes.
