# HTTP server hardening

Wave 4 S116 hardens the Node HTTP boundary in
[`@bark/server`](../packages/server/src/server.ts). These are defensive,
local/synthetic-tested transport controls, not release or production security
qualification. They do not alter the authorization, principal binding,
idempotency, compliance or frontier-owner decisions of any route. A permitted
method or CORS grant is not permission to execute an operation.

## Response policy

The common response writer attaches the following headers to all HTTP
responses, including refusals and JSON errors. Parser-level errors receive
the same security policy when an independent response can be written safely.

| Header | Policy |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Permissions-Policy` | Disallow accelerometer, camera, display capture, geolocation, gyroscope, magnetometer, microphone, payment and USB |
| `X-Frame-Options` | `DENY` |
| `Content-Security-Policy` | Default deny; explicitly disable scripts, objects, forms, base URLs and framing; permit only the exact legacy stylesheet by SHA-256 hash |
| `Strict-Transport-Security` | `max-age=31536000`, only with explicit `httpSecurity.tlsTerminated: true` |
| `Vary` | `Origin`; OPTIONS also varies on the two CORS request headers |

The legacy token-page HTML contains static chart markup and one literal
stylesheet. Its CSP permits the existing stylesheet's exact bytes, without
`unsafe-inline` or `unsafe-eval`; the SVG renderer uses presentation
attributes rather than script or external style resources. No UI change is
needed. Text escaping covers both quotes, ampersands, angle brackets and
the text representation of interpolated venue counts and spread endpoints.
The static chart validation remains in force. The CSP hash regression
checks the actual rendered document; a future deliberate change of the
stylesheet must also change the pinned hash and preserve the default-deny
policy.

HSTS is a trusted **host configuration**, not an inference from a request.
The server itself is HTTP; a host should enable it only when external
requests are consistently served via trusted TLS termination. Do not enable
it on plain HTTP local development, and do not infer it from
`X-Forwarded-Proto`, `Host` or other caller-supplied headers. The policy
does not assert authority over all subdomains or opt into browser preload.

## Browser origins and methods

Configure the server with `ServerOptions.httpSecurity`:

- `tlsTerminated?: boolean` (default false).
- `cors?: { allowedOrigins: readonly string[]; credentials?: boolean }`.
  Absent configuration or an empty list denies all cross-origin grants.
  Origins must be exact canonical HTTP(S) origins, including scheme and
  non-default port where applicable. Wildcards, patterns, null/opaque origins,
  paths, trailing slashes and query/fragment components are refused during
  configuration. Credentials default to off and can be enabled only with
  explicit origins; there is no wildcard mode.
- The policy is captured at server construction. A later mutation of the
  supplied configuration object does not widen it.

A single matching `Origin` receives `Access-Control-Allow-Origin` equal
to that origin and, if opted in, `Access-Control-Allow-Credentials: true`.
Only explicit operational response headers (request ID, quota and retry
headers, authentication challenge and bounded-history metadata) are
exposed to the browser. Absent, unknown and ambiguous repeated origins
receive no CORS allow headers. No origin is automatically trusted because
it is local, same-site or passed by a proxy. The lack of CORS grants is
a browser read restriction; CORS is **not** server-side authentication,
authorization, CSRF protection or a general request firewall.

The canonical `@bark/api` route table supplies the allow-list. Only
declared GET and POST methods dispatch, using static-path precedence over
less-specific parameter routes and existing parameter validation. A wrong
method for a known path returns 405 with its declared methods in `Allow`;
an unknown path returns 404. HEAD is not implicitly enabled. The server
provides no tunnel or protocol-upgrade handler; connection-level refusals
need not produce an HTTP response.

OPTIONS does not dispatch application handlers. A CORS preflight is
admitted only for an exact configured origin, a valid concrete path,
a matching requested method, no framed body, and a list containing only
supported request-header names: `Authorization`, `Content-Type`,
`Idempotency-Key` (case-insensitive). A successful preflight returns a
bodyless 204 with the requested method and allowed header names,
`Cache-Control: no-store` and a fixed `Access-Control-Max-Age: 600`
(`LIMIT_POLICY_V1.preflightMaxAgeSeconds`), so a browser reuses the grant
for ten minutes. Only an admitted 204 carries `Access-Control-Max-Age`;
refusals and 429 responses never do, and a handler cannot set it because
`writeHead` drops every handler-supplied `Access-Control-*` header. Unknown
paths, unmatched methods and refused preflights return 404, 405 or 403
respectively, subject to transport and quota admission. No denied preflight
emits a method/header grant. A successful preflight does not establish
identity or guarantee that the actual request will pass authentication,
route policy or owner gates.

## Transport limits

Host options `ServerOptions.httpLimits` may tighten these defaults;
limits are positive safe integers and cannot be increased or disabled.
The header timeout cannot exceed the request timeout.

| Limit option | Default | Enforcement |
| --- | ---: | --- |
| `bodyBytes` | 65,536 bytes (64 KiB) | Declared and streamed body bounds |
| `headerBytes` | 16,384 bytes (16 KiB) | Node parser header-size ceiling |
| `headersTimeoutMs` | 10,000 ms | Total incoming header deadline |
| `requestTimeoutMs` | 30,000 ms | Node total incoming request timeout; separate response deadline from dispatch admission |
| `idleTimeoutMs` | 10,000 ms | Socket inactivity timeout |
| `keepAliveTimeoutMs` | 5,000 ms | Idle time between requests on a reused connection |

The parser timeout scan checks at `min(1000, headersTimeoutMs,
requestTimeoutMs)` milliseconds. Header and request deadlines bound total
input time independently of incremental socket activity. The strict parser
is retained; the finite byte limit bounds headers without relying on a
silently truncating header-count cutoff.

After quota admission, an excessive declared Content-Length returns a 413
before dispatch. The shared bounded JSON body reader also measures received
bytes; a stream crossing the cap is rejected with 413, and the connection
is closed instead of draining unbounded input. The legacy bodyless routes
refuse framed request bodies. Early responses to an incomplete framed body
close that connection; ordinary bodyless reads retain keep-alive. Unsupported Expect headers return 417; Node's
automatic interim 100 response is disabled.

A 429 is always the last answer of its connection, and the client gets time to
read all of it. `closeAfterAnswer` in `packages/server/src/server.ts` ends only the
server's own side once the 429 is written. Later input is thrown away
unread: it never reaches the HTTP parser and gets no answer. A pipelined request
already under way behind the 429 gets no answer either. Two time limits bound
such a connection:

- Once the 429 is written, the client has `keepAliveTimeoutMs` (5 seconds by
  default) to close its own side. Then the server destroys the socket.
- In any case the server destroys the socket `requestTimeoutMs + keepAliveTimeoutMs`
  (35 seconds by default) after it starts the 429. This also covers a client that
  never reads.

The 413, 408 and 417 refusals have no such waiting time. Their connection closes
at once after the answer, so a client that is still sending may lose that answer.

A request that times out can receive 408 when the server can safely write
a response; otherwise the socket closes. An absolute response deadline
limits the asynchronous HTTP exchange independently of data progress and of
the injected quota clock. A timed-out/closed exchange does not receive a
second reply if an asynchronous operation returns later. An expired body
read cannot subsequently dispatch a handler operation. These timers depend
on the event loop and timeout scan, and a response deadline is **not**
cancellation of an injected port or proof that an operation did not happen.

## Quotas, errors and deployment boundary

S116 reuses the [wave-3 rate-limit service](rate-limits.md): the
process-wide 6,000-per-minute safety ceiling, the 120-per-minute unmatched
budget for wrong methods, unknown routes, `OPTIONS` requests that are not
preflights and early declared body/expectation rejections, and existing
caller/route quotas.

CORS preflights have their own quota (queue item `s116-preflight-quota`,
finding N4 of the 15 Dec independent review). Before this, every preflight
shared the process-wide unmatched bucket, so one client sending 120 junk
requests a minute made the preflight of every browser return 429. Now:

- A request is a preflight for quota purposes when it is `OPTIONS` with
  exactly one `Origin` and exactly one `Access-Control-Request-Method`.
  Missing or repeated values keep it on the unmatched budget.
- Each preflight spends a per-peer window under the route key
  `<preflight>`, 120 per 60 seconds (`LIMIT_POLICY_V1.preflight`), the same
  `ip-hash` bucket shape as an `ipRoutes` entry. Junk traffic never spends
  it, and a preflight never spends the unmatched budget either.
- The peer is the host's `rateLimits.ipHash` digest of the transport
  address when the host supplies one; a host may then tune the window as
  `rateLimits.ipRoutes["<preflight>"]`. Without a host hash, the limiter
  uses an HMAC-SHA-256 of the transport address under a random key made
  per limiter and never exported. Such digests cannot be joined across
  processes, restarts or other data. Forwarding headers are never read.
- A request with no peer identity (no transport address, or a host hash
  that fails) shares one window of the same size. A failing host hash
  never falls back to the raw address.
- An admitted preflight then also spends the anonymous process-wide share
  (the 6,000-per-minute ceiling). A preflight refused by its own window
  spends no shared bucket.
- Oversized-body and `Expect` preflights still get 413 and 417 before any
  adapter runs; they spend the preflight window, not the unmatched one.
- Abuse observations of preflights use the route `<preflight>` and carry
  only the host digest.

Without a host hash, the default key groups an IPv6 peer by its /64 prefix,
and maps an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) to its IPv4
address. Different spellings of one address, and IPv6 zone ids, do not
make new peers.

Limits: a client with many IPv4 addresses or many IPv6 /64 prefixes gets one
window per address or prefix, bounded only by the anonymous ceiling. Each
such peer is one `<preflight>` bucket in the limiter's store, kept until the
store prunes it once per 60-second window, so the bucket count grows with the
number of distinct peers seen in a window. A refused peer keeps its bucket.
With a host `FileBucketStore`, every preflight rewrites the whole snapshot,
which holds all of those buckets. Behind a proxy, a host sees only the proxy
address, so it should supply its own `ipHash`.

Admitted specialized adapters retain their existing verified-credential,
principal and anonymous quota selection. A transport refusal is not a new quota
namespace. Standard 429 responses retain the quota and Retry-After headers.
Failures at the HTTP parser before a trustworthy request exists cannot be
attributed to a route or principal and do not enter application quota
dispatch.

Unexpected sync or async application failures have a fixed `internal`
error with a request-correlated public envelope rather than a stack trace,
path or exception text. Transport denials use public `bad_request`
envelopes at the appropriate HTTP status (including 413, 417, 405 and 408).
Parser failures receive a generic 400, 431 for oversized headers or 408
for a parsed timeout, with common security headers and connection closure
when safe to send; otherwise the socket is destroyed. No raw parser bytes
or exception data are reflected in these envelopes. Existing typed domain
errors and missing/frontier denials retain their public contract.

S123 localizes server-generated public error messages using the
[@bark/i18n catalogues](../packages/i18n/README.md). A host may provide
`localePreference(req)` on `ServerOptions`, a synchronous lookup of the
already verified user's preference. It must not trust an asserted identity
or add an authorization grant. If no supported preference is available,
the weighted `Accept-Language` header is used, then English. The locale
is scoped to the request, including asynchronous adapter work. Error
responses carry `Content-Language`, append `Accept-Language` to `Vary` and
remain non-cacheable. Parser-level errors have no trusted request and use
English. Public error codes, request-correlation contracts, statuses and
denials are not translated. Stored idempotent errors use canonical
English; only known public messages are rendered for the current request.
Swedish text is a machine draft, awaiting editorial review.

The example `scripts/serve.mjs` is a localhost development assembly;
defaults are deny CORS, no HSTS, and the finite transport bounds. A host
composing `createServer` can set the above options explicitly in its
trusted configuration. Reverse proxies must preserve these controls,
enforce comparable or tighter limits on their own request stream, preserve
`Vary` when caching, provide their own safe errors for requests refused
before reaching Bark, and not insert wildcard or conflicting CORS headers
or strip CSP. Connection/concurrency capacity across processes, fleet quota
coordination, TLS operation, end-to-end timeout behavior and resource
sizing require separate deployment evidence. No production readiness is
inferred from these tests.

## Verification

Offline unit and loopback HTTP tests in `packages/server/test/` cover the
header policy, CSP, configuration validation, CORS, canonical method
resolution, body/header/time bounds, error envelopes and quota interactions.
The renderer's text-escaping regressions are in
`packages/tokenpage/test/html-hardening.synthetic.test.ts`. All are included
in the normal compiled `npm test` suite and use synthetic fixtures; none
is qualification evidence for a live service. Existing API and route
contract tests remain part of the check. See
[S116 handoff](handoff/wave4-116-server-security-hardening.md) for the exact
tests and verification disposition.
