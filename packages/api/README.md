# @bark/api

## Purpose

Define the HTTP route catalog and wire contract for the legacy read surfaces, release 1 launchpad, release 2 marketplace and related backends. This package does not run an HTTP listener.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`ROUTES`, `matchRoute`, `WIRE_SCHEMAS`, `WIRE_ROUTES`, `paginate`, `LaunchpadEvidence` and `TokenBucketService` cover route matching, schemas, pagination, typed launchpad evidence and rate limits.

## Stability

Private scaffold contract; changes to the wire surface require the OpenAPI regeneration and compatibility gates. A route declaration or typed response is not evidence of provider, compliance or financial authority. Denials, unknown evidence and unavailable states are explicit.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F1, F2, F3, F4, F5, F6, F7, F8, F9, F14, F15.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Schema, pagination, route matching, rate-limit, hostile-input and read model contract tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/api/dist/test/*.test.js
```

## Further reading

- [api launchpad](../../docs/api-launchpad.md)
- [http api](../../docs/http-api.md)
- [openapi.json](../../docs/openapi.json)
- [rate limits](../../docs/rate-limits.md)
- [views r1](../../docs/views-r1.md)
- [views r2](../../docs/views-r2.md)
