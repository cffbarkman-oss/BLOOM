# Wave 3 — 59: SQL repository parity

Date: 2026-12-04 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `bf82224` (prompt 58), worktree clean at entry. Runner owns the
single commit/push: `Prompt: wave3-59`. No Git writes.

## Steps completed

1. **Inventory and schemas:** [persistence map](../persistence.md) maps the
   actual local ports and all 22 new independently numbered
   `packages/<pkg>/sql/NNNN_<name>.sql` reference migrations, preserving
   the existing eight historical migrations. Project/lifecycle/ledger,
   community/preferences/social/moderation/consent, support, market
   listing/search/private watchlists, messaging and simulated paper records
   retain append histories with scoped identities, primary keys, exact
   quantities and append order. Existing mutable projection checkpoints,
   legacy watchlists and alert checkpoint/window state remain mutable.
   Local alert delivery is physical append output, not retry dedupe.
   The evidence package owns read snapshots rather than a store: the
   reference receipt shape and serialization test do not decide durable
   retention or replay policy. Included the wave-1 launchpad reservation
   store as two immutable reservation/completion record families, not an
   effect port. Every append-only table declares revoke/deny-update,
   delete and truncate protections; no database chosen or executed.
2. **Contracts:** added `test-kit/repository.ts` per mapped package,
   exposed through the explicit development-only `./test-kit` subpath;
   included SQL in package files. Tests use the same parameterized checks
   across the memory and file implementations where they exist, including
   fresh-handle restart, append order, detached values, exact wide bigint,
   conflicts/no-op retries, mutable snapshot replacement, scoped
   histories and unknown/unavailable preservation. Projection uses a
   development-only in-memory fixture implementing its existing save/load
   port; memory-only paper, legacy watchlist, alert engine, reservation
   and read-only evidence are not represented as durable stores. Existing
   corruption, poison/recovery and domain tests remain unchanged.
3. **SQL check gate:** extended [migrations-check](../../scripts/migrations-check.mjs)
   to validate both migration inventories (required reference files,
   four-digit names), every table's PK, exact amount declarations
   (decimal text or integer NUMERIC; 78,0 in the new references), explicit
   append-only/mutable classifications and append-only revoke/trigger
   text. Scans literal repository SQL (including static templates and
   concatenations) for mutation of append-only tables; mutable snapshot
   writes are allowed in future repository code. Static lint is not a
   database engine, dynamic query analysis or a proof of grants.
   [Selftests](../../scripts/selftest.mjs) cover missing PK/policy/trigger/
   revokes, nonexact precision, non-denying trigger, mutation paths and
   accepted schemas/code. The existing positive synthetic migration
   fixture now declares a primary key because PK validation is newly
   mandatory; all prior expectations and rejection cases retained.
4. **Persistence design:** [docs/persistence.md](../persistence.md)
   documents storage semantics/mapping, contract usage, encoding/scope,
   validation limits and Q08 choices (ACID relational preferred by the
   frontier design, not decided). No driver, host, ORM, Docker, network
   test, or new runtime dependency. No financial-effect path or
   protected code/region changed; F17 remains kept.

## Files changed

- `packages/{project,lifecycle,projection,ledger,community,support,evidence,market,paper,messaging,alerts,server}/sql/`: 22 new reference migrations.
- Same packages: `test-kit/repository.ts`, development-only entrypoints
  (extend ledger/lifecycle existing kits), synthetic repository
  contract tests under `test/`, manifests and tsconfig inclusion where needed.
- `scripts/migrations-check.mjs`, `scripts/selftest.mjs`;
  `docs/verification.json` and generated `docs/verification.md`.
- `docs/persistence.md`, generated counts/index/architecture/registry
  (`README.md`, `docs/{architecture,package-index,state-of-the-project,frontier-todos}.md`,
  `docs/research/bark-map.md`), this handoff and generated
  `docs/handoff/INDEX.md`.

No existing runtime test was weakened, skipped or removed; no original
migration changed. Coordinated package-scoped drafts were integrated
in this one worktree; no unrelated uncommitted changes.

## Audit disposition and STOP notes

No audit ID was assigned or remediated. All original
[findings](../audit/findings.json), [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md) and F16/F17 dispositions remain
unchanged at `bf82224`; no finding is newly closed or downgraded.
No STOP condition identified: all **existing** store mutation semantics
are explicit. Unimplemented durable stores are not ambiguous existing
behavior and no runtime semantics were guessed or changed.

Open [frontier TODO registry](../frontier-todos.md) (172 existing markers),
[F5 record/authority separation](../frontier/claims-ledger.md),
[F4 recovery](../frontier/reconciliation.md) and [F9 durable authority](../frontier/wallet-signing.md)
remain open. Q08 unresolved; missing adapter cases have new explicit
TODO tests in [evidence](../../packages/evidence/test/repository-contract.synthetic.test.ts),
[paper](../../packages/paper/test/repository-contract.synthetic.test.ts),
[market](../../packages/market/test/repository-contract.synthetic.test.ts),
[alerts](../../packages/alerts/test/repository-contract.synthetic.test.ts),
and [server](../../packages/server/test/idempotency-repository.synthetic.test.ts).
Current records do not decide legal erasure (Q05/Q06), source qualification
(Q09), financial authority or actual delivery. F13 independent review and
production readiness remain separate unachieved states.

## Verification

Baseline from [prompt 58](wave3-58-recorded-tx-fixtures.md).
Added 49 workspace runtime registrations (44 ordinary tests and five
explicit TODOs). Static script gate selftests are separate from runtime counts.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,029 / 2,956 / 73 / 0 | 3,078 / 3,000 / 78 / 0 |
| System (included in workspace) | 55 / 55 / 0 / 0 | 55 / 55 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build, typecheck, all 3,078 registered workspace tests (3,000
pass, 78 TODO), all 55 system tests, all 19 offline E2E steps and all
49 aggregate gates passed, including the strengthened migration gate
(30 ordered reference SQL files), migration mutation selftests, protected
regions, frontier boundary, secret scan and OpenAPI compatibility.
Zero failed, skipped or cancelled runtime tests. `git diff --check`
passed. The runner independently re-verifies; no commit/push attempted.
