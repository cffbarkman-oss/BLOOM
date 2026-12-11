# Wave 2 — prompt 29: marketplace read paths

Runner checkout: `build/wave2-2026-12`, `287ec92`, clean at entry. All
parallel work was coordinated within this prompt. No Git writes performed;
the runner owns the single commit and push.

## Steps completed

1. **Listing persistence.** Reused the dedicated
   `@bark/project.Repository<ListingRecord>` memory/file implementations and
   prompt 23's shared strict file-store contract. Listing reads and writes now
   validate all retained decision and audit revisions, including terminal
   delisting, matching statuses/reasons, origin observation state and
   preservation of the previous admission decision. A malformed historical
   payload is not erased or silently superseded by a valid later row.
   Admission and delists survive file reopen; history and inputs are detached.
   Added two plain PostgreSQL-flavoured reference SQL migrations with
   append-only revision histories for listing and search, and a separate
   private watchlist table. No database driver, DDL execution or datastore
   selection. These are local single-writer references (Q08).
2. **Projection feed.** Added `ProjectionPipelineFeed` around the existing
   durable pipeline. An initial subscription reads the durable snapshot;
   explicit host run/replay delivers detached replacement snapshots after
   successful pipeline reads. A failed persistence does not publish a new
   snapshot; a subscriber failure is distinguished from a durable pipeline
   failure. `MarketService` can subscribe and unsubscribe without acquiring
   provider data. Commitment tracks are not promoted or merged. New projected
   facts update the read model and derived search index, never admit a token
   automatically. Discovery/search, project and holder responses disclose
   projection and per-field observation ages; evidence view retains its
   per-entry provenance and also discloses projection age. Unknown clock,
   observation or limit gives unknown freshness; future times have unknown
   age. Only an explicit host limit establishes the stale/fresh label (Q09).
   Replay does not reset observation time.
3. **Search persistence.** Added `MarketSearchStore` on the shared
   `Repository<SearchIndexSnapshot>` contract, with deterministic document
   and property ordering and a host-supplied source/commitment namespace.
   Matching rebuilds do not append revisions. Memory and file snapshots
   replay with identical matches/ranking evidence. Exact case-sensitive
   address priority, one-edit approximate prefix and data-only sort/tie
   ordering retained. The named ranking inputs are disclosed; extra
   placement metadata cannot become a ranking field. The persisted cache is
   derived from current project observations and listing metadata, not
   listing authority. Construction, feed refresh and admin mutations rebuild
   it; GETs never persist. A failed index update denies search and further
   service listing writes until a successful rebuild/reopen, retaining prior
   acknowledged project observations and listing history. Direct trusted-host
   listing changes are re-filtered on reads rather than exposing stale
   indexed visibility. No cross-store atomicity claim.
4. **Watchlists.** Added `PrivateWatchlistStore.memory` / `.file` with
   host-selected account capabilities, isolated by account ID, mode
   (`paper`, `demo`, `live`, `event`) and event ID. Idempotent add/remove,
   deterministic detached private JSON export, reopen, history validation
   and append failure behavior. A local list ID is meaningful only in its
   bound scope. Existing unscoped `WatchlistStore` remains fixture/local
   data only. `alertReference` returns scoped list reference metadata;
   optional `AlertRule.watchlistId` does not change predicates, throttling,
   payloads or delivery. Existing AUD-109 behavior is retained. No new
   public account selector, watchlist HTTP mutation/read/export path, or
   notification transport: the approved private host/session/interface
   remains open per F12/F14/Q02/Q05/Q08. No live action from a mode label.
5. **Quote previews.** Existing read-only venue passthrough and structural
   creator/support exclusion tests retained unchanged. Added exact
   fee/expiry/route-step allowlist assertions, including preservation of
   an observed expired venue value and null for missing fees. No new
   fee/expiry computation, invented default, validity/consent claim, or
   provider binding.
6. **Routes.** Documented all 8 existing market routes in
   [surfaces.json](../surfaces.json),
   [api-launchpad.md](../api-launchpad.md#marketplace-http-read-paths) and
   regenerated [routes.md](../routes.md). Kept both admin POSTs requiring
   explicit admin scope and a single `Idempotency-Key`; all six other
   routes GET/read-only. Existing replay, conflict, uncertain-outcome and
   no-store behavior unchanged. Added an offline documentation/route-table
   agreement test and strengthened the marketplace DTO field backstop for
   placement metadata, including the HTTP serializer. Production atomic
   idempotency remains Q08; no new financial surface.
7. **Admission.** Kept `AdmissionPolicy` and `barkOnlyAdmission` unchanged,
   explicitly pending TODO(Q07). [Admission options](../market-admission-options.md)
   records the three alternatives from the frontier vision (Bark-launched
   only, reviewed external listings, broad counsel-approved automated
   listing) and open operating/appeal/retention questions without choosing.
   No broader provider or compliance policy, listing charge, order book,
   escrow, OTC or seller rating.
8. **Tests.** Added 24 passing registrations: 21 market (listing/search
   persistence, feed update and failure/replay behavior, age, commitment,
   watchlist privacy/mode and persistence, quote schema and forbidden
   fields), one alerts, one API route/docs agreement and one system shared
   search-store contract. The existing shared listing contract and all
   previous tests remain. No existing test deleted, skipped, weakened or
   expectation changed. New tests are offline synthetic, including bounded
   temporary local file fixtures with synthetic names; no new real data,
   credentials or network calls.

## Audit disposition

Reviewed `docs/audit/FIX-STATUS.md`, `docs/audit/WAVE2-STATUS.md` and read-only
Git logs before changes. No original audit ID newly closed, and no original
audit fix rewritten.

| ID | Disposition / evidence |
| --- | --- |
| AUD-002 | Previously fixed (`6dcc2fe`). New feed test confirms no publication after failed checkpoint persistence; original pipeline checkpoint logic retained. |
| AUD-003 / AUD-004 / AUD-063 | Previously fixed (`f428ee2`, `ab87cfb`, `0f4b216`). Reused the strict shared store contract for listing and new search snapshots (persist-first, torn-tail refusal, no duplicate history, replay and poison behavior); watchlists use the same repository. |
| AUD-081 / AUD-156 | Previously fixed (prompts 17 and 19). Detached search/listing/feed/watchlist reads and input copies tested; original label/runner fixes retained. |
| AUD-109 | Previously fixed in prompt 19 (`de8cb41`; WAVE2-STATUS and existing alert engine regression). Added rule-reference regression pinning unchanged dispatch and explicit partial channel failure; no delivery implementation change. |
| HG-02 | Local listing schema/replay gap addressed; independently qualified origin evidence and policy/source/production host binding remain open Q07/Q08/Q09. Updated the [hardening inventory](../wave1-hardening.md); no admission authority or origin truth inferred. |
| AUD-016 / F17 | KEEP decision unchanged from prompt 14. Protected keeper-facing runner market adapter untouched. |

Other audit findings and frontier work are outside this prompt and retain their
existing disposition.

## Changed files

- `packages/market/src/{data,discovery,index,listing,search,service,watchlist}.ts`
  (watchlist new), package manifest; new
  `packages/market/migrations/{001_market_records,002_append_only}.sql`.
- `packages/market/test/{feed,persistence,preview-contract,watchlist}.synthetic.test.ts`.
- `packages/projection/src/pipeline.ts` (subscription adapter).
- `packages/alerts/src/alerts.ts`,
  `packages/alerts/test/watchlist-reference.synthetic.test.ts`.
- `packages/api/test/market-docs.synthetic.test.ts`,
  `packages/server/src/routes/market/http.ts`,
  `packages/integration/test/market-store.synthetic.test.ts`.
- `docs/{market,market-admission-options,api-launchpad,routes,wave1-hardening}.md`,
  `docs/surfaces.json`.
- Generated counts/indexes: `README.md`,
  `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`; this handoff.

## Verification and counts

Baseline from [prompt 28's verified handoff](wave2-28-eval-held-out-pipeline.md).
The first coordinated build identified search generic mapper inference
errors, corrected on the second build. Targeted emitted tests across the
market, projection, API, server, alerts and market-store system contract
passed: 410 registered / 404 pass / 6 TODO / 0 fail, no cancelled or skipped.
Regenerated source counts with `node scripts/index.mjs`; source declarations
increased from 2,330 to 2,354, while runtime counts include the existing
12 loop registrations. The SQL gate recognizes 6 reference files.

| Suite | Before | After |
| --- | --- | --- |
| Workspace (runtime registered) | 2,342 registered / 2,265 pass / 77 TODO / 0 fail | 2,366 registered / 2,289 pass / 77 TODO / 0 fail |
| System (included in workspace) | 38 registered / 38 pass / 0 TODO / 0 fail | 39 registered / 39 pass / 0 TODO / 0 fail |
| E2E offline | 19/19 | 19/19 |
| Aggregate offline gates | 28/28 | 28/28 |

The exact runner verification command exited **0**, including all 28
aggregate gates, 19 E2E steps and 39 system tests. No cancelled or skipped
tests. Command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

## Open frontier work and STOP notes

- No new frontier implementations or effect ports. Existing
  [frontier TODO registry](../frontier-todos.md) remains unchanged:
  [F4 projection lifecycle finality](../../packages/projection/src/pipeline.ts#L297)
  and its [pending test](../../packages/projection/test/pipeline.synthetic.test.ts#L253),
  [F15 pause decoder](../../packages/projection/src/accounts.ts#L151),
  [F3/F5/F9 fail-closed financial route stubs](../../packages/server/src/routes/launchpad/frontier.ts),
  [F12 private transport/UI](../frontier/ui.md),
  [F14 eligibility and privacy](../frontier/compliance.md) and
  [F13 independent review](../frontier/README.md#f13-independent-security-review).
  Q07, Q08 and Q09 remain open as described above. No financial frontier
  stub or TODO test converted into an implementation.
- No STOP condition. All edits checked against the protected money-moving
  inventory; no prohibited paths (including F17 KEEP) changed. No UI,
  authoritative money/fee/claim/curve calculations, transaction construction,
  real keys, signing, network tests or new runtime dependencies. `git diff
  --check` passed. No unrelated agent edits or Git writes.

Code written and tests passing, **not** independently reviewed or production
ready.
