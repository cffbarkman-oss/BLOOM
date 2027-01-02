# Outbound webhooks (synthetic reference)

`@bark/webhooks` provides owner-scoped management and an explicit worker tick
for read-only event notices. The HTTP host must explicitly bind a synthetic
backend and the authenticated read credential to a principal with a separate
webhook write grant. HTTP cannot submit events or invoke the worker. No app,
chain, trading, wallet, money-event or order action is wired to this service.
The existing `@bark/notify` external delivery intents remain disabled.
Non-test profiles refuse through the existing F14 publication compliance gate.

## Subscription and delivery contract

Endpoints (all under `/v1/webhooks/subscriptions`; see the generated
[OpenAPI contract](openapi.json)):

| Method | Suffix | Operation |
| --- | --- | --- |
| GET | (none) | List own subscriptions |
| POST | `/create` | Create; return signing secret once |
| GET | `/:subscriptionId` | Read own subscription |
| POST | `/:subscriptionId/update` | Replace destination and scopes |
| POST | `/:subscriptionId/delete` | Delete own subscription and its local queue/logs |
| GET | `/:subscriptionId/deliveries` | List own delivery attempt logs |

Create/update accepts exactly `url` and a nonempty array of distinct scopes.
The only scopes are `project.observed`, `listing.status.changed`, `alert.fired`.
Create is a separate operation each time, not a returned-secret replay operation;
HTTP management rejects query parameters and `Idempotency-Key` request headers.
The delivery idempotency protocol described below is independent of this.
An unknown or other-principal subscription is not available. Create/update/delete
require the trusted webhook write grant in addition to a valid read credential.
There is no administrator bypass or HTTP event-ingress route. Responses are
non-cacheable; a creation response must be received/stored securely by the owner.
Do not put credentials, personal data or bearer tokens in destination URLs or
logs. There is no recovery or retrieval of the signing secret. If it is lost or
its custody changes, delete the subscription and create a new one. Updating a
URL retains the same secret; only update within the same receiver trust domain.
In-flight update/delete is refused until the outstanding request settles; an
already sent notification cannot be recalled. Pending envelopes from older
subscription versions are cancelled rather than redirected to the new destination.

Only a change of the URL or of the scopes starts a new version. An update with the
same URL and the same scopes, in whatever order, changes nothing at all. The version,
the queue and the logs stay as they are. A host that did not receive the answer to an update
can therefore repeat it safely, as long as no other update was made in between. A
repeat is still refused while a request is in flight, like every update.

A synthetic process instance generates a private random derivation key in
memory. HMAC-SHA256 of a domain-separated subscription UUID yields a distinct
43-character unpadded base64url signing secret. The subscription row retains
only its SHA-256 digest; the signer re-derives and checks it before an attempt.
The digest is not itself the signing key. The derivation key, digest, raw secret,
request signatures and response content never appear in listing/log responses.
Nothing is persisted to disk, and there is no key configured in the repository.
A qualified durable signer/secret lifecycle is a separate design obligation.

## Trusted event sources

Use the exported adapters, not arbitrary caller-supplied payloads:

- `projectObservedWebhookEvent`: existing finalized synthetic launch notification
  projection; does not mistake trades, generic lifecycle stages, migrations or
  wallet observations for new project discovery.
- `listingStatusWebhookEvent`: actual synthetic listing workflow's retained
  decision or removal occurrence; not a mere submission, review start or appeal.
  This is a neutral status-record change signal, not asserted availability or
  completion of a financial effect. A consumer reads the current listing status
  through its separately authorized read API.
- `alertFiredWebhookEvent`: known, non-duplicate fired rule outcome from the
  alert engine with trusted synthetic source binding and original event time;
  not a suppressed alert or a raw trade event.
- S118 `WebhookService.enqueueMarketAlert(fire, now)`: with an explicit
  `marketAlerts: notifications` engine binding, resolves the exact current
  synthetic owner/rule firing and its notification preference receipt.
  The event remains in the `alert.fired` scope, reserved source IDs
  `market-alert:<hex>` mark only this new path. There is no generic adapter
  fallback or user-supplied recipient/link/copy.

The host supplies an exact source audience and a **current** view-access port.
`WebhookService.enqueue(event, now)` fans out only to subscriptions whose
owner is in the source audience, whose scope matches and for whom current
access is explicitly allowed. A missing port or the answer `false` is a refusal.
A check that throws, or answers anything other than `true` or `false`, means
"could not check". That never permits a send, but it is no refusal either.
Each attempt rechecks authorization and the current test profile; a refusal
cancels the delivery at once and an unavailable profile refuses work.

| Permission answer | While queueing | Before an attempt |
| --- | --- | --- |
| `true` | Queued, if the owner has room | The send is attempted |
| `false` | Not queued | `cancelled` at once |
| Could not check | Not queued, nothing recorded | Stays pending and is checked again later |

An event that was not queued because of a failed check is no duplicate. The host
can enqueue it again under the same delivery ID. The returned count does not say
whether an owner was refused or could not be checked.

No amounts, raw alert content, receiver credentials, user lists, support data,
claim facts, trade or wallet instructions enter the delivered body. There is no
automatic live source binding; legacy listing/history or discovery observations
without explicit occurrence/audience provenance do not enqueue notices.

Every envelope (and every public subscription, source event and attempt log)
uses `synthetic: true`. Example illustrative payload fields (not qualification
evidence):

```json
{"synthetic":true,"deliveryId":"synthetic-delivery-id","eventId":"synthetic-event-id","kind":"project.observed","subjectId":"synthetic-project-id","observedAt":10}
```

S118 market events use the same envelope with two additional signed fields,
`message` (fixed neutral observed-market status) and `sourceHref` (relative
read-only data source path). Legacy project/listing/alert envelope bytes do
not change. The host must ingest the actual firing into its bound synthetic
notification engine before enqueue, establishing an opted-in immediate
webhook receipt; there is no external delivery from the disabled outbox.
Missing opt-in, quiet-hours or digest suppression on original intake is
not replayable later. The current preference, quiet hours, current owned
firing and general host authorization are checked again at every attempt.
An attempt outside the eligible time is cancelled, not deferred, even when the
host check fails at that moment. A failure of the notification engine itself
means "could not check". Removing
or replacing a rule, tombstoning the owner, or losing the retained occurrence
withdraws queued payloads and private logs on inspection
or worker processing. Already delivered or in-flight receiver copies cannot
be erased by this process. The source link is a reference, not authorization
to the destination view or a suggestion to trade.

## Signature and receiver obligations

The JSON body is stable across attempts. Three headers define the wire protocol:

- `Idempotency-Key`: deterministic delivery identifier, the hash of subscription
  ID plus source event ID. The identical identifier is inside the signed body.
- `X-Bark-Timestamp`: decimal integer Unix seconds of this attempt
  (see [Signing time](#signing-time)).
- `X-Bark-Signature`: `v1=` followed by the lowercase hexadecimal HMAC-SHA256
  of UTF-8 `timestamp + "." + exactBody`, keyed by the shown-once **text** secret
  (do not decode that string to bytes).

`verifyWebhookSignature` checks syntax, time (no future timestamps and at most
300 seconds old, inclusive), and constant-time MAC equality over the exact
unparsed body. Verify it **before** parsing or acting. Check the synthetic marker
and intended event schema, check header/body identity agreement, and atomically
record/deduplicate the authenticated body `deliveryId` before acknowledging or
applying a read-model refresh. A replay inside the time window is otherwise
indistinguishable from a legitimate retry; a timestamp alone is not once-only
processing. Keep the receiver's dedupe history under its approved policy, for as
long as the host may still send or enqueue the event. The sender's own history is
shorter (see [Finished deliveries and duplicates](#finished-deliveries-and-duplicates)).
The receiver must not act on transaction or trading
instructions from a webhook. A valid signature attests the synthetic sender
secret, not the truth or qualification of any market observation.

### Signing time

Every attempt gets its own signature. The body and the delivery ID stay the same.
The host chooses the time that is signed:

| Host call | Signed time, also sent as `X-Bark-Timestamp` |
| --- | --- |
| `runDue(now, { clock })` | A fresh `clock()` reading for each delivery the tick handles, just before its permission check and send |
| `runDue(now)` | The tick's `now` for every attempt of that tick |

Pass `clock` whenever a send can take real time. A tick sends one delivery after
another. Without `clock`, a slow receiver therefore ages the signatures of all later
sends in that tick, and a receiver refuses a signature older than 300 seconds.

`clock` must return whole Unix seconds from the same time source as `now`. The same
reading stamps the attempt's log entry and starts its retry delay. If `clock` throws,
returns an invalid time or goes backwards, `runDue` then rejects before that send. That
delivery stays due, and deliveries already sent in the tick keep their outcome. A later
`enqueue` or `runDue` is refused if its `now` is earlier than the last reading.

## Worker, retries and logs

The host explicitly calls `runDue(now)` with trusted simulated Unix seconds.
No timer or background worker is started. The default instance has no installed
transport; tests can inject an offline transport or opt into the built-in
literal-loopback mode. A single tick claims a bounded batch (default 100),
serially attempts due rows and returns the attempted-send count, not successes.
Concurrent ticks do not start a second attempt. A repeated event is recognised only
while its earlier delivery is retained (see
[Finished deliveries and duplicates](#finished-deliveries-and-duplicates)).
Updates that change the URL or the scopes invalidate old queued versions rather than
re-deliver them. A deleted subscription has no
remaining delivery records. A new subscription is a new dedupe namespace.

Only a complete 2xx response counts as delivered. A failure, non-2xx or unknown
transport result retries with equal jitter: for attempt `n`, compute the capped
exponential delay `min(maxDelay, baseDelay * 2^(n-1))`; choose an integer between
its rounded-up half and the cap, inclusive. Defaults are five attempts, ten
seconds base, and 300 seconds cap. The final unsuccessful attempt is logged as
`dead-letter`; it is not automatically replayed. A revoked/stale envelope is
`cancelled`. Each log contains the event/delivery ID, kind, attempt ordinal,
synthetic flag, attempt timestamp, outcome and only a known numeric HTTP status
(no URL, remote error text, body, secret or signature). No status means unknown,
not status zero. A cancellation before any transmission records attempt zero.
Retries are at-least-once deliveries, not exactly-once network effects.

A due delivery whose permission check gives no answer is not sent. It stays
pending: it keeps its place in the queue and its delivery ID, and it is checked
again after the same growing delay as a failed send. Its log says `retry` and
repeats the number of sends so far (zero before the first send), without a
status. The fifth such check in a row cancels the delivery. A positive answer
restarts that count, and `maxAttempts` counts sends only.
`cancelled` therefore means "will not be sent". It does not prove a refusal: the
fifth unanswered check, a changed URL or scope and a refusal all end that
way. After four such `retry` entries in a row, the log alone cannot tell a
refusal from a fifth check without an answer.

Like a send, an unanswered check uses up one of its owner's places in the tick.
An owner has `maxPerOwner` places, ten by default. While that number is below the
batch size, one owner's failing checks cannot use up the batch, and deliveries of
other owners still go out in the same tick.

### Finished deliveries and duplicates

A delivery is finished when its log ends with `delivered`, `dead-letter` or `cancelled`.
Finished deliveries are kept in memory with their logs, but only within both of these limits:

| Limit | Value | When a row is dropped |
| --- | --- | --- |
| Finished deliveries per subscription | 100 | At once when one more finishes; the one that finished first goes |
| Age since the last log entry | 86,400 seconds (one day) | At the next `enqueue` or `runDue` once that age is reached; no timer runs |

These limits never drop a pending delivery. Deleting the subscription or withdrawing
a market alert removes rows earlier.

While a delivery is retained, enqueuing its event again for that subscription queues
nothing, and the same event ID with a different body is refused. The one exception is a
delivery that was still waiting when an update changed the URL. It is cancelled, and the
host can enqueue that event once more for the new URL.

After a finished delivery is dropped, the service no longer knows the event. Enqueuing
it again sends it again, with the same delivery ID and `Idempotency-Key`. Its old log
entries are gone, and a different body for that ID is no longer noticed. Only the
receiver's own history can then recognise the repeat.

### Capacity

The in-memory prototype has hard limits for subscriptions, pending deliveries,
attempts and batch size. `maxDeliveries` (default 1,000) counts pending deliveries only.
Each owner with a subscription has an equal share of it. New deliveries that do not fit
into their owner's share are not sent: they are logged as `dead-letter` with attempt zero.
Other owners' deliveries of the same event are still queued. If no owner has room, or
the whole queue would exceed `maxDeliveries`, the call is refused and queues nothing.
Overflow never drops a pending delivery.

One owner can hold at most 20 subscriptions, or `maxSubscriptions` if that
is smaller. All owners still share `maxSubscriptions` (default 100). A create
over either limit is refused and changes nothing. Updating needs no free place,
and deleting a subscription frees one.
There is no durable queue, persistence, cross-process claim, approved
retention policy or recovery after process restart; a restart loses all records.
Logs are private and only cover this service's own records, not delivery
acknowledgements from other systems. Time windows and caps are test mechanics,
not owner-approved operational service or retention policy.

## Destination protection

Outside the explicit test exception, only HTTPS destination syntax is admitted.
URL validation rejects ambiguous URL forms, credentials, fragments, special
hostnames and non-public literal addresses. Before a send the transport resolves
the hostname, checks **all** returned addresses for permitted public unicast
(IPv4 and IPv6, excluding private, loopback, link-local, metadata and other
special-use/transition ranges), copies the checked result and dials its checked
numeric address directly. TLS verification and HTTP Host retain the original
host; redirects and connection reuse are disabled. A fresh check happens at each
attempt; no unchecked second DNS lookup is used for connection. Requests,
responses, header sizes and overall duration are bounded. Transport errors have
fixed redacted codes and response content is discarded. This does not qualify
host firewalls, routing, address translation, DNS or external egress deployment.

For the local receiver test lane only, explicitly configure `syntheticLocal: true`
and a literal HTTP loopback destination. This transport refuses external DNS
and public connections. The separate HTTPS transport implementation is tested
with pure address classification and injected resolution only, not with an
external request. The publication compliance gate is checked before resolution
and connection. The worker is not bound to any running production service.

## Run the offline tests

```sh
npm run build && node --test packages/webhooks/dist/test/*.test.js
```

The suite includes a local synthetic receiver, HMAC/timestamp verification,
retry/redrive identity, permission and capacity refusal, source and IP policy
checks. The standard system suite exercises authenticated HTTP management and
OpenAPI contracts. No external network, funds, keypair or chain operations are
needed. No synthetic test qualifies production release or the owner decisions
Q05 (disclosure, destination and retention) and Q08 (durable store and replay).
