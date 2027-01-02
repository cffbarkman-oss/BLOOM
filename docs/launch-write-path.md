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
the plan is **generated, never hand-assembled**. `assertPlanOrder(plan, params)` takes the params
the user reviewed, and they are required: missing, `undefined` or `null` throws. It regenerates the
plan from those params and refuses any step, label, note, program, account meta or data byte that
differs, so a reordered step, an extra mint, an extra account, a changed authority or a substituted
pool account is refused. There is no check of a plan against itself: an internally consistent plan
that sends the whole supply to someone else's token account would pass one.

---

## Why no freeze authority

A launch that can freeze holder accounts is a launch with a switch that turns other people's balances
into permissions. The builder passes null, and the test asserts the encoded option byte is 0.

That single byte is the difference between a token and a promise.

---

## What is verified, and what is not

**Verified by test:** the byte layouts for create-account, initialize-mint (with and without a freeze
authority), set-authority with a null authority, mint-to, and create-ATA; u64 encoding and overflow;
base58 key decoding; the plan order; the binding of a plan to the reviewed params (missing params,
a substituted pool account and a step with an extra account are refused); and the refusal of
impossible parameters (zero supply, decimals above 9, mint equal to payer).

**Observed once, on a local validator:** `scripts/validator-send.mjs` built, signed and sent the
five-step plan to `solana-test-validator` on 2026-11-19 and read the result back
([write-path.md](write-path.md)). In that run the pool owner is the payer, so the supply sits in the
payer's associated token account and no curve or venue pool holds or prices it. Nothing here has run
on devnet or mainnet; the test suite itself stays offline and spec-derived.

**Missing by design:** the Bark program's create-launch instruction. Its discriminator does not
exist until the program does, and inventing a constant for it would put a fabricated value in an
otherwise spec-derived file. The program lands first; the plan gains a sixth step then.

---

## What this does not do

- **Sign or serialize the plan.** The plan builder holds no key. Compiling and signing live in the
  package's message and signer modules (below), and the caller supplies the key.
- **Send.** There is no RPC client here.
- **Compute rent.** The caller passes the mint account's rent; guessing it would be a number that
  silently breaks when rent parameters change.

---

## Tests

`packages/txbuilder/test/txbuilder.test.ts` covers the encoders, their refusals, the five-step plan,
its ordering invariant, its binding to the reviewed params, and the parameter validation. The tests
run offline, like everything else in this repository.

---

## Wire format and signing

Message compilation and ed25519 signing live in the same package, with no SDK dependency:

- **compileMessage** groups keys the way Solana requires - writable signers, read-only signers,
  writable non-signers, read-only non-signers - with the fee payer first, merges duplicate keys by
  OR-ing their flags, and derives the header counts from those groups. It copies the blockhash and
  every instruction field once before it uses them, so an input that changes during the call cannot
  split the account table from the instructions. It refuses more than 127 accounts: an account index
  is one byte, and a signer count of 128 reads as a message version.
- **shortVec** writes the compact-u16 lengths in their shortest form: one byte up to 127, two up to
  16,383 and three up to 65,535. It refuses a larger value, a negative one and a fraction. Operand
  counts, instruction counts and data lengths use that full range. An ordinary metadata URI already
  pushes launch data past 127 bytes. The wire limit still applies at assembly.
- **keypairFromSeed** wraps a 32-byte ed25519 seed in a PKCS8 envelope and signs the raw message.
  The tests verify the signature with the public key, offline.
- **assembleTransaction** reads the signer set from the message header, not from the caller. The
  header's count must equal the caller's count and the number of signatures, and the compact-u16
  account key count must be canonical (a zero byte after the first, or a value above u16, is
  refused). It walks the signature slots by index, so an empty slot is refused, and each signature
  must verify against the message key at its index. See
  [transaction-versions.md](transaction-versions.md) for the version rules.

The tests in `packages/txbuilder/test/` cover the encoders, the plan, the message layout, the
signature round trip and the assembler's refusals.

## The verification attempt that failed

A stronger check was available in principle: take a transaction already captured in
docs/evidence, fetch the same transaction as base64, and compare our parse of its header and key
counts against the JSON we captured at the time. That would test the ordering rules against real
data rather than against constructed cases.

It could not run. Both captured signatures return **result: null** from the community RPC - nodes
that serve free RPC do not keep transaction history long enough. Recorded here rather than silently
dropped, because "we tried and the data was not available" is a different statement from "we did not
try".

