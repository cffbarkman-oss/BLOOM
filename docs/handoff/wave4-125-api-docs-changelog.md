# Wave 4 — 125: API reference and changelog

Date: 2026-12-07 (Stockholm). Starting HEAD `11ac2b8` (S124), clean
at entry. Runner owns the commit and push.

Disposition: pass — generated API reference, comparator-derived changelog inventory, offline drift gates and regressions implemented without changes to the wire contract, availability or financial authority.

## Steps and regression evidence

1. **API reference.** `scripts/gen-api-docs.mjs --write|--check` renders
   `docs/api-reference.md` from the checked OpenAPI document. All 194
   operations are grouped by their declared tags; untagged operations
   have explicitly editorial route-family navigation. Operation IDs,
   parameters and constraints, request media/body, response statuses,
   media and headers, required grants, rate budgets, client policies,
   surface metadata and evidence notes are rendered. Links resolve to
   209 component schemas and 806 deduplicated inline schema sections.
   Unknown metadata remains unknown. Decimal-string amounts remain
   strings.

   `packages/integration/test/fixtures/api-docs-contract.synthetic.ts`
   projects bounded examples from the existing in-process contract
   tests into `api-docs-examples.synthetic.json`: 117 GET cases,
   77 unauthenticated POST denials, three separately checked 501
   denials, and one positive draft example. The catalog and each
   example are labelled synthetic. Examples include selected fixture
   inputs and safe response excerpts; opaque IDs, credentials, raw
   diagnostics and unapproved bodies are omitted. These are not
   complete executable requests or complete response bodies.

   Existing `packages/integration/test/openapi-contract.synthetic.test.ts`
   tests gained exact catalog assertions:
   - every registered GET succeeds on seed data via the standalone client and validates against OpenAPI
   - all registered POSTs are gated by the actual server; existing financial stubs deny with documented 501
   - client draft replay preserves exact decimal amounts and maps actual server errors

   Failing-first: all three failed with the absent catalog (ENOENT).
   Explicit offline refresh and normal read-only run both passed 3/3.
   Reproduction:

   ```sh
   npm run build
   BARK_REFRESH_API_DOC_EXAMPLES=1 node --test --test-reporter=tap packages/integration/dist/test/openapi-contract.synthetic.test.js
   node scripts/gen-api-docs.mjs --write
   ```

   Normal test execution compares the catalog without writes.
   Generator test: “API reference groups tags, documents all parameters,
   response headers, and named schema constraints”.

2. **Changelog.** `scripts/gen-api-changelog.mjs --write|--check` reads
   local `origin/main` (or the existing `BARK_BASE_REF` override),
   distinguishes an absent contract in a readable commit from a Git
   error, and disables Git transport/lazy fetch. It reports added and
   deprecated operations and contract elements, exact breaking messages
   from the unchanged prompt-55 comparator, and other differences
   without implying compatibility. Categories may overlap. Canonical
   digest pairs identify append-only generated comparisons; current
   comparison drift and corrupt historical block bodies fail check.
   Same pair and equal-document comparisons preserve existing history.
   History is a repository record, not independently authenticated
   evidence. The original manual migration notes and exact digest
   acknowledgment lines remain intact; generated entries never
   acknowledge breaking changes.

   At S125, local origin/main `23e37ada` contains no OpenAPI document.
   The initial-adoption comparison records 449 additions (194
   operations, 209 schemas, 46 security schemes); no baseline digest
   fabricated and no breaking/deprecated findings reported on that
   absent baseline. Meaningful prior-to-current changes are covered
   by synthetic comparison fixtures, not inferred from absent evidence.
   Changelog check failed as stale before generation, then write/check
   passed. Tests in `scripts/gen-api-changelog.synthetic.test.mjs`:
   - changelog classifies added and deprecated routes alongside exact comparator findings through schema references
   - changelog reports parameter and schema deprecations and nonbreaking metadata without a safety claim
   - request-compatible schema additions are visible and a new required parameter is both added and breaking
   - initial adoption enumerates all additions without inventing a baseline digest
   - generated changelog comparisons append idempotently and never acknowledge breaking changes
   - generated changelog check is read-only, catches missing/stale current entries, and preserves older entries
   - changelog baseline distinguishes absent file from Git errors and respects resolved ref override
   - changelog output is stable under JSON object-key reordering; malformed or ambiguous history fails closed

3. **Drift gate.** `scripts/check-all.mjs` runs `api-docs`,
   `api-changelog`, and their combined selftests after the existing
   OpenAPI compatibility and client gates. Updated verification
   metadata and generated index; CI uses the same aggregate.
   `scripts/api-docs-gate.synthetic.test.mjs`:
   “api-docs drift and changelog checks are registered once after the
   OpenAPI compatibility gate” failed before registration (0/1),
   then passed. Both generators are offline and check mode is
   read-only. No network/localnet opt-in is required.

4. **Availability labels.** The reference clearly distinguishes
   explicit experimental metadata (when present), 171
   requires-configuration operations and seven scaffolds labelled
   experimental editorially, and metadata-absent operations with
   unknown maturity. Two server frontier denials remain 501
   `frontier-pending`; the legacy POST order operation has a
   frontier-pending client policy but still returns 501
   `not_implemented` on the server. No availability or approval
   inferred from an operation appearing in OpenAPI.
   Test: “frontier pending and explicit experimental metadata stay
   visible without inventing lifecycle or authorization”.

5. **Generator tests.** `scripts/gen-api-docs.synthetic.test.mjs`
   includes the two named reference tests above and:
   - API reference rejects missing, stale, unlabelled or undocumented fixture examples
   - reference output is deterministic across input object ordering and check rejects drift without writes

   Both new generator suites initially failed with missing modules;
   reference 4/4 and changelog 8/8 passed after implementation.
   Combined with gate registration, 13/13 new script tests pass.
   No existing test removed, skipped, weakened or assertion replaced;
   the existing contract tests were strengthened only.

## Files, boundaries and registers

New generator scripts and three synthetic script test files;
generated `docs/api-reference.md` and appended `docs/api-changelog.md`;
integration fixture helper, synthetic catalog and strengthened
contract tests. README and `docs/http-api.md` link the reference and
describe regeneration; `docs/env.md` describes the explicit fixture
refresh and Git child overrides. Aggregate gate and verification
metadata/index updated. Regenerated package/count, review surface,
frontier TODO, handoff and frontier status registers with their
scripts; registered the two documentation tools as nonstores in
the privacy inventory using reviewed source fingerprints.

No runtime dependency, OpenAPI wire schema, operation, permission,
money path, UI, program or protected source changed. No audit IDs
closed or reopened; all existing frontier and decision items stay open
as before. No deployment, independent qualification or production
approval claimed. No blocked or decision-needed sub-item for this
documentation-only change.

## Verification

Baseline from S124. Runner override omits Git fetch:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4407 / 4260 / 147 / 0 | 4407 / 4260 / 147 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| New generator and gate selftests (separate) | 0 / 0 / 0 / 0 | 13 / 13 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 75/75 | 78/78 |

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
The exact runner chain completed the locked install, build, typecheck,
workspace and system tests (counts as above, zero skips or
cancellations), all 19 offline E2E steps and all 78 aggregate gates.
The existing OpenAPI compatibility and client checks, both new drift
gates, 13 new script selftests, secret scan, protected-region and
commit-scope gates passed. No hosted CI or deployment claimed;
post-commit verification belongs to the runner.
