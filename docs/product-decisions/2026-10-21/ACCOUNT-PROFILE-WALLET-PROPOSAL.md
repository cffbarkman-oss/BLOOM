# Account, profile and wallet identity — proposal for owner decision

UPDATE: The owner has selected a modified model with automatic Bloom-wallet provisioning. See [ACCOUNT-WALLETS-MULTICHAIN-LAUNCHPAD.md](ACCOUNT-WALLETS-MULTICHAIN-LAUNCHPAD.md). The proposal below is retained as history.

21 October 2026. Not yet approved. Existing hybrid user-control/custody direction and autonomous authority within approved mandates remain in force. This discussion concerns identity and permission separation, not a reopened custody decision.

## Options

1. Wallet-first identity: a primary wallet anchors the profile and sign-in. Familiar for wallet-native users; wallet changes/recovery and wallet-free social/paper participation need extra handling.
2. Persistent Bloom account with flexible login and multiple linked wallets (recommended): a stable profile independent of any single wallet; wallet-free community and paper participation; optional wallet-based authentication and ownership-verified wallet links; permissions separately granted.
3. Account plus built-in wallet as the default onboarding route: every new account is guided toward an embedded wallet. Potentially convenient onboarding, with additional provider, recovery, security and custody-design dependencies. Exact custody architecture cannot be inferred from the word embedded and is not selected here.

## Recommended Option 2 boundaries

- One stable profile per account across web/mobile, with pseudonymous handle and continuity of Blooms, friendships, subscription and separately evidenced achievement tracks. This does not claim one verified human per account.
- Permit entry without a funded wallet for social participation, paper trading and other eligible services. Recommend passkey/account login and optional verified-wallet login, linked deliberately rather than silently merging profiles. Exact authentication methods and recovery design remain open.
- Support multiple ownership-verified wallets and explicitly distinguish watch-only addresses. Public addresses alone do not prove ownership. Do not credit watched wallets' holdings or trading achievements to the user.
- Viewing portfolio data, proving holder eligibility, signing a manual trade and authorizing an AI mandate are separate permissions. Connecting or authenticating a wallet grants no automatic trading authority.
- Keep wallet addresses/balances private on Bloom by default unless the user chooses otherwise. This concerns profile association, not anonymity of public blockchain activity. Public achievements and holder-channel participation may disclose information; exact visibility must be explained and selected.
- Apply holder-channel eligibility to a verified wallet and sufficiently current holdings evidence, without requiring that address to appear publicly on the profile. Method and freshness thresholds remain open.
- Manual actions require the applicable user authorization; the AI may act without per-trade prompts inside a separately approved mandate for explicit wallets/capital. Revocation, renewal and session management need concrete implementation requirements.
- Paper balances are separate virtual ledgers, visibly labeled; no real funds or custody required for paper participation. Preserve the previously approved ability to rank up through any achievement track.
- Recovering the Bloom account does not by itself recover an external wallet or recreate previously revoked trading permissions. Fund recovery depends on the chosen wallet design and must not be promised by account recovery.

## Authentication references

Sign In With Solana authenticates address control using a standardized message: https://github.com/phantom/sign-in-with-solana . WebAuthn provides public-key authentication credentials scoped to a relying party: https://www.w3.org/TR/webauthn-3/ . Neither source alone establishes a complete Bloom account recovery or delegated-trading permission system.

## Still open

Owner selection of identity approach; exact sign-in/recovery factors; embedded-wallet offering/provider and timing; profile visibility; wallet reassignment and abuse controls; holder verification freshness; permissions and mandate limits. No implementation, provider account or spending is authorized by this proposal.
