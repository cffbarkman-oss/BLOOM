# Legal question pack: subscriptions, VAT, AI output, sponsored slot, BNB and Base licences, data terms

| | |
| --- | --- |
| Date | 9 Dec 2026 (Europe/Stockholm) |
| Status | **Draft question pack for Charlie to send to the existing legal team.** It asks questions. It gives no answers and no legal conclusions. |
| Queue item | `legal-02-question-pack` (kind: docs) |
| Owner basis | 8 Dec 2026 evening B9 (`docs/bark/context/DECISIONS.md`): Charlie sends the legal questions; legal answers gate public steps and the Meteora devnet calls, not the private merge. 6 Dec #10 (use the existing legal team, now). 6 Dec #11 (factual reference with attribution and exact licence verification). 6 Dec #14 (first-party informational alerts allowed). 6 Dec #18 (conduct list). 6 Dec #19 (data providers). 7 Dec 17:22 (zero-fee goal; Vercel/Supabase evaluation only). |
| Basis note | Owner decisions 9 Dec 2026 (morning picks), C7: queue the legal question pack now, docs only. C2: the private alpha stays free; the first paid product is "Bark Pro"; nothing is charged before a payment rail is decided. C5: an always-free list (warnings, evidence states, recovery, support, first-party alerts, creator AI assistance, basic trading and charting); a paid plan never gives rank, badges or trust signals. C6: a sponsored slot comes later, after launch. The 8 Dec evening B9 row still governs: legal answers gate public steps, not the private merge. |
| Overlap | The twelve questions in [LEGAL-BRIEF.md](../recon-import/LEGAL-BRIEF.md) (MIT at the root, Meteora, Squads, Raydium, pump.fun mirror, retained docs, Python dependencies, sign-off) are **not repeated** here. Where a Base or BNB question overlaps the brief, this pack says so. |
| Review kind | Same-model (Claude) research only. Not an audit, not legal advice. Nothing here is cleared for real funds. |

## How to read this pack

- Each question has five parts: the **question**, the **clause or fact it rests on** (with source and access date), **why Bark needs the answer**, **what it gates**, and the **options Bark is considering**.
- Gates use four labels: **private alpha**, **public launch**, **a venue** (a named chain venue) and **a data source**.
- Source tags:
  - **V** = fetched with `curl -sL` in this run on **2026-12-09**, HTTP 200. The quoted text was checked against the fetched file.
  - **R** = quoted in a queue report (named in the row) and read on **2026-12-09**. **Not re-fetched in this run.** Treat as the report's reading.
  - **U** = unverified: not checked here, or the source could not be read.
- Missing evidence is never treated as a yes. Where a term is unknown, the question says so.

---

## Part 1. Paid subscriptions and consumer terms

### Q1. Consumer rules for a paid "Bark Pro" subscription

- **Question:** Which consumer rules apply to a paid digital subscription sold to people in Sweden and the EU: the withdrawal (cooling-off) right, auto-renewal, price-change notice and cancellation? What must the checkout and the terms say?
- **Rests on:** Revenue report §2.1 lists this as a legal question, with no clause quoted (**R**, `res-revenue-model-options.md` §2.1, accessed 2026-12-09). **U**: no consumer-law source was read in this run.
- **Why Bark needs it:** The recommended first paid product is "Bark Pro" with two experimental price points of about $15 and $30 a month. No price is approved (**R**, revenue report §5.2).
- **Gates:** The first paid plan. The private alpha is free (revenue report §5.1; 9 Dec O6: metrics "no target set").
- **Options:** (a) Ask legal for a written checklist for checkout and terms before any price is shown. (b) Launch the first paid plan in one country first. (c) Defer any paid plan until the alpha data is in.

### Q2. Which legal entity sells the subscription

- **Question:** Which legal entity (company, country, registration) is the seller and the data controller for paid plans, creator add-ons and the public terms?
- **Rests on:** No seller entity is named. A text search of `/home/bark/bark-context/` and `docs/bark/context/` for "legal entity", "seller", "company number" and similar terms found no match (**V**, 2026-12-09). The answer is a fact that only Charlie can supply.
- **Why Bark needs it:** Consumer terms, VAT, privacy notices and the payment rail all name a seller. Without it, no terms can be drafted.
- **Gates:** Public launch of any paid feature. Also the private alpha if invitees are asked to accept terms.
- **Options:** Charlie names the entity, or legal advises on which entity to set up first.

### Q3. VAT on digital services sold to consumers

- **Question:** How must VAT be charged on a paid digital subscription and on creator add-ons sold to consumers in the EU, including buyers outside Sweden? Does a non-EU seller need an EU VAT registration, and which one-stop scheme applies?
- **Rests on:** Revenue report §2.1 lists "VAT on digital services" as a legal question (**R**). The rule itself is **U**: not checked in this run.
- **Why Bark needs it:** A price shown to a consumer must say whether VAT is included. A missing VAT rule changes the net amount Bark receives.
- **Gates:** The first paid plan and creator add-ons. Not the free alpha.
- **Options:** (a) Ask legal to confirm the VAT treatment and the registration route before pricing. (b) Sell first to one country only. (c) Defer paid sales.

### Q4. Refunds for creator add-ons

- **Question:** What refund terms are required for a one-off creator add-on priced between about $49 and $299 (analytics, verified profile, sponsored slot), and do they differ for consumers and for business buyers?
- **Rests on:** Revenue report §2.3 lists "refund terms" as a legal question and gives the price range (**R**, accessed 2026-12-09). **U**: no refund rule checked.
- **Why Bark needs it:** The refund rule sets the cancellation text on the checkout page. A creator removed for a conduct breach (6 Dec #18) may also raise a refund question.
- **Gates:** Public launch of creator add-ons. Not the alpha.
- **Options:** (a) Ask legal for consumer and business refund wording. (b) Offer no add-ons until the wording is approved. (c) Use one refund rule for all buyers, if legal allows it.

---

## Part 2. Research output, AI output and personal data

### Q5. Is research or AI output "investment advice"?

- **Question:** In Sweden and the EU, does an AI assistant or research output that names a token and gives an interpretation or a prediction count as investment advice, a financial promotion, or a regulated crypto-asset service? Does a plain fact label (for example "not detected by source X at time T") change the answer?
- **Rests on:** Revenue report §2.1 and §2.2 list "whether research or AI output counts as investment advice in Sweden/EU" as a legal question (**R**). Bark's own rule: fact, interpretation, risk and prediction are kept apart (`VISION.md`, "Principles"; **V**, `docs/bark/context/VISION.md`). **U**: EU crypto-asset rules and Swedish financial-marketing rules were not read in this run.
- **Why Bark needs it:** The paid AI quota, the research depth and any alert that names a token all depend on the answer.
- **Gates:** Any AI assistant or AI quota shown to users, including inside the private alpha. Also public launch.
- **Options:** (a) Plain research and factual labels with a disclaimer. (b) Limit AI output to education and to first-party facts. (c) Partner with a licensed provider. (d) Defer AI output to paid plans until legal answers.

### Q6. Do token-condition alerts count as advice?

- **Question:** Does an alert that tells a user a token condition has been met (price, liquidity, graduation, a warning changing state) count as investment advice? Does it matter whether the alert is factual, or whether Bark chooses the condition?
- **Rests on:** Revenue report §2.1 limit (b), and owner 6 Dec #14: first-party informational alerts are allowed ("your transaction finalized", "your claim is available"). Third-party wallet-following alerts, copy and sniper execution and perps are deferred (**R**, `DECISIONS.md` 6 Dec #14). Alerts on tokens are not covered by #14 and need a legal view.
- **Why Bark needs it:** Paid alerts are the main planned use of the paid tier.
- **Gates:** Any paid alert on a token. First-party transaction and claim alerts are not in question here.
- **Options:** (a) Paid alerts only on Bark's own transaction and claim events. (b) Token alerts that show only the user's chosen factual condition, with no ranking or buy signal. (c) No token alerts in paid plans.

### Q7. Provider terms for resale of AI output

- **Question:** Do the terms of the AI model provider that Bark chooses allow the output to be included in a paid plan and resold as part of a subscription? Which terms apply to output that Bark stores?
- **Rests on:** Revenue report §2.2 lists "provider terms for resale of model output (unverified)" (**R**). No provider has been chosen. **U**: no provider terms read.
- **Why Bark needs it:** A paid AI quota sells model output. Storing output may also be a separate use.
- **Gates:** The paid AI quota. Not the free AI assistance in the launchpad (VISION, "optional free").
- **Options:** (a) Choose a provider whose terms allow the paid use, after reading them. (b) Sell the feature, not the raw output. (c) Keep AI free until a provider is chosen.

### Q8. Personal data in AI prompts

- **Question:** If a user's prompt includes a wallet address, a holding or a trade history, which data rules apply to sending it to a third-party model provider? Does Bark need a data-processing agreement with the provider, a notice to the user, or removal of wallet identifiers before the call?
- **Rests on:** Revenue report §2.2 lists "personal data in prompts" as a legal question (**R**). The Bark rule is that wallet reads stay limited to the minimum needed (6 Dec #4; **R**, `DECISIONS.md`). **U**: no GDPR or Swedish rule read in this run.
- **Why Bark needs it:** Any AI feature that reads a user's wallet context sends personal data.
- **Gates:** Any AI feature used by real users, including the private alpha.
- **Options:** (a) Strip wallet identifiers before each model call. (b) Sign a data-processing agreement with the provider. (c) Tell users in the notice and ask for consent. (d) Keep AI on public token data only.

### Q9. Identity review for a verified profile

- **Question:** Does a verified-profile identity review (checking that a creator is who they say they are) need a stated lawful basis, a retention period, and an ID document check by a third party? Can Bark run a name-and-link check without storing ID documents?
- **Rests on:** Revenue report §2.3 lists a verified profile "(identity review, never a safety verdict)" (**R**). **U**: no data-protection rule read in this run.
- **Why Bark needs it:** A verified badge is a creator add-on. The check collects personal data.
- **Gates:** Public launch of a verified profile. Not the alpha.
- **Options:** (a) Name-and-link checks only, with no ID store. (b) Third-party ID check, with Bark keeping only the result. (c) No verified badge in v1.

---

## Part 3. Sponsored slot and paid promotion

### Q10. Disclosure wording for a "Sponsored" slot

- **Question:** What label, placement and wording are required for a paid "Sponsored" slot in Sweden and the EU? Is the word "Sponsored" enough, or must the paying party also be named?
- **Rests on:** Revenue report §2.3 and §6 Q4: option (b) is "a separate 'Sponsored' slot with conduct review, never in organic, trending or risk surfaces" (**R**). Advertising disclosure rules are **U**: not read in this run.
- **Why Bark needs it:** A paid slot that looks like organic content breaks the honesty rules (VISION, "Product honesty"; 6 Dec #18).
- **Gates:** The sponsored slot, at public launch or later. Owner 9 Dec C6 (**R**, `DECISIONS.md`): one separate, clearly labelled "Sponsored" slot, conduct-reviewed, never in organic, trending or risk surfaces, after launch.
- **Options:** (a) "Sponsored" label on the slot and the paying party named. (b) Label only. (c) No sponsored slot.

### Q11. Crypto-asset marketing rules for promoting third-party tokens

- **Question:** Which marketing rules apply when Bark is paid to promote a third-party token in Sweden and the EU? Does the rule change if the token's creator pays?
- **Rests on:** Revenue report §2.3 lists "crypto-asset marketing rules for promoting third-party tokens (unverified, needs the legal team)" (**R**). **U**: not read.
- **Why Bark needs it:** This is the main legal risk of a sponsored slot.
- **Gates:** The sponsored slot and any creator promotion. Not the alpha.
- **Options:** (a) No paid promotion of third-party tokens. (b) Promotion allowed only with the required risk warning on each ad. (c) Promotion only for Bark's own launches.

### Q12. Creator-paid promotion of the creator's own token

- **Question:** Is a paid promotion bought by a token's own creator, and shown on that token's page, treated as "undisclosed paid promotion" under the conduct list? What disclosure is enough?
- **Rests on:** Owner 6 Dec #18 names "undisclosed paid promotion or fabricated performance claims" as misconduct (**R**, `DECISIONS.md` 6 Dec #18). B11 (8 Dec evening) lets one reviewer-verified item trigger a protective action (**R**). **U**: legal view not requested before this pack.
- **Why Bark needs it:** It sets the rule for creator add-ons on Bark's own launches.
- **Gates:** Creator add-ons and the sponsored slot, at public launch.
- **Options:** (a) Ban creator-paid promotion on the creator's own token. (b) Allow it with a visible label. (c) Allow it and rely on the conduct process only.

---

## Part 4. Base and BNB venue licences

Repeated from the BNB licence report (§8, **R**, `res-bnb-licence-artefacts.md`) and the Base venue dossiers (**R**, `res-base-venue-dossiers.md`). Items L1–L9 in the BNB report are cross-referenced by number in each question.

### Q13. Uniswap v4 on a BNB testnet or local fork (BNB report L1)

- **Question:** May Bark deploy its own copy of Uniswap v4 contracts on BSC testnet or on a local fork under the "non-production use" right of the BUSL-1.1 licence?
- **Rests on:** The BUSL-1.1 text says: "The Licensor hereby grants you the right to copy, modify, create derivative works, redistribute, and make non-production use of the Licensed Work." Parameters: Licensor "Universal Navigation Inc."; Additional Use Grant "Any uses listed and defined at v4-core-license-grants.uniswap.eth"; Change Date "The earlier of 2027-06-15 or a date specified at v4-core-license-date.uniswap.eth"; Change License "MIT License" (**V**, `https://raw.githubusercontent.com/Uniswap/v4-core/main/licenses/BUSL_LICENSE`, accessed 2026-12-09).
- **Why Bark needs it:** Owner P6 (9 Dec) sets the BNB rehearsal as local BSC forks from public bytecode, plus BSC-testnet rehearsals on PancakeSwap v2 and Infinity only. P6 does not list a Uniswap v4 testnet rehearsal. A Bark-deployed Uniswap v4 copy on testnet is therefore a new proposal and needs Charlie's sign-off; this question asks whether legal allows it at all.
- **Gates:** A venue: BNB rehearsal (P6). Not the Solana devnet work.
- **Options:** (a) Local fork and testnet use only, if legal confirms "non-production". (b) Read-only fork. (c) No Uniswap v4 deployment until legal answers.

### Q14. Calling the deployed Uniswap v4 contracts on mainnet (BNB report L1, second half)

- **Question:** Does a call to the deployed Uniswap v4 PoolManager on BSC or Base, with no code copied, need the Additional Use Grant? Does it count as "production" use before the change date?
- **Rests on:** The BUSL-1.1 text above (**V**). The grant text is at an ENS name whose contents were **not readable** (**R**, BNB report D15; **U** for the grant text). ENS app pages, read 2026-12-09 (BNB report evidence index): `https://app.ens.domains/v4-core-license-grants.uniswap.eth` and `https://app.ens.domains/v4-core-license-date.uniswap.eth`. Both show "Registered"; the text records are not in the static HTML.
- **Why Bark needs it:** Uniswap v4 is the main Base and BNB venue in the dossiers (**R**, `res-base-venue-dossiers.md` §3; `res-bnb-licence-artefacts.md` §3).
- **Gates:** A venue: any Uniswap v4 read or trade on BNB or Base. Not gated on the Solana launchpad: 8 Dec evening B5 allows first trade and read through existing venues with their fees disclosed. Only Bark's own zero-fee launch contracts on those chains wait for the launchpad and an outside audit (B5). The answer to this question still decides between options (a) and (b) below.
- **Options:** (a) Read-only calls through the deployed contract. (b) Trade only after the grant is confirmed. (c) Wait for the change date.

### Q15. The Uniswap grant and change date

- **Question:** What do `v4-core-license-grants.uniswap.eth` and `v4-core-license-date.uniswap.eth` say? Is the change date earlier than 2027-06-15?
- **Rests on:** BNB report L2 and D15 (**R**): the ENS records could not be read in the run that wrote that report. This run did not read them (**U**).
- **Why Bark needs it:** Q13 and Q14 depend on the grant text and the date.
- **Gates:** A venue: Uniswap v4 on any chain.
- **Options:** Legal reads the ENS records directly and states the text in writing.

### Q16. Calling GPL and AGPL deployed contracts (BNB report L3)

- **Question:** Is invoking deployed contracts whose source carries GPL-2.0, GPL-3.0 or AGPL-3.0 files acceptable, if no code is copied and only the ABI is used?
- **Rests on:** Sourcify check of 9 Dec (**R**, `res-bnb-licence-artefacts.md` §7 N3–N5): the Infinity Universal Router has 9 GPL-3.0-or-later files and 4 AGPL solmate files; the Uniswap Universal Router has GPL-3.0 21, GPL-2.0 15 and AGPL 2 files; the deployed Permit2 contracts carry AGPL-3.0 solmate files. Owner P7 (9 Dec): "invoke only; no GPL code copied into Bark" (**R**).
- **Why Bark needs it:** PancakeSwap Infinity and Uniswap routing both use these contracts.
- **Gates:** A venue: any BNB or Base swap route through a GPL or AGPL contract.
- **Options:** (a) Invoke-only with written clearance from legal. (b) Avoid routers with GPL or AGPL files. (c) Read-only use until cleared.

### Q17. PancakeSwap v2 core licence (BNB report L4)

- **Question:** Which licence applies to the deployed PancakeSwap v2 factory and pair? Is a written clearance needed before any copy or invocation?
- **Rests on:** The verified source has no licence header. The official core repositories return HTTP 404 (GitHub REST `https://api.github.com/repos/pancakeswap/{pancake-smart-contracts,pancake-contracts,pancake-swap-core}`, read 2026-12-09; BNB report §4.1 and evidence index). The npm package `@pancakeswap-libs/pancake-swap-core@0.1.0` is GPL-3.0-or-later, but it is a different code version (0.2% fee formula against 0.25% on the deployed pair) (**R**, `res-bnb-licence-artefacts.md` §4.2–4.3, D1 and N6). **U**: not re-checked in this run.
- **Why Bark needs it:** PancakeSwap v2 is a BNB venue in the dossiers and in the P6 rehearsal plan.
- **Gates:** A venue: PancakeSwap v2 on BSC.
- **Options:** (a) Invoke-only, with a written clearance for the deployed version. (b) Skip v2 and use v3 or Infinity instead, subject to their own clearance. (c) No copy of any v2 code.

### Q18. AGPL files inside the Permit2 contracts (BNB report L8)

- **Question:** Do the deployed Permit2 contracts (Pancake and Uniswap) create any obligation for Bark when Bark's code calls them, given that some solmate files inside carry AGPL-3.0?
- **Rests on:** The repositories are MIT. The deployed source has AGPL-3.0-only solmate files: Pancake's self-deployed copy 2 files, Uniswap's canonical copy 6 files (**R**, `res-bnb-licence-artefacts.md` §7 N3, Sourcify 2026-12-09).
- **Why Bark needs it:** Permit2 approvals are used in swap flows on both chains.
- **Gates:** A venue: any BNB or Base swap that uses Permit2.
- **Options:** (a) Invoke-only with a note in the licence register. (b) Avoid Permit2 where a route allows it. (c) Ask for a written statement that invocation does not carry the AGPL terms.

### Q19. Clanker SDK: MIT field, no LICENSE file (BNB report L5)

- **Question:** Is an MIT `license` field in the npm package, with no LICENSE file in the tarball, enough to ship SDK code? Should Bark ask the publisher for a LICENSE file?
- **Rests on:** npm registry for `clanker-sdk`, version 5.1.1: `"license":"MIT"` (**V**, `https://registry.npmjs.org/clanker-sdk/latest`, accessed 2026-12-09). The tarball has no LICENSE file and the repository LICENSE returned 404 (**R**, `res-bnb-licence-artefacts.md` D13, 2026-12-09).
- **Why Bark needs it:** The SDK is the MIT path for Clanker v5 (Base and BNB).
- **Gates:** A venue: Clanker, on both chains. Not the read-only ABI reference.
- **Options:** (a) Accept the npm field and record it. (b) Ask the publisher for a LICENSE file first. (c) Use the ABI without the SDK.

### Q20. Clanker v5 deployed source: mixed licences (BNB report L7; Base dossier DV-04)

- **Question:** The Clanker v5 contracts embed BUSL-1.1 and UNLICENSED library files. Can any part of the Clanker source be copied? Is reference through the ABI and the deployed contract the only route?
- **Rests on:** Sourcify, 9 Dec (**R**, `res-bnb-licence-artefacts.md` §1; source endpoint `https://sourcify.dev/server/v2/contract/{56|97}/{address}?fields=sources`, read 2026-12-09): the BNB factory has MIT 61, BUSL-1.1 3 and UNLICENSED 1 files; the hook, Dividend Deployer, Dividend Implementation, Launch Operations, Launch Validation and Launch Buy Adapter also carry BUSL or UNLICENSED files. Base: the Clanker bundle is mixed (**R**, `res-base-venue-dossiers.md` DV-04, E9 Basescan verified source, 2026-12-09). The LICENSE of `clanker-devco/v4-contracts`, the repository the Base dossier checked, could not be retrieved (raw path 404; **R**, `res-base-venue-dossiers.md` DV-04 and Venue 1). That repository is v4. The v5 source repository is not linked in the docs (**unverified**). Base Basescan source: `https://basescan.org/address/<addr>#code` (dossier E9), read 2026-12-09.
- **Why Bark needs it:** Clanker is a launch venue on both chains.
- **Gates:** A venue: Clanker on Base and BNB. Any copy of Clanker code.
- **Options:** (a) ABI and deployed-contract invocation only. (b) Copy only per-file-verified MIT files, after review. (c) No Clanker integration until clearance.

### Q21. Four.meme: docs licence and terms (BNB report L6)

- **Question:** Does the MIT docs licence cover only the docs, the lite ABIs and the interface files? Do Four.meme's terms restrict automated trading or the use of its off-chain token API?
- **Rests on:** The docs repository licence is MIT, "Copyright (c) 2026 four-meme-community" (**V**, `https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/LICENSE`, accessed 2026-12-09). The deployed implementation is closed source (**R**, BNB report §2, D3). Four.meme's own terms: **U**, not read. The off-chain metadata path is labelled "private" (**R**, E15 in the data report).
- **Why Bark needs it:** Four.meme is a primary BNB venue (9 Dec P8).
- **Gates:** A venue: Four.meme read coverage now; trading only after a read-only authority probe and a net-receipt preview pass critical review (9 Dec P8).
- **Options:** (a) Read-only coverage (on-chain reads). (b) Trading after the P8 probe and legal sign-off. (c) No Four.meme trading in v1.

### Q22. Attribution wording (BNB report L9)

- **Question:** Approve the attribution string for each of these four MIT items: (1) Clanker SDK `clanker-sdk` 5.1.1 (npm `license` MIT; the tarball has no LICENSE file, so no copyright line is stated); (2) Uniswap v4 SDK `@uniswap/v4-sdk` 2.4.7 ("Copyright (c) 2024 Uniswap Labs"); (3) Four.meme docs ("Copyright (c) 2026 four-meme-community"); (4) Uniswap v4 periphery ("Copyright 2023 Universal Navigation Inc."). The overall NOTICE wording, and whether attribution alone is enough, are asked in LEGAL-BRIEF Q1 and Q7 and are not repeated here.
- **Rests on:** The MIT licence files named above (**V** for the Four.meme docs and the Clanker npm field; the others are **R**, BNB report §8).
- **Why Bark needs it:** Attribution goes in the root NOTICE (LEGAL-BRIEF A2 and Q1). The draft NOTICE wording is referenced from the brief; it is not in the repository.
- **Gates:** Any public step. Not the private merge (8 Dec evening B9).
- **Options:** Legal supplies the wording, or the standard MIT notice is used for each package.

### Q23. Zora coins: invocation through the MIT SDK (Base)

- **Question:** Is calling Zora's deployed coin contracts through the MIT SDK a permitted "use" for a commercial Bark product, given that the Zora licence bars copying and commercial use until its Open Date?
- **Rests on:** The Zora coins licence (SPDX `ZORA-DELAYED-OSL-v1`) says: "Commercial Purpose" means "any use that generates, or is intended to generate, revenue, monetary value, or other commercial benefit, whether through fees, subscriptions, token issuance, staking incentives, or other monetization mechanisms" (**V**, `https://docs.zora.co/coins/license`, accessed 2026-12-09). "Open Date" is "the earlier of: (i) the third anniversary of the first public ...". The MIT SDK `@zoralabs/coins-sdk` 0.8.0 is **R** (report E14). The Zora protocol root LICENSE is MIT, 2023 Zora Labs (**V**, `https://raw.githubusercontent.com/ourzora/zora-protocol/main/LICENSE`).
- **Why Bark needs it:** Zora is a secondary Base venue. The dossier says "Any Bark product is commercial" (**R**, `res-base-venue-dossiers.md` §Zora).
- **Gates:** A venue: Zora on Base. Watchlist only today.
- **Options:** (a) Watchlist only. (b) Invocation after legal confirms the SDK route. (c) No Zora integration in v1.

### Q24. Aerodrome: BUSL-1.1 with a GPL-2.0-or-later change licence

- **Question:** May Bark invoke the deployed Aerodrome pools and routers on Base? Is copying the gauge code blocked until the Additional Use Grant is read?
- **Rests on:** The Aerodrome contracts LICENSE: Licensor "Perpetual Cyclist Services LLC"; "Additional Use Grant: Any uses listed and defined at" an ENS name; Change License "GNU General Public License v2.0 or later" (**V**, `https://raw.githubusercontent.com/aerodrome-finance/contracts/main/LICENSE`, accessed 2026-12-09). The ENS grant text and the change date were **not read** (**U**; **R**, `res-base-venue-dossiers.md` E11).
- **Why Bark needs it:** Aerodrome is a primary Base venue in the owner's list (8 Dec evening B6).
- **Gates:** A venue: Aerodrome on Base.
- **Options:** (a) Invoke deployed pools and routers only, after the grant text is read. (b) Read-only. (c) No copy of gauge code.

### Q25. Flaunch and Virtuals: no licence found

- **Question:** Flaunch's contract repository returned HTTP 404 on 2026-12-09 (`https://github.com/flayerlabs/flaunch`), and Virtuals' licence was not found (`https://whitepaper.virtuals.io/`, both read 2026-12-09; Base dossier E15 and E17). May Bark use either with no licence it can read? What must be found before any use?
- **Rests on:** Base dossiers DV-13 and DV-15 (**R**, `res-base-venue-dossiers.md`, 2026-12-09). The Flaunch SDK is MIT 0.17.1 (**R**, E16).
- **Why Bark needs it:** Both are secondary Base venues.
- **Gates:** A venue: Flaunch or Virtuals on Base. Watchlist only.
- **Options:** (a) Watchlist until a licence is found. (b) Drop both from the Base list.

### Q26. Venue fees for a 0% configuration

- **Question:** Is it lawful to show "0% Bark fee" next to venue fees that Bark does not control (Uniswap v4 protocol fee up to 0.1%, Clanker floors, Zora tax) when the total trader cost is not zero? Which wording avoids a misleading claim?
- **Rests on:** The Base dossiers say no venue gives a 0% total trader cost by itself (**R**, `res-base-venue-dossiers.md` §Summary); Clanker's tax floor and fee floor are factory policy (**R**, DV-02; `https://docs.clanker.world/references/core-contracts/v5.md` and `https://docs.clanker.world/general/creator-rewards-and-fees.md`, read 2026-12-09, dossier E1 and E3). The Uniswap v4 protocol fee of up to 0.1% is from `https://developers.uniswap.org/docs/get-started/concepts/fees` (dossier E5, read 2026-12-09). Zora tax: `https://docs.zora.co/coins` (dossier E13, read 2026-12-09). Owner F2 and F5 (8 Dec): venue, LP and network fees are disclosed, not zeroed; an unreported fee shows as "unknown" (**R**, `DECISIONS.md`).
- **Why Bark needs it:** The zero-fee goal (7 Dec 17:22) is the product goal, and the disclosure wording is a consumer-law and advertising point.
- **Gates:** Any public claim of zero fees, at public launch.
- **Options:** (a) Say "Bark fee 0%" with a visible list of venue fees. (b) Say "no Bark fee" only where the total is shown. (c) Avoid the zero claim in public copy.

---

## Part 5. Data sources and their terms

### Q27. Etherscan: "Personal & Research" and business use

- **Question:** May Bark use Etherscan's free, Lite or Standard API for a production product that a business runs, given the "Personal & Research" limit? Does the Advanced plan cover that use, and on what terms?
- **Rests on:** Etherscan API terms (**V**, `https://etherscan.io/apiterms`, accessed 2026-12-09): "The Free, Lite and Standard Plans are licensed for Personal & Research use only." "Personal & Research use" means use: by an individual for personal projects, non-commercial purposes, … or for developing, prototyping and testing an application before it is deployed commercially, provided that, in each case, the use does not generate revenue, does not support a revenue-generating product or service, and is not made on behalf of, or for the benefit of, a business, organisation or other third party. The revenue proviso is the clause this question turns on. "Advanced and higher-plan customers may use API Content for Commercial Application use, subject to these Terms." The Advanced price ($299 a month) is from the data report (**R**, E2), not re-checked in this run. Base and BNB data endpoints are "Paid tier only" (**R**, data report B4, `https://docs.etherscan.io/supported-chains.md`).
- **Why Bark needs it:** Etherscan is the only free source of Base and BNB logs in the qualification work (**R**, data report E1, E7).
- **Gates:** A data source: any production dependency on Etherscan.
- **Options:** (a) Advanced plan, after Charlie approves the spend with the amount. (b) No Etherscan in the product; Sourcify and RPC only. (c) Qualification use only.

### Q28. Etherscan: non-competition clause

- **Question:** Does a Bark token-inspection or explorer-style page "directly compete" with Etherscan's services, which the clause names as "Explorer Services"? Does the clause still bind after the subscription is cancelled?
- **Rests on:** Etherscan API terms (**V**, accessed 2026-12-09): "you agree not to develop, create or offer any software services that directly compete with any software services provided by us, for example, but not limited to our Explorer Services. This non-competition clause shall remain applicable during the duration of your access and usage of our API services and shall remain in effect after the cancellation of your subscription to our API".
- **Why Bark needs it:** Bark plans token inspection pages (VISION, module A and D).
- **Gates:** A data source: Etherscan. Also the product design of any explorer-like page.
- **Options:** (a) Do not use Etherscan. (b) Legal confirms that Bark's pages do not compete. (c) Remove explorer-like pages from the plan.

### Q29. Etherscan keyless MCP: which terms apply

- **Question:** Does the "Personal & Research" limit apply to the keyless MCP server, which returns Base and BNB logs without a key? Is the MCP usage limited in any other way?
- **Rests on:** The keyless MCP "needs no API key and has limited tools and rate limits" (**R**, data report B4, `https://docs.etherscan.io/build-with-ai/mcp.md`, 2026-12-09). The report says the Personal & Research terms apply to it is "unverified but likely" (**U**).
- **Why Bark needs it:** It closes the free log gap for qualification (**R**, data report E7).
- **Gates:** Qualification use only. Never product code (data report E7).
- **Options:** (a) Qualification only, as recorded. (b) Legal confirms the terms, then decide. (c) Do not use.

### Q30. GeckoTerminal public API for commercial use

- **Question:** Does the keyless GeckoTerminal public API permit commercial production use? Is its beta status and rate limit (about 10 calls a minute) acceptable for a production source?
- **Rests on:** The swagger says the API "is in its Beta release, and is subject to frequent changes" and "limited to approximately 10 calls/minute" (**R**, data report B2, `https://api.geckoterminal.com/api/v2`, 2026-12-09). "No explicit grant was found" for commercial use (**R**, B2). Top-holder lists are paid (**R**).
- **Why Bark needs it:** The report calls it the best free source for Four.meme, Uniswap v4, Zora, Virtuals and Aerodrome data (**R**, E6).
- **Gates:** A data source: production market data on Base and BNB. Qualification sampling is fine.
- **Options:** (a) Qualification only. (b) Paid plan, with the price approved by Charlie first. (c) Another source.

### Q31. CoinGecko API terms

- **Question:** Does Bark's use fall within the plan scope? May Bark display CoinGecko-derived data, and what attribution text is required? The terms bar reselling access, so does a paid Bark data product count as resale?
- **Rests on:** From https://www.coingecko.com/en/api_terms (**R**, data report B2, read 2026-12-09): "The scope of use that is granted by our licence to you hereunder this API Terms will be dependent on the usage plan that you select"; "you are not permitted to sell, rent, lease, sub-license, re-distribute or syndicate access"; attribution "Powered by Coingecko". The keyless on-chain endpoints returned HTTP 401 (**R**, observed in the report). Which Demo plan column includes commercial use is **U**.
- **Why Bark needs it:** A market-data source for the token pages.
- **Gates:** A data source: any CoinGecko use.
- **Options:** (a) Demo plan, with attribution. (b) Paid plan, with price approved by Charlie. (c) Do not use.

### Q32. DEX Screener API: "compete directly"

- **Question:** Is a Bark token-discovery or inspection page a product "whose primary purpose is to compete directly with DEX Screener's product"? Does Bark's use make the API "available for third parties", which the terms prohibit?
- **Rests on:** DEX Screener API terms, "Last updated: August 18, 2023" (**R**, data report B3, `https://docs.dexscreener.com/api/api-terms-and-conditions.md`, read 2026-12-09): "The API Services may be used for both non-commercial and commercial purposes"; "Users cannot utilize the API Services to construct, enhance, or market a product or service whose primary purpose is to compete directly with DEX Screener's product"; "You are prohibited from … making the API Services, or any portion thereof, available for third parties". The paid tier price is not public (**U**).
- **Why Bark needs it:** DEX Screener is the main fast discovery source (**R**, data report B3, E8).
- **Gates:** A data source: DEX Screener in product code. Qualification only is allowed by the report.
- **Options:** (a) Qualification only. (b) Ask DEX Screener for written permission. (c) Drop DEX Screener from the product.

### Q33. GoPlus security API: terms and "unknown"

- **Question:** What are GoPlus's commercial terms, rate limits and pricing? Does the API's "No return means unknown" rule match Bark's rule that missing evidence is never safe?
- **Rests on:** "1" means true; "0" means false; "No return means unknown" (**R**, data report B5, `https://docs.gopluslabs.io/reference/tokensecurityusingget_1.md`, read 2026-12-09). The marketing page calls it "an open, license-free Web3.0 security data API service" (**R**). Rate limits, pricing and terms are **U**.
- **Why Bark needs it:** GoPlus supplies tax, honeypot and holder fields (**R**, data report E3).
- **Gates:** A data source: GoPlus tax and safety fields in any product screen.
- **Options:** (a) Ask GoPlus for written commercial terms. (b) Use GoPlus only as one source, with states "unknown", "not detected" and "observed". (c) Do not use GoPlus in v1.

### Q34. Clanker public API: no terms and no rate limit

- **Question:** May Bark call the Clanker public API from a production product, with no published rate limit and no terms found? Which Clanker facts may Bark use from it without cross-checking on-chain?
- **Rests on:** The endpoints are "publicly accessible and require no authentication" (**R**, data report B8, `https://docs.clanker.world/api-reference/public.md`, read 2026-12-09). The data report found no published rate limit and no ToS (**R**, E13). The Clanker API relays Codex data (**R**). "Aggregators do not route Clanker V5 pools" (**R**).
- **Why Bark needs it:** Clanker is a launch venue on Base and BNB.
- **Gates:** A data source: Clanker-specific facts (factories, fee configuration).
- **Options:** (a) Use only for Clanker-specific facts, cross-checked on-chain. (b) Ask Clanker for terms. (c) No Clanker API.

### Q35. Sourcify: public API terms

- **Question:** What terms apply to Sourcify's public API for source code, ABI and deployer data on Base and BNB? May Bark use it in a product?
- **Rests on:** Sourcify returned ABI, deployer and creation transaction for verified contracts (**R**, data report B6, 2026-12-09; endpoint `https://sourcify.dev/server/v2/contract/{8453|56}/{address}?fields=abi,deployment`, read 2026-12-09). Sourcify returned 404 for the Four.meme token on BSC (**R**, B6). The terms were **not read** in this run (**U**).
- **Why Bark needs it:** It is the planned first source for ABI and verified source (**R**, data report E11).
- **Gates:** A data source: verified source and ABI in any product.
- **Options:** (a) Confirm terms, then use it. (b) Use it for qualification only. (c) Use on-chain reads only, with no verified-source lookup.

### Q36. Redistribution of derived market data (a paid API or data product)

- **Question:** May Bark show, sell or resell aggregated data derived from public sources (holder counts, prices, liquidity, pool lists) in a paid API or data product? Does the answer differ for data that Bark computes itself from on-chain reads?
- **Rests on:** The revenue report says reselling data derived from Helius, Birdeye or DEX Screener "depends on their redistribution terms, which are unknown" (**R**, `res-revenue-model-options.md` §2.4, finding R8). Module J (later ecosystem, team/API) needs a separate go or no-go (**R**, VISION, module J).
- **Why Bark needs it:** An API on Bark's own launch data is the clean option the report recommends (**R**, §5.4).
- **Gates:** A data source: any paid API. Not the v1 critical path.
- **Options:** (a) Sell only Bark's first-party launch data, with evidence provenance. (b) Licensed feed for third-party data. (c) No data API in v1.

### Q37. Helius and QuickNode: derived-data and paid-plan terms

- **Question:** Do Helius and QuickNode allow Bark to show or redistribute data derived from their responses, in a product or a paid plan? What do their paid plans cost, and what do they say about caching?
- **Rests on:** Owner 6 Dec #19: evaluate Helius and QuickNode with AstraSol, outside the v1 critical path (**R**, `DECISIONS.md`). Owner 7 Dec 16:44 #5: Charlie already has a Helius key; agents never copy it into repos or context (**R**). **U**: neither provider's terms were read in this run, and no key was used.
- **Why Bark needs it:** Helius is the Solana RPC and data provider the launchpad depends on for reads.
- **Gates:** A data source: Solana reads in production, and any redistribution.
- **Options:** (a) Read the terms, then decide on redistribution. (b) Keep derived data internal. (c) Choose another provider.

### Q38. TradingView charts in a paid product

- **Question:** May a paid product use TradingView's chart library and its name, given TradingView's own pricing and service terms? Is the Apache-2.0 library licence (brief Q10) enough, or do TradingView's service terms limit paid use?
- **Rests on:** The revenue report cites a "TradingView library licence for a paid product" as a question (**R**, `res-revenue-model-options.md` §2.1, referencing the BLOOM strategy file `06_…STRATEGY.md:31`). The revenue report cites TradingView prices of €12.95 to €199.95 a month (**R**, revenue report §2.1, `https://www.tradingview.com/pricing/`). The Lightweight Charts Apache-2.0 licence is covered by brief Q10 (**R**, LEGAL-BRIEF Q10). **U**: TradingView's service terms were not read.
- **Why Bark needs it:** Paid tiers may include charts.
- **Gates:** Public launch of a paid chart feature. The chart UI is paused (7 Dec 17:26 #4).
- **Options:** (a) Apache-2.0 library only, without the TradingView name. (b) Own chart library. (c) No paid chart feature.

---

## Part 6. Not in this pack

- **LEGAL-BRIEF Q1–Q12** (MIT at the root, Meteora DBC and DAMM v2, Squads, Raydium SDK and cp-swap, pump.fun mirror, retained docs and files, Chart and SDK notices, Python dependencies, sign-off). See [LEGAL-BRIEF.md](../recon-import/LEGAL-BRIEF.md).
- **Business decisions, not legal questions:** the payment rail (revenue report Q5, decided at the public-launch gate), alpha pricing (Q6, a free alpha), and the choice between premium tiers and creator add-ons (revenue report §5). Charlie decides these from the revenue report (9 Dec P10). They are not in this pack.
- **Fee code:** none. No item here changes a fee amount, rate or split (7 Dec 17:22; 8 Dec F-all).

## Part 7. What stays unverified

| Item | Status |
| --- | --- |
| EU consumer, withdrawal and auto-renewal rules (Q1) | **U**: not read. |
| VAT and one-stop-scheme rules (Q3) | **U**: not read. |
| EU and Swedish investment-advice and crypto-asset rules (Q5, Q6) | **U**: not read. |
| GDPR and Swedish data-protection rules (Q8, Q9) | **U**: not read. |
| Advertising and crypto-marketing rules (Q10, Q11) | **U**: not read. |
| ENS grant text for Uniswap v4 and Aerodrome (Q14, Q15, Q24) | **U**: ENS records not readable. |
| PancakeSwap v2 core licence (Q17) | **U**: no licence found for the deployed version. |
| Four.meme's own terms (Q21) | **U**: not read. |
| Flaunch and Virtuals licences (Q25) | **U**: not found. |
| Etherscan Advanced price (Q27) | **R** only, not re-checked. |
| GeckoTerminal, DEX Screener, GoPlus, Clanker API and Sourcify terms (Q30–Q35) | **R** from the data report, or **U**; the data report did not read full terms for all of them. |
| TradingView service terms (Q38) | **U**: not read. |
| Helius and QuickNode terms (Q37) | **U**: not read. |
| Zora SDK MIT licence (Q23) | **R** only (report E14). |
| Refund rules for creator add-ons (Q4) | **U**: no refund rule checked. |
| Provider terms for resale of AI output (Q7) | **U**: no provider chosen and no terms read. |
| Creator-paid promotion of the creator's own token (Q12) | **U**: no legal view requested before this pack. |
| Venue-fee wording for a 0% configuration (Q26) | **U**: no consumer-law or advertising source read. The venue fee facts are **R** (Base dossiers). |
| Etherscan keyless MCP terms (Q29) | **U**: the data report calls the Personal & Research terms "unverified but likely". |
| Redistribution of derived market data (Q36) | **U**: the revenue report says the redistribution terms are "unknown". |

## Part 8. Sources

Fetched in this run, HTTP 200, 2026-12-09 (**V**):

- https://etherscan.io/apiterms (Q27, Q28)
- https://raw.githubusercontent.com/Uniswap/v4-core/main/licenses/BUSL_LICENSE (Q13, Q14, Q15)
- https://docs.zora.co/coins/license (Q23)
- https://raw.githubusercontent.com/ourzora/zora-protocol/main/LICENSE (Q23)
- https://registry.npmjs.org/clanker-sdk/latest (Q19)
- https://raw.githubusercontent.com/aerodrome-finance/contracts/main/LICENSE (Q24)
- https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/LICENSE (Q21)

Quoted from the queue reports, read 2026-12-09 (**R**, not re-fetched here):

- `/home/bark/code/bark-queue/reports/2026-12-09/res-revenue-model-options.md` (Q1–Q4, Q5–Q12, Q36, Q38)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-bnb-licence-artefacts.md` (Q13–Q22; §1, §4, §7, §8)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-evm-free-data-qualification.md` (Q27–Q34; B2–B8, E1–E13)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-base-venue-dossiers.md` (Q20, Q23–Q26; DV-02, DV-04, DV-10, DV-13, DV-15, E9–E16)

Context read: `docs/bark/context/DECISIONS.md`, `docs/bark/context/VISION.md`, and the live copies in `/home/bark/bark-context/` (owner decisions to 9 Dec 2026, as quoted above).

Same-model review only. Not an audit, not legal advice. Nothing here is cleared for real funds.
