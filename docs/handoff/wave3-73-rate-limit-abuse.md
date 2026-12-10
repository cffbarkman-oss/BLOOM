# Wave 3 — 73: Rate limits and abuse signals

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `948f4dc` (prompt 72). Clean tracked worktree at entry. Runner owns
the single commit/push, `Prompt: wave3-73`. No Git writes.

## Steps completed

1. Added a shared `@bark/api` token-bucket service with explicit clock,
   typed subject namespaces (principal, verified credential ID, trusted
   IP hash, anonymous and global), and canonical method/template keys.
   Synchronous atomic memory and local file stores serialize refill/spend.
   The file store validates state, uses exclusive writer locking, fsync
   and atomic replacement. Contention and corrupt state fail closed.
   Restart retains persisted windows and clock high-water; expired buckets
   are pruned. File use is local, not fleet coordination.
2. Moved all 164 HTTP route budgets into immutable `LIMIT_POLICY_V1`.
   Every max and window matches the baseline OpenAPI and independent
   synthetic snapshot; global 6,000/60 and unmatched 120/60 are unchanged.
   All adapters use the shared service, including social, search and
   notification routes. Discrete refill preserves first-use anchored
   windows; continuous refill is available for explicit new policies.
   Caller isolation, anonymous sharing, principal rotation, global
   ceiling and error precedence are retained. Optional additional IP
   caps require trusted host policy and a digest of the transport peer;
   no caller-controlled forwarding header or default numeric cap.
   Community posting and messaging use the shared rolling-history
   calculation against accepted journal records, retaining exact replay,
   persistence, configured limits and individual token expiry.
3. Added configurable observational abuse signals for completed 401/403,
   message-request sends and report submissions. Records contain only
   the signal kind, selected subject, configured threshold/action/window,
   policy version, observed time and route template. Counts aggregate per
   kind and subject; a threshold crossing emits one record per window.
   Configured actions are recommendations only; no auto-ban or change
   to moderation/access. No approved thresholds or IP policy exist, so
   defaults remain empty and TODO(policy) records the dependency.
4. All ordinary 429 responses carry positive delay-seconds Retry-After,
   including the process ceiling, caller/IP quotas and messaging domain
   denials. Domain retry time is retained with a recorded denial,
   using the denial clock after body input; no write is replayed. Legacy
   stored denials use the configured domain window when timing is unavailable. OpenAPI and the
   generated client contract require the header on 429.
5. Added deterministic property tests for discrete and continuous refill,
   nonnegative balances and clock jumps; memory serialization and
   overlapping file-writer contention tests; persistent reopen, malformed
   state, identity isolation and global/reset tests; offline signal
   observation and exact journal/replay regressions. Strengthened existing
   every-route and messaging 429 assertions; no existing test removed,
   skipped or weakened. See [rate limit guide](../rate-limits.md).

## Files changed

- API: `src/{limits,limit-policy,http,routes,index}.ts` and
  `test/{limits,limit-policy}.synthetic.test.ts`.
- Server: shared limiter, server dispatch/options/exports; quota subject
  selection in creator, launchpad, listing, market, moderation, notify,
  paper, R1, R2, search, social, support and wallet-tracking HTTP adapters;
  local social retry metadata in the idempotency result type; server
  rate-limit and messaging HTTP tests.
- Community posting and messaging service plus accepted-history tests;
  integration scope/rate contract assertions.
- OpenAPI generator, generated OpenAPI/client, rate-limit guide,
  API changelog and generated inventories/counts/handoff index.

## Audit and frontier dispositions

No new audit ID assigned. Related earlier fixes were re-read in the
audit, FIX-STATUS, WAVE2-STATUS and commit history. Their statuses remain
unchanged; no money-moving path or protected region changed.

| Audit ID | Status | Evidence / reason | Commit |
| --- | --- | --- | --- |
| AUD-026 | Fixed (unchanged) | Existing caller/route isolation retained; pure clock test pins global ceiling and reset; no capacity qualification. | `267080a`; this prompt adds regression |
| AUD-028 | Fixed (unchanged) | Constant unmatched bucket and telemetry label retained; existing matched/unmatched tests preserved. | `d8c5891` |

No new frontier deferral. Existing Q04/F11-03 owner conduct and abuse
policy, plus Q05/F14 identity, purpose and retention requirements remain
open; see [conduct design](../frontier/anti-snipe-mev.md),
[compliance](../frontier/compliance.md), [social threats](../social-threats.md)
and the [frontier registry](../frontier-todos.md). Local records are not
approved policy or a production moderation system. No default new
thresholds, transport, credentials, network calls, external dependencies,
transaction effects or changes to existing numeric limits.

## STOP notes

None. All requested local defensive work is within scope. Existing
policy decisions remain open as explicit TODO(policy), not inferred.

## Verification

Baseline from [prompt 72](wave3-72-astrasol-contract.md). The focused
API/server suite passed 31 tests; community/messaging focused suite:
200 registered / 192 pass / 8 TODO / 0 fail. The first full run passed.
Review then refined the domain retry observation clock and asynchronous
signal sink handling; 39 focused tests passed, including delayed body
input and replay. Final verification was repeated.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,566 / 3,437 / 129 / 0 | 3,589 / 3,460 / 129 / 0 |
| System (included in workspace) | 74 / 74 / 0 / 0 | 74 / 74 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 50/50 | 50/50 |

Exact runner verification (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build and typecheck passed. Workspace: 3,589 registered,
3,460 pass, 129 TODO, no failures, cancellations or skips. All 74 system
tests, 19 E2E steps and 50 aggregate gates passed. Protected-region
checks passed; the frontier registry remains at 273 markers.
The runner independently verifies and owns the commit.

Code written, tests passing, independent review and production readiness
are distinct states.
