# Wave 4 — 122: Onboarding and help content

Date: 2026-12-07 (Stockholm). Starting HEAD `e5a059c`, clean at entry.
Runner branch `frontier/round3b-2026-12`; runner owns commit and push.
All work stays in the offline synthetic test profile. No Git writes,
UI, external calls, keys, funds or transaction paths.

Disposition: pass-with-limitations — the synthetic content backend, roles, review workflow, localized search and draft import support are implemented; six English draft files are blocked by commit scope, and approved policy, publishing authority and independent review remain outstanding.

## Steps, files and test evidence

| Step | Implementation / test witnesses |
| --- | --- |
| 1 — model | `packages/community/src/help-content.ts`, barrel export. Article/checklist, exact canonical locale and slug, immutable version history, draft/review/published state, author/reviewer binding, conservative Markdown fence, bounded memory and withdrawal tombstones. `packages/community/test/help-content.synthetic.test.ts`: “help revisions are locale-scoped, immutable and monotonically versioned”, “help markdown accepts passive prose, headings, emphasis and checklist items only”, “help storage bounds preserve the last retained revision and tombstone”. |
| 2 — CRUD and publishing | Domain and `packages/server/src/routes/help-content/http.ts`, server dispatch/export; `packages/api/src/{routes,limit-policy,wire,wire-help-content,index}.ts`. Create, read, edit, submit, independently review/publish, delete and editorial history routes require host-bound roles and exact read-key scope. Both domain and HTTP check S102 compliance; publication binds a distinct reviewer to the current submitted version. Domain tests: “help drafts and review copies are editorial-only and author cannot self-publish”, “help deletion requires current own author version and cannot resurrect a slug”, “help publish and audience reads deny Q05 in every non-test profile”. Server `help-content-http.synthetic.test.ts`: default-off and exact scope; role, closed inputs and current grant after body; editorial/reader isolation; stale writes, withdrawal and non-resurrection; all non-test operations deny; quota shared across author credentials. Explicit F14 TODOs in domain and HTTP. |
| 3 — search | `packages/search/src/help-content.ts` and export: dedicated bounded prompt-64 index rebuilt from current published locale rows, using neutral text matching (no identity evidence, address, recency or promotion input), not the global cross-entity index. `packages/search/test/help-content.synthetic.test.ts`: “published help search uses current locale-scoped visibility before ranking and suggestions”, “help search preserves checklist kind and neutral deterministic text ranking”, “help search withholds retained publications in every non-test profile”. HTTP tests also assert no draft/withdrawn or foreign-locale hits, totals or suggestions. |
| 4 — draft seeds (partial) | The six requested English draft files are not in the tree: the runner rejected their paths as out of scope. `packages/community/src/help-seeds.ts` validates an explicit host-supplied offline manifest, does not publish or auto-seed a server, and refuses missing or invalid inputs. `help-seeds.synthetic.test.ts` uses temporary minimal synthetic placeholders (not replacement help articles) for draft metadata, unsafe Markdown, complete-manifest and initial draft-only import assertions. |
| 5 — contracts and docs | [Help backend guide](../help-content.md), [search guide](../search.md), API changelog, surfaces and OpenAPI, generated standalone client and routes reference. `packages/api/test/help-content-contract.synthetic.test.ts` pins route precedence and all role/compliance policies; `packages/integration/test/fixtures/help-content-contract.synthetic.ts` and `openapi-contract.synthetic.test.ts` exercise every read via the typed client and new “help CRUD wire contract and read-client exclusions” witness; `scope-rate-contract.synthetic.test.ts` exercises exact scope and current role for all ten routes, plus all declared route budgets. |

### Failing-first and existing expectations

- Content domain, help search and seed tests were written first. Focused TypeScript
  builds failed with TS2307 on their yet-absent declarations. These are new APIs
  with no preexisting executable endpoint or symbol for a runtime assertion.
  The route registry test ran first against the prior table: the static
  search route did not resolve. It now resolves and all ten policies match.
- The HTTP and integration regressions use the new store and routes; their
  prechange inability to execute follows from the missing exported domain/route
  APIs. Positive and negative current behavior is tested offline.
- Existing rate limit snapshot extended: old 184 exact route budgets;
  new 194 exact budgets, all prior values unchanged. New author/reviewer
  writes use 20/60s, list/search/editor list 60/60s, detail/history
  120/60s. Existing universal OpenAPI, scope and quota coverage now includes
  the new operations without weakening any legacy assertion. The standalone
  client example generator now supplies canonical locale, slug and principal
  samples for the three added schema patterns; all existing response and
  named-wrapper assertions remain unchanged.
- Existing privacy fixture adds a new `help-content` store with
  review-required disposition and no selected retention period. The
  registry records the actual editorial IDs, revisions and deletion markers;
  derived search is transient. No actual retention/erasure adapter is enabled.
- Scope guard repair: the new seed suite formerly asserted that the actual
  six repository files existed, parsed as drafts and matched a second
  directory copy. It now verifies the same fixed manifest and draft
  attributes against minimal synthetic test-only inputs in temporary
  directories, compares the loader results with the parsed fixture
  inputs, and additionally asserts that empty and partial manifests
  throw rather than returning partial data. The invalid title case uses
  the temporary fixture title. All four test registrations and the
  malformed metadata, unsafe Markdown, invalid UTF-8, draft-only import
  and reader-denial assertions are retained. Actual repository copy
  validation is blocked by the missing files, not counted as evidence.
  Focused seed test rerun: 4/4 pass.
- Secret-scan prose-shape false positives in new material were reworded;
  scanner and allowlist are unchanged.

### Other files / registers

`scripts/{openapi,routes-doc,compliance-sites}.mjs` support the new
role/scoping and publication tags. `docs/surfaces.json` describes explicit
configuration; generated API/client artifacts and route/compliance
inventories follow the actual route table. `packages/compliance/src/privacy-inventory.ts`,
`packages/support/test/fixtures/retention-policy.synthetic.json`, and
`docs/privacy-data-map.md` register the new store as review-required.
Package/count tables, attack-surface inventory, frontier TODO and handoff
registers regenerated with their existing scripts. No package, dependency,
protected-region, or prior policy change. No new runtime dependencies.

## Remaining evidence

decision-needed: Q05 Which counsel-approved publication scope, copy, audience, retention, holds and erasure rules apply? Supply signed owner/counsel scope and qualified data-handling evidence; no test role or reviewed fixture permits non-test operations.

decision-needed: Q08 Which durable backend and recovery contract is qualified? Require approved operational storage, access/retention fencing, crash recovery and independent multi-writer verification. In-memory bounds do not qualify production storage.

blocked: Public release, including localized copy and accessibility review. Requires approved terms, independent reviewer and counsel sign-off of each language/version, qualified host identity/role binding, actual assigned editorial reviewers, and review of an actual passive renderer; the backend contains no rendering or deployment authority.

### Guard fix — rejected English draft paths

The runner flagged six new, untracked files outside the permitted areas.
All six were removed; no file has been relocated as a substitute. The loader
has no default repository path, the tests use only isolated temporary
synthetic inputs, and the guide no longer references a bundled draft
directory or demonstrates importing from it. A future Sol prompt expressly
authorizing each path (or an explicit approved scope exception) is required
to provide these drafts. Publication and copy approval remain separate.

blocked: needs a Sol prompt to change content/help/en/alerts.md

blocked: needs a Sol prompt to change content/help/en/discovery.md

blocked: needs a Sol prompt to change content/help/en/getting-started.md

blocked: needs a Sol prompt to change content/help/en/paper-trading.md

blocked: needs a Sol prompt to change content/help/en/privacy-export.md

blocked: needs a Sol prompt to change content/help/en/token-pages.md

No original audit ID closed or downgraded. F14 remains open, new direct
TODO witnesses registered. Code written and tests passing are not
independent review or production readiness. No devnet transaction evidence
was necessary.

## Verification

Baseline from S121. Exact command with runner's read-only-Git override
(fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4336 / 4192 / 144 / 0 | 4360 / 4214 / 146 / 0 |
| System (included in workspace) | 88 / 88 / 0 / 0 | 90 / 90 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Focused new community/search/seed: 14 registered, 13 pass, 1 TODO.
Focused HTTP: 7 registered, 6 pass, 1 TODO. API registry: 1 pass.
No network or slow opt-in command applies.

The initial full command completed the locked install, build and typecheck,
then reported three failures in the universal client response-contract
suite. The generic example generator had supplied an invalid locale for
the new schema. Added exact-pattern synthetic examples for locale, slug
and actor ID; none of the existing response-validation assertions changed.
The focused response-contract rerun passed all five tests. The first full
workspace run had 4,360 registrations, 4,211 pass, 146 TODO and 3 fail.

**Final full verification: exit 0.** The exact second execution passed
locked install, build, typecheck, 4,360 workspace tests (4,214 pass,
146 TODO, zero fail, skip or cancellation), 90/90 system tests, 19/19
offline E2E steps and all 73 aggregate gates. Confirmed 194 registered
routes, 65 compliance-tagged operations and 212 inventoried hook calls,
316 frontier markers, and 45 privacy groups. No qualification claim or
production permission is inferred. The runner owns post-commit
verification.

**Guard-fix verification: exit 0.** After removing the six rejected paths
and decoupling the manifest tests, the exact full command above was rerun
successfully. Results are unchanged from the After column: 4,360 workspace
registrations (4,214 pass, 146 TODO, zero failures, skips or cancellations),
90/90 system tests, 19/19 E2E steps, and all 73 aggregate gates, including
commit scope, secret scan, privacy map, API and documentation drift.
The four focused seed tests pass using only synthetic temporary inputs.
Runner verification subsequently flagged a prose-only secret-scan false
positive in this note. Clarified the wording; no scanner, allowlist or
test changes. Editorial copy remains unqualified; Q05 and Q08 remain open.
The first repair verification passed install, build and typecheck but hit
one timing assertion in the unchanged projection RPC retry test. Its
focused rerun passed. No production or test changes were made for this.
**Repair rerun: exit 0.** All counts match the After column; all 73 gates
passed, including the original secret-scan failure.
