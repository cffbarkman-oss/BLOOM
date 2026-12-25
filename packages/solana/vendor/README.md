# Vendored code in @bark/solana

Recorded under [ADR 0015](../../../docs/adr/0015-open-source-code-adoption.md).

## libsecp256k1/jacobi.ts

| | |
| --- | --- |
| Upstream | [bitcoin-core/secp256k1](https://github.com/bitcoin-core/secp256k1), tag `v0.8.0` |
| Commit | `6e2c8bc4ecdc6e71dbe7a368f360d8d453ce435d` |
| File | [src/modinv64_impl.h](https://github.com/bitcoin-core/secp256k1/blob/6e2c8bc4ecdc6e71dbe7a368f360d8d453ce435d/src/modinv64_impl.h), SHA-256 `1254dc7ea941fc4d4ef0a85eed80db58d9e2647a8b8d19238d6afc048d63764d` |
| Licence | MIT, read from [COPYING](https://github.com/bitcoin-core/secp256k1/blob/6e2c8bc4ecdc6e71dbe7a368f360d8d453ce435d/COPYING), SHA-256 `a735999c7e5649df6fcda6fb06ab97435851c392b1b93494ae8725f37441632f`; kept word for word as [LICENSE](LICENSE), see below |
| Notices | Copyright (c) 2013 Pieter Wuille (`COPYING`); Copyright (c) 2020 Peter Dettman (file header) |
| Retrieved | 2026-12-26 |

**Why it is here.** The file was first written as Bark's own version of a
published method (Bernstein-Yang safegcd with Jacobi tracking). Review then
compared it with upstream. The batch loop matches
`secp256k1_modinv64_posdivsteps_62_var` almost statement for statement, and
the code around it follows `secp256k1_modinv64_update_fg_62_var` and
`secp256k1_jacobi64_maybe_var`. It is therefore recorded as an adaptation.
The upstream hash is of the file it was compared with. No upstream file is
copied whole.

**LICENSE.** The words are exactly those of upstream's `COPYING`. Only the line
breaks differ: two of upstream's lines have a word count that the secret scan
reports as a possible seed phrase, so the paragraphs use the line breaks of
`packages/bags/idl/LICENSE`. The hash above is of the file as retrieved.

**What differs from upstream.**

- TypeScript instead of C. The modulus is fixed to 2^255 - 19, not a parameter.
- Ten 26-bit limbs in a `Float64Array` and 26 steps per batch, instead of five
  62-bit limbs and 62 steps. Carries use exact number division instead of
  128-bit integers. `toLimbs` is Bark's own.
- The low words are 32-bit integers holding limbs 0 and 1.
- One formula cancels up to 6 low bits in every step. Upstream uses a separate
  4-bit formula when `eta` is not negative.
- At most 64 batches of 26 steps (1,664), instead of 25 of 62 (1,550). As
  upstream, 0 means "not decided"; the caller then uses Euler's criterion.
- The length shrinks by as many zero top limbs as there are, not one per batch.
- Upstream's `VERIFY_CHECK` assertions are left out. The comments are Bark's own.
