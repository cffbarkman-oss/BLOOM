# Token supply, allocation, vesting and authorities — owner decision proposal

23 October 2026. Owner approved Option 2: reviewed allocation templates with bounded customization and the proposed supply, vesting, reserve and authority principles. Research/documentation only; no issuance, deployment, token purchases, spending or implementation.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Approved foundation

[Launch liquidity Option 2](LAUNCH-LIQUIDITY-AND-PRICE-FORMATION-PROPOSAL.md) is approved: reviewed curve/graduation and direct-funded-pool paths. [One economic token across chains](MULTICHAIN-TOKEN-MODEL-PROPOSAL.md), visual-first [creator studio](LAUNCHPAD-CREATION-EXPERIENCE-PROPOSAL.md) and balanced economics remain. Exact numerical fee/supply settings and transfer/provider details remain open. This concerns tokens created through Bloom's launchpad, not automatic tokenomics for the separate Bloom marketing token or future blockchain native asset.

## Options

1. One uniform allocation template. All launches use essentially the same allocation and authority structure, potentially with no reserved team tokens. Easy comparison, but too rigid for different community/project funding needs. No numerical split is implied here.
2. A small menu of reviewed allocation templates with bounded customization. Offer community-led launches with zero reserved team supply, projects with disclosed vested team supply and optional purpose-specific ecosystem reserves. Publish complete supply and authority accounting. Recommended; exact percentages, limits and schedules require modeling and owner approval.
3. Bespoke allocations and advanced issuance policies. Support highly customized distributions, emissions and administration through individual review at launch. More flexibility, but more review burden and less comparability. Not permission for arbitrary unreviewed minting or hidden allocations; possible later expansion.

## Approved Option 2 direction

### Supply and accounting

Recommend a fixed declared global maximum for the standard initial templates, without creator-discretionary inflation. More complex inflationary/rebasing mechanisms need a separate reviewed template and owner decision; this does not rule them out permanently. Exact total supply, decimals, initial minted amount and unused-cap issuance implementation remain open. Require a published schedule/purpose for any not-yet-issued units rather than treating unused cap as discretionary creator inventory.

Create a supply budget accounting for 100% of the declared allocation, with recipient/controller, purpose, release conditions, issued/unissued state and intended chains. Typical categories are public sale/launch inventory, pool/graduation inventory, optional creator/team tokens and optional ecosystem/community reserves. No mandatory Bloom equity-like token allocation is added; economics remain the approved fee-modeling direction.

Keep purpose allocation and chain distribution as separate dimensions. A token on another chain is not a second allocation. Avoid counting escrow backing twice. Curve inventory transferred to a pool is a lifecycle movement, not fresh supply; model sale and remaining pool reserves accordingly. Any issuance/burn policy and unallocated reserve disposition must reconcile globally, including in-flight transfers.

### Creator/team holdings and reserves

Allow a zero-reserved-team path. Nonzero reserved creator/team allocations must be declared and vest under a reviewed schedule; recommend time-based release, with an optional disclosed cliff followed by gradual release rather than an undisclosed fully liquid team grant. Exact caps, cliff and duration are not selected. Any template allowing an initial released portion needs explicit review and disclosure, not a silent exception.

Show reserved allocations separately from later market acquisitions and actual known holder concentration. A zero-reserved-team template does not prove creators own no tokens, prevent concealed affiliated purchases or guarantee a fair launch. Known/declared affiliations can be shown with evidence; do not invent identities for unknown wallets.

Optional ecosystem, community or treasury reserves need a stated purpose, authorized controllers and distribution rules. They are not automatically publicly circulating merely because allocated. Disclose lock/withdrawal powers, recipient eligibility where applicable and unused reserve handling. Renaming team-controlled inventory community supply must not hide practical control. Exact reserve programs are separate from existing platform progression/tournament prize decisions.

### Vesting and transfer behavior

Enforce schedules with qualified contracts or equivalent chain mechanisms, not only dashboard promises. Display start, cliff if any, release progression, beneficiary, vested/unvested/claimable/claimed amounts, revocability and any administrative change/transfer rights. Recommend standard team schedules that cannot be unilaterally accelerated by the creator after launch.

Cross-chain movement must not reset vesting, make locked units freely transferable or duplicate claims. Block unsupported transfers of locked positions until a qualified preservation/migration mechanism exists. Do not claim vesting prevents every economic sale: some mechanisms permit beneficiary/ownership transfer. Disclose such rights and distinguish a release lock from an absolute inability to sell an economic claim. Contract library reuse does not establish correct behavior for every token/chain.

### Liquidity versus token locks

Vesting team tokens is distinct from restricting withdrawal of core pool liquidity. Show both policies separately. Neither should impose an ordinary holder sell penalty or indiscriminately freeze user balances. Pool ownership, fee collection and permitted migration remain the liquidity-policy decision, with exact lock design still open. No guarantee of exit price or absence of a rug pull follows from either lock.

### Administrative powers

Recommend no arbitrary creator minting or account-freezing power in the standard template. Where cross-chain transfers require minting on a destination, constrain it to validated source debits and separately approved issuance under the global policy. Do not advertise mint authority revoked everywhere if the bridge retains it. Ordinary source/burn and destination/mint accounting differs from creating extra global economic supply.

Review and disclose token freeze, transfer restriction, metadata, upgrade, bridge-peer, pause and escrow withdrawal authorities separately, including who can change those controllers. A bridge pause is not the same power as freezing holders' local accounts. If limited emergency/upgradable authority is needed, specify its scope, controlling quorum, notification/delay where appropriate and abuse risks. No particular multisig threshold, delay or admin provider is selected. An upgrade route must not quietly defeat a stated supply or vesting guarantee.

Visual changes to a project page do not change onchain token economics. Later expansion, migrations and template modifications need explicit review and rights/disclosures consistent with existing holders; do not treat creator editing permission as unlimited contract authority.

### Creator and trader presentation

The creator studio presents comparable template summaries and an editable allocation table with totals, release timeline, actual controlling addresses/roles and chain breakdown. Validate costs and pool funding separately; allocating tokens does not create quote-side liquidity. Before launch, flag overlaps, missing recipients, unsupported powers and conflicting limits.

Traders can inspect global/max/current/circulating supply with definitions and uncertainty, distribution, upcoming unlocks and authorities. Labels describe checked facts, not certify investment quality. Fees remain separate from percentages of token supply. AI may explain or simulate configurations but cannot choose hidden allocations or deploy without approval.

## Evidence checked 23 October 2026

- [Solana Set Authority](https://solana.com/docs/tokens/basics/set-authority) distinguishes mint/freeze roles and permanent removal of specific authority. This supports explicit role labels, not a universal promise across all token standards.
- [OpenZeppelin finance documentation](https://docs.openzeppelin.com/contracts/5.x/api/finance) describes vesting schedules and notes ownership can be transferred, so unvested economic rights may be sold. It also highlights token/chain-specific accounting caveats. No implementation/library version selected.
- [LayerZero OFT reference](https://docs.layerzero.network/v2/concepts/technical-reference/oft-reference) describes debit/credit transfers and direct/adapter mechanisms. Transfer mint authority must be reconciled with global supply invariants; these documents do not establish a validated Bloom bridge.

## Open choices and validation

Template list, percentage caps, supply/decimals, vesting schedules, initial circulation, reserve controllers, authority architecture, bridge compatibility and exact contracts remain open. Model both liquidity paths and multi-chain claims before selecting numbers. Test duplicate releases, ownership transfer, funded-late vesting, global cap accounting, cross-chain lock bypass, admin upgrades, mislabeled reserves and partial deployment. No code, contracts or capital commitment authorized.

## Recommended next major product decision

Launch admission and readiness: required creator disclosures, automated checks versus human review, which conditions block deployment, and how review status is presented without confusing a launch listing with endorsement. Keep this separate from the approved visibility of all indexed tokens in trading/research.


## Owner approval and next decision

The owner says “Choose Option 2 and discuss launch readiness”. Approve the allocation/authority direction; percentages, schedules and technical mechanisms remain open. [Launch admission and readiness](LAUNCH-ADMISSION-AND-READINESS-PROPOSAL.md) is pending. No implementation or spending.
