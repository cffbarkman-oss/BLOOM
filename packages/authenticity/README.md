# @bark/authenticity

## Purpose

Represent creator-signed token authenticity claims with a canonical message and verification result.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`CreatorClaim`, `claimMessage`, `ClaimFailure` and `verifyClaim` define the document and verification surface.

## Stability

Reference cryptographic document contract, not a trusted registry or on-chain anchoring service. A valid signature is not independent evidence that the asserted token, identity or website is authentic. No deployed key-rotation or revocation service is established.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Offline canonicalization and synthetic signature verification cases, including invalid creators and stale claims.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/authenticity/dist/test/*.test.js
```

## Further reading

- [authenticity](../../docs/authenticity.md)
- [frontier/wallet signing](../../docs/frontier/wallet-signing.md)
