# Grants: programmes, status and owner decisions

Working folder for Bark's equity-free grant applications (owner decisions K5 and K6 in [DECISIONS.md](../../context/DECISIONS.md)). The drafts are in [drafts.md](drafts.md).

**Nothing here has been sent, signed up for or submitted.** Charlie applies, and only after the B9 legal answers (K6). Bark is not live: nothing runs on mainnet, there has been no outside security audit, and nothing here is cleared for real funds. Grant money is never fee income, and Bark's own fee stays 0 bps (zero-fee policy) in every text in this folder.

## Sources

The programme facts come from three research reports kept by the queue on netcup, outside this repository: `res-grants-programmes` (9 Dec 2026), `res-grants-verify` (9 Dec 2026) and `res-grants-recheck` (15 Dec 2026, read at main `4bf83d3e`). The pages were read with plain HTTP GET, with no sign-ups, logins or form submissions. Hosts are named below without links. **Unverified** means not read. It never means "no".

## Binding owner decisions

| Id | What it says for grants | Where |
| --- | --- | --- |
| K5 | No equity, SAFE, convertible or token terms from grants, accelerators or funds. Only equity-free programmes, after their terms are verified. | [DECISIONS.md](../../context/DECISIONS.md), 9 Dec afternoon |
| K6 | Prepare now, apply later. Charlie applies after the B9 legal answers. | same |
| B9 | Legal answers gate anything that makes the repository or product public. | [DECISIONS.md](../../context/DECISIONS.md), 8 Dec evening |
| Q3 (A) | The only open-source grant component is the **token-facts reader**: a slot-stamped mint and Token-2022 fact reader with observed, unknown and unavailable states. Released only after the B9 answers and a clean O7 licence gate. The "Outcome unknown. Don't retry." checker is not published before the outside audit. | [DECISIONS.md](../../context/DECISIONS.md), 10 Dec 01:05-01:10 |
| Money 5 (A) | Grant payouts land in a wallet Charlie holds himself, outside every agent environment. It is treasury, not product money path. No agent sees its key, and it is never the devnet test wallet. | Live decisions log on netcup (10 Dec); not yet in the repo copy |
| Money 10 (A) | K5 stands; revisit when the outside audit has a price. | Live decisions log on netcup (10 Dec); not yet in the repo copy |
| Q24 (A) | BNB Chain grant terms stay unverified until Bark's BNB code starts. | Live decisions log on netcup (10 Dec); not yet in the repo copy |

## Programmes and status (as read 15 Dec 2026)

| Programme | Host | K5 | Status | Draft |
| --- | --- | --- | --- | --- |
| Solana Foundation, standard grant (public goods, milestone-based) | solana.org/grants-funding | Eligible (standard track only) | Rolling, no deadline. The page says primarily commercial projects "usually won't qualify" and points them to convertible grants. The application form is client-rendered; its questions are **unread**. Agreement, payout asset and KYC **unverified**. | [Draft A](drafts.md#draft-a-solana-foundation-standard-grant) |
| Superteam Earn, Agentic Engineering grant (Global, $200 USDG) | earn.superteam.fun | Eligible ("Equity-Free") | **Applications paused** since 22 Apr 2026. Half upfront after KYC, half on shipping a working MVP. | [Draft B](drafts.md#draft-b-superteam-earn-agentic-engineering-grant) |
| Colosseum Eternal Award ($25,000 non-dilutive prize, any chain) | colosseum.com/eternal | Apparently equity-free (a prize); any follow-on accelerator offer is equity and must be declined | **Not entered: Charlie decided no on 17 Dec 2026 (G-2).** Sprints start until 20 Mar 2027. Needs a sign-up, weekly videos, a demo and repo access; listings are public by default. Rules, terms, IP and KYC **unread**. | None (not entered, G-2) |
| Superteam Earn, regional listings (45 of 47) | earn.superteam.fun | Equity-free | Region-locked, no Swedish or Nordic chapter, all paused. Bark does not qualify. | None |
| Superteam Earn, Startup Accelerator Grant (DD.xyz API credits) | earn.superteam.fun | Unverified | Open, in-kind credits for a third-party risk engine (restricted by M3 and M9). Not pursued. | None |
| BNB Chain Grants | bnbchain.org/en/grants | Unverified | Terms not published. Stays unverified until BNB code starts (Q24). | None |
| Base Builder Grant (up to $5,000) | docs.base.org | Unverified | Round 2 closed, round 3 not announced. Requires Builder Codes on live Base transactions; Bark has no Base code and mainnet sends are blocked. | None (dropped for now) |
| Optimism / Base retro funding | gov.optimism.io | n/a | Paused; Year 5 outlook (to April 2027) forecasts 0 OP. No programme to apply to. | None (dropped) |
| Solana Foundation convertible grant; Colosseum accelerator; BNB Chain MVB; Base Batches; Base Ecosystem Fund | various | **Excluded** (convertible, SAFE, token warrant or investment) | n/a | None |
| Base Creator Grant | docs.base.org | Excluded (for content creators, not product teams) | Closed | None |

## What is built, and what a draft may claim

Every claim in [drafts.md](drafts.md) must match this table. Check it again against main on the day Charlie applies.

| Claim | On main? | Evidence |
| --- | --- | --- |
| Token-2022 mint decoder (mint and freeze authorities, transfer fee, transfer hook, permanent delegate) | Yes | `readToken2022Mint` in [packages/solana/src/token2022-extensions.ts](../../../../packages/solana/src/token2022-extensions.ts), tests in [packages/solana/test/token2022-extensions.test.ts](../../../../packages/solana/test/token2022-extensions.test.ts) |
| Four display states (observed-true, observed-false, unknown, unavailable); missing evidence never reads as absence | Yes, as a pure combiner | `FlagStatus` in [packages/market-intel/src/authority-flags.ts](../../../../packages/market-intel/src/authority-flags.ts), tests in [packages/market-intel/test/authority-flags.test.ts](../../../../packages/market-intel/test/authority-flags.test.ts); spec [docs/bark/engineering/risk-states/SPEC.md](../../engineering/risk-states/SPEC.md) |
| A Bark read tagged with slot and commitment | Type only | `FactSource` (`kind: "bark-read"`) in [packages/market-intel/src/authority-flags.ts](../../../../packages/market-intel/src/authority-flags.ts); nothing produces it yet |
| A slot-stamped RPC mint read | **No** | `getAccountInfo` in [packages/solana/src/rpc.ts](../../../../packages/solana/src/rpc.ts) keeps only `value` and drops the response slot |
| A reader that fetches a mint and fills the facts | **No** | `readToken2022Mint` has no caller outside its own tests |
| Decoder exported from `@bark/solana` | **No** | [packages/solana/src/index.ts](../../../../packages/solana/src/index.ts) does not export `token2022-extensions.js` |
| Open-source licence on any component | **No** | [LICENSE](../../../../LICENSE) is "All rights reserved"; [packages/solana/package.json](../../../../packages/solana/package.json) is `private` and `UNLICENSED` |
| On-chain programs, localnet only | Yes (money path, unaudited; never offered as a public good) | [programs/bark-liquidity-controller](../../../../programs/bark-liquidity-controller), [programs/bark-settlement](../../../../programs/bark-settlement), [programs/bark-wallet-receipt](../../../../programs/bark-wallet-receipt) |
| TypeScript monorepo of workspace packages | Yes | Generated list and totals: [docs/package-index.md](../../../package-index.md) (quote the totals line on the day, never a remembered number) |
| Invitation-only private alpha, draft rules | Draft only | [docs/bark/product/private-alpha/DRAFT-Q11-Q16.md](../../product/private-alpha/DRAFT-Q11-Q16.md) |
| Any Base or EVM code | **No** | Docs only, for example [docs/venues/evm-read-adapters.md](../../../venues/evm-read-adapters.md) |

So until a slot-stamped RPC read merges, the drafts describe the token-facts reader as **partly built: decoder and states built, RPC read not yet built**.

## Decisions Charlie needs to make

Nothing in this table is decided here. Money and legal points are Charlie's alone.

| # | Decision | Kind | Notes |
| --- | --- | --- | --- |
| G-1 | When the B9 legal answers have arrived, so that applying can start (K6). | Legal | No record on main that they have arrived. |
| G-3 | Amount asked and the split per milestone in each draft. | Money | Every amount in [drafts.md](drafts.md) is a placeholder. |
| G-4 | The licence for the token-facts reader, and the public repository it is released from. | Legal | Release only after the B9 answers and a clean O7 licence gate (Q3 A). |
| G-5 | The legal entity, team details and KYC data given to a programme. | Legal | Superteam uses Sumsub identity checks; the Solana Foundation and BNB terms are unread. |
| G-6 | For Superteam: a public repository, or a private one with reviewer access. | Legal | Touches code confidentiality and B9. |
| G-7 | Tax and VAT on token-denominated grants in Sweden, and receiving grant tokens on mainnet. | Legal, money | Payouts go only to the wallet Charlie holds (Money 5). The questions are queued for the legal pack (`legal-02c-virtuals-grants-questions`). |

## Decided

| # | Decision | Answer | Date and source |
| --- | --- | --- | --- |
| G-2 | Enter Colosseum Eternal or not (Q-R1 of `res-grants-recheck`). | **No.** Bark does not enter Colosseum Eternal. | Charlie, 17 Dec 2026 01:07 CET (t266u). The held research item `res-colosseum-eternal-terms` was retired the same night. |

## Rules for editing this folder

- Claims only about what is on main or decided in a dated owner decision. If a claim stops being true, fix the draft in the same PR as the change, or mark it.
- No user numbers, no "live", no "audited", no mainnet readiness. Same-model AI review is not an outside audit.
- No paid ranking, boosts or promotion as a use of funds (C6).
- No wallet address, key or account detail in this folder.
