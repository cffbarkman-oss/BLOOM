# Wave 2 — prompt 26: venue read decoders and migration events

Branch `build/wave2-2026-12`, starting at `c91d8cd` with a clean worktree.
The runner owns the single commit and normal push; no Git writes performed.
This is local implementation and offline test evidence, not independent
security review, deployed ABI qualification, or production readiness.

## Steps completed

1. Inventoried the pre-existing graduation progress, LaunchLab/CPMM pool
   accounts, DBC VirtualPool and DAMM v2 Pool decoders in
   [docs/venue-decoders.md](../venue-decoders.md). The existing progress and
   native migration flags do not identify a successor.
2. Added pure read decoders for the DBC `migration_damm_v2` instruction,
   DAMM v2 `initialize_pool`, `initialize_customizable_pool` and
   `initialize_pool_with_dynamic_config`, LaunchLab `migrate_to_cpswap`,
   and CPMM `initialize`, `initialize_v2` and `initialize_with_permission`.
   Each decodes an already observed instruction's program ID, slot/signature,
   explicit curve ID (migration), pool ID, mints, native mint order and
   versioned layout label. Unknown programs, discriminators, malformed or
   truncated arguments/accounts, unknown argument tails and inconsistent
   role addresses return typed unsupported results. Valid remaining-account
   tails are not interpreted. The decoders never expose or compute economic
   parameters or construct instructions/transactions.
3. Added a synthetic `venue-instruction` payload to the projection and
   checkpoint pipeline. Added CPMM to the known venue/program registries
   (a different registry still requires a separate durable data directory).
   Each project/commitment tracks explicit migration observations and
   pool links with evidence. Matching uses the observed curve address and
   program, destination program and pool ID, exact mint pair (source quote
   checked when exposed), and same-slot/signature initialization or
   non-earlier pool account evidence. Native A/B or token0/1 order is not
   assumed to be economic base/quote order. Unmatched pools stay unlinked;
   competing decoded destinations remain unresolved. Migration-only
   observations cannot invent pool state. Decoded raw instructions alone
   do not set graduated stage, migration time, risk or lifecycle finality.
   The legacy, explicitly supplied synthetic migration envelope retains
   its previous behavior and is distinguishable as `synthetic-supplied`.
   Unsupported instruction observations are retained as unavailable in
   direct replay and reason-coded durable quarantine in pipeline replay.
4. The pinned DAMM Pool IDL documents byte 481, `pool_status`: 0 enabled,
   1 disabled. The decoded `poolStatus` read fact distinguishes observed
   known values from unsupported status bytes/layout versions. This is
   generic pool status only: action-level `swapState` remains unavailable
   because the circuit-breaker bitmask is not in the pinned IDL (F15).
5. Added offline synthetic fixtures and tests for all four requested
   decoders/variant layouts, including discriminator and program mismatches,
   truncated data/account lists, unknown argument tails, metadata, fixed roles,
   missing/contradictory identity, optional/enum tags and native mint order.
   Projection tests cover both identity-continuity routes, migration-only
   and pool-only evidence, mismatch and competing destination refusal,
   separate commitments, temporal matching, disabled/unsupported decoding,
   checkpoint quarantine/coverage and deterministic replay, and DAMM
   pool status without action/safety inference.
6. Extended `scripts/meteora-offsets.mjs` to derive positional instruction
   roles and Borsh argument lengths/option branches, as well as the existing
   account offsets. Tests pin these definitions against the read decoders.

## Licence provenance

- Meteora: the same MIT SDKs as prompt 00 — DBC SDK 2.0.1 (IDL 0.2.2)
  and CP-AMM SDK 1.5.1 (IDL 0.2.5). Recovered the precise tarballs from
  the local npm cache, checked both MIT manifests, byte-identical licence
  notices and full source-map IDL SHA-256 against the pinned record.
  The new JSON excerpts and original unchanged MIT notice are documented in
  [packages/bags/idl/README.md](../../packages/bags/idl/README.md).
  No Meteora program repository or SDK implementation was used.
- Raydium: checked the official `raydium-io/raydium-docs-v1` repository's
  MIT licence at commit `2d040c47b2a5c8117c030102798c9ed9660b7f22`
  before using its generated versioned IDLs (LaunchLab 2026-09-09,
  CPMM 2026-10-30). Full IDL hashes match the archive release records;
  its provenance notes identify the original source revisions.
  The CPMM source repository at the recorded revision is Apache-2.0.
  The separate unlicensed `raydium-idl` repository was not used; no
  `raydium-sdk-V2` (GPL-3.0) content or SDK code was accessed, imported
  or vendored. See [packages/venues/idl/README.md](../../packages/venues/idl/README.md)
  for exact source URLs/commits, hashes and the unchanged MIT notice.
- Only declarative identity layout excerpts are vendored. No new runtime
  dependency, live calls in tests, signing, real keys, secrets, write path,
  financial computations, or transaction construction.

## Audit dispositions and frontier work

Read `docs/audit/FIX-STATUS.md`, `findings.json` and the relevant Git
history. No audit ID is newly closed by this feature. Existing audit findings
outside the read-only scope remain as previously dispositioned.

| ID | Disposition | Reason |
| --- | --- | --- |
| AUD-069 | Previously addressed in wave2-17 (`8536837`) | New decoders require explicit program, discriminator and pinned positional roles. No re-fix of unrelated callers. |
| AUD-017 / AUD-020 | Previously fixed (`fa5cf66` / `375d099`) | Existing qualified occurrence IDs and stream dedupe are reused; new fixture replay tests pin migration/init occurrences in the same signature and deterministic replay. |
| AUD-150 | Previously fixed (`772e090`) | Unknown raw variants use the pipeline's reason-coded quarantine and do not prevent other observations. No scheduler changes. |

- [F15 DAMM action-level circuit-breaker layout](../frontier/README.md#f15-small-boundary-items):
  left open. The existing fail-closed [decoder TODO](../../packages/bags/src/index.ts#L134),
  [TODO test](../../packages/bags/test/idl-offsets.test.ts#L65), and
  [projection unavailable result](../../packages/projection/src/accounts.ts#L151)
  remain. The generic `pool_status` must not stand in for disabled actions,
  LP restriction, risk, or exit eligibility.
- [F4 reconciliation and lifecycle guards](../frontier/reconciliation.md):
  [pipeline lifecycle finality](../../packages/projection/src/pipeline.ts#L297)
  remains null, with the existing [TODO test](../../packages/projection/test/pipeline.synthetic.test.ts#L253).
- [F6 transaction adapters](../frontier/meteora-raydium-transactions.md)
  and [F8 graduation execution](../frontier/migration.md) remain unimplemented
  in this prompt. Identity evidence is not an instruction to act, protection
  evidence, or verified settlement. Q01 route choice, Q08 datastore and
  Q09 real-data admission/coverage and deployment parity remain open.
  The existing opt-in RPC source is not promoted to admitted project events.
  See the [generated frontier TODO registry](../frontier-todos.md).

## Files changed

- `packages/bags/src/index.ts`; IDL excerpts
  `packages/bags/idl/{cp-amm-initialization,dbc-migration-damm-v2}.json`
  and `idl/README.md`.
- `packages/bags/test/migration-initialization.synthetic.test.ts`,
  `test/fixtures/migration-initialization.synthetic.json`,
  `test/account-prefix.synthetic.test.ts`; `scripts/meteora-offsets.mjs`.
- `packages/venues/src/raydium-migration-events.ts` and `src/index.ts`;
  `packages/venues/idl/{raydium-launchlab-migration,raydium-cpmm-initialize}.json`,
  `idl/LICENSE.raydium-docs-v1`, `idl/README.md`;
  `test/raydium-migration-events.synthetic.test.ts`,
  `test/fixtures/raydium-migration-events.synthetic.json`.
- `packages/projection/src/{accounts,pipeline,projection,source}.ts`,
  `test/migration-events.synthetic.test.ts`; `config/programs.json`.
- `packages/server/test/fixtures/launchpad.synthetic.ts`: supplies empty
  arrays for the newly required discovery observation fields; no test
  assertion changed.
- `docs/venue-decoders.md`, `docs/projection.md`, this handoff;
  regenerated `README.md`, `docs/architecture.md`, `docs/claims.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`, and `docs/frontier-todos.md`.

No existing test was deleted, skipped or weakened. The existing exact
DAMM account comparisons now additionally assert the new `poolStatus`
field because the pinned IDL documents it; all previous field assertions
and the circuit-breaker TODO are retained.

## Verification and counts

Baseline: [prompt 25's verified handoff](wave2-25-indexer-projection-pipeline.md).
The affected bags + venues + projection run passed (306 registered,
303 pass, 3 existing TODO, 0 fail, 0 skipped/cancelled).

| Suite | Before | After |
| --- | --- | --- |
| Workspace (runtime registered) | 2,263 registered / 2,188 pass / 75 TODO / 0 fail | 2,301 registered / 2,226 pass / 75 TODO / 0 fail |
| System (included in workspace) | 38 registered / 38 pass / 0 TODO / 0 fail | 38 registered / 38 pass / 0 TODO / 0 fail |
| E2E offline | 19/19 | 19/19 |
| Aggregate offline gates | 27/27 | 27/27 |

Added 38 passing test registrations (8 bags, 14 venues, 16 projection;
no new TODOs). No skipped or cancelled tests. The repository's count
generator counts top-level source test declarations, not loop-registered
cases; it reports 2,289 from 2,263 (+26 top-level declarations).
The twelve additional Raydium cases registered inside the fixture matrix
explain the runtime count difference. Regenerated all counts, package index,
and frontier registry (162 markers) with their existing generators; the
aggregate selftest also regenerated the claims count table.

Two intermediate full builds found the new discovery fixture fields and
a Raydium test union-narrowing issue, respectively; both were resolved.
An affected projection test found a quarantine schema/type drift, fixed by
deriving the failure-reason union from the persisted allowlist. The following
affected build and tests were green.

Final command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Final exact runner verification command exited **0**.

## STOP notes

None. All edits were coordinated within this prompt. The changed-path
set was checked against the audit money-moving inventory and explicit
runner exclusions; no protected paths were edited, including F17 KEEP
`packages/runner/src/market.ts`. `git diff --check` passed.
