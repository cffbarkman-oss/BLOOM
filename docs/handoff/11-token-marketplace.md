# 11 — Token marketplace

**Result: DONE — code written and tests passing (state 2 of 4).**
Independent review and production readiness are not claimed.

Date: 2026-12-03. Prompt reference baseline: `23e37ada`, 1,071 passing
tests. Actual checkout at start: `c79a0b4` (runner commit of prompt 10),
44 workspace packages. Branch `build/recon-goal-loop-2026-12` unchanged.
No staging, commit, branch creation/switch or push attempted; the runner
owns those operations.

## Steps completed in order

1. **Scaffold and reuse inventory.** Created MIT `@bark/market` with the
   existing launch manifest/compiler pattern, root build/clean/test and
   typecheck wiring, lockfile and generated index. All named prerequisite
   workspaces were present. Added eight explicit market routes to
   `@bark/api` and isolated asynchronous market dispatch in `@bark/server`
   (initially unconfigured). The projection reader enumerates the existing
   `discover` pages before filtering/ranking, with no fallback between
   commitments. No event decoder, chart calculation or provider rewritten.
2. **Admission policy.** Injected `AdmissionPolicy` contract with
   admitted/pending/refused, neutral operational reason codes and source
   evidence references. Default Bark-only decision uses explicit observed,
   project-bound origin; not an event source label, ticker or project
   presence. Unknown/unavailable origin stays pending; observed external
   origin refused. Alternative policy may be injected by host; wider
   admission remains owner's and counsel's decision (Q07/Q05).
3. **Listing state.** Separate versioned `@bark/project.Repository` port
   for `ListingService`; append admission and delist decisions, actor/time,
   reason, status and original evidence references. Admission decision and
   origin observation state are distinct. Delisting is terminal in this
   scaffold; no implicit relist. It removes only discovery/search
   visibility. Project page, chart, trade/holder/evidence observations and
   listing history remain available; project/event data is not writable
   through the listing service. Public status history omits actor IDs.
4. **Search.** Deterministic detached in-memory index over name, symbol,
   case-sensitive address and project ID. Exact address always first;
   NFKC/case-normalized text prefix or bounded edit-distance-one prefix
   including transposition. Selected observed data sorts descending;
   unknown and unavailable last within non-exact matches, then ordinary
   prefix before approximate and project ID ascending. Disclosed ordering,
   all ranking inputs, explicit source/coverage/state/value; zero is
   distinguishable from missing. Data fields: observed recency, comparable
   reported 24h USD volume, owner count and graduation progress in reported
   bps. No paid placement or synthesized progress/volume.
5. **Views.** `HolderView` wraps the projection's capped account snapshot
   via the existing evidence constructors, retaining observed counts, supply
   and supply coverage; no account-count-as-owner-count inference.
   `EvidenceView` wraps `@bark/evidence` bundle/grade/model cards; absent
   entries produce an unknown observation, no empty favorable result.
   Missing canonical address gives null bundle plus state and coverage.
   No combined coverage denominator or forecast. Neutral field-name
   guard rejects forbidden approval fields; no semantic judgement made.
6. **Quotes/watchlists and HTTP integration.** `RouteQuoteService` calls
   only an injected quote-only port based on venue request/route types.
   Source-reported fee fields and expiry passed through exactly, individually
   evidence-qualified; provider absence, failure, or wrong request binding
   never creates zero defaults. Project mint binding, simulation/devnet/
   localnet restriction, explicit chain matching for non-simulation,
   exact input bigint. No default provider, transaction payload, fee
   calculation, execution API or signing. Local watchlist data-only CRUD
   with no account-binding or automated action. `MarketService` composes
   the projection, tokenpage identity/chart contracts, evidence views,
   listing service and previews. Eight HTTP routes dispatch the injected
   service; default 501, unknown project 404. Admin scope and one
   Idempotency-Key required for admission/delist; reuse bounded JSON parser,
   existing key verification, rate-limit helpers and idempotency store.
   Namespace by principal/request; replay identical result, reject conflict,
   fail closed on ambiguous completion. Non-echoing errors, JSON exact
   base-unit strings, no-store responses. Mutations affect listing metadata
   only.
7. **Tests/docs.** Added 21 domain tests, 6 service integration/structural
   tests, 2 API contract tests and 11 HTTP tests (plus one step-1 scaffold
   test). Tested default/override and missing origin, audit retention,
   exact-address and typo ranking, all sorts, unknown/zero ordering,
   detachment, pagination beyond 200 projected rows, source states and
   coverage in all market reads, delisted project retention, no forbidden
   fields, explicit network/identity binding and quote passthrough, watchlist
   data only, scoped/admin/idempotent HTTP behavior and no transaction route.
   Compile-time recursively checks creator/restrictedSupport and their Bps
   keys absent from trade, quote report and preview types; runtime tests
   scan responses and inject extraneous fields. `docs/market.md` documents
   composition, endpoints and limitations. Refreshed package index/counts.

## Verification

Actual checkout baseline build, tests, system tests, offline e2e and
typecheck passed before coding. After each numbered step ran
`npm run build && npm test` before proceeding. Registered counts include
pre-existing pending TODO tests, not passing assertions.

| Gate | Build | Registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS | 1,411 | 1,379 | 0 | 32 |
| Step 1 | PASS | 1,412 | 1,380 | 0 | 32 |
| Step 2 | PASS | 1,412 | 1,380 | 0 | 32 |
| Step 3 | PASS | 1,412 | 1,380 | 0 | 32 |
| Step 4 | PASS | 1,412 | 1,380 | 0 | 32 |
| Step 5 | PASS | 1,412 | 1,380 | 0 | 32 |
| Step 6 | PASS | 1,412 | 1,380 | 0 | 32 |
| Step 7 | PASS | 1,452 | 1,420 | 0 | 32 |
| Final | PASS | 1,452 | 1,420 | 0 | 32 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 44 package projects | PASS, 45 package projects |
| `npm test` | 1,411 registered / 1,379 pass / 32 TODO | 1,452 registered / 1,420 pass / 32 TODO |
| `npm run test:system` | 21/21 pass | 21/21 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 44 referenced projects | PASS, 45 referenced projects |

41 new passing tests; no removed or rewritten existing tests. Zero failures,
cancellations or skips, no new TODO test required for money-effect operations
because none are introduced. Existing 32 frontier TODO tests preserved.
`npm install --offline --no-audit --no-fund` succeeded at scaffold and
after dev-only workspace references were added. Generated index refreshed
with `node scripts/index.mjs` twice (existing generator updates table and
prose counts in separate writes). Final five gates, index check and
`git diff --check` exited zero. All new tests are offline/local simulation,
including actual HTTP server with inert credentials and fake venue.
No provider, mainnet or production validation.

## Licence and reuse choices

Bounded pre-code check (< ten minutes) inspected the installed workspace
inventory, MIT manifests, root MIT notice (Copyright 2026 Bark), actual
types/implementations and prior handoffs. Existing MIT packages cover
the task; no external library/source download necessary.

- `@bark/launch` existing scaffold pattern only.
- `@bark/projection` injected discovery function and read-model contracts;
  `@bark/project` repository, stable identity, provenance and origin
  evidence types. Existing repository used in tests (no new persistence
  implementation).
- `@bark/evidence` injected constructor and bundle functions, model-card,
  coverage and observation types; `@bark/tokenpage` identity and
  `@bark/chart` chart data types. Legacy tokenpage authenticity/fee
  conclusions and raw projection curve fields are not included in market
  DTOs.
- `@bark/venues` type-only Jupiter quote/request and market snapshot
  vocabulary. Existing read-only V1 quote does not provide complete fee
  and expiry metadata and defaults missing raw values; V2 order creates
  transactions and is outside scope. Narrow read-only port with optional
  source-attested fee/expiry fields instead. No venue client called.
- `@bark/api`, `@bark/auth` and existing server launchpad body and
  idempotency utilities reused. Market library dependencies are type-only
  or injected; server's new market/evidence edges are dev-only. The
  bounded prefix matcher and detached CRUD are small purpose-specific
  stdlib code; no additional fuzzy-search or DB library needed.

Existing TypeScript/dev toolchain and Node stdlib only, **no new runtime
dependencies**, external source copying, private SDKs, restricted licence
code, or licence changes. MIT notice retained.

## Open TODOs and conservative choices

| Question | Remaining work |
| --- | --- |
| Q07 | Owner/counsel choice of actual wider listing eligibility, evidence authority, and re-admission process. Default Bark-only; no reopening or external listing policy chosen. |
| Q05 | Listing/disclosure wording and permitted presentation, including public source/identity observation selection. Neutral reason codes are not legal or token quality claims. No legal claim introduced; no legal conclusion inferred. Lexical field guard is not a classifier of arbitrary external prose. |
| Q09 | Provider choice and field-specific provenance, source windows, denominator and freshness policy for identity, price, liquidity, holder count, graduation progress and quote previews. Captured `MarketProjectInputs` / unbound `MarketDataProvider.snapshot()` and quote-only interface; no default acquisition, thresholds or fee/expiry inference. |
| Q09/Q01 | Host source attestation and network binding. Projection currently synthetic-only; only matching Solana devnet/localnet or simulation quote requests. Existing V1 quote parser defaulted fields must not become observations; no transaction/order endpoint for metadata. |
| Q08 | Durable listing/audit and atomic idempotency storage/retention beyond the injected repository/port, refreshed service snapshots and deployment-level review. No implicit retries for uncertain listing changes. |
| Q02/Q05 | Account binding and presentation for watchlists; data-only local store, deliberately no public watchlist endpoint, personalized ranking, notifications, or linked account actions. |

No custody, escrow, order book, OTC desk, seller commission or seller
rating; no UI, execution, wallets, txbuilder, order mechanics, authoritative
fee/claim/curve/fill/settlement/reconciliation computation, transaction
creation, signing, on-chain calls, real private keys or seed phrases,
secrets or mainnet activity added. Source fixtures are marked
`"synthetic": true` in `.synthetic.` files. Listing metadata is not
trading permission; consent and signing remain elsewhere.

## Files changed

- Root workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `packages/market/{package.json,tsconfig.json}`.
- New `packages/market/src/{index,admission,data,discovery,listing,search,views,routes,service}.ts`.
- New `packages/market/test/{scaffold,domain,service}.test.ts`,
  `packages/market/test/fixtures/{domain,service}.synthetic.ts`.
- API: `packages/api/src/routes.ts`, new
  `packages/api/test/market.test.ts`.
- Server: `packages/server/{package.json,tsconfig.json}`,
  `packages/server/src/{index,server}.ts`, new
  `packages/server/src/routes/market/http.ts`,
  `packages/server/test/market.test.ts`,
  `packages/server/test/fixtures/market.synthetic.ts`.
- New `docs/market.md` and this handoff.
- Generated index/count documentation: `README.md`,
  `docs/package-index.md`, `docs/architecture.md`,
  `docs/research/bark-map.md`, `docs/state-of-the-project.md`
  (also updated pass count and route summary).
- Existing launchpad, venue, projection, intelligence, chart, project,
  evidence and money-effect implementations unchanged.

## STOP notes and runner handoff

No STOP condition. All required per-step and final gates passed. No command
failed three times; no forbidden capability or unresolved contradiction
needed to fulfill the scoped work. Provider/policy/presentation decisions
are explicitly left at the requested interface boundaries. The optional
legacy route-reference generator is not part of the requested gates; its
pre-existing surfaces map does not enumerate prompt 07's launchpad
routes. New marketplace route documentation is standalone in
`docs/market.md`; no unrelated CLI or legacy route-doc refactor attempted.

Current branch retained, no git write attempted. The runner may commit
the working tree. Code written and tests passing only (state 2).
