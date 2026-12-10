# @bark/auth

This is the package README for [@bark/auth](../../../packages/auth/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Verify API access and scope and model wallet-proof-based Telegram account bindings.

## Public API

The [package manifest](../../../packages/auth/package.json) identifies the [public source entry](../../../packages/auth/src/index.ts).
`KeyStore`, `Verification`, `verifyBindingProof`, `TelegramBindingStore` and `FileTelegramBindingStore` expose reference authentication, proof verification and binding storage contracts.

## Stability

Whole-path protected legacy reference. Authentication is not financial consent or wallet-signing authority. Owner/provider policy and independent review remain necessary for any deployed integration; use synthetic proof fixtures only.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md)
for upstream and related review obligations.

## Tests

Offline key-verification, wallet-proof, binding-store and binding-lifecycle tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/auth/dist/test/*.test.js
```

## Further reading

- [api keys](../../api-keys.md)
- [frontier/wallet signing](../../frontier/wallet-signing.md)
- [frontier boundary](../../frontier-boundary.md)
