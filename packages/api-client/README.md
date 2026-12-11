# @bark/api-client

## Purpose

Standalone, zero-dependency TypeScript client for the Bark HTTP contract.
Generated operation and wire types come from `docs/openapi.json`. After an
intentional server contract change, build the API package and run
`node scripts/openapi.mjs --write` to regenerate both the document and the
client. To regenerate just the client from the existing document, no build
is required:

```sh
node scripts/gen-api-client.mjs --write
node scripts/gen-api-client.mjs --check
```

The offline `api-client-drift` gate in `npm run check` compares the generated
source byte-for-byte. The existing OpenAPI gate continues to verify the route
and wire definitions and enforce compatibility against committed contracts.

## Public API

The [public source entry](src/index.ts) exports `BarkApiClient`,
`ApiClientError`, `FetchTransport`, `schemaProblems`, generated wire types
and `readOperationIds` (route template to named method). Every documented
GET has an operationId-named method, with matching `Request` and `Response`
type aliases, including all ten R1 and eleven R2 view-model routes.

```ts
import {
  BarkApiClient, ApiClientError, type GetV1ViewsR1DiscoveryResponse,
} from "@bark/api-client";

// A caller-owned fetch transport supplies HTTP authentication when necessary.
// There is no credential, signing or transaction argument on client operations.
const client = new BarkApiClient("http://localhost:3000", fetch);
const health = await client.getHealth();
const discovery: GetV1ViewsR1DiscoveryResponse =
  await client.getV1ViewsR1Discovery({
    query: { mode: "paper", commitment: "finalized", limit: 20 },
  });
const project = await client.getV1ViewsR1ProjectByProjectId({
  params: { projectId: "synthetic-project" },
  query: { mode: "paper" },
});
const account = await client.getV1ViewsR2PaperAccount({
  query: { mode: "paper" },
});
// The generic request API also remains supported.
const candles = await client.request("GET /tokens/:mint/candles", {
  params: { mint: "synthetic-token" },
  query: { interval: "1m" },
});
```

Generic operation names are the exact HTTP method and registered route
template. Named methods are thin, typed wrappers over the same request path.
TypeScript checks path/query/body fields; the runtime validates closed inputs,
serializes only documented fields and checks the returned status, media type,
declared response headers and wire schema. An
`ApiClientError` exposes a stable public error code, HTTP status and optional
request ID. A failure to parse/validate a response is distinct from an API error
or transport failure. There are no automatic retries. The error's typed
`kind` classifies both `upstream_unavailable` and `transport-failure` as
`unavailable` and preserves the explicit `compliance-pending` refusal;
its original `code`, status and request ID remain available.

Successful HTTP responses may contain unavailable, stale or partial
observations rather than usable data. Use `readModelError(view)` to obtain
a typed `ReadModelError` (with the unchanged view) or null; it does not
infer compliance from a presentation state or throw away partial data.

```ts
import { ApiClientError, readModelError } from "@bark/api-client";

try {
  const view = await client.getV1ViewsR2PaperAccount({ query: { mode: "paper" } });
  const issue = readModelError(view);
  if (issue) {
    // issue.kind: "unavailable" | "stale" | "partial"
    // Keep issue.view and its provenance when presenting the issue.
  }
  // Even a null issue does not establish freshness or permission.
} catch (error) {
  if (error instanceof ApiClientError && error.kind === "compliance-pending") {
    // Present a blocked state; do not retry to bypass the refusal.
  } else {
    throw error;
  }
}
```

### Cursor traversal

`paginateReadModel` is a bounded, pull-based async iterator for the three
view routes with a declared cursor: R1 discovery, activity and claims.
Each step yields the entire view (including evidence, freshness and action
state), plus a typed continuation; the helper does not merge or coerce
pages. Pass a positive `maxPages`. The route, parameters, mode, commitment
and filters stay fixed; only the opaque cursor changes.

```ts
import { paginateReadModel } from "@bark/api-client";

for await (const { view, continuation } of paginateReadModel(
  client, "GET /v1/views/r1/discovery",
  { query: { mode: "paper", commitment: "confirmed", limit: 20 } },
  { maxPages: 3 },
)) {
  // Render view.data and its evidence as returned.
  // continuation.kind: "next", "end", "unavailable", "stale",
  // "partial", "limit", or "repeated-cursor".
  // Only "next" continues automatically. "limit" retains the resume cursor.
}
```

`end` means that the observed collection reported no continuation, not
that every panel is complete or fresh. Missing evidence is not an empty
page. R2 views do not declare cursors; other read routes retain their
individual typed query parameters. Activity and claims pagination reads
recorded receipts only, never entitlement or execution authority.

The only forwarded POST is `POST /launchpad/projects`, which records a draft.
It accepts the documented draft configuration, a matching mode and an
idempotency key; replay uses the same caller-supplied key. Social and listing
administration writes are not exposed. The launchpad consent and claims routes
and legacy order creation are explicitly represented as local
`FrontierPending` results: no request is sent, no financial authority is
accepted, and no transaction is constructed or signed.

Money amounts preserve exact decimal strings; asset identity and decimals are
included when provided by the server. Legacy scalar amounts without independent
denomination metadata are not converted or assigned invented precision. Raw
persisted trade payloads and heterogeneous model evidence values are unknown
until interpreted with their applicable evidence contract. Use
`parseBaseUnits(units, domain?)` for a documented integer string:
the default domain is signed; choose `"unsigned"` or `"positive"` if the
wire schema requires it. It rejects noncanonical input rather than
coercing it through JavaScript numbers.

```ts
import { parseBaseUnits } from "@bark/api-client";

// Synthetic example, not an observed amount.
const units = parseBaseUnits("9007199254740993123", "unsigned"); // bigint
```

The parser does not assign denomination, compute a price or convert a
decimal display amount. Unknown or
unavailable evidence is not a zero balance or an authorization.

## Stability

The OpenAPI contract describes existing scaffold/read behavior, not production
readiness or permission to trade.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F3, F5, F9.
See the [frontier TODO registry](../../docs/frontier-todos.md) for exact source
and test sites and the [frontier design index](../../docs/frontier/README.md)
for acceptance limits. Financial effects remain locally denied.

## Tests

Offline synthetic HTTP fixtures verify operation inputs, blocked operations,
response schemas, error classification and release 1/2 read contracts. The
integration workspace also exercises the real in-process read handlers with
synthetic stores, not fixture-only responses.
From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test --test-reporter=tap packages/api-client/dist/test/*.test.js
npm run test:system
node --test --test-reporter=tap scripts/gen-api-client.synthetic.test.mjs
```

## Further reading

- [HTTP API](../../docs/http-api.md)
- [OpenAPI contract](../../docs/openapi.json)
- [API changelog](../../docs/api-changelog.md)
