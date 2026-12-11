# A08 Meteora deployment qualification

Date: 2026-12-04

**Disposition: STOP — the canonical devnet IDLs disagree with both pinned SDKs and omit instruction labels present in deployed ProgramData.**

## Deployment evidence

At base `af93f8d`, the qualification probe checked the genesis hash of the runner's devnet endpoint (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`). Anchor CLI 1.2.2 fetched each canonical IDL at finalized commitment. Comparing the complete IDLs with the JSON sources in the pinned npm tarballs exposed differences in the instruction sets even after whitespace and object key ordering were removed.

| Devnet program | SDK and bundled IDL | Published IDL | Instruction present in SDK and absent from published IDL |
| --- | --- | --- | --- |
| DBC `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` | dynamic-bonding-curve-sdk 2.0.1, IDL 0.2.2 | 0.2.0 | `create_config2` |
| DAMM v2 `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` | cp-amm-sdk 1.5.1, IDL 0.2.5 | 0.2.1 | `update_delegate_permission` |

Both published IDLs also list `zap_protocol_fee`, absent from both pinned SDK IDLs. The SHA-256 digests of the raw SDK IDL source bytes matched the two pins in F6 §3.1. The script prints sorted-JSON digests for a formatting-independent comparison. [F6 SDK provenance](../frontier/meteora-raydium-transactions.md#31-meteora-permitted-sdks-and-abi)

Read-only finalized RPC observations linked each executable to its upgradeable-loader ProgramData. Both ProgramData headers reported upgrade authority `DHLXnJdACTY83yKwnUkeoDjqi4QBbsYGa1v8tJL76ViX`. SHA-256 covers all account data after the 45-byte ProgramData header, including any allocation padding.

| Program | ProgramData | Deploy slot | Read context slot | Payload SHA-256 |
| --- | --- | ---: | ---: | --- |
| DBC | `HUfnSSiJxgspQm6C1rkqv6L3XgVtn7AESApgCQpCXCYh` | 508712305 | 529491784 | `5edf76d972abaf355048db5d9003bc4dfa843cd98a5f93785430dac371678ad3` |
| DAMM v2 | `AUh8bm2XsMfex3KjYGcM3G4uBqUNSDw6HEhWaWMYnyPH` | 503166267 | 529491783 | `82bb9375921bb8007551cb65f9ca43b191597496cc9922926468b36671081ec2` |

In-memory inspection found the labels `Instruction: CreateConfig2` and `Instruction: UpdateDelegatePermission` in the respective payloads. A label establishes neither dispatch semantics nor account layouts. The conflict could reflect stale published metadata. The observed hashes cannot serve as independent approved executable pins.

## Scope and gate G7

Step 1 stopped at qualification. The read-only probe in `scripts/frontier/devnet-meteora.mjs` reproduces the IDL check. Documentation changes comprise this handoff, the handoff index, and the assumption register and its generator. Steps 2–7 have no planner, simulation, execution or property-test evidence. No frontier-solana exports were introduced. The devnet signer has 0 SOL per the runner. No transaction was signed or sent, so there are no signatures or explorer links. Localnet and LiteSVM execution evidence is unavailable. The dependency register contains no approval for using deployed program binaries as fixtures.

The threat is authorizing an economic effect or authority change using the wrong deployment interface. G7 requires a different reviewer to bind each SDK and licensed ABI to the actual executable and upgrade authority. Recheck after upgrades. Required invariant tests include executable and IDL drift, mutated instruction roles and privileges, a one-base-unit breach of each F3 gross ceiling or net minimum, unexpected simulated balance or authority changes, and unknown submission outcomes with zero resends. For DAMM v2, P09 must deny an effectful plan when the action-specific pause state is unknown, even when pool status is enabled. Planned high-run seeds are 20261203, 1, 42, 314159 and 2147483647. None ran on A08.

The probe uses ASSUME-Q01-CANDIDATE-PATHS. ASSUME-Q01-CONFIG-A, ASSUME-Q03-SYNTHETIC-FEE-SHEET and ASSUME-Q02-EXTERNAL-WALLET were scoped to later steps and were not invoked. OPEN items include deployment/ABI parity, Config A integer representability, F3 quote and spend authorization, F4 reconciliation, action-specific pause evidence (F6-15), dependency closure and local binary rights, independent finalized reads, lifetime authority qualification and external review before funded use. G7 remains open. [Full F6 register and review logs](../frontier/meteora-raydium-transactions.md)

## Verification

The preceding handoff recorded 2,625 registered workspace tests, 2,539 passing, 86 TODO and zero failures. A08 added zero tests.

`BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F06=devnet node scripts/frontier/devnet-meteora.mjs` exited 1 with both IDLs mismatched and UnqualifiedDeployment. The script performs read-only qualification and runs separately from npm test.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,625 / 2,539 / 86 / 0 | 2,625 / 2,539 / 86 / 0 |

All 44 system tests and all 19 offline end-to-end steps passed. Three separate CLI checks confirmed the read-only probe refuses a disabled F06 flag or a test profile before attempting RPC.

The runner's repository verification sequence through npm run check exited 0, including all 46 aggregate checks. The separate devnet qualification command above remains blocked.
