# @bark/alerts

## Purpose

Evaluate event-stream alert rules (first-touch, value thresholds and throttling), maintain bounded watch state, and produce delivery previews or dispatch outcomes.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`AlertRule`, `evaluateAlert`, `BoundedSeenSet`, `deliver` and `LiquidityWatch` cover rule evaluation, state and delivery. The same entry exports context-based proposals and graduation, spread, liquidity and sentiment alert helpers.

The separate `@bark/alerts/test-kit` subpath exports development-only test
adapters; it is not the shared recon public index for frontier implementations.

## Stability

Reference alert and local delivery primitives. Network channels require explicit host wiring and injected transports; dry-run preview is not provider qualification. An observation or alert is not proof of risk, absence of risk, or authority to trade.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Faked transports, first-touch/replay, liquidity state recovery, malformed inputs and alert dispatch outcomes.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/alerts/dist/test/*.test.js
```

## Further reading

- [alerts](../../docs/alerts.md)
- [alerts delivery](../../docs/alerts-delivery.md)
- [alerts dry run](../../docs/alerts-dry-run.md)
