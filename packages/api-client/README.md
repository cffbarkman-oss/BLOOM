# @bark/api-client

## Purpose

Standalone, zero-dependency TypeScript client for the Bark HTTP contract.
Generated operation and wire types come from `docs/openapi.json`; regenerate
that document **and** `src/generated.ts` with `node scripts/openapi.mjs --write`
after building the API package.

## Public API

The [public source entry](src/index.ts) exports `BarkApiClient`,
`ApiClientError`, `FetchTransport`, `schemaProblems` and generated wire types.

```ts
import { BarkApiClient, ApiClientError } from "@bark/api-client";

// A caller-owned fetch transport supplies HTTP authentication when necessary.
// There is no credential, signing or transaction argument on client operations.
const client = new BarkApiClient("http://localhost:3000", fetch);
const health = await client.request("GET /health", {});
const candles = await client.request("GET /tokens/:mint/candles", {
  params: { mint: "synthetic-token" },
  query: { interval: "1m" },
});
```

Operation names are the exact HTTP method and registered route template.
TypeScript checks path/query/body fields; the runtime validates closed inputs,
serializes only documented fields and checks the returned status, media type,
declared response headers and wire schema. An
`ApiClientError` exposes a stable public error code, HTTP status and optional
request ID. A failure to parse/validate a response is distinct from an API error
or transport failure. There are no automatic retries.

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
until interpreted with their applicable evidence contract. Unknown or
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
response schemas, error classification and release 1/2 read contracts.
From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/api-client/dist/test/*.test.js
```

## Further reading

- [HTTP API](../../docs/http-api.md)
- [OpenAPI contract](../../docs/openapi.json)
- [API changelog](../../docs/api-changelog.md)
