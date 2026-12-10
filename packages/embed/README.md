# @bark/embed

## Purpose

Verify partner-scoped signed chart-widget parameters and provide the legacy render-state contract.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`EmbedPolicy`, `EmbedRequest`, `EmbedResult`, `canonicalPayload`, `verifyEmbed` and `embedRenderState` are representative entries.

## Stability

Reference parameter checks, not an installed endpoint or browser framing control. Integration must enforce current partner policy and framing restrictions separately. Widget state is read-only; no wallet connection or trade authorization follows from verification.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Offline schema, verification, expiry and partner policy tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/embed/dist/test/*.test.js
```

## Further reading

- [embed widget](../../docs/embed-widget.md)
