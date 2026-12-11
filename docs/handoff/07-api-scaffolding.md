# 07 — Launchpad API scaffolding

**Result: DONE — code written and tests passing (state 2 of 4).**
No independent review or production readiness is claimed. The API is an
account-scoped draft CRUD/read scaffold; there is no implementation of
financial effects, authoritative fee or claim calculations, transaction
construction, signing, chain calls, or reconciliation.

Reference baseline from the prompt: `23e37ada`, 1,071 passing tests.
Actual starting checkout: `120f0d4`, prompts 00–06 already committed,
41 workspaces. Existing branch `build/recon-goal-loop-2026-12` unchanged.
The runner owns stage/commit/push; none was attempted.

## Steps completed in prompt order

1. **Existing contract and reuse review.** Inspected `packages/api`
   (route table, errors, cursor pagination, rate-limit headers), the
   Node HTTP router in `packages/server`, existing `@bark/auth` KeyStore
   and the new project, projection, lifecycle, quote and ledger packages.
   All five domain packages were present. No existing HTTP idempotency
   middleware existed; existing lifecycle/ledger logs have domain-specific
   idempotency, not transport reservation and response replay. Baseline
   verification passed before writing code.
2. **Routes and ports.** Nine additive launchpad routes in total (seven
   draft/read routes in this step, two financial denial routes in step 3).
   Created thin handlers in `packages/server/src/routes/launchpad/`,
   injecting `LaunchpadPorts` using the real workspace domain types:
   project draft, stored quote, lifecycle record, discovery page, claim
   status, receipts. The server uses its existing request ID, metrics,
   error and JSON facilities; separate launchpad dispatch does not
   modify the legacy route handlers. New `IdentityProvider` interface
   and the only concrete `KeyIdentityProvider` adapter over MIT
   KeyStore; explicit grant/account/beneficiary binding is required.
   No deployment datastore, quote provider or wallet binding implemented.
   Draft input is strict, requested metadata/supply configuration only.
3. **Frontier and reservation scaffold.** Consent and claim POST routes
   have distinct grants and require one `Idempotency-Key`; return typed
   HTTP 501 `frontier-pending` without effect ports. Defined injected
   `IdempotencyStore` reservation+completion contract, local in-memory
   implementation, canonical request fingerprints and exact replay.
   Three actual-behavior TODO tests, no implementation of consent
   consumption, payment, claim eligibility or reconciliation.
4. **Evidence-shaped allowlisted views.** Added API wire evidence and
   asset/amount types; `{value,state,source,observedAt,coverage}` on
   observations, nulls for unknown/unavailable, existing projection
   coverage and available provenance preserved, no fabricated evidence.
   Monetary units are exact decimal strings with asset identity and
   decimal metadata. Draft configuration is not observed minting; quote
   reads are stored facts, not authoritative disclosure/eligibility;
   claim status is record presence, not balance or claimability. No raw
   domain/provider records, payer/recipient, wallet association, internal
   idempotency keys or unrelated beneficiary/account facts emitted.
5. **Secret-field rejection.** Bounded JSON parsing and typed 400
   `secret-fields-forbidden`, including nested arrays, alias spellings,
   escapes and duplicate/overwritten property names. Read routes accept
   no body. Synthetic tests assert fields are denied before reservation
   or port calls and values are not reflected.
6. **Grants and idempotency.** Separate explicit launchpad read, draft,
   consent and claim scopes; legacy read/trade/admin do not imply them.
   A mutating route requires exactly one key. Reservation is before
   awaiting the draft port, same completed request replays exact original
   HTTP status/body, different request conflicts. A pending reservation,
   unknown draft outcome or store error is typed 409
   `reconciliation-required`; no retry or pending-record clearing.
   In-process quarantine protects even if reservation/completion storage
   throws. No durable cross-process promise (TODO Q08).
7. **Mode and isolation.** All four account modes supported as labels
   (`paper`, `demo`, `live`, `event`) with exactly one matching query mode
   required, no body/query identity selectors. Explicit account/beneficiary
   context and exact returned account reference checks (including event
   ID). Mixed mode rejected; idempotency namespace includes account, mode
   and event ID. Grant/rate/validation errors after authentication also
   carry bound mode. Separate provisional launchpad rate windows reuse
   existing header/helpers but do not consume the legacy budget. New route
   malformed URI handling is typed without changing legacy behavior.
8. **HTTP and system verification; docs.** In-process server tests for
   grants, replay/conflicts, pending/failed reservations or completion,
   forbidden fields, pagination including new receipt insertion, precise
   amounts and evidence, response isolation, mode mix/rate limiting,
   error sanitization, malformed JSON/URI/cursor and GET bodies. New
   system test uses real local `InMemoryRepository`, quick preset and
   structural project validation, a scripted stored quote, lifecycle
   event log, synthetic projection replay/discovery, and read-only
   claim-status query over a synthetic ledger. Drives create/replay/read
   draft, quote, lifecycle, discovery, claim status and receipts via
   HTTP. The receipt is fabricated and injected into the ledger fixture
   separately, never requested or paid by the API. Added
   `docs/api-launchpad.md` route/grant/error/request/evidence contract.
   Regenerated test-count documentation. Added response-store failure
   regression during final checks.

## Verification record

Baseline build, full suite, system suite, offline e2e and typecheck all
passed. Ran `npm run build && npm test` after each numbered step and
fixed the one step-2 compile mismatch before proceeding (constructor
signature of a newly added input error; corrected on the next run).
Generated package/test-count index before gates that added tests. No
existing tests changed. The following counts are **registered node:test
tests**, not a claim that TODOs are passing financial assertions.

| Gate | Build | Registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline / step 1 | PASS | 1,284 | 1,258 | 0 | 26 |
| Step 2 | PASS (second attempt) | 1,284 | 1,258 | 0 | 26 |
| Step 3 | PASS | 1,287 | 1,258 | 0 | 29 |
| Step 4 | PASS | 1,287 | 1,258 | 0 | 29 |
| Step 5 | PASS | 1,290 | 1,261 | 0 | 29 |
| Step 6 | PASS | 1,296 | 1,267 | 0 | 29 |
| Step 7 | PASS | 1,300 | 1,271 | 0 | 29 |
| Step 8 | PASS | 1,312 | 1,283 | 0 | 29 |
| Final | PASS | 1,313 | 1,284 | 0 | 29 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 41 package projects | PASS, 41 package projects |
| `npm test` | 1,284 registered / 1,258 pass / 26 TODO | 1,313 registered / 1,284 pass / 29 TODO |
| `npm run test:system` | 20/20 pass | 21/21 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 41 referenced projects | PASS, 41 referenced projects |

Final full suite: 26 additional passing tests, three additional TODOs.
No skips, cancellations or failures. `npm install --ignore-scripts`
succeeded after workspace wiring and final `npm install` succeeded
(zero vulnerabilities reported by npm). Final build, full tests, system
tests, e2e and typecheck all exited zero. Generated index check and
`git diff --check` passed. No live e2e mode, RPC/provider call or
chain execution performed.

## Licence and reuse choices

The bounded pre-code search (less than ten minutes) inspected the local
workspace packages and their manifests, source contracts and root MIT
licence. Reused the existing MIT `@bark/api` route/pagination/HTTP
helpers and `@bark/server` Node listener, error/JSON/request ID/metrics
pattern; reused the existing MIT `@bark/auth` bearer parsing and KeyStore
implementation unchanged. The existing `@bark/project`,
`@bark/projection`, `@bark/lifecycle`, `@bark/ledger`, and `@bark/quote`
are MIT and supply the domain contracts, reused directly via type-only
server imports. Their record stores and read helpers are reused in
synthetic integration tests. The existing MIT lifecycle and ledger
idempotency implementations operate on domain records, not atomic HTTP
reservation/replay; no safe general HTTP replay interface was available
locally, so a narrow injected adapter and local-only reference store use
Node built-ins. No external library needed. The existing API dependency of
projection was preserved; API wire types import no domain packages,
avoiding a dependency cycle.

No new runtime dependency or package; only workspace development
dependencies and TS references for server type contracts and integration
tests. No GPL, noncommercial, proprietary, leaked or restricted SDK
code copied. Root MIT notice retained (Copyright 2026 Bark).

## Open TODOs / conservative choices

| Question | Remaining work |
| --- | --- |
| Q02 | Identity/session/embedded-wallet model, production account/beneficiary binding and verification, account/access grant lifecycle. Only existing key authentication plus explicit out-of-band grant/binding map provided; no wallet operation. Trusted ports must enforce actual project ownership, beneficiary and mode partitions (including event ID); server rejects incorrect account wrapper and filters record beneficiary/project. |
| Q03 | Rate-limit configuration, limits/abuse policy and fee sheet/version/rates. Reused existing 60-second windows as provisional per-key/per-route planning defaults (20 mutation, 60 discovery, 120 other read); no final value or fee calculation. Quote is a reduced privacy-safe read view, **not** complete financial review/consent. |
| Q08 | Datastore/hosting, durable atomic response reservations and writes, cross-process/instance isolation, restart/recovery, retention, integration of real ports, secure grants and rate-limit persistence. Local in-memory idempotency has no restart guarantee; production must provide an atomic durable backend and never clear unknown outcomes or retry them. |
| Q09 (prior evidence decision) | Source trust, completeness and freshness; coverage unknown if absent, no observed safety/eligibility assertion, synthetic values explicitly marked. |
| TODO(frontier) | Actual consent schema/validation/consumption, claim eligibility and claim behavior, financial effect initiation and reconciled outcomes; no effect ports. Three TODO tests name consent before effect, claim with eligibility/dedicated consent and single-payment replay, and reconciliation without retry. |

The route paths and minimum draft input are local scaffolding decisions,
documented in `docs/api-launchpad.md`. Account mode is selected only from
trusted grant binding and verified against query; no user-supplied account
or wallet selectors. Pending frontier stubs accept only an empty body or
opaque reference field, not effect inputs. No additional undefined
effect routes guessed or exposed. Read ports are deliberately injected
rather than choosing a provider or datastore. Receipt pagination is
stable for the port's ordered records, with ID-cursor semantics; discovery
stability is within an unchanged scoped replay/query, not a guarantee
across changing data snapshots. Missing evidence is never inferred to
be zero, safe or false.

## Files changed

- `packages/api/src/{http,index,routes,launchpad}.ts`;
  `packages/api/test/launchpad.test.ts`.
- `packages/server/src/{server,index}.ts`;
  `packages/server/src/routes/launchpad/{body,draft,frontier,http,idempotency,identity,ports,read,view}.ts`.
- `packages/server/test/launchpad-{frontier,idempotency,mode,read,secret-fields}.test.ts`;
  `packages/server/test/fixtures/launchpad.synthetic.ts`.
- `packages/integration/test/launchpad.test.ts`;
  `packages/integration/test/fixtures/launchpad.synthetic.ts`.
- `packages/server/{package.json,tsconfig.json}`,
  `packages/integration/{package.json,tsconfig.json}`, `package-lock.json`.
- `docs/api-launchpad.md`, this handoff.
- Generated index/test-count docs: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (passing/TODO/system counts and
  scaffold-vs-legacy route description updated).

No UI, wallet, signing, txbuilder, execution, chain-call, existing route
handlers or existing tests touched. Fixtures in `.synthetic.` files
explicitly label synthetic records and use only nonsecret local test
credential literals/forbidden-field markers. No real private keys,
seed phrases, secrets or mainnet transactions created, handled or used.

## STOP notes and runner handoff

No STOP condition. All numbered build/test gates passed before the next
step; the one new compile mismatch was fixed immediately. No command
failed three times, missing domain package, contradictory requirement
or forbidden capability needed. Undecided product and financial policies
remain explicit interfaces/TODOs rather than guesses. Working tree is
ready for the unattended runner to commit. This task reached only state 2
(tests passing).
