# Wave 4 — 117: Outbound webhooks

Date: 2026-12-06 (Stockholm). Starting HEAD `83d6181` (S116), clean at entry.
Read handoff, frontier and audit registers and S116's security hardening record.
Runner owns the single commit/push; no Git writes. No chain calls, funds,
wallet signing, mainnet or external-network tests.

Disposition: pass-with-limitations — scoped synthetic subscriptions, signed retry worker, SSRF defenses, read-only source adapters and authenticated API implemented; the non-test disclosure and durable delivery policy remain owner-gated, and no live source/transport deployment is qualified.

## Steps and failing-first evidence

| Step | Implementation and files | Evidence |
| --- | --- | --- |
| 1. Scoped subscription CRUD and signatures | `packages/webhooks/src/{types,service,signatures,index}.ts`: closed scopes, owner-private CRUD, bounded memory and explicit synthetic profile, unique UUID subscriptions. Per-instance runtime random derivation key; a per-subscription HMAC-derived secret returned only at creation, SHA-256 digest retained in subscription row (digest cannot sign), re-derive and verify digest before signing. Exact-body HMAC-SHA256 timestamp, strict syntax and 300-second replay window, constant-time verification. No persisted key. | `packages/webhooks/test/service.synthetic.test.ts`: “subscription CRUD is owner-scoped and the secret is shown only at creation”; “CRUD rejects unsupported, repeated or empty scopes and invalid identity or destination”; “signature covers exact body and integer timestamp with a bounded replay window”. First `tsc -b packages/webhooks` failed on absent service/transport module (TS2307), before the implementation existed. Receiver must deduplicate the authenticated delivery ID inside the replay window. |
| 2. Delivery worker and logs | `service.ts`: bounded explicit synthetic tick; stable per-subscription/event identity, immutable minimal signed envelope, monotonic supplied tick time, no duplicate concurrent work, scoped recheck on each attempt, invalidation on update, bounded capacity refusal and atomic fan-out, no silent dedupe eviction; equal-jitter capped exponential backoff and terminal dead-letter. A complete 2xx alone counts delivered; unknown transport has no fabricated status. Logs omit URL, body, secret and diagnostic details. Default transport unbound, no scheduler. | `service.synthetic.test.ts`: “worker retries with bounded jitter, stable idempotency and fresh signatures until dead-letter”; “worker handles ambiguous failure and eventual success without duplicate sends”; “source audience, scope, and current access all restrict queue and transport”; “updates invalidate pending envelopes and the worker disallows parallel or in-flight mutation”; “capacity fails closed without dropping dedupe history or partly fanning out”; “invalid or unlabelled source events and conflicting occurrence identities fail closed”; “revoked permission during retry cancels the outstanding occurrence without transport”; “a throwing or reentrant permission port cannot authorize a stale subscription”. Failing-first missing worker module as above. |
| 3. SSRF defense and receiver | `packages/webhooks/src/transport.ts`: strict destination syntax, credential-free HTTPS policy, special-address denial for both families, check every answer, immutable checked numeric peer connection preserving original HTTP Host and TLS verification/SNI, no redirects, no pooled agent, size/header/deadline bounds, fixed redacted failures. Compliance checked before resolution and connection; explicitly enabled synthetic local receiver only uses literal loopback HTTP, with no public egress. | `packages/webhooks/test/transport.synthetic.test.ts`: “synthetic SSRF policy rejects non-public IPv4 and IPv6 address classes offline”; “synthetic URL policy: HTTPS and loopback test exception”; “synthetic resolution refuses missing, malformed and mixed-visibility address sets”; “synthetic checked connection snapshot pins a numeric peer and retains TLS identity”; “synthetic local receiver receives POST bytes and a redirect is returned, never followed”; “synthetic local receiver response size is bounded”; “synthetic delivery deadline bounds a stalled resolver without opening a connection”; “non-test publication refuses all outbound transport before resolution”. First compile failed importing absent transport module (TS2307). `service.synthetic.test.ts`: “synthetic worker sends signed envelopes to a local receiver and retries the identical occurrence” verifies actual signed local POST bytes and identical body/key across retry, and “non-test profiles deny subscriptions and delivery before effects”. No external socket or DNS tests; host routing/TLS deployment remains unqualified. |
| 4. Source adapters | `packages/webhooks/src/sources.ts`: project observation only through existing finalized launch notification projection; listing occurrence through actual synthetic `ListingWorkflow` retained decision/removal (not request submission or appeal); actual non-duplicate fired alert rule outcome with synthetic host-bound source occurrence/audience. No generic lifecycle or money-event classification. Current permission is required in service at enqueue and delivery. Existing disabled notification outbox untouched. | `packages/webhooks/test/sources.synthetic.test.ts`: “S117 project source uses existing finalized launch notification and canonical replay identity”; “S117 project source refuses lifecycle, trade, non-finalized and mismatched observations”; “S117 listing source binds real retained decision/removal, not request submission or appeal”; “S117 listing pending/unknown origin only emits a neutral status-record change”; “S117 alert source uses actual fired rule outcome and omits trade, amount and delivery details”; “S117 alert source refuses duplicate, suppressed, mismatched and unmarked source outcomes”; “S117 explicit non-test profile cannot publish synthetic webhook source events”. Failing-first source test returned ERR_MODULE_NOT_FOUND importing the absent source adapter. |
| 5. Management API and documentation | `packages/api/src/{routes,wire-webhooks,wire-schema,wire,index,limit-policy}.ts`, `packages/server/src/routes/webhooks/http.ts`, `server.ts`, `index.ts`: six read-credential routes with bound owner and distinct write grant; recheck grant after body await, closed request DTOs, fixed errors, no-store and no event/worker ingress. New OpenAPI scopes, bounded distinct event array schema and read-only typed client generation; write routes remain excluded from read client. `docs/webhooks.md` documents signature wire, receiver dedupe, worker and SSRF boundaries. | `packages/api/test/webhooks-contract.synthetic.test.ts`: “webhook management routes are read-scope authenticated and declare closed wire contracts” failed first on missing route then passed. `packages/server/test/webhooks-http.synthetic.test.ts`: “webhook HTTP management is default off and needs separate owner and write grants”; “webhook HTTP CRUD isolates owners and reveals a signing secret only on create”; “webhook HTTP logs include only bounded attempt metadata, never body or receiver content”; “webhook HTTP rejects undeclared metadata, mixed scopes and duplicate properties before mutation”; “webhook HTTP rechecks the current host grant after reading a body”; “webhook HTTP non-test profiles refuse an already configured backend”. `packages/api-client/test/webhooks.synthetic.test.ts`: “webhook scope schemas require a nonempty unique subset of the read-only event scopes”. `packages/integration/test/openapi-contract.synthetic.test.ts`: “webhook management contract reveals a secret once and keeps delivery configuration private”; `scope-rate-contract.synthetic.test.ts`: “every webhook route requires read, current owner and a separate webhook write grant”; existing exhaustive route/limit checks also expanded. |

## Expectation and scope changes

No existing test removed, skipped or weakened. The final focused pass also
strengthened canonical timestamp/signature text checks, rechecked the profile
after trusted access callbacks, and composed the actual launch adapter with
owner-scoped worker fan-out and occurrence replay assertions in the same tests. `packages/api/test/limit-policy.synthetic.test.ts`
adds six route-budget rows (three GET 120/60, three POST 20/60); all previous
rows stay unchanged. `packages/integration/test/openapi-contract.synthetic.test.ts`
adds positive GET and POST cases for the new routes and expands the existing
seeded every-route variation test to configure a synthetic webhook host.
`packages/integration/test/scope-rate-contract.synthetic.test.ts` extends the
exact scope and quota inventory and moves only the six new routes from legacy
scope classification to the dedicated equal-or-stricter read + owner + write
policy; no existing route policy changed. The API-client response examples add
a canonical subscription UUID to exercise the expanded generated schema; all
prior response-contract checks retained. Client schema now supports closed
primitive unique-array constraints, refusing structured unique items until
structural semantics are implemented. OpenAPI diff compatibility gate retained.

New workspace `packages/webhooks` uses existing local workspace dependencies and
Node built-ins (no external runtime dependency); server runtime and integration
test references, package lock, build/clean/test/typecheck lists updated. Root
CI invokes those same lists unchanged. Existing compliance-site scanner and
routes/OpenAPI generator updated for the additional scope; privacy data map
records synthetic process-only subscription, digest, queue and logs in existing
notifications group and transient route/schema/source bookkeeping as nonstore.
Generated package/count, licence and claim inventories, architecture,
routes/surfaces/OpenAPI/client, review surface, compliance/frontier markers,
audit and handoff registers refreshed.
No app, program, frontier implementation or protected region edited.

## Limitations, decisions and open IDs

The complete local reference mechanics are implemented; the host may compose
only explicit trusted source adapters, not enabled production outbox delivery.
No general discovery or missing-history record is promoted to an event. No
external network destination was contacted. Tests use in-memory injections,
fully synthetic records and literal loopback receiver only. The independent
review and production qualification states are not established.

blocked: Legacy discovery/listing history without exact synthetic source occurrence and authorized audience cannot generate a webhook. Removal requires the existing read model/notification source to supply explicit validated provenance, stable occurrence identity, original event time and host-bound current subject access; no inference from trades or generic lifecycle states.

decision-needed: Q05 What outbound disclosure scope, consent, audience revocation, destination and retention policy is approved? Removal requires owner/counsel-approved policy and independent G10 evidence, authorized recipient/destination binding and separately reviewed egress/TLS deployment. All non-test entry points remain fail-closed through F14 publication compliance, including direct transport.

decision-needed: Q08 Which durable store and retry/replay/recovery semantics are approved? Removal requires approved durable subscription and queue transactions, a secure recoverable signer/key lifecycle, multi-process claims, restart/crash replay, retention and receiver dedupe evidence. Instance-local maps never imply durable exactly-once delivery; no real persistence or scheduler is enabled. Registered F14 TODO test records this boundary.

No audit finding or frontier ID closed. F14 remains open; all earlier open
Q/N decisions and previous audit/qualification dispositions retained.

## Verification

Baseline from S116: 4,181 workspace registrations, 4,043 pass, 138 TODO, 0 fail.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4181 / 4043 / 138 / 0 | 4220 / 4081 / 139 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Exact runner command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5, npm 10.9.9. Locked
install, build and typecheck passed; runtime 4,220 registrations (4,081
pass, 139 TODO, zero fails/skips/cancellations), system 82/82, E2E 19/19,
and all 73 aggregate gates passed. The 39 added runtime registrations
include 38 passing tests and the one F14 TODO; focused webhook package
29 registered / 28 pass / 1 TODO / 0 fail. The first full attempt passed
runtime/system/E2E and stopped at the stale generated licence table. Ran
the licence generator (and refreshed claim counts); the second exact
full command passed on the final retained implementation. Protection,
commit scope, secret shape scan, privacy inventory, OpenAPI compatibility
and generated registers remained green. No opt-in network run required.
Runner owns subsequent commit and recheck. Code and tests do not establish
independent review or production readiness.
