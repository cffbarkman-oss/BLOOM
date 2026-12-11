# A11 · Scoped external-wallet signing

Date: 2026-12-04

Disposition: pass — Implement F9 in packages/frontier-wallet: scoped interactive signing with extern

The F9 workspace qualifies a synthetic external-wallet flow on branch base `10bd36a`. Its root has no runtime exports. Enabling F09 requires the unanswered Q02 decision. ASSUME-Q02-EXTERNAL-WALLET and ASSUME-Q05-DENY-EFFECTFUL scope the rehearsal to the test or devnet profile. The embedded port throws. G8 requires a different security reviewer and external wallet/custody review. Neither review has taken place.

## Scope and evidence

F3 stopped before producing an atomic consumed consent and F4 reservation. F6 has no qualified native venue candidate. The rehearsal therefore starts at a pre-provisioned, single-operation reservation and uses a synthetic System Program SOL transfer. The legacy and v0 fixtures each have one payer, one recipient, one instruction, no lookup tables, and an exact reviewed blockhash. The devnet rehearsal requires a fixed synthetic blockhash. The demo identity is supplied by trusted composition. The challenge proves control of its already-associated address. A session supplies read/draft identity only. [F3 handoff](astra-A03-f3-fees-consent.md) · [F6 handoff](astra-A09-f6-raydium-plans.md)

| Threat and invariant | Implementation and tests under packages/frontier-wallet |
| --- | --- |
| A connection, recovered identity or delayed callback reuses permission | src/session.ts binds a single-use login proof to principal, account, wallet and expiry. Revocation or recovery clears the challenge and credential. src/connection.ts listens for host changes. Login, reconnect, recovery and host-change cases exercise stale grants. |
| Another host, account or incompatible wallet obtains bytes | src/gate.ts checks the selected account instance, chain, genesis, wallet feature, version, current session, clock and height before each exposure. Capability, deadline and wrong-cluster cases verify zero prompts. |
| Different economics or wire data reach the signer | src/transaction.ts parses the closed fixture format, checks signer and destination, and preserves the exact message. The gate checks bigint SOL debit including fee, minimum receipt and reviewed digest. Wire mutations, cap boundaries and recipient substitutions exercise refusal. |
| A changed return or a different signer reaches dispatch | The host copies the original candidate, checks the entire returned message and verifies its Ed25519 signature. The simulator receives a separate copy. The suite mutates signed framing, signatures and message bytes and checks wrong signers, truncation and trailing bytes. |
| Two tabs, restart or a lost response authorize duplicate exposure | src/reservation.ts exclusively creates and syncs each stage marker before the external call. The single-slot fixture stores a binding digest and stage names. Tests race 100 calls per version, reopen the slot and inject lost replies at all four stages. Even an ambiguous dispatch retains the fence. |
| A server or observer acquires spend authority | The host holds the signed wire transiently. The reservation port sees scoped metadata, digests and stage names. The API has no signing route. Test wallet keys are ephemeral. No adapter invokes a send RPC. |

The focused command is `node --test packages/frontier-wallet/dist/test/*.test.js`. The byte-mutation property completes 1,000 cases per seed for 11, 29, 101, 202, 303, 707, 1337, 20261203, 8675309 and 2147483647. The session model compares 1,024 prefixes of 256 four-event histories. The reservation model checks all 20 stage choices across its five reachable prefixes after reopening the store. Full §5a finite-state, fault, differential and physical-device qualification remain open.

The separate command `BARK_FRONTIER_PROFILE=devnet node scripts/frontier/devnet-wallet.mjs` checked the public devnet genesis, confirmed the fixture blockhash was invalid at finalized commitment, and exercised a test wallet through simulated dispatch. The runner reports 0 devnet SOL. Devnet transaction signatures, explorer links and finalized transfer evidence are unavailable. Agave 4.1.2 failed to start because the sandbox denied io_uring. The localnet run used the official Agave 2.3.13 Linux release after checking its published SHA-256. `node scripts/frontier/localnet-wallet.mjs /path/to/solana-test-validator` started a loopback validator, independently pinned its genesis, read the fee for the exact message and verified both unsigned preflight and signed simulation for legacy and v0. Each simulation credited 2,000,000 lamports to the reviewed recipient and debited the payer by that amount plus the observed fee. Dispatch consumed a fixture intent. The recipient remained absent on chain and a second attempt was refused. [Agave test binary](https://github.com/anza-xyz/agave/releases/tag/v2.3.13)

## Review and production blockers

The supplied vision was available for A11. Owner confirmation and the remainder of O1–O21 stay open. O2–O5 cover identity, device choice, recovery, independent exit and vendor qualification. O6–O11 cover durable shared authority, eligibility, qualified F3/F4/F6 evidence, licence/runtime review, fee and signer roles and native decoding. O12–O16 cover delegation, independent devnet review, release authority, human-verifiable display and private receipt lookup. O17–O21 cover physical reservations, lifetime economics, delivery lanes, recovery admission and evidence continuity. Filesystem markers establish one-use ordering for this isolated fixture. Shared-store rollback/failover, production sessions, native semantic witnesses, actual wallet prompts and custody remain unqualified. [F9 decision register](../frontier/wallet-signing.md#decision-and-qualification-register)

No STOP condition required a provider choice or server signing material. The patch also registers the package, locked internal dependencies, generated package inventory, assumption row and handoff index.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,642 / 2,556 / 86 / 0 | 2,657 / 2,571 / 86 / 0 |

Both focused runs passed all 15 tests with identical normalized verdicts. The synthetic scenario source SHA-256 is `ebb29e2a01350a342299b4a4e4c576245d9476b8dcac2c1fe51f3585871bf86e`. No failing seed or shrink path was observed. All 44 system tests and all 19 offline end-to-end steps passed. The protected-region entry for A11 is pending independent review.

The runner verification sequence from `npm ci` through `npm run check` exited 0 on Node 22.23.5. All 46 repository checks passed. G8 and owner release remain open.
