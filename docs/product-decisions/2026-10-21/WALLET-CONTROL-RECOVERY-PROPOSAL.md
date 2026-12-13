# Owner decision — Bloom wallet control and recovery

Prepared and approved 21 October 2026. Status: Option 2 approved by the owner. Owner response: “I agree with you completely, choose option 2: user control with assisted recovery”. The Option 2 product rules below are accepted; alternatives are retained for decision history. Supplements ACCOUNT-WALLETS-MULTICHAIN-LAUNCHPAD.md. Documentation only; no provider selected, wallets created, implementation, spending or other-chat messages.

## Existing approved scope

Automatic Bloom wallet per account with addresses on supported chains; external wallets additionally connect; separate virtual paper wallet; flexible sign-in; one profile; broad autonomous trading inside an explicitly granted mandate. Automatic creation and login do not themselves grant trading authority.

## Options considered

1. Strict self-managed recovery: user controls wallet credentials and backups; Bloom provides guidance but cannot restore lost credentials. Strong independence, greater onboarding and recovery burden.
2. User-controlled embedded wallet with assisted recovery and separately delegated trading (selected): automatic creation, user-controlled ownership, enrolled recovery methods, verified exit capability and revocable AI signing permissions. Configuration and dependencies require verification before describing the implementation as non-custodial.
3. Custodian-controlled wallet: Bloom or a custody partner controls keys and restores customer access through its recovery process. Convenient support recovery, materially different custody and operational model requiring separate assessment.

## Approved Option 2 product requirements

- User controls ownership, export/exit and changes to delegation. Bloom support must not be able to unilaterally take ownership, extract keys, transfer funds outside the mandate or expand permissions through an account reset.
- No seed phrase exercise required merely to create an account. Guided recovery enrollment before prompting users to fund or activate live trading; incoming on-chain transfers cannot be prevented by an onboarding gate.
- Flexible social/account sign-in is distinct from wallet authorization. Sensitive actions require stronger user verification. Email/social account reset alone must not bypass wallet safeguards.
- Recommend passkeys plus a separately enrolled backup route. Exact methods, independent factors, recovery approvals and waiting periods remain open; copies synced through the same cloud account are not independent recovery factors.
- Support can guide recovery, but cannot guarantee access when every valid recovery method is lost. Restoring the profile alone must not be represented as recovering funds.
- A tested user exit path is required: export where appropriate, or independently usable wallet control/recovery. Provider outage and Bloom outage scenarios must be tested; an export button that only works while both services are operating is not proof of outage recovery.
- Users may authorize autonomous trading while offline, including allocation among approved strategies. Enforce mandate permissions outside the model. AI cannot export keys, alter recovery, expand its authority or make arbitrary withdrawals. Required trading transfers to approved venues/contracts remain possible within the mandate. Exact supported policy constraints must be verified per chain and provider.
- User can revoke future delegated signing. Already broadcast transactions cannot be undone by revocation; existing on-chain approvals, orders and positions require explicit reconciliation.
- After security recovery or suspected compromise, revoke affected sessions/delegates and require explicit reconfirmation before automated trading resumes. Explain effects on pending orders and open positions. Routine login on an already trusted device is not security recovery.
- External wallets retain their own recovery procedures. Paper balances remain an account-level simulation and never establish ownership of real assets.

## Research grounding and limitations

Privy documents user-controlled, service-controlled and quorum-based ownership configurations, additional authentication and transaction policies. Authentication choice and configuration matter; an embedded-wallet label does not establish custody or recovery guarantees. Its authentication documentation recommends MFA when delegated login methods control wallet access. These sources support feasibility categories, not selection or independent security validation of a provider.

https://docs.privy.io/security/wallet-infrastructure/policy-and-controls
https://docs.privy.io/authentication/overview

## Remains open

Provider and technical custody architecture; exact authentication/recovery factors and thresholds; cooling periods; independent exit method per chain; chain rollout; delegate and on-chain approval revocation behavior; enforceable mandate limits; operational recovery controls. Approval covers the product model and its stated boundaries; it does not authorize implementation or spending.
