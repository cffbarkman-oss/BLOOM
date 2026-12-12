> **Later owner selection — 26 October 2026:** [protection2 / settlement3 / fallback settlement2](../../../amendments/2026-10-25-launchpad-first/PROTECTION-SETTLEMENT-SELECTION-2026-10-26.md) now govern the qualification direction. Earlier recommendation wording below is its dated source-comparison record; no named implementation, qualification task or build is activated.

# Constrained holder and exact settlement: source comparison

26 October 2026 (Europe/Stockholm). Existing bounded Phase-A qualification; no provider award, controller implementation, live call, price change or new spending authority. The finite migration arithmetic has independent acceptance at `79589e5615b69a8d6089972228ad6bef039628e2`; that acceptance does not extend to an actual holder or settlement service. The source comparison at `f64c056a379505651fa709e12cc2bded3f7192f1` is independently accepted for the bounded source/text scope only: seven receipt tests, full-cache verification and four extra corruption controls pass. Actual holder and settlement qualification remain open.

**Finding:** native DAMM v2 fee delegation can separate a routine fee caller from the LP NFT owner. It does **not** remove the owner's principal powers. A generic multisig adds approval controls but does not supply Bark's required principal restrictions. No inspected named component is qualified as the complete constrained holder.

The qualification recommendation remains a restricted holder covering both recipient branches and all eligible residuals, with a separately funded exact-entitlement claim arrangement. This is a direction to investigate within existing authority, not an approved build of a financial controller or a change to Candidate A's 11% timed/25-hour and 89% protected allocation. Expiry must never grant private principal withdrawal.

## Named candidates and actual source findings

The [source receipt](../../../../../phase-a/launchpad/holder-comparison/SOURCE-EVIDENCE.json) pins 16 source files and 28 excerpts across three public repositories. Full source objects were read as text; no vendor module, tests, SDK or program ran. The [interface comparison](../../../../../phase-a/launchpad/holder-comparison/DBC-INTERFACE-COMPARISON.json) separately records two full IDL identities and six selected instruction records. Public source is distinct from verified deployed behavior.

| Option / reuse route | Evidence inspected | Suitability for Bark and remaining qualification |
| --- | --- | --- |
| Native DAMM v2 timed/permanent locks; D study, C future protocol integration | `MeteoraAg/damm-v2@5398b5c7c534de014091132da37c6478cce671a8`: position state, vesting refresh, removal, permanent lock, split and close paths | Timed vesting moves released amounts to unlocked liquidity. Removal then accepts available unlocked amounts subject to protocol checks. Permanent locking removes amounts from the unlocked balance; it is not evidence that the whole protected core can later migrate. Owner-signed split preserves separate liquidity categories but means successor positions also need coverage. Neither native lock alone demonstrates the complete required protection/migration contract. |
| Native fee-only delegate behind a constrained owner; C candidate | Same program's `PositionDelegatePermission`, `assert_authority_with_owner_destinations`, claim/remove handlers and delegate update; changelog 0.2.2 | `ClaimPositionFeeToOwner` checks destination owner ATAs. `ClaimPositionFee` is an unrestricted fee destination permission and takes precedence if both bits are granted. Claim-only permission does not itself grant removal. SPL delegate allowance must be zero; source explicitly rejects nonzero allowance. **NFT owner bypasses delegate permission checks**, can update permissions, and controls owner-only split/close paths. This is useful plumbing, not a constrained owner. Permission and SPL delegate revocation are separate. |
| Published DAMM v2 client; C candidate, no install/use | `MeteoraAg/cp-amm-sdk@7ba4162ed925c609b6737010ecd73835edf7b2cd`: removal, fee-claim and permanent-lock builders | MIT repository license inspected. Builders expose principal-removal and fee-claim operations; they do not supply Bark-specific enforcement. DBC's pinned `idls/damm_v2.json` and this SDK's `src/idl/cp_amm.json` are **byte-identical**, metadata version 0.2.5; all six selected instruction records agree. This narrows interface drift but proves neither compiled source equivalence, deployed version, caller account compatibility nor current upgrade authority. |
| Squads v4 multisig/timelock as sole NFT holder; D comparator | `Squads-Protocol/v4@af94153ff77a28b6effe46b9c94baaa93742b48c`: vault execution, generic signed CPI loop, config execution, README warning | Validated proposals execute supplied instruction messages with vault signer seeds. The inspected protected-account list guards the proposal; it does not impose Bark's principal/destination policy. Members, threshold and timelock have configuration actions. This is intended general governance, not a vulnerability finding. **Insufficient as sole principal enforcement**, though governance behind an independently constrained authority may merit later comparison. AGPL-3.0 license, not permissive. Audit files exist in the tree; their contents, version match and applicability were not reviewed, so no audit/security qualification is claimed. |
| Restricted owner for every eligible position plus constrained migration/recovery; E only if reusable alternatives fail | Required behavior derived from approved protections; no named complete implementation qualified | Preferred qualification direction. Must constrain NFT transfers/approvals, delegate changes, fee versus principal destinations, owner-only splits and successors, all eligible residuals, upgrade/admin escape paths, and interrupted whole-core migration. No broad operator/multisig override, immutable burn workaround or discretionary principal treasury is accepted. A production implementation needs separate reviewed scope and security/dependency qualification. |

Program source license is the **Meteora Noncommercial Licence**, not the client's MIT license. Source was inspected as evidence, not executed, forked or adopted. Commercial program-source reuse and any derivative work need applicable rights qualification. The retained license text expressly preserves fair-use rights; this record is not legal clearance. Using a deployed protocol, using its client, and copying its program source are separate qualification questions.

## Principal, residual and recovery coverage

The accepted arithmetic demonstrates that separate 89/11 floors can leave a creator-branch residual: at model liquidity 1001, 890/110/1. Both actual recipient NFT owners and any successor position must be constrained, including that residual. Calling the creator percentage zero is not a substitute. The Compounding model's dead liquidity is `100 << 64` liquidity units; it is not a known token value without the complete executable pool configuration and price. No literal full-pool-drain promise follows.

| Required protection | What is established here | Still unrun / needed |
| --- | --- | --- |
| Post-expiry protection | Source confirms vesting refresh and unlocked-removal pathways; owner authority remains broader than delegate authority | A qualified restricted owner, post-expiry adversarial tests, exact deployed program/config and all owner/admin/upgrade paths |
| Fee/principal separation | Native fee-only and owner-destination permission paths exist in the pinned source and shared IDL | Exact selected permissions, NFT custody/control, transfer/revoke/approval behavior and constrained owner's fee-recipient rights |
| Both recipient branches, residuals and successors | Prior model exposes floor residual; inspected split needs both owners and accepts multiple liquidity categories | Actual migration destination accounts/NFTs, all rounding residuals, split/transfer escape coverage and enforceable successor restrictions |
| Whole-core migration and recovery | Native removal is a primitive; permanent lock is not a restricted migration mechanism | Allowed destination/program/mints, minimum net returns, atomicity or safe staged state, idempotency, costs, authority expiry and failure recovery without private principal release |
| Upgrade and operational continuity | No binding controller or keeper has been selected or executed | Program-data/upgrade authority, emergency/recovery scope, keeper incentives/budget, loss of signer, independent security review and named responsible operators |

## Exact creator settlement comparison

The accepted native-curve example is unchanged: 0.68% gross; provider 20% of gross trading fee. At 1000 quote input, native whole 5% of the post-provider remainder gives 0.272 versus the approved model entitlement 0.300; 6% gives 0.3264. Neither whole-percent setting alone is exact. The 2.669 modeled contribution before operations is not product profit or a funded reserve.

| Mechanism | Assessment |
| --- | --- |
| Native 5% or 6% alone | Does not satisfy the exact model entitlement. Do not silently round away obligations, claw back an uncontrolled overpayment, change 0.68%, or add a user charge. |
| Native 5% plus a funded exact top-up | Comparison fallback only. Requires actual native-paid receipts, correct recipient/asset/program/decimals and fee mode, carry-forward rules, conservation, earned-fee funding, retry/replay safety and prevention of double payment. |
| Restricted segregated earned-fee claims with exact obligations | Preferred qualification comparison, pending proof. Receipt-bound funding and liabilities must remain distinct from uncollected accrual, unknown outcomes and paid claims. No arbitrary operator ledger, customer-wallet custody, implicit conversion, LP principal or unsupported subsidy is authorized. |

The separate finite synthetic entitlement model at `cc052727516c853d2fd7beacb7e7062bae679930` is now independently accepted for supplied-receipt arithmetic: 18 tests and seven additional groups, including 4,000 adversarial operations. Read its [qualification report](ENTITLEMENT-QUALIFICATION.md) and [current review receipt](../CONTINUATION-REVIEW.json) alongside this comparison. It does not establish chain authentication, real fee collection, funded production claims, controller enforcement or commercial feasibility.

## Reproduction and limits

From the isolated repository root:

```sh
python3 phase-a/launchpad/holder-comparison/test_check.py
python3 phase-a/launchpad/holder-comparison/check.py
python3 phase-a/launchpad/holder-comparison/check.py --cache-root phase-a/launchpad/holder-comparison/.objects --dbc-cache /workspace/BARK-launchpad-protocol-research/phase-a/launchpad/research/.objects/MeteoraAg__dynamic-bonding-curve
```

Portable checks verify delivered excerpt bytes and internal record consistency. Full-cache checks additionally compare full pinned source blobs, trees, ranges and both full IDLs. Neither is a vendor runtime, protocol test, deployment check or proof that all possible escape paths were exhaustively reviewed. Source caches remain ignored; no hooks, program scripts, dependency installation, wallet/RPC calls or financial operations are needed.
