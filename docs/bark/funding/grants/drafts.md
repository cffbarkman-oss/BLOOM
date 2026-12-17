# Grant application drafts

One short draft per open, equity-free programme in the [README](README.md) table. **Not sent.** Charlie edits and applies, and only after the B9 legal answers (K6). Placeholders read **[Charlie decides: ...]**; every money ask and legal point is one of them.

Each Bark claim links to the evidence on main; the README's "What is built" table is the full list. If main changes, the README table and these drafts change together.

Shared lines for every draft:

- **Funding type.** Equity-free grant only. Bark accepts no convertible grant, SAFE, equity, token warrant or token allocation (K5).
- **Status.** Bark is in development and not live. Nothing runs on mainnet. Testing is on localnet and devnet only. An outside security audit is required before mainnet or any real funds, and it has not happened.
- **Fees.** Bark's own fee is 0 bps (zero-fee goal). The grant is not fee income.
- **Payout.** To a wallet Charlie holds himself, outside every agent environment (Money 5). [Charlie decides: payout address, given only in the form itself, never in this repo.]

## Draft A: Solana Foundation standard grant

Programme: solana.org/grants-funding, milestone-based grants for public goods (standard track only; see README). The form's own questions are unread, so the sections follow the page's list: overview, public good, why Solana, milestones and budget, use of funds.

**Project overview.** Bark is a Solana launchpad in development. A creator launches a token and explains it; a trader inspects the evidence and the costs, trades, and can recover the state of a transaction if something goes wrong. Code today is a private TypeScript monorepo (package list: [docs/package-index.md](../../../package-index.md)) and on-chain programs built for localnet only ([programs/](../../../../programs)). [Charlie decides: quote the package totals line on the day.]

**The public good.** An open-source Solana **token-facts reader** (owner decision Q3 A). For one mint it reads the mint account at a stated slot and reports the mint and freeze authorities and the Token-2022 transfer fee, transfer hook and permanent delegate. Each fact carries its source, slot and observation time, and one of these states: observed, unknown or unavailable. A missing fact never reads as "safe" or "revoked"; only an observation does ([risk-state spec](../../engineering/risk-states/SPEC.md)). Any wallet, explorer or launchpad could reuse it to show the same honest states.

**What is built today (partly built).**

- The Token-2022 mint decoder: `readToken2022Mint` in [packages/solana/src/token2022-extensions.ts](../../../../packages/solana/src/token2022-extensions.ts), with tests in [packages/solana/test/token2022-extensions.test.ts](../../../../packages/solana/test/token2022-extensions.test.ts).
- The state combiner (observed-true, observed-false, unknown, unavailable, each unknown with a reason code): [packages/market-intel/src/authority-flags.ts](../../../../packages/market-intel/src/authority-flags.ts), with tests in [packages/market-intel/test/authority-flags.test.ts](../../../../packages/market-intel/test/authority-flags.test.ts).
- Not built yet: the RPC read that stamps the slot (today `getAccountInfo` in [packages/solana/src/rpc.ts](../../../../packages/solana/src/rpc.ts) drops it) and the reader that joins the read, the decoder and the combiner. This is milestone M1.

**Why Solana.** Bark is Solana-first by decision; Base and BNB come later. The reader decodes Solana account layouts and Token-2022 extensions directly, so it exists only on Solana.

**Open-source plan.** Today every file is "All rights reserved" ([LICENSE](../../../../LICENSE)) and the package is `UNLICENSED` ([packages/solana/package.json](../../../../packages/solana/package.json)). Release comes after the B9 legal answers and a clean licence gate (O7). [Charlie decides: licence; repository URL.]

**Milestones.**

| Milestone | Deliverable | Evidence | Amount |
| --- | --- | --- | --- |
| M1 | Slot-stamped mint read and the reader that fills the facts, tested offline on recorded devnet account bytes | Merged change, tests green | [Charlie decides: amount] |
| M2 | Open-source release of the reader with docs and examples, after the legal review and licence gate | Tagged public release | [Charlie decides: amount] |
| M3 | Reader used in Bark's invitation-only private alpha on devnet ([draft alpha rules](../../product/private-alpha/DRAFT-Q11-Q16.md)) | Public changelog entry | [Charlie decides: amount] |

**Budget and use of funds.** [Charlie decides: total and split.] Funds go to building and maintaining the open reader. Never to marketing, paid ranking or promotion.

**Team and legal entity.** [Charlie decides: names, entity, KYC data.] Location: Sweden.

**What Bark does not claim.** No live product, no mainnet deployment, no outside audit, no users, no open-source release yet.

Not offered as the public good: the on-chain programs (money path, unaudited) and the "Outcome unknown. Don't retry." checker (not published before the outside audit, Q3 A).

## Draft B: Superteam Earn Agentic Engineering grant

Programme: earn.superteam.fun, Global listing, $200 USDG, **applications paused**. Use only if it reopens. Half is paid after KYC and half on shipping a working MVP. Before applying, Charlie decides G-5 (KYC data) and G-6 (public repo, or private with reviewer access) from the README.

> **What we will build.** Bark is a Solana launchpad in development, not live. With this grant we ship one small working Solana piece: the slot-stamped read for our token-facts reader. Its decoder and display states already exist ([decoder](../../../../packages/solana/src/token2022-extensions.ts), [states](../../../../packages/market-intel/src/authority-flags.ts)). Each fact reads as observed, unknown or unavailable, and never "safe" by default.
>
> **How we use AI tools.** Bark's engineering runs on AI coding agents. Every change is reviewed in a fresh session; money, wallet and on-chain changes get two fresh reviews and the owner's sign-off. These are same-model reviews, not an outside audit. [Charlie decides: the subscription the $200 receipt covers.]
>
> **Solana integration.** Reads mint accounts and Token-2022 extensions; devnet first. Mainnet reads only through Bark's explicit read opt-in.
>
> **Ship criteria.** A working MVP and its repository [Charlie decides: public, or private with reviewer access] by [Charlie decides: date].

## Not drafted

- **Colosseum Eternal Award:** not pursued, Charlie decided no on 17 Dec 2026 (G-2).
- **BNB Chain Grants, Base Builder Grant, DD.xyz credits:** terms unverified or prerequisites not met.
- **Retro funding:** no programme running.
- **Convertible, SAFE, token-warrant and investment programmes:** excluded by K5.
