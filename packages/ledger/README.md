# @bark/ledger

## Purpose

Define append-only journal, entitlement, accrual, claim receipt, and segregated fund-class records with evidence-qualified status queries.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`LedgerRecord`, `FundClass`, `LedgerReadStore`, `InMemoryLedgerStore`, `FileLedgerStore`, `claimStatus`, `createClaimStatusQuery` and `canClaim` are public entries. The development-only `@bark/ledger/harness` export provides the property harness.

The separate `@bark/ledger/test-kit` subpath exports development-only test
adapters; it is not the shared recon public index for frontier implementations.

## Stability

Record/status scaffold only. Authoritative accrual, split, eligibility and claim settlement operations deny or throw while pending F5/Q03. A persisted entitlement or receipt is not proof of paid funds or an authorization. Fund classes remain distinct.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F5.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline record schema, persistence/conflict, status, fund classes, deny stubs and development-only contract harness tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/ledger/dist/test/*.test.js
```

## Further reading

- [ledger](../../docs/ledger.md)
- [ledger stability](../../docs/ledger-stability.md)
- [frontier/claims ledger](../../docs/frontier/claims-ledger.md)
- [frontier contract kits](../../docs/frontier-contract-kits.md)
