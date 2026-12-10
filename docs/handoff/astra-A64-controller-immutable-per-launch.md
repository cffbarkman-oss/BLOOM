# A64 · Protected rights per funded launch

Date: 2026-12-07

Gate: G7
Disposition: pass-with-limitations — The sealed synthetic controller and localnet recovery are exercised. Native venue qualification and independent review remain open.
Assumptions-invoked: DECISION-Q01-FUNDED-LAUNCH

| Earlier outcome | Handling |
| --- | --- |
| A12 stopped because an upgrade authority could change protected rights. A12b sealed the localnet executable. | The controller checks that seal again when it seals each launch and admits its deposit. The runner retains the historical A12b deployment evidence. |
| R3-G7b-001/002 recorded incomplete rollback, integer, authority and native evidence. | Added confirmed failure snapshots, separated seal and deposit and labelled the two synthetic lots. Native evidence requirements are in the F7 manifest. |

The signer fixes the source, principal floor, position, fee cap, fee mint and intake before funding. The immutable program fixes the paths for claims and equivalent-vault migration or recovery. Both mints must have absent mint and freeze authorities. Vault owner, token state, delegate, native-account and close-authority fields, canonical PDAs and the executable-to-ProgramData link are checked at admission. A launch can be sealed and funded once.

On the synthetic LP basis the timed tranche is floor(11 × principal / 100). The complement retains the rounding unit. The funded state records the migration timestamp from the local validator clock. After 90,000 seconds a permissionless refresh can mark the timed tranche mature. Both tranches remain under controller custody. Recovery transfers the entire position between equivalent restricted vaults under the state signature. The allowance only authorizes the segregated fee mint and fixed intake. The fixture supplies its own fee backing and proves mechanics only.

The host regression first failed because sealing transferred principal. The label regression first failed on localnet because the prefix proof omitted the principal lot label. The original host trace expected funding by initialization. It now checks zero movement at seal and the same full funding after a separate signed deposit. The committed failed-CPI test formerly expected failure at instruction 3. It now checks instruction 4 after the added deposit and compares the full bank snapshot. Migration and settlement use the new 288-byte state and enforce the same downstream custody and payout assertions.

Agave 2.3.13 loopback checks include deposit before seal, mutated rights, replay, signer, owner and PDA mismatches, capped claims, migration and return to the original restricted vault. The zero, one and u64-max banks exercise funding, tranche calculation, transfer and allowance boundaries. The synthetic overflow bank deliberately overstates total fee balances to exercise SPL destination overflow. A confirmed failure preserves the compared accounts, excluding the transaction fee payer. The subsequent smaller claim succeeds. The paired settlement run also checks failure of the downstream settlement CPI after a valid fee transfer. Host properties cover individual mint and token restrictions, timer reversal, the last pre-cliff second, exact maturity, replay and full principal preservation.

blocked: Native qualification requires independently bound, finalized evidence for both assets and all value-bearing prefixes, the venue authority graph, attributable segregated fee backing, native timer and successor behavior and applicable F7 L01–L18. See [F7 qualification](../frontier/F7-QUALIFICATION.json).
blocked: G7 pending external reviewer. Obtain the external F7 audit and two N7 independent reviews including a different model family and a named qualified human for fund-moving, authority and recovery boundaries.

Files include the controller C source, ABI, host properties, localnet runner and ELF pins, the paired settlement ELF pins, liquidity verifier and tests, localnet genesis layout, migration and settlement fixtures, F7 authority graph and qualification manifest, Astra resolution and protected-change rows, frontier document generator and generated registers. Commit: self.

## Verification

| Suite | Before | After |
| --- | --- | --- |
| Workspace registered / pass / TODO / fail | 4231 / 4092 / 139 / 0 | 4232 / 4093 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |
| Host controller sequences / prefixes | 10,000 / 240,000 | 10,000 / 240,000 plus directed authority and timer checks |

Evidence labels are synthetic, cluster localnet and profile test for validator runs, and synthetic, profile test for host properties. Deterministic host seeds are 7, 42, 20261203, 314159 and 2147483647. Validator signers are ephemeral. Two clean builds produced the [pinned controller ELF digest](../../programs/bark-liquidity-controller/elf.localnet.sha256). The [finalized localnet deployment record](../frontier/F7-A64-DEPLOYMENT.localnet.json) binds the same digest to sealed ProgramData at slot 1. Post-commit verification belongs to the runner.

The complete opt-in localnet suite exited 0 with the runner’s cached Agave 2.3.13 validator and CPU affinity 4–11. Earlier attempts encountered a validator startup failure and a finality timeout under load. The successful run kept the original confirmation assertions.

Gates to register after rebase — the controller properties run under npm test. The loopback rollback and integer corpus runs under the existing opt-in localnet command.

## Open limits (fold-12b, 10 Dec 2026)

- Seal-to-deposit window (rev12d-w-003, open limit). After a separate seal, one unsolicited unit sent to the sealed fee reserve or position vault makes the deposit refuse with 7 for good. In the sealed state claim, replace, refresh and a second seal refuse with 5, and there is no cancel or close path. The principal stays in the source, which the state signer owns. Until the creator-signed cancel lands (queue item `prog-01-seal-deposit-cancel`), clients send seal and deposit in one transaction (owner pick O3, 9 Dec 2026). The program is unchanged.
- The 25-hour delay and floor rounding are confirmed for this localnet fixture only (O4). The lifetime fee cap is fixture-only, and no earned fee may be stranded in any real use (O5). The timer is bookkeeping only here (rev12d-w-004).
- The deposit binding to the sealed rights and the refresh account checks now have host cases and one localnet case (rev12d-w-001). Before this, the mutated-rights coverage above was a re-seal refused as already sealed.
- See [the controller fixture's open limits](../frontier/liquidity-controller-and-lp-locks.md#46-localnet-controller-fixture-open-limits-owner-picks-o3o5-9-dec-2026).
