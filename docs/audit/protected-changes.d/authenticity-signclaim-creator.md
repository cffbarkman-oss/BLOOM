# authenticity-signclaim-creator: signClaim signs only for the creator its seed belongs to

This is queue item `authenticity-signclaim-creator`, graded C4 CRITICAL. Charlie approved it on 27 Dec 2026.
It changes `packages/authenticity/src/claims.ts`, a file that holds a protected region.
No protected region itself changes, so the table at the end of this file has no rows.

## What changed

`signClaim` now derives the public key of the seed and compares it with `claim.creator`, as 32 bytes.
If they differ, or if `claim.creator` is not a base58 public key, it throws a `TypeError` and signs nothing.
Each signed field is read once, in the order of `claimMessage`, as before.
Those values are checked, signed and returned.
They include fields that an object spread skips, such as a class getter.
Before this change those fields were signed but missing from the returned claim.
For a matching key, the signed bytes and the signature do not change.

## What did not change

`verifyClaim`, `claimMessage` and the exports of the package are untouched.
Both protected regions of this package keep the digest recorded by an earlier row:

| Protected region | Digest now | Recorded in |
| --- | --- | --- |
| `packages/authenticity/src/claims.ts#verifyClaim` | `4ad80fb048d5d38a4055991509d37a57f27dc2986a76217476a0c351f9f0ad7b` | `prot-14-g6-invariants.md` |
| `packages/authenticity/test/claims.test.ts#a signed claim verifies against its own creator` | `dba920d86190ef5e2fd721b850b2e0898095000006eebfccd37d102e101a17f5` | `../protected-changes.md` |

A second row for either digest would fail `scripts/check-protected.mjs` as a duplicate approval.
`signClaim` is not a protected region. A row that names it would fail as an unknown region.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
