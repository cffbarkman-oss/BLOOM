# The HTTP contract

The widget, the CLI and any future mobile client need the same routes. Written as three
interpretations of a README, they drift. Written as one table, they cannot.

packages/api holds the table: method, path, auth, rate limit and a one-sentence description per
endpoint. Nothing in it performs IO, so the contract is tested without a server and the server
cannot quietly diverge from it.

For the complete current contract, see the [generated API reference](api-reference.md)
and [OpenAPI document](openapi.json). The reference documents declared parameters, schemas,
availability restrictions and labelled offline contract-test examples; it does not grant
access or assert production readiness. See the [API changelog](api-changelog.md) for contract
changes and migration notes. After an intentional contract change, regenerate the OpenAPI
document first, then run `node scripts/gen-api-docs.mjs --write` and
`node scripts/gen-api-changelog.mjs --write`. Both support read-only `--check` and are included
in the offline aggregate gate. The changelog inventory is not a replacement for review of
breaking changes.

When the contract-test examples change, build and refresh them explicitly before
regenerating the Markdown:

```sh
npm run build
BARK_REFRESH_API_DOC_EXAMPLES=1 node --test --test-reporter=tap packages/integration/dist/test/openapi-contract.synthetic.test.js
node scripts/gen-api-docs.mjs --write
```

The refresh uses only synthetic in-process test fixtures; the default test run checks
the catalog without writing. Examples are evidence of that fixture execution only,
not observed network or deployment behavior.

---

## Routes

| Method | Path | Auth | Limit | Returns |
| --- | --- | --- | --- | --- |
| GET | /health | none | 600/min | liveness plus the indexer's last slot |
| GET | /tokens/:mint | none | 120/min | the token page view-model |
| GET | /tokens/:mint/candles | none | 120/min | candles for one interval |
| GET | /tokens/:mint/markers | none | 120/min | launch, fee, reserve and graduation markers |
| GET | /tokens/search | none | 60/min | search by mint, symbol or name |
| GET | /trades | none | 120/min | paginated trades, newest first |
| GET | /launches | none | 60/min | indexed mints by first-trade time, paginated (no status filter) |
| GET | /wallets/:address | key | 30/min | labels, clusters, realised PnL from deltas |
| POST | /orders | key | 20/min | a quote and an unsigned transaction |
| GET | /orders/:requestId | key | 120/min | the order lifecycle state |

Two auth modes only. Public reads carry no key, because a public chart that requires credentials is
not public. Anything touching a wallet identity or producing a transaction requires a key, because
those are the endpoints where abuse costs someone money.

---

## Pagination is a cursor, not an offset

An offset over an append-only stream is wrong the moment a new event arrives: page two repeats or
skips an item. A cursor names the last id returned, so the next page is stable regardless of what
landed in between.

Cursors are versioned, list-scoped base64url values so they survive being pasted into a URL.
Malformed or unrelated-route cursors return 400 `invalid_cursor`. A well-formed cursor for an
unknown position yields the first page rather than an error - a stale bookmark should not look
like a failure.

Limits are clamped to 1..200 with a default of 50. Clamping rather than rejecting means a client
that asks for 10,000 gets a page, not a validation error it will retry.

`GET /launches` pages observed first-trade summaries, not authoritative launch statuses.
The optional `nextCursor` continues the existing `{ launches, total, missing }` envelope.
The `status` query parameter is unsupported and returns 400 `bad_request`. See
[the read route details](read-routes.md#get-launcheslimitcursor).

---

## Rate limits are headers, not surprises

Every response carries RateLimit-Limit, RateLimit-Remaining and RateLimit-Reset. A client that
exceeds its window gets a 429 with the same code it would see anywhere else: rate_limited.

The window logic is pure and testable: consuming decrements, an exhausted window returns -1
remaining (so the caller knows it is over, not merely at zero), and a request after the reset opens
a fresh window.

---

## Errors carry a code and a request id

~~~json
{ "error": { "code": "not_found", "message": "no token with that mint", "requestId": "req-1" } }
~~~

An API that answers 200 with prose leaves clients parsing sentences to decide whether they
succeeded. The code is stable; the message is for humans; the request id ties the response to a
server log without asking the user to reproduce anything.

Every HTTP 401 response includes the non-sensitive `WWW-Authenticate: Bearer`
challenge, including legacy key routes. The JSON error envelope and rate-limit
headers are retained.

---

## What is not defined here

- **Implementation.** No server, no framework, no middleware. This is the contract; the runtime is
  a separate decision.
- **Versioning.** Path versioning is the plan when the first external consumer exists; adding it
  now would freeze a shape before anyone has used it.
- **OpenAPI generation.** The table is structured enough to emit an OpenAPI document, and that is
  worth doing when there is a consumer that wants one - not before.

---

## Tests

Twelve tests cover param extraction, method and path mismatches, the invariant that every route
declares auth and a limit, cursor round-trips, limit clamping, pagination with and without a next
page, unknown cursors, the error envelope, rate-limit headers including a negative remaining, window
consumption and reset.

---

## The trades envelope is a contract

`GET /trades` is the route a bot consumes most, and its envelope is deliberately small:

~~~json
{ "items": [ ... ], "nextCursor": "..." }   // when more remain
{ "items": [ ... ] }                         // when finished
~~~

Six contract tests pin it, and every assertion corresponds to a real consumer bug:

| Assertion | Bug it prevents |
| --- | --- |
| cursor present **only** when more remain | a cursor on the last page causes an **infinite poll** |
| cursor is **exclusive** | an inclusive cursor returns the same item twice |
| unreadable cursor returns a typed 400 | a malformed cursor silently restarts a list |
| cursor for an evicted item starts from the beginning | retention deletes a row and paging dies |
| limit clamped to 1..200 | `?limit=0` silently returns nothing |
| paging visits each item exactly once | the property the tests exist for |

That last test is the one that would catch a regression the others could miss: it walks the whole
set with a page size of three and asserts the concatenation equals the original list.

