# @bark/webhooks

## Purpose

Bounded, synthetic read-only webhook subscriptions, signed delivery, retries and private delivery logs. See [webhooks.md](../../docs/webhooks.md).

## Public API

The [public index](src/index.ts) exports the `WebhookService`, source adapters, signature helpers and constrained HTTP transport.

## Stability

Private 0.1.0 workspace. In-memory single-process test lane only, fail-closed outside the synthetic profile. No live delivery, money-event source or trading action is enabled.

## Frontier markers

F14: approved processing, retention and destination delivery policy and independent qualification remain open. See [the frontier registry](../../docs/frontier-todos.md).

## Tests

```sh
npm run build && node --test packages/webhooks/dist/test/*.test.js
```

Offline synthetic tests, including a loopback-only local receiver.
