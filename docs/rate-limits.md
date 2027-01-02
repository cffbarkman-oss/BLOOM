# Rate limits

Caller/route quotas sit below a separate process-wide safety ceiling.
All HTTP quotas live in the versioned [v1 policy](../packages/api/src/limit-policy.ts).
The route table, runtime and generated OpenAPI use the same policy.

| Caller | Window |
| --- | --- |
| all requests | one process-wide safety ceiling, 6,000 per minute |
| anonymous | one shared bucket per route, sized by the route's `rateLimit` |
| authenticated | own bucket per key and route, sized by the route's `rateLimit`; routes with an existing principal budget use the stable principal |

## Existing limits

The HTTP policy uses token buckets with full-window refill, preserving
the prior capacities, window duration and rollover. It does not replenish
tokens incrementally within an HTTP quota window.

For example, `/health` allows 600 per minute, independently of the public
trade-history quota. Rejected credentials use the anonymous route budget.
Unmatched requests share a 120-per-minute fallback. Route parameters do
not create new quotas.

The social adapter charges the matched route to the validated stable
principal before body input or idempotency reservation, including retries.
A verified credential without valid binding uses a separate credential
fallback. Key rotation preserves the principal quota. Search and
notifications use the same service.

The higher ceiling counts all requests, including refused requests.
Matching and admission keep their prior order.

Domain budgets retain exact rolling windows: project posting uses
`config/community.json` and messaging uses required host-supplied
account, room and request limits. The shared budget logic reads accepted
history, rather than replacing those journals with HTTP request counts.
Posting and messaging replay do not create a fresh domain charge.

## Store and identity boundaries

The shared service supports memory and local file-backed storage. Memory
is the default: restarting resets its buckets. To retain local state,
pass a `FileBucketStore` from `@bark/api` as `ServerOptions.rateLimits.store`.
Configure a trusted path on a local filesystem with atomic rename and
exclusive file creation. Contention and malformed state fail closed.
A crash can leave a lock that requires operator recovery after checking
for active writers. This is not distributed quota coordination. Policy
changes for persisted buckets require a reviewed migration.
The general service also offers continuous refill; HTTP retains its
discrete refill. Clock rollback does not grant early refill.
These are request budgets, not billing quotas.

The service supports principal IDs, verified key IDs and trusted IP
hashes. No raw presented credential, request URL or IP is a quota key.
The existing anonymous shared quota remains. Additional IP quotas are
unset by default; no number is inferred from missing policy. A host
enabling an IP quota must provide the trusted hash, not forward a
caller-controlled header. If an explicit IP cap applies but its hash is
unavailable, the request fails closed. Set `rateLimits.ipRoutes` by declared
`METHOD /route/template` (see `routePolicyKey`) and supply
`rateLimits.ipHash` to digest the transport peer address. This additional
cap never replaces the existing caller or anonymous route quota.

### One peer, one cap

Every per-peer bucket and every abuse signal names the peer in the same way:
route caps, the `<preflight>` window, a host hash and the built-in preflight key.

| Transport address | Peer | Text that `ipHash` receives |
| --- | --- | --- |
| IPv4 | that address | `192.0.2.1` |
| IPv4-mapped IPv6, dotted or hex (`::ffff:192.0.2.1`, `::ffff:c000:201`) | the IPv4 address | `192.0.2.1` |
| any other IPv6, in any spelling, with or without a zone id | its /64 | the first address of the /64, such as `2001:db8:1:2::` |
| missing, or not an IP address | none | `ipHash` is not called |

So a client that moves through its own /64 keeps one cap, and a dual-stack
listener does not give an IPv4 client a second one. The host hash gets this
text, not the raw socket text. It may group peers more widely, for example
by /48, but it cannot split one.

When a request has no peer, or `ipHash` throws or returns anything but 64
lower-case hex digits:

- a route with an explicit IP cap fails the request and spends no quota;
- a preflight spends one window that all such preflights share;
- an abuse signal gets no peer, so an anonymous failure is not recorded.

`ipRoutes` without `ipHash` is refused when the limiter is created. The
built-in preflight key never reaches an abuse record.

Limits: a client that holds several /64s, such as a whole /56 or /48, has one
cap for each. Translated IPv4 such as `64:ff9b::/96` counts as IPv6, so all
clients behind that prefix are one peer. In a durable store, IPv6 and mapped
peers start a new window once when a host upgrades to this rule.

## Abuse signals (records only)

The v1 policy has no default thresholds for repeated 401/403,
message-request spam or report flooding. Set `rateLimits.abuse` and the
private `rateLimits.recordAbuse` sink explicitly (TODO(policy)).
Completed requests provide observations; they do not establish identity
for unidentified traffic. Signal records use the configured
`throttle` or `flag-for-review` recommendation; they never ban a user
or alter moderation decisions. Auth failures count completed 401/403
responses; message-request and report signals count completed 2xx/429
responses on the registered send/report templates. These are request
observations, not findings of wrongdoing or counts of unique reports.
Each signal crosses its threshold at most once per subject and window.
Authenticated subjects use the selected bound principal or verified
credential ID. Anonymous auth failures require a trusted IP hash;
unknown subjects are not correlated. The private sink is best-effort
and independent of admission, and its failure does not change a reply.
No new product policy is inferred. See
[Social threats](social-threats.md) for consent and policy boundaries.

## Response

The API returns HTTP 429 with the standard `rate_limited` error envelope
and a positive integer `Retry-After` delay in seconds. The quota headers
identify the window where applicable. The response does not promise
authorization or acceptance after the delay. A recorded messaging denial
remains a denial on exact idempotency replay, even after its delay. Its
retry header describes timing for a new attempt, not a replay guarantee.
The persisted retry time uses the domain denial clock after body ingestion.
The legacy pure window helpers remain compatibility exports, not runtime
bucket storage.

## Tests

Offline tests preserve the exact method/template quota table, verify
isolation and fake-clock rollover, and pin bucket bounds, refill and
serialized consumption. They also send 500 addresses from one /64, two
neighbouring /64s and every mapped IPv4 spelling through each per-peer
path against a cap of 120. Ordinary HTTP contract tests check 429 headers
for the registered routes. These are not production volume benchmarks
or a distributed-store qualification.
