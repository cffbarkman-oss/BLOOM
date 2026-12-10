# A14c · Fee-only segregated settlement

Date: 2026-12-06

Disposition: pass-with-limitations — synthetic localnet settlement mechanics only. Funded use and independent G8 qualification remain open.
Gate: G8 (localnet only)
Assumptions-invoked: ASSUME-SETTLEMENT-OPTION-3, ASSUME-Q03-SYNTHETIC-FEE-SHEET

| Previous STOP | Rework |
| --- | --- |
| A14 at `4204b40` lacked segregated funding proof for a creator payout. | The fixture funds its own fee lot and routes it through the sealed controller and restricted settlement vault. Real funding and attribution still need separate evidence. |

The program, checksums and pinned build are in `programs/bark-settlement`. The shared ABI and fixture-specific controller CPI are in `programs/bark-liquidity-controller`. The original controller build retains its A35 ELF digest. The A23c harness loads the paired builds on a fresh isolated validator. The new `frontier-settlement` workspace assesses an F8 synthetic destination receipt and exercises the F5 reservation on localnet. The F10 design and destination contract document the trust boundary.

Evidence labels are synthetic, cluster localnet, execution profile test. The project and payer signers are ephemeral. PDA inputs are the project address and bump for custody, “intake”, project and bump for fee intake, and the canonical settlement state and bump for the vault. The fixture uses no deterministic signing seed. The sealed journal and ordered claim head attest only the fixture’s reserved rights.

blocked: Independent G8 review requires Sol to rerun and assess the paired program, account restrictions, F5 binding and refusal traces, plus an external program audit.
blocked: Real fee attribution and funded delivery require qualified provider transaction evidence and segregated backing. Devnet signing and funding are unavailable this round.
decision-needed: Q01 Which settlement strategy does the owner approve for the selected route, Option 3 or Option 2?
decision-needed: Q03 Which actual fee sheet and creator liabilities does the owner authorize?
decision-needed: Q06 Who is authorized to fund costs and any fallback reserve?

Baseline from A37 is 3,982 workspace tests (3,848 passed, 134 TODO), 76 system tests and 19 end-to-end steps. A14c adds one default test and a localnet transaction scenario. Existing test expectations are unchanged. The runner owns post-commit verification.

## Verification

The Agave 2.3.13 run deposited 3 units, refused a valid 6-unit claim, deposited another 7 and paid the creator 6. The finalized bank held 4 units in the vault and 6 in the creator account. F5 retained exactly 4/1 on its original 10/1 lot. Protected principal stayed at 100. The tracked accounts matched byte-for-byte before and after the refused overdraw, non-controller deposit, altered proof, replay and double seal. The retained trace includes SHA-256 fingerprints of the public transaction identifiers. [Localnet bank trace](../frontier/F10-SETTLEMENT.localnet.json)

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace | 3982 / 3848 / 134 / 0 | 3983 / 3849 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

The initial workspace run caught a runtime export on a disabled package root. The adapter now lives on the explicit localnet subpath, the migration destination class on a separate subpath, and both roots expose only types. Localnet and devnet execution-profile import probes raised OwnerDecisionPending.

The aggregate privacy gate identified the adapter’s collection-identifier set. The privacy inventory now records the transient comparison as nonstore. The default destination has no persistent storage. The full opt-in command passed with `BARK_LOCALNET=1` and the cached Agave 2.3.13 validator.

The clean install, build, typecheck, workspace suite, system suite, 19/19 offline end-to-end steps and all 65 aggregate gates passed on Node 22.23.5. The final pre-commit check exited 0.
