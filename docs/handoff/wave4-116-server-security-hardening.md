# Wave 4 — 116: HTTP server security hardening

Date: 2026-12-06 (Stockholm). Starting HEAD `7cff03f` (S115),
clean at entry. Read handoff, frontier and audit registers and S73's
rate-limit handoff. Runner owns the single commit and push.

Disposition: pass — defensive HTTP boundary controls and offline regression coverage; no production qualification or frontier gate closure implied.

## Steps and failing-first evidence

| Step | Implementation | Tests and evidence |
| --- | --- | --- |
| 1. Common headers and strict CSP | `packages/server/src/http-security.ts`, `server.ts`: one enforced header policy for JSON, HTML, SVG, metrics, denials, preflights and safe parser error replies. HSTS is explicit trusted TLS termination only. CSP denies scripts, framing, objects, forms, base URLs and external resources; permits only the actual unchanged stylesheet hash. `packages/tokenpage/src/html.ts` adds escaping for both quotes and runtime interpolated venue count/spread text; static SVG guard unchanged. | `http-hardening.synthetic.test.ts`: “S116 common security headers on public, denied and missing responses” failed before implementation (nosniff absent); “S116 loopback default ignores forwarded TLS and grants no CORS access”. `http-security.synthetic.test.ts`: “security defaults deny cross-origin reads and emit restrictive response headers”; “static document CSP permits the unmodified stylesheet by hash only”; “HSTS is explicit host configuration only”. Strengthened existing `page-html-contract.test.ts` document-policy test with hash, frame denial and no unsafe inline/eval. `packages/tokenpage/test/html-hardening.synthetic.test.ts`: “HTML escaping covers both quote characters and text delimiters” and “runtime venue counts and spread endpoints are rendered as text, not markup” both failed before escaping change. |
| 2. Limits and method allow-lists | `http-limits.ts`, `server.ts`, shared `routes/launchpad/body.ts`: 64 KiB body, 16 KiB header parser limit, total header 10 s, incoming request/response deadline 30 s, idle 10 s, keepalive 5 s, finite timer scan. Host can only tighten bounds. Declared oversize rejected before dispatch; streamed oversize denied and closed; bodyless routes reject framed bodies, early incomplete framed-body responses close; bodyless keep-alive preserved, unsupported Expect rejected. No late response or request-body dispatch after expiry. `http-methods.ts` derives canonical path-specific GET/POST allow-list, ordinary wrong method 405 with Allow, unknown path 404. | `http-hardening.synthetic.test.ts`: “S116 declared body byte limit applies before legacy dispatch” failed first (200 instead of 413); “S116 server explicitly bounds header, request and idle time” failed first (60 s instead of 10 s header deadline); “S116 configuration may tighten but never remove transport bounds”; “S116 unexpected framed read body and unsupported Expect are denied without dispatch”; “S116 absolute response deadline ignores late asynchronous port completion”; “S116 shared body reader honors a tighter per-server cap and prevents late body dispatch”; “S116 parser-level error events yield only fixed public headers and diagnostic text”; “S116 localhost parser enforces the configured header byte bound”. `http-methods.synthetic.test.ts`: “canonical method resolution: all registered routes”; “static paths take precedence over less-specific parameter matches across methods”; “unknown paths and invalid params: canonical validation”. Failing-first POST /health returned 404 rather than desired 405. Existing complete route contract tests retained. Parser size/check cadence and timeout configuration tested directly; deadline clock and parser notification tested in process without network abuse simulations. |
| 3. CORS | `http-security.ts`, `server.ts`: immutable exact canonical origins, no wildcard mode or implicit grants, credentials explicit and only exact origin, Vary, fixed request/exposed header list, route-aware bodyless OPTIONS preflight, never adapter dispatch. | `http-security.synthetic.test.ts`: “only exact configured origins get CORS and credentials are explicit”; “noncanonical, wildcard and malformed origin configurations are rejected” initially failed on wildcard host pattern, now refused; “CORS preflight grants only configured origins, route methods and admitted header names”. `http-hardening.synthetic.test.ts`: “S116 exact CORS origin and secure termination configuration apply to errors and preflights” (including ambiguous origin, unsupported header, wrong/unknown route and actual-request auth retained); “S116 loopback default ignores forwarded TLS and grants no CORS access”. |
| 4. Error envelopes | Existing application failure mapper and adapter catches already discard exception details; parser failures now use fixed public envelopes or close if another response is active. Response deadline closes/suppresses late replies. | `http-errors.synthetic.test.ts`: “ordinary synchronous HTTP failure exposes only the public request-correlated envelope”; “awaited synthetic port rejection exposes neither a nested cause nor a stack or path”; “typed adapter input failure retains only a public code and message, not exception details”. All three passed against existing guards before changes, so a failing-first assertion for the existing application sanitization was not applicable. Assert exact envelope and request ID, no-store and absence of diagnostic strings/paths/stacks; healthy subsequent read. Parser event test above additionally covers parser failure envelope and security headers. |
| 5. Rate-limit reuse and guide | No new rate bucket or budget: existing global and unmatched windows handle early refusals and preflights; other requests retain existing route identity/quota and auth order. `docs/http-hardening.md` documents limits, CSP, CORS, errors and deployment assumptions. | `http-hardening.synthetic.test.ts`: “S116 preflight and wrong methods reuse the bounded unmatched quota” confirms 405, 204, 429 with Retry-After and independent ordinary GET budget. Existing S73 rate-limit tests, every-route contracts and telemetry retained; three forced-error tests verify no private diagnostics. |

All new tests use synthetic fixtures, in-process transports, deterministic
mock timers or ordinary localhost-only HTTP. No external request, funded
wallet, chain call, signing, sending or money path. Authentication,
idempotency, compliance and non-test profile denials remain unchanged.
Timeout bounds rely on Node's event loop; a response deadline is not
cancellation or proof of absence of an already-invoked asynchronous port
operation. Proxy/TLS, capacity and independent deployment qualification
are outside this prompt.

## Existing assertion changes

- `server.test.ts` “unmatched requests share a single metric and log
  route label”: POST /health 404 → 405 and exact Allow GET; other
  responses have no Allow, metric/log labels and counts unchanged.
- `r1-views.synthetic.test.ts` “mode, extra or repeated params, missing
  commitment and GET bodies fail before any port”: POST quote-review
  404 → 405 plus Allow GET; all no-port assertions retained.
- `packages/integration/test/openapi-contract.synthetic.test.ts`
  “seeded ordinary request variations preserve every registered route
  contract”: ordinary PUT to known registered route 404 → 405 with exact
  Allow; existing error-schema, diagnostics, no-mutation assertions kept.
- `creator-content-http.synthetic.test.ts` “creator body contracts reject
  extra economic fields, imprecise record integers and duplicate keys”:
  oversized body 400/bad_request → 413/bad_request with connection close;
  existing other invalid input and no-draft assertions unchanged.
- `page-html-contract.test.ts` adds stricter CSP/response header assertions
  and preservation of bodyless keep-alive to the prior default-deny/no-script test; no existing requirement removed.

All expectation changes are direct stricter transport denials required
by S116. No tests removed, skipped or weakened.

## Files and registers

Server source: `server.ts`, `index.ts`, new `http-security.ts`,
`http-methods.ts`, `http-limits.ts`, shared body reader.
Tests: new `http-hardening.synthetic.test.ts`, `http-security.synthetic.test.ts`,
`http-methods.synthetic.test.ts`, `http-errors.synthetic.test.ts` and the
five affected server/integration contract suites listed above.
Tokenpage: `src/html.ts`, `test/html-hardening.synthetic.test.ts`.
Documentation: HTTP hardening guide, reviewed privacy footprint rows
(transient transport controls, no new durable storage), generated review
surface, frontier markers, package inventory/counts, handoff index and
frontier status. No apps, frontier package, protected region, new runtime
dependency or owner decision changed.

## Audit and frontier dispositions

No new audit or frontier ID assigned. S73's AUD-026 and AUD-028 fixes
remain intact (canonical quotas and bounded unmatched labels); no new
closure claimed for any open audit or frontier gate. Existing Q01–Q17
and N1–N7 open decisions stay open; N8/N9 owner decisions are unchanged.
No blocked sub-item in the requested local defensive scope.

## Verification

Baseline from S115: 4,155 registrations, 4,017 pass, 138 TODO, 0 fail.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4155 / 4017 / 138 / 0 | 4181 / 4043 / 138 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Exact runner command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5, npm 10.9.9.
Locked install, build, typecheck, 4,181 runtime registrations (4,043
pass, 138 unchanged TODO, zero failures/skips/cancellations), all 80
system tests, 19 E2E steps and all 73 aggregate gates passed. The final
run used the retained source and all 26 added tests.

The first full command also exited 0 (direct runtime suite then had
4,180 registrations); during that run the ordinary bodyless keep-alive
guard was refined, the parser-limit loopback regression added, and the
focused build/tests repeated. The final full command above was then
repeated on the retained tree. Two ordinary test labels and an illustrative
origin in the guide were rephrased to satisfy the existing secret-shape
and URL inventory gates; no scanner or gate was changed. The final
verification includes scope, protected regions, secret scan, privacy
inventory and all generated register checks. No independent release
qualification was attempted; runner owns the commit and re-verification.
Code written, tests passing, independent review and production readiness
are distinct states.
