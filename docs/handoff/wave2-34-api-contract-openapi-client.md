# Wave 2 — 34: API contract, OpenAPI and typed client

Branch: `build/wave2-2026-12`, starting commit `09560e1` (prompt 33).
The worktree was clean at entry. This is a contract/documentation and
read/draft client change only; code and tests are not independent review
or production permission.

## Steps

1. **OpenAPI 3.1 generation.** `scripts/openapi.mjs --write|--check`
   combines the compiled `@bark/api` route table and typed, dependency-free
   wire-schema declarations with `docs/surfaces.json`. It rejects missing,
   extra or inconsistent surface definitions, dangling schema references
   and duplicate operation IDs. `docs/openapi.json` describes all 96
   routes (57 GET, 39 POST), path/query parameters, actual response media
   types, host-verified scopes (named HTTP bearer schemes and explicit
   scope metadata), request bodies, idempotency headers, rate budgets,
   public error shapes and configuration/frontier distinctions. Version
   comes from `packages/api/package.json`. Exact base-unit amounts remain
   decimal strings; denomination identity and decimals are explicit where
   the existing wire carries them, including unissued project-token
   identities. No mint or decimals are fabricated for legacy scalar
   amounts, raw persisted trade payloads, or heterogeneous model evidence
   values. Unknown/unavailable observations retain null values rather
   than numerical or safety assumptions.
2. **System contract tests.** In
   `packages/integration/test/openapi-contract.synthetic.test.ts`, route
   registration is checked in both directions, with unique operation IDs,
   method/path matching, scope, idempotency and version assertions. Every
   GET returns 200 from the actual server listener on synthetic seed data;
   the test validates the response status, media type and JSON Schema
   (or document text) against the generated document. All registered POSTs
   are verified to be gated by the server; the launchpad financial stubs,
   absent services and legacy unimplemented order route are checked with
   their respective 501 shapes. The JSON Schema validator supports the
   vocabulary emitted by the generator and rejects unsupported keywords.
   Tests use in-process Request/Response adaptation, no listener or
   sockets. Seed fixtures cover legacy, existing launchpad, market,
   intelligence, social and messaging records.
3. **Standalone generated client.** New `@bark/api-client` has zero
   runtime dependencies (including no runtime dependency on `@bark/api`).
   `scripts/openapi.mjs` also generates its typed inputs, outputs, and
   operation metadata from the document. `BarkApiClient.request` uses
   an injected fetch transport, defaults to global fetch, and forwards
   only registered GETs and draft creation. No credentials or signing
   material appear in its method parameters; the host transport handles
   HTTP authentication. Closed runtime input schemas reject unknown
   fields, including nested key/seed/signed-transaction fields, before
   transport. Output validation preserves evidence, exact money and
   media types, and errors expose status, stable code and request ID
   without reflecting arbitrary transport diagnostics. No auto-retry.
   All three financial POSTs return a typed local `FrontierPending`
   value without invoking fetch. Listing and social mutations are excluded.
4. **Compatibility/versioning.** `scripts/openapi-compat.mjs` compares
   the committed contract with the generated one, including removed
   operations, auth/parameter changes, body and response schema changes
   through references and incompatible status/media changes. Additive
   routes and optional parameters are permitted; uncertain schema changes
   are conservative. `--check` requires a specific previous/next digest
   entry in `docs/api-changelog.md` for detected breaking changes, not
   just a previously populated changelog. The first generated document
   is initial adoption. CI compares the PR/push base with the generated
   contract as well as the current commit; local check reads committed
   history only. Synthetic tests pin breaking and additive changes and
   specific acknowledgment.
5. **Gates.** `scripts/check-all.mjs` includes the OpenAPI/client
   check; CI invokes the same aggregate rather than duplicating gates.
   Checkout fetches history for compatibility checking. Updated
   `docs/verification.json` and regenerated verification index. Package
   manifest, TypeScript project references, workspace build/clean/test,
   lockfile, package index, project counts and frontier registry updated
   using repository generators.
6. **Client/system tests.** Successful seeded responses across all 57
   GETs are read through the client and validated against OpenAPI.
   Draft creation 201/replay returns the same evidence and >53-bit
   decimal units; repository history has one revision. Conflicting key
   use maps to 409; missing record and missing credentials map to
   404/401. Additional unit tests pin rejected input fields, absent
   effects, schema mismatch and transport failure. Three named frontier
   TODO tests remain, not pretending effects are implemented.

## Financial and scope boundaries / audit

The *existing* launchpad consent and claim routes are explicitly
`501 frontier-pending` after the server's normal grants and input guards.
The legacy `POST /orders` already answers `501 not_implemented`;
documenting it as a server frontier-pending error would misstate its
wire behavior. The client locally denies it alongside the launchpad
effect routes, with no forwarded POST. No server adapter behavior,
transaction, signing, fee, claim, settlement, curve, migration or
money-moving file was changed. F17's keep decision is unchanged;
`packages/runner/src/market.ts` was not touched. No UI was changed.
No new runtime dependencies, real keys, provider calls or network
calls in new tests. No audit IDs closed or reopened: this prompt does
not address an AUD finding and leaves all prior audit dispositions
intact. No existing test was deleted, skipped, weakened or had its
expectation changed.

## Changed files

- `packages/api/src/{index,wire,wire-schema,wire-legacy,wire-launchpad,wire-market,wire-social}.ts`,
  `packages/api/test/openapi-compat.synthetic.test.ts`.
- `scripts/openapi.mjs`, `scripts/openapi-compat.mjs`,
  `docs/openapi.json`, `docs/api-changelog.md`.
- `packages/api-client/{package.json,tsconfig.json,README.md}`,
  `packages/api-client/src/{generated,index,schema}.ts`,
  `packages/api-client/test/client.synthetic.test.ts`.
- `packages/integration/test/openapi-contract.synthetic.test.ts`,
  `packages/integration/test/fixtures/{legacy,market,social}-contract.synthetic.ts`,
  integration manifest and TypeScript project references.
- Root `package.json`, `package-lock.json`, `tsconfig.json`,
  `scripts/check-all.mjs`, `.github/workflows/ci.yml`.
- Generated/reference docs: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/claims.md` (regenerated by the claims gate),
  `docs/state-of-the-project.md`,
  `docs/research/bark-map.md`, `docs/frontier-todos.md`,
  `docs/verification.{json,md}`, and this handoff.

## Verification

Baseline counts from the exact successful verification in
[prompt 33](wave2-33-cli-read-tools.md). Node v22.23.5 / npm 10.9.9.
Static source count regenerated from 2,495 to 2,508 (12 pre-existing
dynamic runtime registrations); packages 49 to 50; API routes unchanged.
Targeted tests: 41 registered, 38 pass, 3 TODO, 0 fail, followed by
11 registered, 8 pass, 3 TODO, 0 fail after final refinements.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,507 / 2,427 / 80 / 0 | 2,520 / 2,437 / 83 / 0 |
| System (included in workspace) | 40 / 40 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 steps | 19/19 steps |
| Aggregate | 28/28 gates | 29/29 gates |

Zero skips or cancellations. The existing Configuration A expected TODO
failure remains a TODO, not a failed test.

Exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** The exact command completed successfully: install, build,
typecheck, workspace/system tests, all 19 offline E2E steps, and all
29 aggregate gates (including OpenAPI contract, counts, frontier registry
and verification index). The runner independently re-verifies.

`git diff --check` passed.

## Open frontier / STOP notes

- [F3 fee waterfall and consent](../frontier/fees-and-consent.md),
  [F5 authoritative claims ledger](../frontier/claims-ledger.md), and
  [F9 wallet/signing](../frontier/wallet-signing.md): the
  [client local deny](../../packages/api-client/src/index.ts) and
  [named TODO tests](../../packages/api-client/test/client.synthetic.test.ts)
  preserve the existing
  [server frontier deny](../../packages/server/src/routes/launchpad/frontier.ts).
- [F13 independent review](../frontier/README.md#f13-independent-security-review)
  remains open. This handoff claims only code and test verification.
- All other pending work remains in [frontier-todos.md](../frontier-todos.md).

No STOP condition encountered during implementation. One initial build
failed on a test-only TypeScript cast; corrected and the affected suites
passed. The temporary schema/fixture preparation by collaborators occurred
outside the worktree; only this prompt's own edits are present. No Git
writes attempted.
