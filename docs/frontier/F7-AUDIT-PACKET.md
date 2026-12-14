# F7 review packet — Candidate A custody at expiry

**Round-1 decision for F4 and F8: withhold the protection witness from the first value-bearing prefix.** Candidate A assigns 89% of LP units to controller restrictions immediately. At the 90,000-second cliff, the other 11% also needs an enduring restriction. A12 requires the devnet test key to retain controller upgrade authority. That key can change the code controlling the same position-owner PDA. Omitting principal withdrawal from today's instruction set cannot bind tomorrow's executable. This triggers the admin-key STOP even granting perfect migration, exact allocation and direct PDA ownership at creation. [F7 design, particularly F7-02/03 and invariant 14](liquidity-controller-and-lp-locks.md) · [Solana loader authority](https://solana.com/developers/docs/programs/deploying)

## Existing components

The pinned MIT npm tarballs were inspected through their shipped source maps. Raw IDL SHA-256 matched the design for DBC 2.0.1 (`63035b9a4a04b6a7f8fb9f81778275049c129a70d6f8bf6e08866516cf3da4cc`) and cp-amm 1.5.1 (`7f5e5f5e9cab57cd208575dc53359676550e41ee0c19fc822560fe1062fd3ac5`).

| Component | Evidence and consequence |
| --- | --- |
| DBC migration | The SDK IDL names two position NFTs and the corresponding position and token accounts. Qualification requires the actual disjoint LP allocation, native clock origin and authority of each claim at creation. A later transfer to custody leaves the earlier prefix unproved. |
| DBC vesting | For helper inputs (11, 0, 1, 90000, 1), input frequency is 1. Zero periodic liquidity collapses the effective schedule to a single cliff. On the SDK's synthetic maximum u128 basis, integer flooring gives 1,099 basis points still timed at offsets 86,399, 86,400 and 89,999 seconds and zero at 90,000 and 90,001. These are SDK model values. The native migration time, refresh and rounded allocation need execution evidence. |
| DAMM v2 position | The interface exposes vesting refresh, liquidity removal, permanent lock, split and delegate controls. Candidate A specifies zero permanently locked units. Choosing permanent lock for the whole position would require a distinct Q01 policy and qualification of all claim and fee rights. |
| DAMM v2 fee claim | The pinned fee and remove-all instructions name the same account roles, including two writable destinations and two pool vaults. A fee-only capability must bind the exact instruction, mints, position, amounts attributable to fees, F10 receiver accounts and their authorities. Account names cannot establish the restriction. Compounded reserves cannot back a fee payout. |

A12 repeated the genesis-guarded A08 read-only devnet probe. Finalized published IDLs were DBC 0.2.0 and cp_amm 0.2.1, against SDK pins 0.2.2 and 0.2.5. The probe returned `UnqualifiedDeployment` (exit 1). The discrepancy leaves deployment semantics unknown. The custody STOP above also applies to an exact SDK match. [A08 deployment evidence and executable identification](../handoff/astra-A08-f6-meteora-plans.md)

## Review obligations

| Threat | Invariant and required evidence |
| --- | --- |
| Creator, delegate, keeper, wallet or operator gains a redeemable claim during migration or replacement | At each committed value-bearing prefix, trace both net assets into all original or successor claims. Check exact LP-unit conservation, residuals, mint/position linkage, token delegates, extensions, close and upgrade authorities. Include failed replacement and a terminally safe history with an unsafe intermediate owner. |
| Native maturity or a permissionless refresh broadens principal rights | At the five offsets above, before and after refresh, time may change only the native vesting bucket. Assert identical restricted custody and principal floors, including after restart and with the keeper absent. No automatic migration or grant to a beneficiary. |
| Bark changes the signer policy | Inspect loader, ProgramData, executable identity and transitive privileges at admission. A retained controller upgrade authority must yield denial even with a valid current fee-only ABI. Missing or contradictory authority evidence must withhold the witness. |
| Fee collection redirects or consumes principal | Reconcile both fee deltas into fixed segregated F10 destinations. Test one-unit deficits, substituted receiver authority, mixed or compounded balances, repeated collection and account aliasing. Preserve every LP claim and principal unit. |
| F4 completes from a terminal observation | Require coverage of every prefix and independent finalized lineage. A gap, stale snapshot or conflicting source keeps completion blocked. F4 separately decides its full lifecycle guard. |

At the A12 stop there was no controller binary, program test or F7 sequence-test result. Planned seeds are 7, 42, 20261203, 314159 and 2147483647, with at least 2,000 accepted cases per seed per pure invariant plus directed L01–L18 and finite-state reachability. A mutable local test double may exercise the denial case. Affirmative evidence would require a separately qualified immutable custody restriction from first deposit and a qualified native executable.

**G7 and G8 external are open.** Independent frontier review requires a local execution corpus covering admission, expiry, fee-only claims and interrupted replacement. External review requires the exact controller binary and its complete authority graph. F7-01–29 remain open, including Q01 deployment and custody policy, F2/F6 native provenance, F4 prefix mapping, F5/F10 entitlement and receiver evidence, licence and fixture permissions, finalized history coverage and owner release. The full register assigns owners and evidence to each item. [F7 open register and qualification matrix](liquidity-controller-and-lp-locks.md)

## A12b — sealed localnet experiment

The isolated validator admitted its first synthetic position in the same transaction that created its SPL vault. While mutable, the same controller rejected this transaction at the ProgramData check. Removing the loader authority is permanent for this deployment. The check applies to every instruction. External SPL transfers to an existing account are permissionless. Admission rejects a pre-funded vault, and unsolicited fee deposits never increase the authorized lot.

| Instruction | Enforced constraints |
| --- | --- |
| initialize | Requires the uninitialized program-owned state signer, immutable linked ProgramData, legacy SPL mints with revoked mint/freeze controls, empty custody and fee accounts, clean delegate/close/native flags, distinct roles and derived authorities. Takes the full signer's source position into the restricted vault. |
| claim_fees | Only the stored fee account and fixed intake with their recorded mint and derived owners can participate. An exact positive u64 transfer decrements the remaining fixture allowance atomically. |
| replace_successor | State signer may move the full position to an empty legacy account of the same mint and same PDA. A failed transfer rolls back the state change. Principal floor, fee reserve, intake and fee allowance persist. |

**Principal restriction argument for the fixture.** At admission the loader authority is absent, the fixed-supply position mint has no freeze authority, and the complete source balance enters an empty, undelegated SPL account owned by the controller PDA. Assume the tested loader, PDA, transaction atomicity and legacy SPL semantics. For the inductive step, a fee claim can sign only a transfer of the distinct fee mint between the two recorded accounts. Replacement can sign only a full transfer into another empty account with the same position mint and PDA. Every other opcode fails. Initialization cannot recur on that state, and a different state derives a different custody signer. Failed transactions commit no rights changes. Thus each admitted position unit stays under restricted control after every committed instruction. Cumulative payouts are bounded by the initial allowance because each successful payout subtracts exactly its amount and no instruction replenishes the allowance. This argument assumes an attributed initial lot in the fixture. Establishing that lot from provider earnings is still open.

The SBF test used four committed value-bearing prefixes and confirmed local bank snapshots. The independent checkpoint list binds each position and cumulative claim. Rechecking an earlier prefix with a live upgrade authority rejects the whole history. The partial F4-shaped witness covers one synthetic SPL asset, with the controller state serving as the fixture pool identifier. This lane cannot attest to consensus-finalized provider lineage or the two underlying AMM deposits. The local state signer design, fixed artificial fee lot and inert intake PDA have no production settlement binding. Future fees, beneficiary discharges, real AMM replacement, transitive upgrades and full F7 L01–L18 qualification remain open.

| N4 production candidate under Q01 | Consequence for review |
| --- | --- |
| Immutable controller | Can bind this instruction surface permanently. Requires a reviewed exact binary, deployment procedure and complete upstream authority graph. Bugs may strand principal. |
| Timelocked multisig upgrade | Retains a path to change principal policy. Delay and quorum cannot satisfy the unconditional lifetime restriction while that power exists. |
| Provider-native irreversible restriction | Requires evidence of irreversibility, exact protected units, fee-right separation and provider authorities from the first value-bearing prefix. |

Production selection is pending. The 11% SDK cliff is synthetic and native timer execution awaits N2. G7 independent review and external G8 remain open. The handoff records the command, seeds, counts and local outcomes. [A12b handoff](../handoff/astra-A12b-f7-immutable-controller-localnet.md)

## A34 · F8 handoff on the sealed controller

The A23c loopback run used Agave 2.3.13 and the A12b ELF with SHA-256 `167d25210bcfa3b6cba387c3b1906b6b544cc0e7c86a8833eb773f605b8622e4`. The loader seal preceded issuance of the 100 synthetic LP units. F8 returned `ineligible` at intake. The in-process A02c exact-rational engine bought the remaining 800,000,000,000,000 base units for 25,000,000,000 quote units. Two bundled SPL transfers settled the simulated fill. After the threshold transaction finalized, the coordinator authorized one fixture handoff. Its atomic transaction replaced the LP vault and credited 200,000,000,000,000 base units and 25,000,000,000 quote units to the synthetic deposit accounts. The retired vault held zero and the successor held all 100 units. [Transaction and restart records](../../packages/frontier-migration/test/fixtures/localnet/f7-f8.localnet.json)

| Attempt following the handoff | First instruction | Committed error |
| --- | --- | --- |
| Withdraw one LP unit with the payer's signature | SPL Token transfer | Custom 4 |
| Change the successor token account owner | SPL Token set authority | Custom 4 |
| Seal the immutable program again | Upgradeable loader set authority | Immutable |
| Submit the handoff again with a fresh transaction signature | F7 replace successor from the retired vault | Custom 9 |

The double-migration check covers replay from the original vault. F7 still permits the state signer to move the current position into another equivalent empty vault. Each failed transaction preserved the inspected controller, program, mint and token account bytes. Transaction fees are outside that account comparison. For each of nine coordinator interruption points, the worker and its journal were discarded. Recovery verified a finalized bank snapshot, the LP custody and reserve balances, and the known signature's status. After the handoff, the transaction metadata supplied the actual fee and slot for the synthetic completion. Each worker used the same single intent and the relay held its signed envelope privately for the duration of the run. The trace covers worker interruption and a lost acknowledgement. Recovery of a lost relay, multiple writers and durable outbox delivery remain open.

The test profile labels the bonding stage `simulated-curve`. The fixture issues its own LP claims and funds its own deposits. It has no third-party venue, native AMM pricing, earned fee stream, or devnet execution. No G7 or G8 qualification follows from these amounts. Sol's independent G7b re-review, external F7 audit and the owner's N4 decision remain outstanding.

After building, run `BARK_LOCALNET=1 npm run test:localnet` to replay on a fresh genesis. The opt-in driver accepts `--record` to emit a full transaction-signature artifact in a fresh temporary directory under `fixtures/localnet/` and refresh the in-tree summary. The summary retains each transaction slot and the SHA-256 of its decoded 64-byte signature. Both artifacts contain only public observations.

## A35 · Reproduce and attest the immutable localnet controller

**Packet status.** The two clean builds and the finalized localnet ProgramData payload all yielded SHA-256 `167d25210bcfa3b6cba387c3b1906b6b544cc0e7c86a8833eb773f605b8622e4` (7,144 bytes). This is the ELF used in A12b and A34. The rehearsal installed only this repo-built controller, sealed it before any state admission, and disposed of the validator. Its record binds the two hashes to the program address, derived ProgramData address, genesis, slot and validator digest. [Localnet deployment record](F7-DEPLOYMENT.localnet.json)

| Packet checklist | Artifact or acceptance condition |
| --- | --- |
| Source and ABI | Freestanding C implements initialize, claim_fees and replace_successor using the legacy loader ABI and legacy SPL Token CPI. Source SHA-256 `6bebecdecedbb6c509e38a3a89dbfbdaef015df3e6f24c71fc221664ffdecd97`. Linker script SHA-256 `ecede121034bba51ac9e8120bf5b263310b9d4426831d56b938c65eaad8ea81a`. No generated IDL or linked SDK. [Controller inputs and build recipe](../../programs/bark-liquidity-controller/) |
| Build inputs | Anza platform-tools v1.57, Linux x86_64. Clang SHA-256 `6672ea42140527104c230c995992edf7147308a370ae3e52163821896d9b8c1a`, ld.lld SHA-256 `e54c88f3021702b13527e4b255e0e299420ebe11d17ece99a338a5d789ef18ed`. The build verifies executable bytes including alternate installation locations, disables implicit clang configuration, fixes locale, epoch, SBF target, CPU, optimization and link flags, and checks the output pin. The pins identify the observed tools on this host. Independent release provenance and the host runtime remain review inputs. |
| Invariants | After the seal, each admitted unit stays in PDA custody through every committed prefix. Failed claims and replacements roll back. Fee transfers use a distinct mint, fixed intake and decreasing allowance. The state signer may select an equivalent successor. The A12b argument above lists the SPL and runtime assumptions. |
| Authority closure | Machine-readable directed edges cover genesis, loader and application state, absent mint/freeze/delegate/close powers, immutable, timelock and multisig alternatives, and the provider-native alternative. Candidate overlays describe possible governance. The current controller refuses admission under either live upgrade model. Production identities, thresholds, delay, recovery powers and upstream program authorities require owner input and independent verification. [Authority graph](F7-AUTHORITY-GRAPH.localnet.json) |
| Deployment identity | A single finalized bank read must return both loader-owned accounts with the expected executable flags and loader state tags. The program must link to the derived ProgramData PDA, the authority option must be absent, and SHA-256 over every byte from offset 45 to EOF must equal the built ELF. Trailing allocation bytes also enter the hash. [Verifier](../../packages/frontier-liquidity/src/controller.synthetic.ts) |
| Limits and sign-off | The fixture funds its own payouts. It proves mechanics only. G7 still needs Sol's independent packet review. External G8 requires audit of exact binary, deployment procedure and transitive authority graph, with actual upstream deployments and rights independently identified. Q01/N4 remain open. No devnet transaction evidence is available. |

From the repo root, use Node 22 and the cached Linux toolchain. The build check runs without a validator. The standalone rehearsal uses a fresh loopback ledger, verifies its genesis independently of the RPC, and signs only the one local loader seal with an in-memory bootstrap signer. Agave 2.3.13's genesis authority argument `none` yielded a present option containing a zero public key in testing. The rehearsal explicitly finalizes the seal and checks the option tag. It accepts only the literal target `localnet`.

```sh
bash programs/bark-liquidity-controller/build.localnet.sh --check
npm ci && npm run build
export BARK_VALIDATOR_BIN="$HOME/.cache/bark-agave/2.3.13/solana-release/bin/solana-test-validator"
BARK_FRONTIER_PROFILE=test BARK_LOCALNET=1 node packages/frontier-liquidity/test/deploy-dry-run.localnet.mjs localnet
node --test packages/frontier-liquidity/dist/test/*.test.js
BARK_FRONTIER_PROFILE=test BARK_LOCALNET=1 npm run test:localnet
```

On digest, linkage, authority, cluster or finality failure, discard the ledger and withhold admission. A sealed binary has no in-place rollback. For this rehearsal a fresh genesis is the recovery procedure. A successor in a value-bearing system would require a separately audited path preserving all existing claims. Any change to source, binary, tool pins, deployment or authority graph reopens review.

## A64 · Per-launch seal and deposit: open limits

The [A64](../handoff/astra-A64-controller-immutable-per-launch.md) controller seals each launch and admits its deposit in two instructions. A separate seal leaves a griefing window (rev12d-w-003): one unsolicited unit in the sealed fee reserve or position vault makes the deposit refuse with 7 for good. The creator-signed cancel (opcode 6, prog-01, owner pick O3, 9 Dec 2026) is the exit from that state: only the state account's own signature cancels a sealed, unfunded launch, the phase becomes cancelled (3) and is terminal, and no unit moves. The principal never left the source, which the state signer owns, so the creator moves it with an ordinary SPL transfer; stray units in the two sealed vaults stay there. Launching again uses a new state account with new, empty vaults, and cancel, transfer, new seal and new deposit fit in one transaction. Sending seal and deposit in one transaction is still recommended (no window, no abandoned accounts), but no longer needed for liveness. The cancel is tested on localnet only, and the [A64 localnet deployment record](F7-A64-DEPLOYMENT.localnet.json) still describes the controller ELF from before the cancel. The 25-hour delay and floor rounding are fixture values (O4), and the lifetime fee cap is fixture-only, with no earned fee stranded in any real use (O5). Details: [open limits of the localnet controller fixture](liquidity-controller-and-lp-locks.md#46-localnet-controller-fixture-open-limits-owner-picks-o3o5-9-dec-2026).
