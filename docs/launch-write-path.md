# The launch write path

Five instructions in a specific order. The order *is* the safety property:

| # | Step | Why here |
| --- | --- | --- |
| 1 | create-account | an 82-byte account owned by the SPL Token program |
| 2 | initialize-mint | decimals, mint authority, **no freeze authority** |
| 3 | create-ata | the pool's token account |
| 4 | mint-supply | the entire supply, before any transfer is possible |
| 5 | revoke-mint-authority | irreversible; after this, nobody can mint, including Bark |

Revoking before minting produces a token with no supply. Minting after revoking is impossible. So
the plan is **generated, never hand-assembled**, and assertPlanOrder() rejects any arrangement where
the revoke is not last.

---

## Why no freeze authority

A launch that can freeze holder accounts is a launch with a switch that turns other people's balances
into permissions. The builder passes null, and the test asserts the encoded option byte is 0.

That single byte is the difference between a token and a promise.

---

## What is verified, and what is not

**Verified by test:** the byte layouts for create-account, initialize-mint (with and without a freeze
authority), set-authority with a null authority, mint-to, and create-ATA; u64 encoding and overflow;
base58 key decoding; the plan order; and the refusal of impossible parameters (zero supply, decimals
above 9, mint equal to payer).

**Not verified:** none of these bytes has been executed by a validator. Following the published
layout and succeeding on chain are different claims, and this package only makes the first. The
honest next step is a local validator run - solana-test-validator plus a scripted send - which would
convert every claim above from spec-derived to observed.

**Missing by design:** the Bark program's create-launch instruction. Its discriminator does not
exist until the program does, and inventing a constant for it would put a fabricated value in an
otherwise spec-derived file. The program lands first; the plan gains a sixth step then.

---

## What this does not do

- **Sign or serialize.** No key touches this package.
- **Send.** There is no RPC client here.
- **Compute rent.** The caller passes the mint account's rent; guessing it would be a number that
  silently breaks when rent parameters change.

---

## Tests

Eleven tests cover the encoders, their refusals, the five-step plan, its ordering invariant, and the
parameter validation. They run offline, like everything else in this repository.

---

## Wire format and signing

Message compilation and ed25519 signing live in the same package, with no SDK dependency:

- **compileMessage** groups keys the way Solana requires - writable signers, read-only signers,
  writable non-signers, read-only non-signers - with the fee payer first, merges duplicate keys by
  OR-ing their flags, and derives the header counts from those groups.
- **shortVec** refuses counts above 127 rather than encoding them wrongly; the multi-byte form is
  deliberately not implemented until something needs it.
- **keypairFromSeed** wraps a 32-byte ed25519 seed in a PKCS8 envelope and signs the raw message.
  The tests verify the signature with the public key, offline.

Nineteen tests now cover the encoders, the plan, the message layout and the signature round trip.

## The verification attempt that failed

A stronger check was available in principle: take a transaction already captured in
docs/evidence, fetch the same transaction as base64, and compare our parse of its header and key
counts against the JSON we captured at the time. That would test the ordering rules against real
data rather than against constructed cases.

It could not run. Both captured signatures return **result: null** from the community RPC - nodes
that serve free RPC do not keep transaction history long enough. Recorded here rather than silently
dropped, because "we tried and the data was not available" is a different statement from "we did not
try".

