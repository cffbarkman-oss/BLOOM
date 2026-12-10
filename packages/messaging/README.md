# @bark/messaging

## Purpose

Private pull-only project rooms, gated memberships, direct-message requests and auditable moderation. See [social-messaging.md](../../docs/social-messaging.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `MessagingService`, `MessagingBackend`, `MessageModerationService`, `evaluateGate` and the message, room and grant contracts; `@bark/messaging/test-kit` is for fixtures.

## Stability

Private 0.1.0 workspace; Local reference service; unavailable holder/identity evidence cannot confer access. External delivery, real identity and policy qualification remain pending. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F14. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/messaging/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
