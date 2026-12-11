# @bark/notify

## Purpose

Turn observed domain events into synthetic notification intents, private inbox entries and preferences. See [notifications.md](../../docs/notifications.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `NotificationEngine`, `NOTIFICATION_RULES`, `parsePreference`, `projectionNotificationEvent` and disabled external channel adapters.

## Stability

Private 0.1.0 workspace; Synthetic/pull-only; missing access or consent is not delivery permission. Email, push and webhooks remain disabled pending qualification. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F14. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/notify/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
