# Wave 3 — 65: Private wallet activity

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `7d16aa9` (prompt 64); clean tracked worktree at entry. Runner owns
the single commit and push, trailer `Prompt: wave3-65`. No Git writes.

## Steps completed

1. New `@bark/wallet-tracking` single-process synthetic store: user-partitioned
   `TrackedWallet` records, canonical base58 and decoded 32-byte address
   validation, label bounds, private-only visibility and opaque generations.
   Address syntax implies no ownership. Retry keys bind the user and request;
   retired generations cannot be restored by an old retry. Capacity fails
   closed without evicting replay identity. No global tracking lookup.
2. Activity uses accepted finalized synthetic projection observations on one
   configured localnet/devnet chain. Carry explicit launch attribution,
   supplied/indexer trade participants, the existing Pump trade decoder's
   recorded user, and an optional supplied migration actor. Missing actor
   evidence never becomes an attributed activity or an ownership claim.
   No new migration computation or financial interpretation. Neutral rows
   carry event provenance and block time; partial slot windows, unknown
   attribution and unknown gap intervals are explicit. Bound gap metadata
   with a truncation marker. Canonical occurrence IDs, conflicting finalized
   duplicate rejection, and per-address indexed page positions preserve
   replay behavior. Coverage is not comprehensive chain history.
3. Exact flag parser for `BARK_WALLET_TRACKING` defaults to off (Q14).
   The empty environment example is a placeholder, not opt-in. Reuse
   prompt 63's `NotificationEngine`, adding conditional `wallet-activity`
   rules with no default preference. Only opted-in in-app notices are
   possible, after explicit synthetic host binding and current generation/
   occurrence checks. No external intent is written. A previously seen or
   pre-subscription observation is not a new notice. Deletion revokes inbox
   reads and acknowledgement; replay and re-add cannot revive old notices.
4. Four private routes under `/v1/wallet-tracking`: list, track/edit, delete
   by generation, and activity. Exact read scope plus current host principal
   binding; write operations need a separate social-write grant and change
   only tracking metadata. Strict bounded input; track requires a retry key;
   deletion is bodyless and cannot affect a new generation. No user selector,
   public list, tracker count or reverse lookup. Private no-store responses
   and no-referrer on dispatched requests. Read operations are in the
   generated client; mutations remain excluded.
5. No copy trading, automated ordering, sniping signals or wallet ranking.
   No live ingestion, external delivery or real-purpose processing. Q09
   intelligence remains outside this backend. Regression tests cover
   syntax, access scope, source evidence, gaps, replay, private notifications,
   high-volume activity pagination, and route/OpenAPI contracts.

See [private tracking backend](../wallet-tracking.md) for the host contract.

## Files changed

- New `packages/wallet-tracking/{package.json,tsconfig.json,src/{types,store,alerts,index}.ts,test/{core,alerts}.synthetic.test.ts}`;
  root workspace manifests and lockfile; empty flag placeholder in
  `.env.example` and its entry in `docs/env.md`.
- Projection participant metadata in `packages/projection/src/{source,accounts,projection,indexer-adapter}.ts`;
  notification category, engine authorization and tests in `packages/notify`.
- API route table, wire and exports, new `wire-wallet-tracking.ts`, inbox
  category/link schema; server composition, manifest/project references and
  `routes/wallet-tracking/http.ts` with synthetic HTTP regression tests.
- Integration fixture and exhaustive OpenAPI/route scope/rate contract tests;
  API-client read and notification contract tests, generated client.
- Backend, notification, projection and API changelog documentation, surface
  registry and OpenAPI/route generators; regenerated route/OpenAPI, workspace
  graph, licences, frontier registry, claims, package/count and handoff
  inventories, README/project/map counts.

## Audit disposition and STOP notes

No original audit ID assigned or remediated. Existing audit dispositions,
including F16/F17, remain unchanged from `7d16aa9`. No STOP condition for
the requested synthetic data layer. No protected file or region, execution
logic, third-party runtime dependency, SDK or credential changed. No
unrelated tracked work at entry; parallel edits were explicitly assigned
within this prompt.

Existing notification matrix assertions retain all six prior category
expectations and add the seventh category's default-denial check. The fixed-copy
test enables the synthetic gate and checks the seventh category's neutral
copy and constant link. The notification
response enum/link expansion is recorded in the API changelog; exhaustive
client examples now include the new address constraint. No prior test
deleted, skipped or weakened. A shortened new test title avoids a scanner
false positive without changing assertions or scanner policy.

Open F14/Q05 and Q14 real-purpose tracking privacy, consent, scope and
retention remain fail-closed, with TODOs in
[core](../../packages/wallet-tracking/src/store.ts),
[notice adapter](../../packages/wallet-tracking/src/alerts.ts), and
[HTTP](../../packages/server/src/routes/wallet-tracking/http.ts), plus
[core tests](../../packages/wallet-tracking/test/core.synthetic.test.ts),
[notice tests](../../packages/wallet-tracking/test/alerts.synthetic.test.ts)
and [HTTP tests](../../packages/server/test/wallet-tracking-http.synthetic.test.ts).
See [frontier registry](../frontier-todos.md) and Q08 durable replay.
Local in-memory capacity/replay checks do not establish restart durability
or an approved deletion/retention policy. No release approval; code written
and tests passing are distinct from independent review or production readiness.

## Verification

Baseline from [prompt 64](wave3-64-search.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,291 / 3,183 / 108 / 0 | 3,330 / 3,219 / 111 / 0 |
| System (included in workspace) | 61 / 61 / 0 / 0 | 63 / 63 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focused client and system contract tests passed (45 registered, 42 pass,
3 existing TODO, zero failures). The combined tracking/projection/HTTP
focused run passed 151 registered, 147 pass, 4 TODO, zero fail; the
12,501-item core pagination regression took about 1.32 s. Notify focused
suite: 43 registered, 38 pass, 5 TODO, zero fail.

The first full run registered 3,330 tests and failed one existing hygiene
test: the new blank flag placeholder lacked its environment documentation.
Added the required row to `docs/env.md`, then the hygiene suite passed
unchanged. The full runner command was repeated.

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build and typecheck passed. Runtime totals match the table: 3,330
registered, 3,219 pass, 111 TODO, zero failures, skips or cancellations.
All 63 system tests, 19 offline E2E steps and 49 aggregate gates passed.
This includes protected-regions, audit regressions, secret scan,
frontier-boundary, generated inventories and OpenAPI compatibility.
The frontier registry contains 242 markers. The runner independently
verifies, commits and pushes. No Git write was attempted.
