# A37 · F9 interactive wallet signing on localnet

Date: 2026-12-06

Disposition: pass-with-limitations — the scripted external wallet exercises scoped signing on a private validator. Q02 and independent G8 qualification remain open.
Gate: G8 (localnet only)
Assumptions-invoked: ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q05-DENY-EFFECTFUL

| Earlier evidence | A37 coverage |
| --- | --- |
| A11 simulated a signed transfer and recorded a dispatch intent. | A37 confirms a submitted transaction invoking the repo-built receipt program and independently reads both accounts at or after the transaction slot. |

## Signing evidence

The wallet uses an ephemeral Ed25519 key. The connected user proves control before requesting a one-use transfer. The approved legacy message transfers 2,000,000 local lamports and invokes a fixed, account-free receipt instruction. The on-chain test compares the complete landed message to the reviewed bytes, verifies the receipt-program success log and reconciles the exact fee and both balance deltas. The local program address derives from its pinned ELF SHA-256.

Denial consumes the attempt. A wrong genesis, ungranted session, edited transfer, swapped display, changed bytes at the wallet boundary, expired recent blockhash and replay all preserve the signing and send counters. The expiry case waits for the validator to invalidate its own previously valid hash. The embedded entry still throws OwnerDecisionPending.

All execution evidence is synthetic, profile test, cluster localnet. Genesis-funded balances demonstrate mechanics only. No deterministic seeds were supplied. Wallet keys, request IDs and the validator genesis are fresh per run. The evidence contains no signed wire or signing credential.

decision-needed: Q02 Which wallet host, sign-in and recovery model does the owner approve? A written owner decision is needed for any provider or embedded-wallet selection.
blocked: Independent G8 pre-review requires Sol to reproduce and review the exact-message, replay, local program and refusal evidence in round 4.
blocked: External wallet security review and Bark-controlled devnet transaction evidence require an independent reviewer, a qualified wallet and a separately authorized devnet run. This round has no funded devnet signer.

## Files and verification

The F9 gate and transaction parser in `packages/frontier-wallet/src` bind the local receipt variant. The validator harness, scripted wallet and signing suite live in `packages/frontier-localnet`. The C source, build script and checksum live in `programs/bark-wallet-receipt`. The root localnet command includes the suite. The F9 design, assumption generator and registers record its scope. Existing test expectations are unchanged.

| Suite | Before | After |
| --- | --- | --- |
| Workspace (registered / pass / TODO / fail) | 3982 / 3848 / 134 / 0 | 3982 / 3848 / 134 / 0 |
| System | 76 passed | 76 passed |
| A37 opt-in | No suite | 7 subtests and enclosing test |

The full opt-in suite exited 0 on Agave 2.3.13. On local genesis `GH87E7deqZQ8Xm5xrQmkceWeox3jPqeVbGSSyciMENBu`, all eight A37 TAP entries passed. Four transaction prompts produced one signature, one successful signed simulation and one send. The recipient gained 2,000,000 lamports and the payer spent 2,005,000, including the observed 5,000-lamport fee. The localnet and devnet profile import probes both raised OwnerDecisionPending before wallet construction.

The build, typecheck, workspace suite, system suite and 19 offline end-to-end steps passed on Node 22.23.5. The runner owns post-commit verification.

All 65 aggregate gates passed. The protected-change register records the F9, localnet and receipt-program digests as pending independent review.
