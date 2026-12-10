# Wave 2 — prompt 32: observability, logging and metrics

Runner checkout: `build/wave2-2026-12` at `ea4ad60`, clean at entry.
Coordinated parallel edits within this prompt had disjoint file ownership;
no unrelated uncommitted work was present. No Git writes performed;
the runner owns the single commit and push.

## Steps completed

1. **Structured JSON and mandatory redaction.** Extended `@bark/telemetry`
   with fixed log envelope, UTC time, closed component/event/field
   vocabularies, safe bounded plain-data projection, and the existing
   `@bark/support.detectSecret` defense in depth. No free text, dynamic
   property names, keys/seed credentials, auth headers, raw URLs/webhook
   paths, message bodies, raw addresses, or error objects are passed through
   to the sink. Explicit address-shaped wallet associations are
   domain-separated HMAC-SHA256 pseudonyms under the private deployment salt
   (`BARK_LOG_WALLET_SALT`); absent/short salt or invalid value fails closed.
   No wallet association is collected automatically. Synchronous and
   asynchronous sink failures are contained, no raw fallback. Local stderr
   default; internal workspace dependencies only.
2. **Wiring.** Server request start/end (including aborts), fixed error
   codes and registered route templates. Projection source/classification/
   dedupe, persistence, checkpoint, replay/publication and quarantine/failure
   observations. Reference runner batch stages and scheduler failure
   observations. Event, label and projection file stores report safe
   aggregate write/read failures, uncertainty/corruption and recovery.
   Retain all existing persistence/replay/finality boundaries; diagnostic
   failures cannot acknowledge failed writes or interfere with dispatch.
   The legacy scheduler error callback now receives a fixed error and bounded
   errno code rather than the underlying text/stack/cause; internal status
   remains subject to the public health projection.
3. **Metrics.** Process-local lifetime counters and fixed cumulative latency
   histogram buckets, Prometheus 0.0.4 text. Only a verified explicit admin
   scope with exact `BARK_METRICS_ENABLED=1` can scrape. Missing/invalid key
   401, insufficient scope 403, valid admin when disabled 404; no-store.
   Read/trade scope no longer suffices. Registered route templates and fixed
   venue/stage/store/error buckets bound label cardinality independently of
   traffic volume and arbitrary input. No address/user/request/source IDs
   as labels. Existing bounded local percentile collector remains available
   programmatically. No new runtime third-party dependency or vendor.
4. **Health.** Existing aggregate payload plus independent
   `components.{store,indexer,pipeline}` observed/unknown states. Independent
   thrown probes produce degraded local status, null unavailable fields, and
   no internal text, including arbitrary decoder category map keys. Configured
   stopped indexer is degraded; unobserved/invalid or contradictory time is
   unknown. Reader-only mode retains local liveness and unknown absent
   optional components. Projection lag in slots requires explicit matching
   finalized tip evidence, not requested fixture bounds. Checkpoint age
   derives only from observed acknowledged creation/advance, not replay/poll
   success or guessed time after restart. No freshness SLA or coverage
   attestation.
5. **Tracing.** Internally generated transport IDs (returned as
   `X-Request-Id`), current handler context via Node AsyncLocalStorage, and
   pipeline stages/store work correlate under that context. No trust of
   inbound request IDs. Legacy scheduler batches retain their trace across
   failed fetch/write retry and pending marker cleanup. No cross-process SDK.
   Idempotent replay bodies retain prior recorded response as before; the
   transport header/logs describe the current request.
6. **Documentation.** [Observability event/metric inventory and local operator
   runbook](../observability.md), [health](../health.md),
   [server metrics](../server-metrics.md), and [environment](../env.md);
   route/surface and generated package/count documentation updated.
7. **Tests.** Synthetic secret corpus in all textual envelope/field positions;
   fail-closed wallet salt; hostile/cyclic/accessor/proxy data and throw/reject
   writer isolation; async trace isolation; cumulative histogram/count and
   thousands of unregistered label values; admin scrape gates, route/address
   privacy; independent failed health observations; explicit lag/checkpoint
   evidence, retry/replay, corruption and file-write failure tests.
   New HTTP tests use in-process EventEmitter/Readable fixtures, no socket
   or provider calls; files persisted only to disposable test directories.
   No existing test skipped, deleted or weakened.

### Changed expectations (intentional contract changes)

- The existing `/metrics` response test now asserts admin authorization,
  opt-in Prometheus counters and duration histograms instead of a read-key
  JSON percentile snapshot; programmatic percentile tests remain.
- The authenticated route-window isolation test uses two explicit admin keys
  for scrapes and still checks the independent reader/order quota.
- Exact health payload tests now expect the added component fields and
  preserve legacy indexer/batch field assertions.
- The legacy error-envelope regression now uses a failing `/trades` read
  instead of a throwing `/health` probe, since health deliberately answers
  200 with per-component degradation and null unavailable observations.
  New dedicated tests assert failure redaction and this health contract.

## Audit disposition

Read [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md), finding inventory, and read-only
finding-associated Git logs (including AUD-084). No original audit ID status
was changed. This is feature instrumentation, not a new audit closure or
independent review.

| ID | Disposition |
| --- | --- |
| AUD-084 | Previously fixed in prompt 18 (`7498586`); preserve stable public failure envelope and verify independent failed health probes and aggregate category redaction, including new component fields. |
| AUD-028 | Previously fixed (`d8c5891`); retain legacy bounded route recorder and enforce fixed route, stage and venue labels for the new Prometheus registry. |
| AUD-026 | Previously fixed (`267080a`); existing route/caller isolation preserved, regression adapted to explicitly admin-only scrape. |
| AUD-107 / AUD-124 | Prior callback isolation fixes (prompts 19/18) retained; regressions for new observers, throwing/rejecting sinks and sanitized callback. |
| AUD-002 / AUD-003 / AUD-004 | Prior durability fixes retained; stage/checkpoint acknowledgement after existing saves and store failure/poison/recovery traces are pinned without changing recovery policy. |
| AUD-090 | Existing CLI parser fix retained; new public probe sanitizes invalid observations and never emits fabricated zero lag. Protected CLI untouched. |
| AUD-170 | Component observation fixes stopped/starting false-green cases and tests invalid/future/observed-old times; no inferred freshness policy or distinct readiness SLA, so no claim of full audit closure. |
| AUD-175 | Existing append-order lastEventAt contract is not redefined by observability; separate recency semantics remain open/out of scope. |
| AUD-016 / F17 | KEEP decision unchanged; protected `packages/runner/src/market.ts` untouched. |
| All other audit IDs | Existing dispositions unchanged; no audit remediation or financial frontier work in this prompt. |

## Changed files

- `packages/telemetry/{package.json,tsconfig.json,src/index.ts,src/logger.ts,src/observability.ts,test/observability.synthetic.test.ts}`.
- `packages/api/src/routes.ts`, `packages/api/test/api.test.ts`;
  `packages/server/src/{server,metrics,health}.ts`,
  `packages/server/test/{server,health-contract,surface-contract.synthetic,observability.synthetic}.test.ts`.
- `packages/projection/{package.json,tsconfig.json,src/index.ts,src/pipeline.ts,src/pipeline-store.ts,src/pipeline-observer.ts,test/observability.synthetic.test.ts}`.
- `packages/runner/{package.json,tsconfig.json,src/store.ts,src/runner.ts,src/scheduler.ts,test/observability.synthetic.test.ts}`;
  `packages/labels/{package.json,tsconfig.json,src/store.ts,test/observability.synthetic.test.ts}`.
- `.env.example`, `package-lock.json`,
  `docs/{observability,env,health,server-metrics,read-routes,serve,routes}.md`;
  generated README/package-index/claims/count docs and frontier TODO registry
  (line number refresh only; 168 unchanged markers), this handoff.

## Verification and counts

Baseline from [prompt 31](wave2-31-social-rooms-messages.md)'s exact runner
verification: 2,451 registered / 2,372 pass / 79 TODO / 0 fail;
40 system tests, 19/19 offline E2E, all 28 aggregate gates.

Added 36 passing registrations: 8 telemetry, 12 API/server, 6 projection,
7 runner, 3 labels. All previous registrations retained.

Static source declarations regenerated from 2,439 to 2,475 (the existing
12 runtime loop registrations remain). 49 workspace packages and 96 API
routes unchanged. No skipped or cancelled tests. Node v22.23.5 / npm 10.9.9.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 2,451 registered / 2,372 pass / 79 TODO / 0 fail | 2,487 registered / 2,408 pass / 79 TODO / 0 fail |
| System (included in workspace) | 40 registered / 40 pass / 0 TODO / 0 fail | 40 registered / 40 pass / 0 TODO / 0 fail |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 28/28 | 28/28 |

Exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** Install, build, typecheck, all workspace/system registrations,
19/19 offline E2E steps and all 28 aggregate gates passed. The initial
full verification reached the frontier registry gate and failed solely
because the existing F4 marker source line had shifted. Regenerated the
registry using its generator (168 markers, no material marker change),
then reran the exact command successfully. The runner independently
re-verifies after handoff.

## Open frontier work and STOP notes

- [F14 Compliance-sensitive features](../frontier/compliance.md) and
  [Q05/Q08/Q09](../frontier/README.md): no real-data collection, correlation,
  retention/access/export policy, production store or deployment qualification.
  A wallet HMAC pseudonym is still sensitive; real identity/association and
  retention decisions remain open. Only synthetic/offline instrumentation.
  Existing fail-closed F14 stubs and named TODO tests unchanged, including the
  [messaging release boundary](../../packages/messaging/src/backend.ts) and
  [its TODO test](../../packages/messaging/test/backend.synthetic.test.ts).
- [F4 reconciliation and lifecycle guards](../frontier/reconciliation.md):
  existing [projection finality TODO](../../packages/projection/src/pipeline.ts#L299)
  and [TODO test](../../packages/projection/test/pipeline.synthetic.test.ts#L253)
  retained; checkpoint observation is not authoritative lifecycle finality.
- [F13 independent security review](../frontier/README.md#f13-independent-security-review)
  remains open. Code and passing tests are not review or production readiness.
- Only local event, label and projection stores instrumented. Shared domain
  repository and monetary stores remain unchanged (including protected
  wallet, execution and order stores); direct project-to-telemetry dependency
  would cycle through the reused support detector. No financial or frontier
  behavior added and no new frontier gate was crossed.
- No STOP condition observed. Protected inventory intersection empty.
  The protected legacy serving script is unchanged; its local-only startup
  dev credential output is not the structured diagnostic sink.
