# Wave 3 — 75: Product analytics events

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting HEAD
`d88c551` (prompt 74), clean at entry. Coordinated same-session edits had
disjoint ownership. No Git writes; the runner owns the single commit
(`Prompt: wave3-75`) and push.

## Steps completed

1. **Event schemas.** Extended `@bark/telemetry` with distinct closed,
   versioned synthetic input/record envelopes: categorical page/screen
   IDs and launch/trade-intent/claim-view/support observations (18
   variants). Reject unknown fields, arbitrary text, metadata, amounts,
   subject/session IDs, caller timestamps and hostile nonplain input.
   Only explicitly designated canonical 32-byte base58 wallet addresses
   may enter the transient input. Persist a domain-separated HMAC-SHA256
   under the current private `BARK_PRODUCT_ANALYTICS_WALLET_SALT` instead
   of any raw wallet. Read the environment on every ingestion so salt
   changes take effect without recreating the pipeline. Missing/invalid
   salt fails closed on a wallet-bearing event; no-salt wallet-free
   events are valid. Stored time is a trusted UTC whole-hour bucket.
   Pseudonyms are linkable within an epoch; not a claim of anonymity.
2. **Consent and ingestion.** Trusted offline host binds an opaque
   synthetic user reference separately from input. Per-user reference
   consent is default-off; explicit grants are isolated; revoke deletes
   the grant; restart defaults off. Missing, invalid or unavailable
   consent does not authorize collection. Check before validating input
   and immediately before the synchronous append. Never persist the
   subject in event records. Non-synthetic host/input and production
   ingestion are refused; no public collection route or real-data switch.
   Bounded statuses, no raw fallback/logged input or error detail.
3. **Metric definitions.** Fixed candidate observation count inventory
   with name, denominator (all accepted event records in the selected
   source/window), explicit canonical half-open UTC hour interval,
   source selector and `TODO(Q11)` target on every definition.
   Count accepted observations only, not distinct people, conversions,
   successful effects, financial amounts, ratios or revenue/volume goals.
   Unavailable, incomplete or malformed sources/windows return null;
   only explicitly complete empty observations give zero. No chosen
   business scorecard, default window or target.
4. **Local sinks.** Synchronous internal post-consent port and separately
   validating immutable in-memory snapshot and private JSONL file sinks.
   File sink requires a trusted private parent and single writer;
   rejects unsafe files, uses mode 0600, contains I/O error detail and
   latches unavailable after failed I/O. Local append acknowledgement
   does not imply fsync, durability, recovery, exactly-once or consent
   proof for arbitrary direct sink calls. No dependency or SDK added.
5. **Tests and docs.** Eight schema, ten ingestion (including one frontier
   TODO), five sink and six metric tests, with a 150-run seeded fast-check
   property over generated synthetic emails, names and canonical
   addresses in event fields/keys and subject position. Exercise hashing,
   salt changes/removal, default-off, subject isolation, revocation,
   unknown consent/coverage, invalid time, sink failure, permissions,
   closed vocabulary and no raw inputs or amounts in persisted records.
   End-to-end synthetic path compares both sinks and count report.
   No existing test changed, deleted, skipped or weakened; tests local,
   no network or real keys. Documented
   [contract](../product-analytics.md), env, separate operational metrics,
   and added a review-required product-analytics store group (40 groups
   total) with no retention default to the [privacy data map](../privacy-data-map.md)
   and runtime inventory, so missing product analytics adapters are not
   silently treated as covered.

## Audit disposition

No original audit ID assigned or newly closed. All dispositions in
[findings](../audit/findings.json), [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md) and F16/F17 remain as at
`d88c551`. Existing operational logger, latency/spans, money-path
and trading/claim/launch code not changed. F17/AUD-016 (`571d010`
KEEP) remains untouched. No new audit closure claimed. No protected
paths/regions, UI, money logic, transactions, secrets or runtime
dependencies changed.

## Files changed

- `packages/telemetry/src/{index,product-events,product-analytics,product-metrics,product-sinks}.ts`.
- `packages/telemetry/test/{product-events,product-analytics,product-metrics,product-sinks}.synthetic.test.ts`.
- `packages/compliance/src/privacy-inventory.ts`, `docs/privacy-data-map.md`.
- `.env.example`, `docs/{env,product-analytics,observability}.md`.
- Regenerated `README.md`, `docs/{architecture,claims,package-index,frontier-todos,state-of-the-project}.md`,
  `docs/research/bark-map.md`, this handoff and `docs/handoff/INDEX.md`.

## STOP notes and open boundaries

No STOP condition: no metric requires a target, revenue or volume goal;
Q11 remains unanswered by design. No real-data integration requested or
enabled. The [F14 boundary](../frontier/compliance.md) still requires
Q05 approval of purpose, consent/identity binding, pseudonym/salt lifecycle,
retention/erasure, audience and access. Real analytics ingestion remains
fail-closed; see [marker](../../packages/telemetry/src/product-analytics.ts)
and [TODO test](../../packages/telemetry/test/product-analytics.synthetic.test.ts)
in the [frontier TODO registry](../frontier-todos.md).
The separate privacy store group stays review-required; revocation is not
erasure, and real export/deletion, linkage, retention and suppression
remain unqualified. Q08 durability and F13 independent security review
remain separate. Code written, tests passing, independent review and
production readiness are distinct; this work is synthetic reference
engineering only.

## Verification

Baseline from [prompt 74](wave3-74-privacy-export-delete.md).
Focused telemetry suite: 56 registered / 55 pass / 1 TODO / 0 fail.
29 new registrations (28 pass, 1 TODO), all existing tests retained.
The initial focused build found a TypeScript assertion in a new negative
sink-contract test; corrected cast via unknown without changing the
assertion. Generated source declarations and frontier registry refreshed
using their generators.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,621 / 3,489 / 132 / 0 | 3,650 / 3,517 / 133 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 52/52 | 52/52 |

Exact runner verify command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build, typecheck, workspace and system suites, all 19 offline
E2E steps and all 52 aggregate gates passed. Secret scan, protected
regions, frontier boundary, audit regressions, privacy inventory,
OpenAPI and generated documentation checks passed. Source declaration
count: 3,611 (distinct from dynamic runtime registrations); frontier
registry: 281 markers; privacy inventory: 40 store groups, 429 reviewed
storage evidence files. No existing test expectations changed.
`git diff --check` passed. The runner independently re-verifies and
owns the commit/push.
