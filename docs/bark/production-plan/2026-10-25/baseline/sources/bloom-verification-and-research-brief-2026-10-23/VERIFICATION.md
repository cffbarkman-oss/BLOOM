# Bloom project and holder verification comparison

23 October 2026. New options await owner selection. Existing public hub, private wallet association and project independence rules remain approved.

## Decision boundary

The [approved community specification](../bloom-product-direction-2026-10-21/PROJECT-COIN-COMMUNITY-HUBS-PROPOSAL.md) already distinguishes official representation, wallet control and holder eligibility. Every indexed asset retains its public hub even without an official team. Verification does not authorize control over public criticism, independent evidence, user assets or trading. This comparison selects how to establish these distinct claims.

| Option | Verification approach | Consequence |
|---|---|---|
| 1 Reviewed admission | Human review of project claims and initial holder admission, supported by cryptographic and onchain evidence; automated rechecks still needed | Careful individual handling but unnecessary delay and staffing burden for routine holders |
| 2 Layered evidence and automatic holder checks | Automated wallet-control verification; reviewed project-authority evidence; current qualified holdings drive room access; humans handle disputes and exceptional representations | Best balance of speed, truthful labels, privacy and operational effort |
| 3 Broad automatic attestations | Accept qualifying machine-verifiable project credentials and more custodial, locked, bridged and delegated holdings using adapters; review exceptions | Broader convenience, but greater dependency, revocation and false-acceptance surface before qualification |

Recommend Option 2. This does not prevent later qualified expansion. No supplier, identity service, token threshold or refresh interval is selected by this proposal.

## Recommended scope

**Wallet control.** Use a clearly scoped, single-use sign-in challenge bound to Bloom, the account/session, intended purpose, issue/expiry time and network where applicable. It must not grant trading permissions, spend approvals or a transfer. Support the actual wallet type rather than rejecting every contract wallet or trusting any displayed address. Ethereum sign-in and contract-signature standards provide relevant mechanisms; Solana has its own message/sign-in standards. Exact embedded, external, multisig and smart-wallet support still requires qualification. [ERC-4361](https://eips.ethereum.org/EIPS/eip-4361), [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271), [Solana authentication](https://solana.com/docs/frontend/messages-and-auth).

**Project representation.** First establish the exact chain and contract/mint. Review a coherent evidence package linking the person or team to authority: relevant deployment/admin/multisig evidence where available, corroboration through established project channels and explicit organizational or governance authorization where appropriate. A launch factory's deployer is not automatically the project owner. A compromised social account, purchased domain or old deployer key cannot alone resolve a disputed claim. Pseudonymous teams can qualify; do not require public legal identity for every project. Legal identity checks may still be needed for particular regulated services under separate rules.

Use descriptive labels such as “wallet control verified,” “project representative verified” and “community organizer.” State scope, last check and material limitations. Never substitute “safe token,” investment approval or verified claims for representative verification. Evidence of authority is not evidence that announcements are true.

**Holder admission.** Check enrolled, owner-authorized wallets against a published rule for the canonical asset. Direct balances are the baseline; recognize locked, staked, LP, bridged or custodial forms only where the exact beneficial claim, conversion, double-counting and revocation behavior can be qualified. A bridge's pooled balance or exchange deposit address is not proof of a particular user's entitlement. Unqualified forms show “not currently verifiable,” not a false zero balance or an assertion that the user owns nothing.

Aggregate approved wallets only when the rule permits it and avoid counting the same claim twice. Do not let a project secretly change its gate or demand spending authority as proof. Exact minimums, anti-dust design, time-held requirements if any and supported representations need one costed recommendation rather than arbitrary token values in this decision.

**Freshness and outages.** Revalidate on admission and relevant balance/control changes, with a bounded freshness policy appropriate to the chain. Only a still-valid authorization may continue; a failed query cannot create new admission or extend expired eligibility. Show “verification pending” for missing or stale evidence rather than calling the user a nonholder. After verified loss of eligibility, stop future restricted reads/posts and all derived previews, notifications and AI access. Previously viewed content cannot be recalled. Exact validity intervals and outage behavior need measured cost/freshness qualification before release.

**Privacy.** Show the minimum eligibility/role label, not private wallet addresses or exact balances by default. Enrollment needs a disclosure that even holder-room membership may reveal a holding relationship. Avoid a public holder membership list by default; participation inside a room remains visible to its audience. Bloom's starting managed-room policy does not make membership proofs zero knowledge or hide them from Bloom. Any later cryptographic privacy claim needs separate qualification.

**Disputes and recovery.** Preserve the existing review and appeal system. Contain only the disputed official privileges, keep the public hub available and avoid giving a claimant control while evidence is unresolved. Key recovery, account recovery and project succession do not automatically transfer official authority. Recheck the affected claim and record scope changes; no new multi-layer governance ladder is proposed.

## Costs and qualification

Ordinary offchain message signing does not require a token transfer or network transaction fee. RPC reads, indexing, infrastructure, contract-wallet validation and human review still have costs. Providers, chains and exact account types must be tested; do not promise every wallet verification is universally free or instantaneous.

Estimate monthly cost as active membership checks times effective read cost, plus change subscriptions/indexing, state storage and review workload. Deduplicate repeated checks within the qualified freshness window. A new token room need not permanently allocate a running server. Public documentation cannot establish Bloom's workload price or operational SLA.

Before implementation, specify and later test replay/foreign-domain signatures, wrong chain/asset, factory deployers, changed contract signers, fake project channels, compromised representatives, disputed takeovers, unsupported holdings, stale sources, reorgs, double counting and private-content leaks. No signatures or real project verifications were requested or performed here.

After this policy choice, prepare the exact representation/freshness contract through research. Bring back only material scope, privacy or cost tradeoffs. The next larger owner package can be social/media capacity and free-versus-paid operating economics.
