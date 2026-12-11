# Wave 3 — 53: Verify ingest read paths

Date: 2026-12-04

Starting HEAD `cb61edb` on `build/wave3-2026-12`, clean at entry. The
runner owns the single commit/push (`Prompt: wave3-53`); no Git writes.
Read the handoff index, wave2-24 through wave2-29 handoffs, current
audit status and applicable frontier boundaries. All parallel work was
coordinated within this prompt. The complete numbered claim/evidence/verdict
matrix is [VERIFY-24-29](VERIFY-24-29.md).

## Steps completed

1. RPC: a clean-environment subprocess with throwing fetch proves default
   inactivity and missing configuration refusal; strict confirmed opt-in
   and detached scope regressions check exact configured endpoint,
   commitment and addresses. Corrected sparse optional address validation
   (failing-first). Original read port/recorder contracts pass.
2. Pipeline: actual file-store restart after separate-process termination
   at five boundaries (before/after record and checkpoint saves, before
   result read); nonempty prefix, disjoint windows, mixed valid/quarantined
   observations, per-source/chain/program progress, no duplicate/lost
   identities and visible unknown intervals. Corrected registry capture
   (failing-first). This is not a machine/power-loss or multiwriter test.
3. Decoders: independently recovered the exact two pinned MIT SDK tarballs
   offline, verified archive/full IDL hashes and licences/notices, and
   compared recursive JSON layouts against all four retained Meteora
   excerpts. Documented derived byte table; existing account, option,
   discriminator, role and projection tests passed. Raydium decoder tests
   agree with the retained MIT-source excerpts, including one new fixed-role
   check. Original complete Raydium release artifacts at pinned hashes
   cannot be recovered offline: unverified-offline / unqualified. No
   noncommercial or unlicensed layout material, no deployed ABI claim.
4. Intelligence/eval: digest of independently reconstructed synthetic token
   bundles is identical with fixed clock and permuted input. Two independent
   report generations in isolated roots from the pinned protocol/corpus
   produce identical split and Markdown/JSON hashes, matching the committed
   artifacts. New train/test counterfactual holds allocation fixed and
   changes only test observations; training decisions stay identical on
   both splits. Three failing-first ModelCard validation discrepancies
   corrected. No detector weights, operating rules, pinned data or reports
   changed; not a prospective evaluation or production accuracy claim.
5. Marketplace: reopened private account/mode/event capabilities retain
   independent exact exports during interleaved reads/writes. Real market
   handler tested with local streams and inert fixture identifiers: both
   admin routes deny other scopes before accessing listing/idempotency
   ports, explicit admin reaches the synthetic port; no account selector
   or private watchlist route. Existing listing/search/feed/preview and
   alert reference tests pass.
6. Claim matrix records all 44 original numbered claims. No prior test
   deleted, skipped, weakened or changed in expectation. The handoff index
   generator now recognizes the exact required supplemental filename only
   when linked from its owning numbered handoff, not as an extra prompt;
   regression confirms all other unrecognized filenames still fail.

## Repairs and failing-first evidence

| Claim | Changed symbol and failing-first evidence | Correction |
| --- | --- | --- |
| 24.1 | RPC `identifiers`; sparse account configuration passed validation (13 pass, 1 fail before correction). | Require each array position to be an own, valid identifier. |
| 25.6 | `processPipeline`; registry changed during injected source read and altered durable binding. | Capture a validated, detached registry before invoking store/source callbacks. |
| 28.6 | `metric`, `resultFor`, `parseModelCardHoldoutReport`; three regressions failed (5 pass, 1 TODO, 3 fail). | Reject zero-width intervals, null metrics inconsistent with training status, and confusion counts inconsistent with supplied scored test population; intentionally absent aggregate coverage remains unknown. |
| Delivery | `collectParts` rejected required companion document (9 pass, 1 fail in index selftests). | Recognize only this named linked supplement; preserve strict numbered-file validation (10/10 passing). |

The full claim details, named tests and exact report digests are in the
companion. Fix reference for these changes is `Prompt: wave3-53`; a
commit cannot record its own hash.

## Audit dispositions

No original audit ID newly closed or original audit status changed. These
historically related findings retain their current dispositions (not
necessarily their older wave-2 handoff status). Read-only regression
evidence is local to these adapters, without claiming remediation of
unrelated production paths. See [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md), [OPEN](../audit/OPEN.md) and the
[audit catalog](../audit/2026-12-AUDIT.md).

| Audit ID | Current disposition | Reason / existing fix reference |
| --- | --- | --- |
| AUD-001 | Fixed | Transient poll preservation `b5578b9`, residual `d008e1b`; original path unchanged. |
| AUD-002 | Fixed | `6dcc2fe`; independent local pipeline boundary test and feed tests. |
| AUD-003 | Fixed | `f428ee2`; persist-first/reopen tests retained. |
| AUD-004 | Fixed | `ab87cfb`; corrupt/torn state refusal retained. |
| AUD-005 | Fixed | `da9f04b`, residual `d008e1b`; unavailable retry still tested. |
| AUD-013 | Fixed | `42c5678`, residual `bbcc18f`; threshold disabled versus unavailable and held-out leakage tests; selector unchanged. |
| AUD-016 | Frontier review | `571d010` KEEP and read residual `d008e1b`; F17 runner market adapter untouched. |
| AUD-017 | Fixed | `fa5cf66`, residual `d008e1b`; occurrence identity/replay tests. |
| AUD-020 | Fixed | `375d099`; duplicate occurrence checks retained. |
| AUD-063 | Fixed | `0f4b216`, residual `d008e1b`; durable replay and store tests. |
| AUD-069 | Partial | `Prompt: wave3-45`; full holder scope checks fixed, other curve/pool/venue-price callers open, no live source or economic-path change. |
| AUD-081 | Fixed | `8536837`; detached stores retained. |
| AUD-109 | Fixed | `de8cb41`; scoped reference metadata does not alter delivery. |
| AUD-113 | Partial — existing F16 | `Prompt: wave3-46`; strict read-port sanitized diagnostics pass, protected raw HTTP client and transaction-adjacent reporting not in this prompt. |
| AUD-121 | Fixed | `de8cb41`; strict typed RPC tests. |
| AUD-131 | Fixed | `a2424de`, residual `bbcc18f`; conservation before exclusions tested. |
| AUD-150 | Fixed | `772e090`, residual `d008e1b`; durable reason-coded quarantine and subsequent observations. |
| AUD-155 | Fixed | `de8cb41`; serialized RPC rounds tested. |
| AUD-156 | Fixed | `de8cb41`; detached observations/reopened stores. |
| AUD-164 | Fixed | `Prompt: wave3-46`; historical partial resolved; RPC deadline tests retained. |

## Files changed

- `packages/projection/src/{pipeline,sources/rpc}.ts`,
  `test/{rpc-source,pipeline-boundaries}.synthetic.test.ts`,
  `test/fixtures/pipeline-boundaries.synthetic.ts`.
- `packages/venues/test/raydium-migration-events.synthetic.test.ts`,
  `scripts/verify-meteora-idls.mjs`, `docs/venue-decoders.md`.
- `packages/eval/test/holdout-protocol.test.ts`,
  `packages/evidence/src/modelcard.ts`,
  `packages/evidence/test/modelcard.synthetic.test.ts`,
  `packages/server/test/{intel,market-policy}.synthetic.test.ts`,
  `packages/market/test/watchlist.synthetic.test.ts`.
- `scripts/handoff-index.mjs`, `scripts/handoff-index.test.mjs`,
  `docs/handoff/VERIFY-24-29.md`, this handoff, generated
  `docs/handoff/INDEX.md`, regenerated `docs/frontier-todos.md` (line
  reference only) and source counts/index documents:
  `README.md`, `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`.

## STOP notes and open boundaries

**Disposition: STOP — Raydium original source comparison unverified-offline; layouts unqualified.**
The precise original official Raydium full-IDL artifacts at the pinned
hashes were not recoverable offline; confirming their original source bytes
would require access outside the available offline artifacts. Used only the
previously retained MIT-source excerpts, not substitute program repos or
guessed layouts. The prompt's explicit unqualified fallback is recorded;
all other permitted work completed, no new F16 remediation deferred.
No live provider calls or deployed layout qualification attempted.

Existing [frontier TODO registry](../frontier-todos.md) retained:
[F4](../frontier/reconciliation.md) projection lifecycle finality remains
null; [F15](../frontier/README.md#f15-small-boundary-items) action-level
DAMM pause/exit interpretation and prospective evidence/calibration
remain unavailable, with their original TODO tests; [F14](../frontier/compliance.md)
private synthetic data only, no provider-backed attribution or eligibility
policy; [F6](../frontier/meteora-raydium-transactions.md) transaction
qualification and [F8](../frontier/migration.md) execution not enabled.
F12 private host/UI transport, Q07 admission, Q08 durable production
storage/account binding, Q09 provider admission/freshness remain open.
F16 previously open findings and F17 KEEP unchanged; no protected
region, transaction path, financial maths, keys, secrets, UI or runtime
dependency added or modified. No new frontier stub required for this
local read verification. State 2 of 4: code written and tests passing,
not independent security review or production readiness.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,956 / 2,887 / 69 / 0 | 2,972 / 2,903 / 69 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Baseline from verified prompt 52 handoff; 16 new runtime registrations
and one new script selftest. All original TODOs retained. The runner
verify command (runner-owned fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full command passed workspace, system and E2E tests, then the
frontier-registry gate detected a stale ModelCard marker line reference.
Regenerated the registry (163 markers, unchanged content/dispositions)
and index using their existing generators. The complete rerun exited **0**,
with observed totals as shown above (no skipped/cancelled tests). Node
v22.23.5 / npm 10.9.9. All 47 offline gates passed, including protected
regions (89 region hashes, 12 whole-path protections), frontier boundary
and registry, audit regression map, handoff index, secret scan, and
OpenAPI compatibility. The generated source-declaration count is 2,948
(distinct from runtime registration). The separate handoff-index
selftests passed 10/10. A scanner false positive on a new crash test title
was resolved by shortening the title, not changing
its assertions or any scanner. Both pinned MIT archive comparisons
and JSON derivation were also rerun independently. No existing test
expectations changed. `git diff --check` passed.

**Final full verification: exit 0.** The STOP disposition above refers
only to offline Raydium source provenance, not a failing test or gate.
