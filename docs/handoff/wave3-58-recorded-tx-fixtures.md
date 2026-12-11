# Wave 3 — 58: Recorded transaction fixtures

Date: 2026-12-04 (Stockholm). Branch `build/wave3-2026-12`;
starting commit `8ddd5c6` (prompt 57). Worktree clean on entry.
Runner commit reference: `Prompt: wave3-58` (runner owns commit and push).

## Steps completed

1. **Opt-in capture:** [capture-tx.mjs](../../scripts/capture-tx.mjs) accepts
   one cluster, public transaction signature and output file. Requires
   exactly `BARK_CAPTURE_ENABLED=1` and a public HTTPS `BARK_RPC_URL`.
   Rejects declared/standard-host cluster mismatch, credential-bearing
   user information, query strings, fragments and redirects; no auth
   headers or credentials. Exactly two read-only JSON-RPC getTransaction
   calls on success, jsonParsed and base64, requesting finalized commitment.
   Checks matching transaction signatures (including the raw wire prefix),
   slot, time, version, shared metadata and inner instruction witnesses.
   Uses existing public address codec and secret-shape detector only.
   No signing, building, sending, provider key or account-state RPCs.
2. **Fixture format:** added a closed
   [version 2 schema](../fixtures/recorded-tx.v2.schema.json) extending the
   version 1 scaffold's exact amount/identity rows. Captures explicit
   recorded/non-synthetic markers, declared cluster, signature, slot, block
   time, ordered program identities, balance snapshots, ordered instruction
   projections, log observations, capture time, hostname and provenance.
   Minimizes evidence: retains decoded-wire digest instead of signed wire,
   opaque instruction-data digests instead of bodies, parsed type instead
   of arbitrary parsed info, and explicit digest omission markers for
   opaque program data/return logs. A canonical fixture digest covers all
   other fields. Unknown values remain null; malformed/incomplete identified
   balance rows are refused. The two allowed RPC calls do not retrieve
   historical account bytes or provider-native integer predictions, so
   `rawAccountDataHashes` and `providerIntegers` are explicitly null.
   No invented hashes or substitutes. The existing version 1 schema,
   synthetic example, validator and all tests remain unchanged. Fixture
   publication validates before writing, stages a complete file and uses
   exclusive no-clobber publication.
3. **Offline gate:** [check-recorded-fixtures.mjs](../../scripts/check-recorded-fixtures.mjs)
   validates the version 2 schema and field consistency, canonical digest,
   declared cluster and filename, secret shapes with narrow typed public
   identity/digest handling, and regular files in the corpus. Rejects
   duplicate raw JSON keys, symlinks, extraneous entries and mismatched
   provenance. No network or fixture execution in validation. Registers
   validator and script selftests in the aggregate gate manifest and
   regenerates the verification index.
4. **Offline tests:** [capture-tx.synthetic.test.mjs](../../scripts/capture-tx.synthetic.test.mjs)
   exercises stubbed fetch, each supported cluster's read-only boundary,
   URL/flag gating, exact and missing observations, inconsistent RPC views
   (including inner instructions and raw public signature prefix), lookup
   account indexing, redaction, digest and shape rejection, file publishing
   and no-clobber/race handling, duplicate JSON keys, corpus filename,
   symlink and directory constraints. Tests build invented responses and
   retain generated fixture files only in disposable test directories. No
   public signatures were supplied by the runner: no real captures, no
   network capture attempts, no committed fixtures marked recorded.
5. **Documentation:** [capture guide](../recorded-fixtures.md) documents
   opt-in, usage, versioned format, minimization/hashing, corpus policy,
   licensing (public chain data, not program source) and limitations;
   [v1 guide](../fixtures/recorded-tx.md) links the new version. Added empty
  opt-in environment placeholder and environment documentation, regenerated frontier TODO registry
   (172 markers), verification index and handoff index.

## Files changed

- `scripts/capture-tx.mjs`, `scripts/check-recorded-fixtures.mjs`,
  `scripts/capture-tx.synthetic.test.mjs`, `scripts/check-all.mjs`.
- `docs/fixtures/recorded-tx.v2.schema.json`, `docs/fixtures/recorded-tx.md`,
  `docs/recorded-fixtures.md`, `docs/env.md`, `.env.example`.
- `docs/verification.json`, generated `docs/verification.md`,
  `docs/frontier-todos.md`, `docs/handoff/INDEX.md`, and this handoff.

No existing tests changed, weakened, skipped or deleted. No new runtime
dependency, money-moving source or protected region/path changed. F17 remains
kept. Collaborators prepared drafts and ran synthetic checks outside the
worktree; drafts were integrated in numbered order. No Git writes attempted.

## Audit disposition and STOP notes

No audit ID was assigned or remediated; no existing finding is closed or
downgraded, and all audit dispositions remain unchanged (starting reference
`8ddd5c6`). **No STOP condition** encountered. Public read transport is in
scope; authenticated-provider-key or signing capability is not necessary.
Missing data is explicitly unavailable, not a fabricated observation. No
qualified capture or execution was attempted.

Open limitations and frontier TODOs:
- [F2](../frontier/curve-engine-and-final-fill.md#5a-test-specification):
  [capture boundary](../../scripts/capture-tx.mjs) and
  [new qualified historical corpus TODO](../../scripts/capture-tx.synthetic.test.mjs);
  the existing [exact parity TODO](../../packages/curve/test/recorded-tx.test.ts)
  remains open. Raw historical account data hashes, independent exact provider
  integers and Q01 qualification require separately permitted matched evidence.
- [F6](../frontier/meteora-raydium-transactions.md#5a-test-specification):
  [executed provenance/native parity TODO](../../scripts/capture-tx.synthetic.test.mjs).
  A declared cluster and requested finalized commitment do not establish
  network genesis, deployment, executed native parity or settlement. The
  raw transaction and omitted-content digests cannot be independently
  recomputed offline without the source observations. Fixture self-hash is
  consistency, not authenticity. Public mainnet observation is not a
  replacement for approved localnet/devnet qualification.
- [Registered TODOs](../frontier-todos.md), F13 independent review and F17
  review remain open. Code written and tests passing do not establish
  independent review or production readiness.

## Verification

Baseline from [prompt 57](wave3-57-frontier-contract-kits.md) at starting
HEAD. Workspace runtime tests and system suites unchanged by this prompt;
the new separate script selftests are measured independently.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,029 / 2,956 / 73 / 0 | 3,029 / 2,956 / 73 / 0 |
| System (included in workspace) | 55 / 55 / 0 / 0 | 55 / 55 / 0 / 0 |
| Recorded fixture script selftests | 0 / 0 / 0 / 0 | 23 / 21 / 2 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 49/49 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build, typecheck, workspace tests, system tests, all 19 offline
E2E steps and all 49 aggregate gates passed (including the two new
recorded fixture gates, protected regions, frontier boundary, secret and
licence checks, audit regressions and OpenAPI checks). No skipped or
cancelled tests. The runner independently re-verifies.

Both the empty recorded corpus validator and unchanged version 1
synthetic validator passed. The first full execution exposed an
undocumented new environment placeholder in the CLI hygiene test; added
the corresponding entry in the environment reference, checked the hygiene
suite, and reran the full command successfully without changing the test.
`git diff --check` passed.
