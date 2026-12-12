# Launchpad technical feasibility review

23 October 2026. Read-only source, documentation and public-chain review against [the approved candidate specifications](../launchpad-template-specifications-2026-10-23/README.md).

**Verdict: the architecture remains a credible engineering direction, but the shortlisted templates are not ready to implement unchanged or enable for users.** We found specific incompatibilities and reduced several evidence gaps. No provider is qualified by this review. All eight networks, both launch paths and existing user protections remain in scope.

## Findings that change the plan

1. Meteora source supports a finite curve endpoint and partial-input final trades. The 25% buffer is not an automatic reason to inflate supply. Exact one-billion configuration and integer graduation receipts still need execution evidence.
2. Meteora DBC requires some liquidity locked after day one. Whole-core migration is unavailable during that lock; permanent locking would prohibit it indefinitely. Native vesting followed by a protected controller is a candidate, subject to explicit acceptance of the temporary limitation.
3. LaunchLab's documented locked/burned graduated LP and Pools.trade's permanent lock do not establish Bloom's required whole-core migration. Treat these as incompatible routes under the present requirements unless a supported alternative is proven.
4. Official HyperSwap V2/V3 addresses were recovered. V2 factory/router code exists, but the published factory artifact runtime differs from the observed code. The version/audit relationship remains unresolved.
5. **Current Uniswap documentation now includes HyperEVM.** Code exists at its published PoolManager and PositionManager addresses. This corrects the earlier search result and provides a new comparison candidate; it does not silently replace HyperSwap.
6. Robinhood published v4 contracts have code; its published USDG responds with six decimals and WETH with eighteen. USDG is a quote candidate, not an approved substitute for USDC.

## Read the evidence

- [Provider fit and design trade-offs](01_PROVIDER_FINDINGS.md).
- [Network, asset and cross-chain findings](02_NETWORKS_AND_TRANSPORT.md).
- [Acceptance gaps and recommended next decision](03_ACCEPTANCE_AND_NEXT_STEP.md).
- [Per-instance assessment](INSTANCE_ASSESSMENT.json), [published dependency bindings](NETWORK_BINDINGS.json), [pinned source references](SOURCE_PINS.json).
- [Observed contract code](CODE-PRESENCE-CHECKS.JSON), [asset reads](ROBINHOOD-ASSET-READS.JSON), [RPC access limitations](RPC-ATTEMPTS.JSON), [documentation validation](VALIDATION.json).

Public-chain calls only read chain IDs, block numbers, deployed code and token decimals. They sent no transactions and used no funded account or paid key. Seven runtime byte strings are retained for reproducibility; their SHA-256 digests are file fingerprints, not EVM code hashes or source-match attestations. No integration, simulation, security acceptance or performance tests were executed.

The source package and Bloom mirror are local copies on the same computer. Remote Git persistence is not verified. AstraSol and CONTROL were untouched.
