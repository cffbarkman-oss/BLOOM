# Frontier runtime dependencies

| Workspace | Dependency | Locked version | Licence and purpose |
| --- | --- | --- | --- |
| auth | @bark/frontier | 0.1.0 | MIT, Q02 binding refusal |
| launch | @bark/frontier | 0.1.0 | MIT, Q03 fee-split refusal |
| venues | @bark/frontier | 0.1.0 | MIT, N1 execution refusal |
| simulate | @bark/solana | 0.1.0 | MIT, token program identity |
| txbuilder | @bark/solana | 0.1.0 | MIT, canonical address decoding |
| wallet | @bark/solana | 0.1.0 | MIT, canonical wallet address width |
| execution | @bark/frontier | 0.1.0 | MIT, Q14 owner-decision refusal |
| frontier-gates | @bark/frontier | 0.1.0 | MIT, recon question types |
| frontier-gates | @bark/solana | 0.1.0 | MIT, base58 identity encoding and validation |
| frontier-migration | @bark/frontier-gates | 0.1.0 | MIT, Q01 and profile gating |
| frontier-migration | @bark/projection | 0.1.0 | MIT, finalized synthetic project identity |
| frontier-liquidity | @bark/frontier-gates | 0.1.0 | MIT, Q01 and test-profile gating |
| frontier-liquidity | @bark/solana | 0.1.0 | MIT, public-address encoding and PDA derivation |
| frontier-localnet | @bark/frontier-gates | 0.1.0 | MIT, test signer and profile and genesis guards |
| frontier-localnet | @bark/solana | 0.1.0 | MIT, local account addresses and genesis encoding |
| frontier-reconcile | @bark/frontier-gates | 0.1.0 | MIT, test-only decision guards |
| frontier-reconcile | @bark/frontier-fees | 0.1.0 | MIT, consent reservation contract |
| frontier-reconcile | @bark/lifecycle | 0.1.0 | MIT, declarative transition graph and scalar types |
| frontier-curve | @bark/frontier-gates | 0.1.0 | MIT, Q01/Q03 and test-profile gates |
| frontier-fees | @bark/frontier-gates | 0.1.0 | MIT, Q03/Q05/Q08 test-only guards |
| frontier-fees | @bark/quote | 0.1.0 | MIT, disclosure validation, canonical encoder and offline contract kit |
| frontier-ledger | @bark/frontier-gates | 0.1.0 | MIT, owner decision and synthetic assumption guards |
| frontier-ledger | @bark/ledger | 0.1.0 | MIT, accounting interfaces and offline property harness |
| frontier-solana | @bark/frontier-gates | 0.1.0 | MIT, Q01 assumption and decision guards |
| frontier-solana | @bark/projection | 0.1.0 | MIT, projection event types for offline F11 measurement |
| frontier-compliance | @bark/frontier-gates | 0.1.0 | MIT, Q05 decision and simulation profile checks |
| frontier-compliance | @bark/compliance | 0.1.0 | MIT, matrix evaluator and privacy worker |
| frontier-compliance | @bark/community | 0.1.0 | MIT, posting and promotional reuse contracts |
| frontier-compliance | @bark/market | 0.1.0 | MIT, listing service and workflow types |
| frontier-fees | @bark/frontier-compliance | 0.1.0 | MIT, quote and consent gates |
| frontier-ledger | @bark/frontier-compliance | 0.1.0 | MIT, synthetic claim and expense reservation gates |
| frontier-wallet | @bark/frontier-compliance | 0.1.0 | MIT, signing stage gates |
| frontier-wallet | @bark/frontier-gates | 0.1.0 | MIT, Q02/Q05 profile and cluster guards |
| frontier-wallet | @bark/server | 0.1.0 | MIT, type-only recon identity interface |
| frontier-wallet | @bark/solana | 0.1.0 | MIT, public-address encoding and point validation |

The devnet path adapter invokes the operator-installed Solana CLI and solana-keygen. A01 used CLI 4.1.2. The package adds no third-party npm runtime dependencies.

## A09 Raydium instruction layout sources

A09 checked both raw JSON files at Raydium's immutable archive revision
`2d040c47b2a5c8117c030102798c9ed9660b7f22`. The archive carries an MIT
licence. The release records attribute the IDLs to Anchor builds from
LaunchLab `d80268d` and CPMM `3d69122`. The existing wave-2 notice also
applies to the discriminator and argument declarations used by the internal
A09 decoder. [Archive licence](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/LICENSE) · [Retained notice](../../packages/venues/idl/LICENSE.raydium-docs-v1)

| IDL and scope | SHA-256 of downloaded JSON | Decoder use |
| --- | --- | --- |
| [LaunchLab 2026-09-09](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/launchlab/2026-09-09/raydium_launchpad.json) | `94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb` | Exact-in buy and sell arguments and the fixed A09b account mapping. Each IDL account list ends at its fifteenth entry. |
| [CPMM 2026-10-30](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/cpmm/2026-10-30/raydium_cp_swap.json) | `e970d765469559c62089c0cf0bdceb6524c36eb9fd1ae7244d1ef85dd3afcaac` | Base-input swap arguments and the 13 fixed A09b account roles. |

The LaunchLab report of mandatory trade remaining accounts comes from
Raydium documentation under CC-BY-4.0. That source falls outside A09's
allow-list for implementing layouts. The separate Raydium IDL mirror has
no verified licence grant. A09 therefore has no eligible complete LaunchLab
trade layout. The GPL SDK is excluded. No Raydium runtime dependency was
installed. [Instruction reference](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/products/launchlab/instructions.mdx#trade-remaining-accounts) · [Documentation licence](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/resources/license.mdx#documentation) · [Wave-2 provenance](../../packages/venues/idl/README.md)

## A18 fixture web workspace

The browser renderer uses React 19.3.1, React DOM 19.3.1 and Scheduler 0.28.0 (MIT).
The private app uses esbuild-wasm 0.28.2 (MIT) at build time and playwright-core
1.56.1 (Apache-2.0) for Chromium fixture tests. Type declarations and their
transitives appear in the generated licence inventory. All assets are served locally.
Q08 leaves production framework and hosting open.

A12b links no third-party program SDK. The localnet C program calls two validator syscalls and the validator-provided legacy SPL Token program. Test assembly uses the internal MIT txbuilder. External tools are the installed platform-tools v1.57 compiler/linker and isolated Agave 2.3.13 test validator already used by A11.

A22 uses the existing internal MIT gates at runtime. The curve, fee, reconciliation, ledger and migration packages are internal MIT development dependencies of the private composition workspace.

A14c uses the existing internal MIT gates and F8 destination interface. The localnet test uses the internal F5 ledger, A23c harness, Solana primitives and transaction builder. Both synthetic programs use the A12b pinned compiler/linker and validator-bundled legacy SPL Token.

A38 pins IBM Equal Access `accessibility-checker-engine` 4.0.35 (Apache-2.0)
as an apps/web development dependency. The Chromium suite loads its local
engine and uses the IBM_Accessibility ruleset. The package declares no npm
dependencies and the preview client has no engine import.
