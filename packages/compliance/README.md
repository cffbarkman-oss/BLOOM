# @bark/compliance

## Purpose

Expose synthetic-only eligibility evaluation, privacy request and retention policy ports with explicit review-required states.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`loadEligibilityMatrix`, `evaluate`, `reviewRetention`, `PrivacyRequests`, `PrivacyTombstones`, `SyntheticPrivacyStore` and `PRIVACY_STORES` describe eligibility, lifecycle and inventory contracts.
`reconCompliance` and `requireReconCompliance` with `CompliancePendingError`
provide the Q05 restricted-publication and privacy refusal boundary. See the
[generated hook inventory](../../docs/compliance-hook-sites.md).

## Stability

Fail-closed scaffolding, not legal advice or an approved policy. Q05 legal basis, holds, retention, disclosure and erasure are unresolved; source records are retained where decisions are absent. A synthetic result or tombstone is not verified production purge.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F14.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline synthetic eligibility, retention and export/deletion state tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/compliance/dist/test/*.test.js
```

## Further reading

- [compliance plumbing](../../docs/compliance-plumbing.md)
- [privacy data map](../../docs/privacy-data-map.md)
- [frontier/compliance](../../docs/frontier/compliance.md)
