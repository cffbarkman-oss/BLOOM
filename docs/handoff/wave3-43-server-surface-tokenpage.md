# Wave 3 — 43: Read server and legacy token page

Date: 2026-12-04

Branch: `build/wave3-2026-12`, starting commit `163f1df`, clean at
entry. Work was confined to disjoint sections of the read server,
legacy page, startup launcher and contract tooling. The runner owns
the single commit and push (`Prompt: wave3-43`); no Git writes attempted.

## Steps completed

1. **Regression first.** Read the round-4 finding descriptions, status
   tables, finding-specific history and previous handoffs. Added offline
   synthetic tests of ordinary local registration validation, shared
   pagination, caution presentation, unsupported startup configuration
   and HTTP challenge semantics. Pre-fix checks failed on the absent
   validation, continuation, cautions, startup refusal and challenge.
   New requests are in-process HTTP objects, not network requests.
   The initial focused page/runner/server red run registered 38
   tests, with 31 pass and 7 fail. The four discovery regressions
   and two startup regressions failed before their fixes; the
   challenge matrix failed before the shared writer change.
2. **AUD-171.** The legacy page contract is Solana-only. Bind the
   composer to a caller-supplied trade subject even for empty candles;
   validate the exact mint and chain before composing. The runner
   checks stored trade rows before projecting away their mint, and
   derives the subject from the same mint-scoped Solana view. A
   contradictory chain declaration on an imported row is rejected.
   Server registrations with an explicit chain must match Solana;
   older registrations are defined by the existing Solana-only contract.
   Venue snapshots must independently supply matching mint and chain,
   not rely on a map key as identity evidence. Both page routes run
   the same checks before assembly and return a typed 409
   `identity-mismatch` instead of merging mismatched observations.
   An absent registration remains a 404. The successful legacy JSON
   identity shape is unchanged. Added the typed error to the API,
   OpenAPI and redacted telemetry vocabulary.
3. **AUD-176.** Implemented the shared list-scoped cursor on
   `GET /launches`, preserving the existing launches/total/missing
   envelope and adding an optional continuation only if more items
   remain. Order is observed first-trade time descending then mint
   ascending; the shared limit is clamped to 1..200, default 50.
   Invalid and wrong-route cursors are typed 400; a stale position
   restarts at the first page. No snapshot pinning; backfill can
   change ordering. Trades do not establish launch lifecycle status:
   removed the status-filter promise and explicitly reject any
   `status` parameter with 400 `bad_request`. Route metadata, read
   docs, wire schemas, OpenAPI and generated standalone client agree.
4. **AUD-179.** Preserve the supplied authenticity verdict and
   every caution as escaped label/value text in the existing HTML
   facts table. Missing or unobserved cautions are named rather than
   treated as an all-clear. No new screen, styling, script or
   fetching; preserve the existing CSP, no-script and JSON contracts.
5. **AUD-185.** Adopted the prompt's documented unsupported/fail-closed
   alternative. Standalone serve has no registration input providing
   the required page observations, and a venue snapshot cannot
   substitute for them. Reject `--venues` and `--venues-max-age`
   before store creation, credential issuance or listening, with
   exit 2 and an explicit reason. Removed the unusable startup
   snapshot parser/wiring, documented the programmatic registration
   path and regenerated the flag reference. The programmatic caller
   must validate snapshot freshness. The subprocess regressions
   prohibit credential generation and verify refusal before startup.
   Neither AUD-126 protected region was changed.
6. **AUD-186.** The shared HTTP JSON response writer attaches
   `WWW-Authenticate: Bearer` to every 401; legacy and specialized
   adapters share it. No authorization decision or quota changes.
   Tested every key-gated registered route with missing and malformed
   noncredential authorization, both with no key store and an empty
   key store. Preserve the error envelope, request ID and rate headers;
   ordinary success, 404 and quota exhaustion do not carry a challenge.
   The OpenAPI document describes the header on each 401, and the
   integration contract checks it against actual responses.
7. **Status truth.** Appended the five fixed rows to
   [WAVE2-STATUS](../audit/WAVE2-STATUS.md), regenerated
   [findings.json](../audit/findings.json), [OPEN.md](../audit/OPEN.md),
   and gate-checked count and project documentation. The new inventory
   has 108 fixed, 39 open, 18 partial, 21 document-only and 1 frontier
   entry (187 total). All dispositions are local engineering and
   test results, not independent review.

### Changed expectations

- Existing composer/E2E input fixtures now supply the actual Solana
  trade subject; successful shape and value assertions are retained.
- The existing venue snapshot fixture now supplies its mint and chain.
  The HTML contract test adds the supplied warning assertion rather
  than acknowledging the earlier omission; existing CSP and missing
  list assertions remain.
- The OpenAPI integration test strengthens existing policy and
  error-response assertions to require the documented Bearer challenge.
- Regenerated the existing CLI HTML golden document using its test's
  update mode: its only changed line is the required explicit
  `authenticity: cautions unavailable` fact. The normal byte-for-byte
  golden assertion is unchanged and passes.
- No existing test skipped, deleted or weakened.

## Audit disposition

| ID | Status | Reason | Commit |
| --- | --- | --- | --- |
| AUD-171 | Fixed | Exact Solana page subject validated at store, composition and both HTTP page paths; registration/snapshot mismatch typed 409 | `Prompt: wave3-43` |
| AUD-176 | Fixed | Shared bounded cursor traversal; unsupported status filter rejected and contract corrected | `Prompt: wave3-43` |
| AUD-179 | Fixed | Escaped supplied cautions/verification and explicit unavailable evidence | `Prompt: wave3-43` |
| AUD-185 | Fixed | Unsupported standalone venue configuration refused before startup; programmatic matched snapshot support retained | `Prompt: wave3-43` |
| AUD-186 | Fixed | Universal Bearer challenge on 401 with denial and quota semantics preserved | `Prompt: wave3-43` |

## Files changed

- `packages/tokenpage/src/{page,html}.ts`,
  `packages/tokenpage/test/{page,contract,html}.test.ts`.
- `packages/runner/src/{runner,store}.ts`,
  `packages/runner/test/runner.test.ts`.
- `packages/server/src/server.ts`,
  `packages/server/test/{page-html-contract,page-subject.synthetic,launches-contract.synthetic,serve-venues.synthetic,auth-challenge.synthetic}.test.ts`.
- `packages/api/src/{http,routes,wire,wire-legacy}.ts`,
  `packages/telemetry/src/logger.ts`, generated
  `packages/api-client/src/generated.ts`,
  `packages/integration/test/openapi-contract.synthetic.test.ts`.
- `scripts/{serve,openapi,e2e}.mjs`; reference docs
  `docs/{http-api,read-routes,routes,server,token-page,serve,serve-flags,api-changelog}.md`,
  `docs/serve-flags.json`, `docs/openapi.json`.
- `docs/page-golden.html` (regenerated for the one unavailable-cautions line).
- `scripts/check-all.mjs` (bounded output-capture capacity and
  process-error diagnostics only; same commands, order and exit checks).
- Audit status tables and generated inventory; regenerated count/package,
  claims, project/architecture/map documentation and handoff index; this handoff.

No dependency/lockfile changes, protected region, protected path,
frontier logic, UI or money-moving changes.

## Verification

Baseline from [prompt 42](wave3-42-health-store-freshness.md).
The 19 new runtime registrations are eleven page/runner/server
identity and caution cases, four discovery cases, two launcher
cases and two authentication-challenge cases. The existing OpenAPI
integration assertions were strengthened without adding registrations.
Source test declarations increased from 2,587 to 2,606; the 12
existing additional runtime-loop registrations are unchanged.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,599 / 2,513 / 86 / 0 | 2,618 / 2,532 / 86 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate | 45/45 | 45/45 |

Exact runner verification command (without runner-owned fetch):

~~~sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
~~~

The first full run reached all 2,618 runtime registrations with one
failure: the intentionally expanded shared renderer's CLI golden output
needed regeneration. The system suite passed separately; the golden
output was regenerated and its exact normal assertion passed.
The second full run passed the workspace, system and E2E suites.
The aggregate's unit-test child was terminated by the default 1 MiB
`spawnSync` output buffer (full TAP output was 1,052,610 bytes);
the captured output ended before the test summary. Raised the
bounded capture to 8 MiB and made process errors visible without
changing the gate manifest, test runner or required exit status.
The affected aggregate suffix then passed all 18 remaining gates,
including the same unit-test command, serve/CLI and OpenAPI checks.
**Final full verification: exit 0.** On Node v22.23.5 / npm 10.9.9,
locked install, build, typecheck, all 2,618 workspace registrations
(2,532 pass, 86 TODO, zero fail/skip/cancel), all 44 system tests,
19/19 offline E2E steps and all 45 aggregate gates passed.
The protected-regions check validated all 89 regions and 12 whole-path
protections, and the frontier registry remains unchanged.
`git diff --check` passed. The runner independently verifies and
records the commit.

## STOP notes and open frontier work

No STOP condition encountered in implementation. No new frontier stub
or TODO test required; work stays within read-side validation,
contract and configuration boundaries. Existing [frontier TODO
registry](../frontier-todos.md) and [F13 independent
review](../frontier/README.md#f13-independent-security-review) remain
open. F17 KEEP (AUD-016, `571d010`), the protected market/keeper code,
post40 protection manifest and protected-changes record are untouched.
