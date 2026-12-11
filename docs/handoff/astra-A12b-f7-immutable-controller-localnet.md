# A12b — F7 immutable controller on localnet

Date: 2026-12-05

Disposition: pass-with-limitations — the immutable localnet controller and synthetic prefix checks passed. Production authority, native execution and independent review remain open.

| Round-1 STOP | A12b handling |
| --- | --- |
| A retained upgrade key could replace the controller after principal entered. | The loopback test attempts atomic account creation and admission while the loader still has an authority. Admission returns error 4 and the vault remains absent. A loader transaction permanently removes the authority. Only then does admission commit. |

## Steps and evidence

1. Anchor 1.2.2, Solana CLI 4.1.2 and platform-tools v1.57 were present. Agave 4.1.2 requires io_uring, which this sandbox denies. The cached Agave 2.3.13 validator ran on loopback with an independently checked local genesis. The operator's devnet key was unused. The runner reports 0 devnet SOL.
2. The program binds the position mint, current vault, restricted PDA, fee mint and reserve, fixed intake and its PDA, original principal floor and remaining synthetic fee lot. It exposes initialize, claim_fees and replace_successor. Initialization and successor replacement require the state signer. A claim is permissionless and can transfer only to the fixed intake. Replacement transfers the entire predecessor balance to an empty account under the same restricted authority and mint. The fee lot and intake stay bound across replacement.
3. After sealing, 100 synthetic SPL position units entered custody. A 15-unit fee reserve backed a fixture lot of 10. Claims of 3 and 7 reached the fixed intake. The excess 5 remained in the reserve. Substituted intake, incompatible successor and overclaims were refused. The localnet fixture supplies its own fee funds and proves mechanics only.
4. The host harness exercises the program's instruction processor with test doubles for PDA and SPL calls. Seeds 7, 42, 20261203, 314159 and 2147483647 each generated 2,000 sequences of 24 instructions. Every resulting prefix was checked against independent principal, claimed amount, receiver and successor expectations. The SDK cliff model returned 1,099, 1,099, 1,099, 0 and 0 timed basis points at offsets 86,399, 86,400, 89,999, 90,000 and 90,001 seconds. All units remain restricted in the model.
5. The client checked a coherent bank read after each of four value-bearing effects against the independently specified checkpoint sequence. It verified the loader linkage, exact program digest, absent upgrade authority, mint controls, account ownership, SPL authorities, claim deltas and successor lineage. A missing prefix or mutable intermediate ProgramData snapshot withheld the witness. The F4-shaped output has partial coverage in the synthetic lane. Native graduation remains guarded.
6. The audit packet records the instruction constraints, evidence boundaries, production authority candidates and review obligations. No candidate was selected for production.

Assumptions-invoked: ASSUME-Q01-CANDIDATE-A-PROTECTION

All observations use test profile. The executed SBF ELF SHA-256 was `167d25210bcfa3b6cba387c3b1906b6b544cc0e7c86a8833eb773f605b8622e4`. The SBF artifact, validator ledger, temporary account files and ephemeral signers are local to the test. The on-chain state marks the fixture synthetic/test/localnet. The host property results and SDK arithmetic are synthetic. None of these results counts as G7 or G8 evidence.

decision-needed: Q01 Which production custody authority model should N4 adopt, and what upstream trust assumptions may it rely on? An owner decision and corresponding reviewed authority graph are required.

blocked: Native DBC timer and fee attribution require N2 licence clearance, pinned qualified deployments and native migration, vesting and segregated collection evidence. Only the arithmetic and synthetic intake contract were exercised.

blocked: G7 requires a different reviewer and the outstanding qualified native evidence. Before funded use, G8 requires external audit of the exact binary, deployment procedure and transitive authority graph.

## Files

Program, linker script, build and property harnesses are in `programs/bark-liquidity-controller/`. The verifier, arithmetic, profile tests and isolated validator entry point are in `packages/frontier-liquidity/`. The companion README gives the commands. Workspace manifests, dependency/privacy inventories, generated registries, protected-change record and audit packet accompany them.

## Verification

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace runtime | 3,815 / 3,680 / 135 / 0 | 3,817 / 3,682 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| F7 workspace | 0 / 0 / 0 / 0 | 2 / 2 / 0 / 0 |

Item command: `bash programs/bark-liquidity-controller/test.localnet.sh "$HOME/.cache/bark-agave/2.3.13/solana-release/bin/solana-test-validator"`.

Clean install, build, typecheck, workspace tests, system tests, 19 offline end-to-end steps and all 58 aggregate gates exited 0. The separate host-property and localnet command also exited 0.
