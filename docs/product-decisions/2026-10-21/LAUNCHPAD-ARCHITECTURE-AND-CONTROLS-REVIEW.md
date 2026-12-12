# Launchpad architecture and control boundaries

23 October 2026. Follow-up to the [feasibility pack](launchpad-feasibility-2026-10-23/README.md).

The owner's approval accepts the pack and its hybrid architectural direction: established infrastructure plus narrowly scoped Bloom contracts, coordination and accounting. It does not select vendors, approve a budget, authorize coding or decide previously unresolved stock-reward timing. The owner has now approved modified Option 2: maximize administrative capability within enforceable user protections. Exact contracts, providers, personnel and numerical control settings remain to be validated.

## Recommended architecture

Keep the approved eight-network scope and both liquidity paths. Use existing qualified wallet infrastructure, blockchain access, liquidity markets and cross-chain transport. Bloom owns the creator experience, template rules, protected-liquidity controller, transaction coordination, fee/reward accounting, recovery status and integration with profiles and project communities.

Use a common product contract across Solana and EVM networks, implemented appropriately for each. Do not force the same code onto incompatible execution environments or assume that identical interfaces imply identical security. AstraSol remains separate; future shared intelligence is an authorized interface, not a copied implementation or a shared operational dependency introduced by this review.

Fast standard launches do not wait for a human project committee. Review the reusable template and infrastructure before enabling it; creators can then launch valid projects automatically. Administrative maintenance delays apply to changes to the platform's powers, not each launch or trade.

## The control decision

| Option | What operators can do | Trade-off |
| --- | --- | --- |
| 1. Freeze nearly all financial behavior at deployment | Operate the interface and publish new versions, with very limited changes to existing deployments | Small administrative attack surface, but serious bugs or provider failures can be difficult or impossible to repair; may conflict with approved migration |
| 2. Protected core with constrained maintenance — recommended | Operate the service, pause affected actions, add qualified routes and perform narrowly permitted migrations, with enforceable boundaries and independent approvals | Preserves repair capability without a general withdrawal power; requires careful contract design and explicit external trust assumptions |
| 3. Broad administrative upgrade authority | Change most financial logic through authorized upgrades | Greatest flexibility, but administrators may be able to rewrite the protections users relied on; inconsistent with strong claims that Bloom cannot take core funds |

The owner selected Option 2 with broader administrative flexibility wherever it preserves user protections. Its restrictions must exist in the actual control structure. A policy document, multiple signatures or a waiting period does not make a replaceable contract rule permanent.

## Maximum administrative capability within protected rights

Owner direction: “Option 2, however giving administrators as much power as possible, without them being able to do any damage to the users by e.g. rewriting old protections that users relied on etc”.

Maximize legitimate operational and product flexibility within the approved protection envelope. Administrators should be able to improve the interface and services, fix software, tune infrastructure, add qualified integrations and new templates, manage Bloom-owned funds, and maintain or replace components where the replacement preserves existing rights and meets the required checks. Do not impose financial-governance approval on every routine interface or infrastructure update. Access remains appropriate to each role, including privacy and account-security boundaries; broader capability is not blanket access to user data or wallets.

Changes affecting existing financial behavior require the applicable independent approval, notice and verification. Users' existing contractual protections, maximum supply, protected-core rights, earned entitlements and authorization limits cannot be weakened by unilateral administrative action. This restriction includes indirect changes through proxies, approvals, registries, replacement components, bridge peers, recovery workflows and role reassignment. Administrative power over Bloom-owned funds excludes customer assets and funded reward liabilities.

A materially different arrangement may be offered separately with informed opt-in where technically feasible. It cannot strip non-consenting users or other holders of shared-pool rights. A new template is not permission to force existing launches onto it. Future fees for existing launches remain subject to their disclosed accepted bounds.

This is a commitment to enforceable authority limits and careful change management, not a claim that software, operators or external providers can never cause harm. Mistakes, outages, exploitable code and provider failures remain risks to test and mitigate. Where preservation of a protection cannot be established, stop the affected change and bring a concrete alternative to the owner rather than treating broad administrative intent as an exception.

## Authority map under approved modified Option 2

| Actor or mechanism | Permitted responsibility | Excluded power |
| --- | --- | --- |
| Trader / wallet owner | Approve transactions and optional delegated mandates; revoke future delegated use; follow supported recovery/exit paths | No claim that revocation reverses transactions already signed or submitted |
| Creator | Select reviewed launch settings, visual identity, optional disclosed allocations and future creator-reward routing | No arbitrary extra supply, withdrawal of protected core, editing completed trades or clawback of earned rewards |
| AI assistant / trader | Prepare launches and act within explicit user permissions and approved templates | No governance role, permission expansion, treasury access or automatic authority to launch a token merely from conversational suggestions |
| Routine Bloom operator | Run coordinators, reconcile receipts, maintain interface and retry eligible work | No unilateral minting, asset redirection, invented credits or customer-wallet recovery override |
| Template publisher | Make reviewed new template versions available | No retroactive rewrite of an existing token's disclosed economics |
| Maintenance approvers | Authorize bounded configuration changes and eligible upgrades after review and notice | Cannot enlarge their own powers to bypass protected restrictions through an alternative admin, proxy, delegate or registry |
| Emergency responder | Immediately pause specifically affected actions under predeclared powers | Cannot withdraw assets, redirect rewards, mint emergency rescue supply, substitute a bridge peer or bypass maintenance review |
| Migration mechanism | Move a protected position to a qualified replacement under enforceable limits | No payment of core principal to creator, operator, unrelated treasury or support fund |
| Reward settlement mechanism | Pay funded, verified entitlements to authorized recipients | No payout merely because an administrator edits a balance; no spending reward liabilities on boosting |

Human roles and quorum sizes remain to be assigned with the implementation design. Different keys held by the same person or controlled through one recovery account are not independent approval. AI agents do not count as independent human signers.

## Protection must survive the control structure

The intended protected rules are: one economic supply, no discretionary creator inflation, no personal core-liquidity withdrawal, no retroactive seizure of earned rewards, and no action outside a user's delegated permission. Exact enforcement differs by subsystem and external provider.

For Bloom-controlled core custody, prefer a small non-upgradeable enforcement layer with narrowly defined operations. Avoid arbitrary external calls, replaceable checks or unlimited token approvals that allow an operator to bypass it. An upgradeable service may coordinate an operation, but cannot gain custody powers simply by replacing its implementation. Changes to destinations, role managers or registries require the same scrutiny as changing code.

This is a design target, not proof it is achievable with every candidate venue. If an underlying pool or bridge has broader upgrade powers, disclose those powers and assess the exposure; a Bloom wrapper cannot remove the dependency's authority. If repair would require breaking an advertised restriction, bring that conflict to the owner before choosing the contract design. Do not hide it in an emergency exception.

OpenZeppelin documents both administrative risk and delayed operations, while its proxy documentation explains replaceable implementation logic. The inference for Bloom is that a delay gives review time but does not itself prohibit a harmful change. It is especially insufficient as an exit safeguard when users cannot freely withdraw protected liquidity. [Access control](https://docs.openzeppelin.com/contracts/5.x/access-control), [proxy upgrade pattern](https://docs.openzeppelin.com/upgrades-plugins/proxies).

## Supply and cross-chain trust

Qualify a fixed-supply original plus backed representations as the first candidate, keeping direct burn/mint as an alternative until venue compatibility is established. For example, moving 100 tokens to another chain locks 100 originals and creates 100 corresponding representations. Returning them removes those representations before releasing their backing. The backing and representation must not both count as circulating tokens or earn holder rewards.

The recommended pattern reduces dependence on changing a native token's mint authority; it does not make bridges trust-free. A false message, compromised verifier or malicious peer change can create unbacked remote claims or release backing to the wrong party. A global cap alone cannot prevent theft within that cap. Require authenticated counterparties, replay prevention, precise units, route limits, reconciliation and explicit control of verifier/peer changes.

LayerZero's OFT design supports lock/burn and mint/unlock patterns with direction-specific peer configuration. That establishes a candidate mechanism, not a guarantee for Bloom's eventual configuration. [OFT technical reference](https://docs.layerzero.network/v2/concepts/technical-reference/oft-reference).

Publish a control manifest for each token family: original/representation contracts, backing locations, mint authorities, transport verifiers, administrators, upgrade paths and active restrictions. Interface labels must distinguish creator powers, Bloom powers and provider powers. No broad “renounced” or “immutable” label if meaningful powers remain elsewhere.

## Liquidity migration

Protected core means operators and creators cannot privately withdraw the position. It does not mean guaranteed dollar principal, a fixed price, or immunity from trading losses, exploits or provider failures. Normal market trades can exchange reserves; protection is about control rights.

A permitted migration should bind the source position, exact destination implementation, assets, minimum received amounts, cost ceiling, deadline and replacement position's control rights. The full principal movement and legitimate costs must reconcile. Do not rely on a manipulable spot valuation as proof that value was preserved. A destination that is independently upgradeable must be assessed for whether it can later release principal.

Under the accepted Option 2 initial standard design, protected-core pool migration is limited to qualified operations within the same chain. Cross-chain token movement remains supported; migration of an entire core pool across chains is a different, non-atomic operation requiring a separately reviewed mechanism. This initial boundary does not remove any launch network or remote-trading path; broader administrative flexibility does not by itself qualify cross-chain core-pool migration. An irreversibly locked venue that cannot support even the required migration must be rejected or raised as a genuine product trade-off.

## Emergency response and recovery

Pause the narrowest affected action. A bad bridge route need not stop an unaffected local market. Preserve claims, transfers and exits where they do not use the compromised mechanism; some incidents may require pausing sells or claims as well. Do not promise universally available exits during a chain or bridge failure.

Require incident evidence, a named accountable responder, a public status explanation and a scheduled review. Do not automatically resume an exploitable route when a timer expires. Resumption requires confirming the cause and remedy, with a separate approval path from the pause. Neither a pause nor a claim of emergency authorizes new withdrawal rights.

Retry only after reconciling on-chain results. An uncertain transfer remains pending rather than refunded while a delayed completion can still arrive. Recovery uses the actual stage's permitted completion, cancellation or claim path. Assisted account recovery must preserve the user-control model; Bloom support staff cannot redirect a wallet through an ordinary admin action.

## Fees and earned rights

New fee/template versions apply to new launches by default. Existing launches can change only within their explicitly disclosed and accepted bounds; the broader intention to revisit Bloom's fees is not unlimited authority to rewrite every existing contract. Creator routing changes apply prospectively under the approved distribution policy. Earned cashback, referrals, creator/holder rewards and charity allocations remain separate funded liabilities.

Claims need a bounded way to establish and correct entitlement before final settlement, including compromised indexing or an incorrect payout root. Neither permanent reliance on one operator's spreadsheet nor arbitrary administrator balance editing is acceptable. Design the proof/correction mechanism alongside the fee-inclusive accounting work.

## Acceptance evidence before deployment

Test malicious use by valid administrators, not only strangers: role escalation; proxy replacement; changing the checker/registry; alternate mint authority; approving a spender; fake destination; false migration valuation; reward-root substitution; stale signatures; peer replacement; duplicate bridge messages; and cross-chain partial failure. Demonstrate that loss of routine operators does not create a withdrawal shortcut, while documenting where provider outages still prevent recovery.

The same user-facing restrictions must be evidenced for both EVM and Solana implementations. Independent review must cover the complete authority graph, including upstream providers. No controls are certified by this planning review.

## Approval and next work

Modified Option 2 is approved. Preserve maximum administrative capability within the protected rights described above. Exact signers, thresholds, timing and contracts remain a single implementation-design package, not a new chain of minor product decisions. No new provider selection, implementation or spend is authorized.

Next, validate fee-inclusive launch settings against candidate venue/transport designs. Any conflict with these controls returns as a concrete comparison. No implementation, spending, deployment or AstraSol/CONTROL work is authorized here.
