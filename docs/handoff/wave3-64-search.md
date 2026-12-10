# Wave 3 — 64: Cross-entity search

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `fc918db` (prompt 63); clean worktree at entry. Runner owns the
single commit and push, `Prompt: wave3-64`. No Git writes.

## Steps completed

1. Added `@bark/search`: NFKC, locale-independent case folding and word
   tokenization, a conservative name/ticker confusable skeleton, incremental
   word/skeleton/address postings and lazy sorted vocabulary for prefix
   lookup. Addresses retain original casing; no approximate address match.
   Upserts withdraw old terms and removals withdraw all postings.
2. Added explicit synthetic source ports and refresh hooks for accepted
   finalized projection, profile/post, moderation and room events. Project
   metadata and current token identity must agree. Origin evidence is
   project-bound; verification also binds current name and ticker.
   Current views and discovery grants are checked at read time, including
   bilateral blocks, active room membership, and eligibility. Missing
   events cannot return superseded indexed text. Hidden, removed, private
   and unknown content are excluded before ranking, counts and suggestions.
   No wallet associations, raw journals or private message content indexed.
3. Versioned deterministic tuple ranking (`search-rank-v1`): verified
   identity match, exact address, ordinal text match, recency, Bark origin,
   and stable kind-qualified ID. Unknown observations stay null and sort
   last. No popularity, risk, paid placement or safety inputs. No product
   weight selection beyond the stated components.
4. Visible verified matching projects come first. Competing matched names
   and tickers get the neutral label `similar name`. The token for the
   same project/address is not a competing name. Invisible verified
   projects cannot alter other labels; post text is not identity evidence.
   The skeleton is bounded and intentionally not a full UTS #39 classifier.
5. Added `GET /v1/search`, exact read scope and explicit host principal
   binding, strict bounded query, canonical query/viewer-scoped cursor,
   rate budget, no-store and no-referrer. Current scope is rechecked after
   request ingestion. Closed OpenAPI and standalone client contracts;
   existing token/market search contracts unchanged. Added per-rule,
   stale-view, event-replay, Unicode and visibility fuzz tests, and a
   synthetic 100,000-document load regression with a 30-second budget.

See [search backend guide](../search.md) for the ranking and host contract.

## Files changed

- New `packages/search/{package.json,tsconfig.json,src/{types,tokenizer,search,sources,index}.ts,test/{core,load,sources}.synthetic.test.ts}`;
  root manifests and lockfile include the workspace.
- API route table, wire composition and new `wire-search.ts`; server
  options, dispatch, exports, workspace references and new
  `src/routes/search/http.ts` and `test/search-http.synthetic.test.ts`.
- Integration workspace references, new search contract fixture and
  extended OpenAPI/every-route/scope/rate tests; API-client synthetic
  search tests and generated contract.
- `docs/search.md`, API changelog, surface registry,
  `scripts/{openapi,routes-doc}.mjs`; generated OpenAPI, routes, licence,
  workspace graph, counts, frontier registry, claims, package index
  and handoff index.

## Audit disposition and STOP notes

No original audit ID assigned or remediated. All existing audit dispositions
including F16 and F17 remain unchanged from `fc918db`. No protected file
or region, existing financial behavior, external runtime dependency or
existing test expectation changed. No STOP condition for the requested
synthetic backend. All parallel edits were explicitly coordinated within
this prompt; no unrelated tracked changes at entry.

Q04/Q05 approved identity, discovery, retention and real-purpose query
processing remain open. [Tokenizer](../../packages/search/src/tokenizer.ts),
[source ports](../../packages/search/src/sources.ts) and
[HTTP boundary](../../packages/server/src/routes/search/http.ts)
remain synthetic-only; their TODO tests are
[core](../../packages/search/test/core.synthetic.test.ts),
[sources](../../packages/search/test/sources.synthetic.test.ts) and
[HTTP](../../packages/server/test/search-http.synthetic.test.ts).
See [frontier registry](../frontier-todos.md). Q08 durable incremental
delivery and Q09 additional ranking/evidence signals are not implemented.
No release approval; code written and tests passing are distinct from
independent review or production readiness.

## Verification

Baseline from [prompt 63](wave3-63-notifications.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,250 / 3,146 / 104 / 0 | 3,291 / 3,183 / 108 / 0 |
| System (included in workspace) | 60 / 60 / 0 / 0 | 61 / 61 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

41 new registrations: 37 ordinary tests and four frontier TODOs.
Focused core/load: 23 registered, 21 pass, 2 TODO, zero fail. The
100,000-document corpus built in about 1.58 s and the complete regression
took about 2.01 s, including a 90,000-visible broad result, selective
prefix, exact-address, replacement and removal queries. This synthetic
30-second regression is not a SLO for journal-backed source reads.
Focused source tests: eight registered, seven pass, one TODO, zero fail.
Focused route, client and system-contract suite: 28 registered,
27 pass, one TODO, zero fail. No prior test weakened. Shortened one
new test title after a mnemonic-shape scanner false positive without
altering assertions or scanner policy.

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build and typecheck passed. Observed runtime totals exactly
match the table: 3,291 registered, 3,183 pass, 108 TODO, zero fail,
skip or cancellation; all 61 system tests passed. The offline E2E and
all 49 aggregate gates passed, including protected-regions, audit
regressions, secret scan, frontier-boundary and OpenAPI compatibility.
There are 235 registered frontier markers. The runner owns independent
verification and the single commit/push. No Git writes were attempted.
