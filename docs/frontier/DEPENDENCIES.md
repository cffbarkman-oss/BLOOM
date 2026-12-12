# Frontier and app dependencies — historical purpose notes followed by current register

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

The earlier table and narrative record historical purposes and provenance; they
are not the authoritative current dependency list. The generated sections below
are the checked present-day register. Review every generated change before
admitting a new dependency. See [supply-chain verification](../supply-chain.md).

## Toolchain binaries

SHA-256 observation record for the operator-installed non-npm binaries used by
the localnet/devnet lanes, mirroring the platform-tools pin pattern enforced by
the `programs/*/build.localnet.sh` scripts. Requested by the 2026-12-08
dependency and supply-chain audit (research-04), which found the Solana CLI and
Agave test validator recorded by version only. Every digest below was computed
with `sha256sum` on the installed file on host `netcup`, observed 2026-12-08;
nothing was downloaded or installed for this record. The npm gates do not
cover these files. This table is operator evidence, not a gate, not publisher
authentication and not an approval to deploy; devnet/localnet only, nothing
here is cleared for real funds.

| Binary | Version (observed) | Path pattern | SHA-256 | Observed | Host |
| --- | --- | --- | --- | --- | --- |
| solana | solana-cli 4.1.2 (src:182084b8; feat:c763ae0a, client:Agave) | `~/.local/share/solana/install/active_release/bin/solana` | `7de6a75174c99840b76d39857504ecdff291ba88f631203b1a2168ec82a1cb55` | 2026-12-08 | netcup |
| solana-test-validator | solana-test-validator 4.1.2 (src:182084b8; feat:c763ae0a, client:Agave) | `~/.local/share/solana/install/active_release/bin/solana-test-validator` | `493db974bc1a1eb62c413561dd9739455e5afd9abd7367fe7aff9389c0865ce2` | 2026-12-08 | netcup |
| solana-keygen | solana-keygen 4.1.2 (src:182084b8; feat:c763ae0a, client:Agave) | `~/.local/share/solana/install/active_release/bin/solana-keygen` | `6dabc0f003774f9b1828cffa9eb74e9f52ab98921415e29ec0d2d844915d6e42` | 2026-12-08 | netcup |
| cargo-build-sbf | cargo-build-sbf 4.1.0 | `~/.local/share/solana/install/active_release/bin/cargo-build-sbf` | `e74835c5f7b9147151f8d1970e4433a3e5c6f95fc9b1c1bcaffdb423b54678bd` | 2026-12-08 | netcup |
| solana-test-validator (isolated Agave) | solana-test-validator 2.3.13 (src:5466f459; feat:2142755730, client:Agave) | `~/.cache/bark-agave/2.3.13/solana-release/bin/solana-test-validator` | `d1825e82b9bb65752f6adfe03881077686eaf7b9e153a4530a1496eece744df4` | 2026-12-08 | netcup |
| clang (platform-tools) | v1.57 | `~/.cache/solana/v1.57/platform-tools/llvm/bin/clang` | `6672ea42140527104c230c995992edf7147308a370ae3e52163821896d9b8c1a` | 2026-12-08 | netcup |
| ld.lld (platform-tools) | v1.57 | `~/.cache/solana/v1.57/platform-tools/llvm/bin/ld.lld` | `e54c88f3021702b13527e4b255e0e299420ebe11d17ece99a338a5d789ef18ed` | 2026-12-08 | netcup |

- `active_release` is a symlink to `releases/4.1.2/solana-release` at the
  observed date. `scripts/validator.mjs` resolves this install directory; the
  devnet signer runs copies in `/opt/bark/solana/bin` instead (see
  [devnet-signer.md](devnet-signer.md)); the binaries are not on the check
  environment's PATH. The localnet lanes probe `BARK_VALIDATOR_BIN` and
  `~/.cache/bark-agave/<version>/solana-release/bin` (see
  [LOCALNET.md](LOCALNET.md)) and use the isolated Agave 2.3.13 validator,
  whose version string matches the recorded localnet fixture evidence.
- The platform-tools digests equal the build-time pins in all three
  `programs/*/build.localnet.sh` scripts, re-checked at the observed date.
  `SBF_LLVM_BIN` may override the directory; the pins still apply.
- `cargo-build-sbf --version` reports its own default platform-tools as
  v1.54. The reviewed localnet builds do not use that default: they invoke
  the pinned v1.57 `clang`/`ld.lld` directly.
- The remaining binaries in the 4.1.2 release directory (agave-install,
  agave-ledger-tool, cargo-test-sbf, spl-token, solana-bench-tps,
  solana-stake-accounts, solana-tokens and the perf/deps helpers) are not
  invoked by the reviewed lanes and are not pinned here.
- Re-observe and update this table in a reviewed PR after any toolchain
  upgrade or reinstall. A binary that is not installed is recorded as
  "not installed on netcup (observed <date>)", never with a guessed hash.
  All binaries named above were installed at the observed date.

<!-- BEGIN GENERATED FRONTIER DEPENDENCIES -->
## Current locked dependency inventory

Generated by `node scripts/dependency-check.mjs`; `--check` compares this section byte for byte.
The direct table covers every declaration field of all frontier implementation and app workspaces.
The external closure includes direct and transitive registry dependencies reached through runtime,
optional and peer edges; development scope starts from the consumer's own devDependencies only.
A package may occur in both scopes. Workspace links are represented by their target path.
Empty workspaces are included in the workspace list. This inventory is not an approval to deploy.

Workspaces: apps/web, packages/frontier-compliance, packages/frontier-curve, packages/frontier-e2e, packages/frontier-fees, packages/frontier-gates, packages/frontier-ledger, packages/frontier-liquidity, packages/frontier-localnet, packages/frontier-migration, packages/frontier-reconcile, packages/frontier-settlement, packages/frontier-solana, packages/frontier-wallet.

### Direct declarations

| Workspace | Field | Dependency | Declared spec | Locked version | Licence | Lock path |
| --- | --- | --- | --- | --- | --- | --- |
| apps/web | dependencies | @bark/api-client | 0.1.0 | 0.1.0 | UNLICENSED | packages/api-client |
| apps/web | dependencies | @bark/community | 0.1.0 | 0.1.0 | UNLICENSED | packages/community |
| apps/web | dependencies | @bark/evidence | 0.1.0 | 0.1.0 | UNLICENSED | packages/evidence |
| apps/web | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| apps/web | dependencies | @bark/market | 0.1.0 | 0.1.0 | UNLICENSED | packages/market |
| apps/web | dependencies | @bark/paper | 0.1.0 | 0.1.0 | UNLICENSED | packages/paper |
| apps/web | dependencies | @bark/project | 0.1.0 | 0.1.0 | UNLICENSED | packages/project |
| apps/web | dependencies | @bark/projection | 0.1.0 | 0.1.0 | UNLICENSED | packages/projection |
| apps/web | dependencies | react | 19.3.1 | 19.3.1 | MIT | node_modules/react |
| apps/web | dependencies | react-dom | 19.3.1 | 19.3.1 | MIT | node_modules/react-dom |
| apps/web | devDependencies | @types/react | 19.2.14 | 19.2.14 | MIT | node_modules/@types/react |
| apps/web | devDependencies | @types/react-dom | 19.2.3 | 19.2.3 | MIT | node_modules/@types/react-dom |
| apps/web | devDependencies | accessibility-checker-engine | 4.0.35 | 4.0.35 | Apache-2.0 | node_modules/accessibility-checker-engine |
| apps/web | devDependencies | esbuild-wasm | 0.28.2 | 0.28.2 | MIT | node_modules/esbuild-wasm |
| apps/web | devDependencies | fast-check | 4.11.0 | 4.11.0 | MIT | node_modules/fast-check |
| apps/web | devDependencies | playwright-core | 1.56.1 | 1.56.1 | Apache-2.0 | node_modules/playwright-core |
| packages/frontier-compliance | dependencies | @bark/community | 0.1.0 | 0.1.0 | UNLICENSED | packages/community |
| packages/frontier-compliance | dependencies | @bark/compliance | 0.1.0 | 0.1.0 | UNLICENSED | packages/compliance |
| packages/frontier-compliance | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-compliance | dependencies | @bark/market | 0.1.0 | 0.1.0 | UNLICENSED | packages/market |
| packages/frontier-curve | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-curve | devDependencies | @bark/curve | 0.1.0 | 0.1.0 | UNLICENSED | packages/curve |
| packages/frontier-curve | devDependencies | @bark/harness | 0.1.0 | 0.1.0 | UNLICENSED | packages/harness |
| packages/frontier-e2e | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-e2e | devDependencies | @bark/frontier-curve | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-curve |
| packages/frontier-e2e | devDependencies | @bark/frontier-fees | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-fees |
| packages/frontier-e2e | devDependencies | @bark/frontier-ledger | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-ledger |
| packages/frontier-e2e | devDependencies | @bark/frontier-migration | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-migration |
| packages/frontier-e2e | devDependencies | @bark/frontier-reconcile | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-reconcile |
| packages/frontier-fees | dependencies | @bark/frontier-compliance | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-compliance |
| packages/frontier-fees | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-fees | dependencies | @bark/quote | 0.1.0 | 0.1.0 | UNLICENSED | packages/quote |
| packages/frontier-gates | dependencies | @bark/frontier | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier |
| packages/frontier-gates | dependencies | @bark/solana | 0.1.0 | 0.1.0 | UNLICENSED | packages/solana |
| packages/frontier-ledger | dependencies | @bark/frontier-compliance | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-compliance |
| packages/frontier-ledger | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-ledger | dependencies | @bark/ledger | 0.1.0 | 0.1.0 | UNLICENSED | packages/ledger |
| packages/frontier-liquidity | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-liquidity | dependencies | @bark/solana | 0.1.0 | 0.1.0 | UNLICENSED | packages/solana |
| packages/frontier-liquidity | devDependencies | @bark/frontier-localnet | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-localnet |
| packages/frontier-liquidity | devDependencies | @bark/txbuilder | 0.1.0 | 0.1.0 | UNLICENSED | packages/txbuilder |
| packages/frontier-localnet | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-localnet | dependencies | @bark/solana | 0.1.0 | 0.1.0 | UNLICENSED | packages/solana |
| packages/frontier-migration | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-migration | dependencies | @bark/projection | 0.1.0 | 0.1.0 | UNLICENSED | packages/projection |
| packages/frontier-migration | devDependencies | @bark/frontier-curve | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-curve |
| packages/frontier-migration | devDependencies | @bark/frontier-liquidity | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-liquidity |
| packages/frontier-migration | devDependencies | @bark/frontier-localnet | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-localnet |
| packages/frontier-migration | devDependencies | @bark/solana | 0.1.0 | 0.1.0 | UNLICENSED | packages/solana |
| packages/frontier-migration | devDependencies | @bark/txbuilder | 0.1.0 | 0.1.0 | UNLICENSED | packages/txbuilder |
| packages/frontier-reconcile | dependencies | @bark/frontier-fees | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-fees |
| packages/frontier-reconcile | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-reconcile | dependencies | @bark/lifecycle | 0.1.0 | 0.1.0 | UNLICENSED | packages/lifecycle |
| packages/frontier-reconcile | devDependencies | @bark/auth | 0.1.0 | 0.1.0 | UNLICENSED | packages/auth |
| packages/frontier-reconcile | devDependencies | @bark/launch | 0.1.0 | 0.1.0 | UNLICENSED | packages/launch |
| packages/frontier-reconcile | devDependencies | @bark/venues | 0.1.0 | 0.1.0 | UNLICENSED | packages/venues |
| packages/frontier-settlement | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-settlement | dependencies | @bark/frontier-migration | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-migration |
| packages/frontier-settlement | devDependencies | @bark/frontier-ledger | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-ledger |
| packages/frontier-settlement | devDependencies | @bark/frontier-localnet | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-localnet |
| packages/frontier-settlement | devDependencies | @bark/solana | 0.1.0 | 0.1.0 | UNLICENSED | packages/solana |
| packages/frontier-settlement | devDependencies | @bark/txbuilder | 0.1.0 | 0.1.0 | UNLICENSED | packages/txbuilder |
| packages/frontier-solana | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-solana | dependencies | @bark/projection | 0.1.0 | 0.1.0 | UNLICENSED | packages/projection |
| packages/frontier-solana | devDependencies | @bark/txbuilder | 0.1.0 | 0.1.0 | UNLICENSED | packages/txbuilder |
| packages/frontier-wallet | dependencies | @bark/frontier-compliance | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-compliance |
| packages/frontier-wallet | dependencies | @bark/frontier-gates | 0.1.0 | 0.1.0 | UNLICENSED | packages/frontier-gates |
| packages/frontier-wallet | dependencies | @bark/server | 0.1.0 | 0.1.0 | UNLICENSED | packages/server |
| packages/frontier-wallet | dependencies | @bark/solana | 0.1.0 | 0.1.0 | UNLICENSED | packages/solana |

### External dependency closure

| Workspace | Scope | Package | Locked version | Licence | Lock path |
| --- | --- | --- | --- | --- | --- |
| apps/web | runtime | react | 19.3.1 | MIT | node_modules/react |
| apps/web | runtime | react-dom | 19.3.1 | MIT | node_modules/react-dom |
| apps/web | runtime | scheduler | 0.28.0 | MIT | node_modules/scheduler |
| apps/web | development | @types/react | 19.2.14 | MIT | node_modules/@types/react |
| apps/web | development | @types/react-dom | 19.2.3 | MIT | node_modules/@types/react-dom |
| apps/web | development | accessibility-checker-engine | 4.0.35 | Apache-2.0 | node_modules/accessibility-checker-engine |
| apps/web | development | csstype | 3.2.4 | MIT | node_modules/csstype |
| apps/web | development | esbuild-wasm | 0.28.2 | MIT | node_modules/esbuild-wasm |
| apps/web | development | fast-check | 4.11.0 | MIT | node_modules/fast-check |
| apps/web | development | playwright-core | 1.56.1 | Apache-2.0 | node_modules/playwright-core |
| apps/web | development | pure-rand | 8.4.2 | MIT | node_modules/pure-rand |
<!-- END GENERATED FRONTIER DEPENDENCIES -->

<!-- BEGIN GENERATED LICENCE FINDINGS -->
## Current licence findings

Generated after inspecting the complete installed npm inventory, not just frontier and app dependencies.
Any missing, disallowed or contradictory licence is `needs-review` and rejects the gate,
even if this report is up to date.
No needs-review licence findings.

| Path | Package | Version | Status | Evidence |
| --- | --- | --- | --- | --- |
<!-- END GENERATED LICENCE FINDINGS -->
