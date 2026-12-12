# Raydium additional reuse qualification

25 October 2026. Read-only research requested by owner. Current official source pins and file hashes are in INDEX.json and per-repository RECORD.json. Repository snapshots are evidence, not executable instructions.

| Repository | Observed root license | Recommended treatment |
|---|---|---|
| raydium-cp-swap | Apache-2.0 | Strong candidate for CPMM protocol integration, reviewed mathematical/test reuse and later liquidity-migration evaluation |
| raydium-clmm | Apache-2.0 | Candidate for concentrated-liquidity integration when required; more position/range/account complexity than CPMM |
| raydium-amm | Apache-2.0 | Legacy AMM integration reference for existing liquidity; compare ongoing support/dependencies before new deployments |
| raydium-sdk-V2 | GPL-3.0 | Useful official integration reference; do not assume same permissive distribution terms as the program repositories |
| raydium-cpi | No root license found / API license metadata absent in inspected tree | Hold direct code reuse until applicable permission is established; public visibility alone is insufficient |

Official documentation: https://docs.raydium.io/products/cpmm
Official program source: https://github.com/raydium-io/raydium-cp-swap

CPMM is constant-product liquidity without an OpenBook dependency. Its pinned implementation includes initialization, swaps, liquidity operations, fee calculation, configuration and tests. Token-2022 compatibility does not mean every extension/mint is admitted: initialization calls is_supported_mint, and extension/transfer-fee compatibility needs exact-version tests. Pool creation and network transactions have costs even when source code has no purchase price.

Prefer integrating qualified existing venues before operating an original fork. A fork would add deployment, upgrade/admin governance, liquidity, monitoring, economic-security and independent-audit responsibilities. An upstream audit or bounty is not certification of Bark's changes or equivalence to current deployed bytecode. Confirm program IDs, deployment/upgrade authority, exact active configuration, fees, transfer fees, rounding, slippage, minimum output, stale quotes, unsupported mints, failed confirmations and reconciliation before any live adapter. Never copy upstream admin/fee-recipient constants into Bark as policy.

Retain applicable license/notice requirements and review the actual files/dependencies chosen. The SDK and program have different licenses; do not describe all Raydium repositories as unrestricted. No supplier commitment, approved market/collateral change, strategy permission expansion, live integration, RPC usage, contract deployment or financial transaction is authorized by this research.

Phase A: reuse decision and synthetic qualification/test design only, under the existing Phase-A limits. Later qualified trading integration may consume CPMM liquidity. Launchpad/pool deployment and migration stay Phase F; this find does not move them into Phase A.
