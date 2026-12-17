# Legal question pack: subscriptions, VAT, AI output, MiCA, AML and sanctions, sponsored slot, BNB and Base licences, data and RPC terms, OpenFour terms, private-alpha eligibility, grants

| | |
| --- | --- |
| Date | 9 Dec 2026 (Europe/Stockholm). Updated 10 Dec 2026 (see "10 Dec picks"). |
| Status | **Draft question pack for Charlie to send to the existing legal team.** It asks questions. It gives no answers and no legal conclusions. |
| Queue items | `legal-02-question-pack` (kind: docs). Continued by `legal-02-r2`, which adds the K7, D3, M4 and M9 questions and splits the pack so that each number asks one question. Updated by `legal-03-pack-licence-openfour-regions` (10 Dec 2026), which adds Part 7 (Q116–Q123) and the Virtuals read-only note in Part 5.14. Q1–Q115 keep their numbers and wording. Updated by `legal-02c-virtuals-grants-questions` (15 Dec 2026), which adds Part 7A (grant questions Q124–Q133 and Virtuals bytecode questions Q134–Q137) and the Part 7B record note on the Orca Whirlpool quote. Q1–Q123 keep their numbers and wording. Updated by `legal-02d-evm-licence-questions` (17 Dec 2026), which adds Part 7C (EVM venue artefacts and data terms, Q138–Q158, and the unnumbered "E1: decided" record). Q1–Q137 keep their numbers and wording. |
| Owner basis | 8 Dec evening B9: Charlie sends the legal questions; legal answers gate "anything that makes the repository or product public (private alpha onward), not the import between two private repositories", and the Meteora invocation answer gates the devnet rehearsal. 6 Dec #10 (use the existing legal team, now), #11 (factual reference with attribution and exact licence verification), #14 (first-party informational alerts allowed), #18 (conduct list), #19 (data providers). 7 Dec 17:22 (zero-fee goal; Vercel/Supabase evaluation only). |
| 9 Dec morning picks | C7: queue the legal question pack now, docs only. C2: the private alpha stays free; the first paid product is "Bark Pro"; nothing is charged before a payment rail is decided at the public-launch gate. C5: an always-free list (warnings, evidence states, recovery, support, first-party alerts, creator AI assistance, basic trading and charting); a paid plan never gives rank, badges or trust signals. C6: a sponsored slot comes later, after launch. B3: one free Etherscan v2 key; research items may use it read-only within the free limits. |
| 9 Dec afternoon picks | K7: this pack gets one MiCA question (crypto-asset offers and white papers when users launch tokens) and one AML/KYC/sanctions-screening question before Charlie sends it. Both are in Part 3, as two groups with one question per number (Q28–Q36). K8: no RPC-provider sign-ups now. |
| 9 Dec evening picks | D3: this pack also asks about the free RPC providers' terms (Pocket, Sentio, Tenderly, dRPC, NodeFlare; PublicNode "no standalone resale") and the Virtuals licence gap. They are Q100–Q107 (Part 6.13) and Q68–Q72 (Part 5.14). |
| 9 Dec night picks (M1–M14) | M2: Bark's own slot-stamped mint-account read is primary for mint authority and Token-2022 facts; GoPlus, RugCheck and Jupiter show as labelled second sources. M4: RugCheck becomes a second free Solana safety provider, shown as a labelled provider view; Bark's decoder takes facts only from its raw on-chain fields; "Its terms go into the legal pack; nothing user-facing uses it before legal answers (B9)." The RugCheck questions are Q108–Q115 (Part 6.14). M9: free keyless sources with unclear commercial terms "may be used for **internal research and qualification only**: nothing shown to users, every source recorded, no product code depending on them. Legal confirms each before private alpha (B9)." Applied in Parts 6.3, 6.4, 6.7, 6.8 and 6.13. |
| 10 Dec picks | Read in the live copy `/home/bark/bark-context/DECISIONS.md` on 10 Dec 2026 (**L**); the repository copy does not have these rows yet. **t189-6:** the root `LICENSE` reads "Copyright (c) 2026 Bark. All rights reserved." (supersedes 8 Dec I6 for that file). **Q26 A:** every own package manifest says `"license": "UNLICENSED"` and `"private": true`. These two rewrote LEGAL-BRIEF Q1 on 10 Dec; Q123 points to it. **Q18 A:** the private alpha admits adults only, with region checks from the legal team before the first invitation (Q119–Q122). **Q20 A:** "Q11 (private alpha) is answered by the approved draft"; Charlie approved the private-alpha draft with his eight answers of 10 Dec (Money 13 and Q14–Q20), and 7.2 quotes its access rules. **Settled item on bark-recon #61 (finding M3):** until legal answers, Bark reads OpenFour only through code hashes, its published interfaces and simulation (Q116–Q118). **Money 3 A:** the Four.meme and OpenFour disclosure text, quoted in 7.1. **Money 4 A:** Virtuals is read-only with a labelled venue disclosure and no trading route (note in Part 5.14). **Q25 B:** BLOOM is docs-only until the import. |
| Overlap | The twelve questions in [LEGAL-BRIEF.md](../recon-import/LEGAL-BRIEF.md) (the root licence, rewritten on 10 Dec for the all-rights-reserved root; Meteora, Squads, Raydium, pump.fun reconstruction, retained docs, Python dependencies, sign-off) are **not repeated** here. Q123 only points to brief Q1. Where a question overlaps the brief or the Base licence register, Part 8 says so. |
| Questions | 158 numbers, Q1–Q158. Q123 is a pointer to LEGAL-BRIEF Q1, not a question of its own, so this pack asks 157 questions. The brief asks twelve more. The Part 7B note and the Part 7C.1 "E1: decided" record have no number. (Before 17 Dec: 137 numbers, 136 questions. Before 15 Dec: 123 numbers, 122 questions.) |
| Review kind | Same-model (Claude) research only. Not an audit, not legal advice. Nothing here is cleared for real funds. |

## How to read this pack

- Questions are grouped by topic. Each group gives the **clause or fact it rests on** (with source and access date), **why Bark needs the answers**, **what they gate** and **the options Bark is considering**. Each numbered question then asks **one** thing. Where a single question has its own source, gate or options, they are listed under it; otherwise the group's apply to every question in the group.
- Gates use four labels: **private alpha**, **public launch**, **a venue** (a named chain venue) and **a data source**.
- Source tags:
  - **V** = fetched with `curl -sL` on **2026-12-09** for this pack. HTTP 200 unless another code is stated; where another code is stated, that code is the observed fact. Quoted text was checked against the fetched file.
  - **R** = quoted in a queue report (named in the row) and read on **2026-12-09**. Not re-fetched unless also tagged V. Treat it as the report's reading.
  - **L** = local read on **2026-12-09** of a file in this repository or in the live context copy (`/home/bark/bark-context/`), path named. Not fetched from the web.
  - **U** = unverified: not checked here, or the source could not be read.
  - In the 10 Dec additions (Part 7 and the note in Part 5.14), **V**, **R** and **L** mean fetched or read on **2026-12-10**, and each line says so.
  - In Part 7C (added 17 Dec 2026), **V**, **R** and **L** mean fetched or read on **2026-12-17**; the opening paragraph of Part 7C gives the fetch window.
- Owner decisions are cited by date and row (for example "9 Dec morning C2"). They are local reads (**L**) of `docs/bark/context/DECISIONS.md`, after `origin/main` was merged into this branch on 9 Dec; that copy has the 9 Dec evening D rows and the 9 Dec night M rows (M1–M14). The 10 Dec rows (t189-6, Q18 A, Q20 A, Q25 B, Q26 A, Money 3 A, Money 4 A, Money 8 A and the settled M3 item) are local reads (**L**) of the live copy `/home/bark/bark-context/DECISIONS.md` on 10 Dec 2026.
- Missing evidence is never treated as a yes. Where a term is unknown, the question says so.

---

## Part 1. Paid subscriptions and consumer terms

### 1.1 Consumer rules for a paid "Bark Pro" subscription (Q1–Q5)

- **Rests on:** Revenue report §2.1 lists this as a legal question, with no clause quoted (**R**, `res-revenue-model-options.md` §2.1). **U**: no consumer-law source was read.
- **Why Bark needs it:** The first paid product is "Bark Pro" (9 Dec morning C2), tested at about $15 and $30 a month. No price is approved (**R**, revenue report §5.2).
- **Gates:** The first paid plan. Not the private alpha, which stays free (9 Dec morning C2).
- **Options:** (a) Ask legal for a written checklist for checkout and terms before any price is shown. (b) Launch the first paid plan in one country first. (c) Defer any paid plan until the alpha data is in.
- **Q1.** Which withdrawal (cooling-off) right applies to a paid digital subscription sold to consumers in Sweden and the EU?
- **Q2.** Which rules apply to the automatic renewal of that subscription?
- **Q3.** How much notice must Bark give subscribers before a price change?
- **Q4.** What must the cancellation route offer?
- **Q5.** Which information must the checkout page show before the consumer pays?

### 1.2 Seller entity (Q6–Q7)

- **Rests on:** No seller entity is named. A local text search of `/home/bark/bark-context/` and `docs/bark/context/` for "legal entity", "seller", "company number" and similar terms found no match (**L**, 2026-12-09). The answer is a fact that only Charlie can supply.
- **Why Bark needs it:** Consumer terms, VAT, privacy notices and the payment rail all name a seller. Without it, no terms can be drafted.
- **Gates:** Public launch of any paid feature. Also the private alpha, if invitees are asked to accept terms.
- **Options:** Charlie names the entity, or legal advises which entity to set up first.
- **Q6.** Which legal entity (company, country, registration number) is the seller of paid plans and creator add-ons, and the contracting party in the public terms?
- **Q7.** Which legal entity is the data controller named in the privacy notice?

### 1.3 VAT on digital services (Q8–Q10)

- **Rests on:** Revenue report §2.1 lists "VAT on digital services" as a legal question (**R**). The rule itself is **U**: not checked.
- **Why Bark needs it:** A price shown to a consumer must say whether VAT is included. A missing VAT rule changes the net amount Bark receives.
- **Gates:** The first paid plan and creator add-ons. Not the free alpha.
- **Options:** (a) Ask legal to confirm the VAT treatment and the registration route before pricing. (b) Sell to one country only at first. (c) Defer paid sales.
- **Q8.** How must VAT be charged on a digital subscription and on creator add-ons sold to consumers in Sweden and in other EU countries?
- **Q9.** If the seller (Q6) is established outside the EU, must it register for VAT in the EU?
- **Q10.** Which one-stop-shop scheme should the seller use to declare that VAT?

### 1.4 Refunds for creator add-ons (Q11–Q12)

- **Rests on:** Revenue report §2.3 lists "refund terms" as a legal question and gives a price range of about $49 to $299 for one-off creator add-ons (analytics, verified profile, sponsored slot) (**R**). **U**: no refund rule checked.
- **Why Bark needs it:** The refund rule sets the cancellation text on the checkout page. A creator removed for a conduct breach (6 Dec #18) may also raise a refund question.
- **Gates:** Public launch of creator add-ons. Not the alpha.
- **Options:** (a) Ask legal for consumer and business refund wording. (b) Offer no add-ons until the wording is approved. (c) Use one refund rule for all buyers, if legal allows it.
- **Q11.** What refund terms are required for a one-off creator add-on sold to a consumer?
- **Q12.** Do different refund terms apply when the buyer is a business?

---

## Part 2. Research output, AI output and personal data

### 2.1 Research or AI output and "advice" (Q13–Q15)

- **Rests on:**
  - Revenue report §2.1 and §2.2 list "whether research or AI output counts as investment advice in Sweden/EU" as a legal question (**R**).
  - Bark's own rule: fact, interpretation, risk and prediction are kept apart (**L**, `docs/bark/context/VISION.md`, "Principles").
  - MiCA defines "providing advice on crypto-assets" as "offering, giving or agreeing to give personalised recommendations to a client, either at the client's request or on the initiative of the crypto-asset service provider providing the advice, in respect of one or more transactions relating to crypto-assets, or the use of crypto-asset services" (**V**, Regulation (EU) 2023/1114, Article 3(1), point (24); source in Part 3).
  - **U**: Swedish financial-marketing rules were not read.
- **Why Bark needs it:** The paid AI quota, the research depth and any alert that names a token all depend on the answer. Whether a user's token launch is itself a regulated offer is asked in Part 3, not here.
- **Gates:** Any AI assistant or AI quota shown to users, including inside the private alpha. Also public launch.
- **Options:** (a) Plain research and factual labels with a disclaimer. (b) Limit AI output to education and to first-party facts. (c) Partner with a licensed provider. (d) Keep AI output out of paid plans until legal answers.
- **Q13.** Does an AI assistant or research output that names a token and gives an interpretation or a prediction count as investment advice, including "providing advice on crypto-assets" under MiCA, in Sweden and the EU?
- **Q14.** Does the same output count as marketing or promotion of that token under Swedish or EU rules?
- **Q15.** Does a plain fact label with no interpretation (for example "not detected by source X at time T") fall outside both?

### 2.2 Token-condition alerts (Q16–Q17)

- **Rests on:** Revenue report §2.1 limit (b) (**R**). Owner 6 Dec #14: first-party informational alerts are allowed ("your transaction finalized", "your claim is available"); third-party wallet-following alerts, copy and sniper execution and perps are deferred. 9 Dec morning C5: first-party alerts are always free. Alerts on token conditions are not covered by #14 and need a legal view.
- **Why Bark needs it:** Paid alerts are the main planned use of the paid tier (**R**, revenue report §2.1).
- **Gates:** Any paid alert on a token. First-party transaction and claim alerts are not in question here.
- **Options:** (a) Paid alerts only on Bark's own transaction and claim events. (b) Token alerts that show only the user's chosen factual condition, with no ranking or buy signal. (c) No token alerts in paid plans.
- **Q16.** Does an alert telling a user that a token condition the user chose has been met (price, liquidity, graduation) count as investment advice?
- **Q17.** Does the answer change when Bark, not the user, chooses the condition (for example a warning changing state)?

### 2.3 AI provider terms for output (Q18–Q19)

- **Rests on:** Revenue report §2.2 lists "provider terms for resale of model output (unverified)" (**R**). No provider has been chosen. **U**: no provider terms read.
- **Why Bark needs it:** A paid AI quota sells model output. Storing output may also be a separate use.
- **Gates:** The paid AI quota. Not the free AI assistance in the launchpad (VISION module A, "optional free AI assistance"; 9 Dec morning C5, "creator AI assistance" is always free).
- **Options:** (a) Choose a provider whose terms allow the paid use, after reading them. (b) Sell the feature, not the raw output. (c) Keep AI free until a provider is chosen.
- **Q18.** Do the terms of the AI model provider Bark chooses allow its output to be included in, and sold as part of, a paid subscription?
- **Q19.** Which provider terms apply to model output that Bark stores?

### 2.4 Personal data in AI prompts (Q20–Q23)

- **Rests on:** Revenue report §2.2 lists "personal data in prompts" as a legal question (**R**). Owner 6 Dec #4: minimise unrelated wallet history. **U**: no GDPR or Swedish data-protection rule read.
- **Why Bark needs it:** Any AI feature that reads a user's wallet context sends personal data to the model provider.
- **Gates:** Any AI feature used by real users, including the private alpha.
- **Options:** (a) Strip wallet identifiers before each model call. (b) Sign a data-processing agreement with the provider. (c) Tell users in the notice and ask for consent. (d) Keep AI on public token data only.
- **Q20.** Which data-protection rules apply when a user's prompt that contains a wallet address, a holding or a trade history is sent to a third-party model provider?
- **Q21.** Does Bark need a data-processing agreement with that provider?
- **Q22.** What must Bark tell users, or ask them to agree to, before such a prompt is sent?
- **Q23.** Would removing wallet identifiers before each model call take the prompt outside those rules?

### 2.5 Identity review for a verified profile (Q24–Q27)

- **Rests on:** Revenue report §2.3 lists a verified profile "(identity review, never a safety verdict)" (**R**). **U**: no data-protection rule read.
- **Why Bark needs it:** A verified badge is a planned creator add-on. The check collects personal data.
- **Gates:** Public launch of a verified profile. Not the alpha.
- **Options:** (a) Name-and-link checks only, with no ID store. (b) Third-party ID check, with Bark keeping only the result. (c) No verified badge in v1.
- **Q24.** Which lawful basis may Bark rely on for a verified-profile identity review?
- **Q25.** How long may Bark keep the data from that review?
- **Q26.** Must the review include an ID-document check by a third party?
- **Q27.** May Bark run a name-and-link check instead, without storing ID documents?

---

## Part 3. Token launches: MiCA, AML/KYC and sanctions (9 Dec afternoon K7)

Context for both groups. Bark never uses a venue mode that takes custody of a user's funds (8 Dec evening B1). Users sign launch and trade transactions in their own wallets. Mainnet and real funds wait for an outside security audit and Charlie's approval (7 Dec 16:44 #2); today all work is on devnet and localnet.

EU texts for this Part (**V**). Each was fetched on 2026-12-09 with `curl -sL -H 'Accept: application/xhtml+xml' -H 'Accept-Language: eng'` from the EU Publications Office, HTTP 200. A plain `curl -sL` of the matching EUR-Lex page (for example `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32023R1114`) returned HTTP 202 with an empty body from this host, so the Publications Office copy was used. The texts are as published in the Official Journal. Later amendments and consolidated versions were **not** checked (**U**).

- MiCA, Regulation (EU) 2023/1114: `http://publications.europa.eu/resource/celex/32023R1114`
- AMLR, Regulation (EU) 2024/1624: `http://publications.europa.eu/resource/celex/32024R1624`
- Transfer-of-funds rule (TFR), Regulation (EU) 2023/1113: `http://publications.europa.eu/resource/celex/32023R1113`
- Council Regulation (EU) No 269/2014 (one EU sanctions regime): `http://publications.europa.eu/resource/celex/32014R0269`

### 3.1 MiCA: is a user's token launch an offer to the public, and who must publish the white paper? (Q28–Q30)

- **Rests on (V, MiCA):**
  - Article 3(1), point (12): "'offer to the public' means a communication to persons in any form, and by any means, presenting sufficient information on the terms of the offer and the crypto-assets to be offered so as to enable prospective holders to decide whether to purchase those crypto-assets".
  - Article 3(1), point (13): "'offeror' means a natural or legal person, or other undertaking, or the issuer, who offers crypto-assets to the public".
  - Article 3(1), point (22): "'placing of crypto-assets' means the marketing, on behalf of or for the account of the offeror or a party related to the offeror, of crypto-assets to purchasers".
  - Article 4(1): "A person shall not make an offer to the public of a crypto-asset other than an asset-referenced token or e-money token in the Union unless that person: (a) is a legal person; (b) has drawn up a crypto-asset white paper in respect of that crypto-asset in accordance with Article 6; (c) has notified the crypto-asset white paper in accordance with Article 8; (d) has published the crypto-asset white paper in accordance with Article 9". Points (e) to (g) add the marketing communications and the Article 14 duties.
  - Article 4(2): points (b), (c), (d) and (f) do not apply to "an offer to fewer than 150 natural or legal persons per Member State where such persons are acting on their own account", to an offer whose "total consideration ... in the Union does not exceed EUR 1 000 000" over 12 months, or to an offer addressed solely to qualified investors.
  - Article 4(3)(a): Title II does not apply where "the crypto-asset is offered for free". The second subparagraph gives two conditions under which it is not offered for free: "a crypto-asset shall not be considered to be offered for free where purchasers are required to provide, or to undertake to provide, personal data to the offeror in exchange for that crypto-asset, or where the offeror of a crypto-asset receives from prospective holders of that crypto-asset any fees, commissions, or monetary or non-monetary benefits in exchange for that crypto-asset". The personal-data condition matters for Q30, Q35 and Q36, which ask what the launch flow may collect.
  - Article 4(4): the exemptions "shall not apply where the offeror, or another person acting on the offeror's behalf, makes known in any communication its intention to seek admission to trading".
  - Article 5(2): "When a crypto-asset is admitted to trading on the initiative of the operator of a trading platform and a crypto-asset white paper has not been published in accordance with Article 9 in the cases required by this Regulation, the operator of that trading platform for crypto-assets shall comply with the requirements set out in paragraph 1 of this Article."
  - Article 8(1): "Offerors, persons seeking admission to trading, or operators of trading platforms for crypto-assets other than asset-referenced tokens or e-money tokens shall notify their crypto-asset white paper to the competent authority of their home Member State."
  - Recital 22: "Where crypto-asset services are provided in a fully decentralised manner without any intermediary, they should not fall within the scope of this Regulation."
  - Article 149(2): "This Regulation shall apply from 30 December 2024."
  - **U**: Sweden's national MiCA rules, the Swedish competent authority's guidance and MiCA's scope exclusions in Article 2 were not read.
- **Why Bark needs it:** Bark's launchpad is the first public product (VISION module A). A creator launches a token and other users buy it on the curve, before and after graduation, through Bark's interface. If that is an offer to the public, someone must be a legal person and draw up, notify and publish a white paper before EU buyers can buy. Q13 asks the separate question of AI or research output as advice.
- **Gates:** Public launch of user token launches. Also a private alpha with real funds, if there is one. Devnet and localnet work with test tokens does not depend on the answer.
- **Options:** (a) Before a launch, Bark's flow asks the creator to state which Article 4(2) or 4(3) exemption applies, or to link a notified white paper. (b) Launch limits designed to keep each offer inside an Article 4(2) threshold. (c) No user launches open to EU buyers until legal answers.
- **Q28.** When a user launches a token through Bark and other users can buy it on the curve, is that "an offer to the public of a crypto-asset" under MiCA Article 4?
- **Q29.** If it is, who must draw up, notify and publish the crypto-asset white paper: the creator as offeror, Bark (as offeror, as the party "placing" the token, or as the operator of a trading platform under Article 5(2)), or nobody because an exemption in Article 4(2) or 4(3) applies?
- **Q30.** What may Bark's launch flow require from the creator before a launch (for example that the creator is a legal person, a statement of the exemption relied on, or a link to a notified and published white paper)?

### 3.2 AML/KYC and sanctions screening for a non-custodial front end (Q31–Q36)

- **Rests on:**
  - 8 Dec evening B1: Bark never takes custody of a user's funds; an order waits until the user signs or it expires.
  - AMLR (**V**): Article 3, point (2), makes "financial institutions" obliged entities. Article 2(1), point (6)(i), counts "a crypto-asset service provider" as a financial institution. Article 2(1) defines crypto-asset services by MiCA Article 3(1), point (16), "with the exception of providing advice on crypto-assets". Article 40(1): "Crypto-asset service providers shall identify and assess the risk of money laundering and financing of terrorism associated with transfers of crypto-assets directed to or originating from a self-hosted address." Article 90: "It shall apply from 10 July 2027", with a later date (10 July 2029) for two other kinds of obliged entity.
  - MiCA (**V**), Article 3(1), point (23): "'reception and transmission of orders for crypto-assets on behalf of clients' means the reception from a person of an order to purchase or sell one or more crypto-assets or to subscribe for one or more crypto-assets and the transmission of that order to a third party for execution".
  - TFR (**V**): Article 2(1): it applies to "transfers of crypto-assets ... where the crypto-asset service provider, or the intermediary crypto-asset service provider, of either the originator or the beneficiary has its registered office in the Union". Article 2(4): it does not apply where "the transfer constitutes a person-to-person transfer of crypto-assets carried out without the involvement of a crypto-asset service provider". Article 3, point (20): "'self-hosted address' means a distributed ledger address not linked to either of the following: (a) a crypto-asset service provider; (b) an entity not established in the Union and providing services similar to those of a crypto-asset service provider". Article 40: "It shall apply from 30 December 2024."
  - Sanctions (**V**, Council Regulation (EU) No 269/2014, Article 2(2), as first published): "No funds or economic resources shall be made available, directly or indirectly, to or for the benefit of natural persons or natural or legal persons, entities or bodies associated with them listed in Annex I." This is one of several EU sanctions regimes.
  - **U**: Sweden's current AML law (which applies until the AMLR applies), the other EU sanctions regimes, how "funds or economic resources" apply to crypto-assets in their current texts, and the EU consolidated financial sanctions list were not read.
- **Why Bark needs it:** Users sign launch and trade transactions in their own wallets, but Bark's interface builds the transactions and shows the quotes. Whether that makes Bark a crypto-asset service provider decides whether the AMLR and the TFR apply to it. The launch and trade flows must be designed before any public launch, so the collection and blocking rules are needed early.
- **Gates:** Public launch of user launches and trading. Also a private alpha with real funds, if there is one. Devnet and localnet work does not depend on the answer.
- **Options:** (a) Screen wallet addresses against EU sanctions lists only, with no identity data collected. (b) Identity checks for creators only. (c) Identity checks for creators and traders. (d) Block access from listed jurisdictions.
- **Q31.** Is Bark, as a non-custodial launch and trading front end, an obliged entity under the AMLR (Regulation (EU) 2024/1624), for example as a crypto-asset service provider?
- **Q32.** Until the AMLR applies on 10 July 2027, which AML/KYC duties under current Swedish law apply to Bark?
- **Q33.** Does the transfer-of-funds rule (Regulation (EU) 2023/1113) apply to a launch or a trade that a user signs in their own wallet through Bark's interface?
- **Q34.** Which EU sanctions-screening duties apply to Bark (for example screening wallet addresses or users against EU sanctions lists)?
- **Q35.** What must Bark's launch flow collect from a creator, or block, to meet the duties found in Q31–Q34?
- **Q36.** What must Bark's trade flow collect from a trader, or block, to meet the duties found in Q31–Q34?

---

## Part 4. Sponsored slot and paid promotion

### 4.1 Label for a "Sponsored" slot (Q37–Q38)

- **Rests on:** Revenue report §2.3 and §6 Q4: option (b) is "a separate 'Sponsored' slot with conduct review, never in organic, trending or risk surfaces" (**R**). 9 Dec morning C6: one separate, clearly labelled "Sponsored" slot, conduct-reviewed, never in organic, trending or risk surfaces, after launch; no paid ranking or boosts. Advertising disclosure rules are **U**: not read.
- **Why Bark needs it:** A paid slot that looks like organic content breaks Bark's honesty rules (**L**, `CLAUDE.md`, "Product honesty"; `VISION.md`, "Principles"; 6 Dec #18).
- **Gates:** The sponsored slot, at public launch or later (9 Dec morning C6).
- **Options:** (a) "Sponsored" label on the slot, with the paying party named. (b) Label only. (c) No sponsored slot.
- **Q37.** What label, placement and wording are required for a paid "Sponsored" slot in Sweden and the EU?
- **Q38.** Must the label also name the party that paid?

### 4.2 Paid promotion of third-party tokens (Q39–Q40)

- **Rests on:** Revenue report §2.3 lists "crypto-asset marketing rules for promoting third-party tokens (unverified, needs the legal team)" (**R**). MiCA Article 4(1), points (e) and (f): an offeror drafts and publishes its marketing communications, if any, in accordance with Articles 7 and 9 (**V**, source in Part 3). **U**: Swedish marketing rules not read.
- **Why Bark needs it:** This is the main legal risk of a sponsored slot.
- **Gates:** The sponsored slot and any creator promotion. Not the alpha.
- **Options:** (a) No paid promotion of third-party tokens. (b) Promotion allowed only with the required risk warning on each ad. (c) Promotion only for Bark's own launches.
- **Q39.** Which marketing rules apply when Bark is paid to promote a third-party token in Sweden and the EU?
- **Q40.** Do those rules change when the token's creator is the party that pays?

### 4.3 Creator-paid promotion on the creator's own token page (Q41–Q42)

- **Rests on:** Owner 6 Dec #18 names "undisclosed paid promotion or fabricated performance claims" as misconduct. 8 Dec evening B11 lets one reviewer-verified piece of hard evidence trigger a protective action. **U**: no legal view requested before this pack.
- **Why Bark needs it:** It sets the rule for creator add-ons on Bark's own launches.
- **Gates:** Creator add-ons and the sponsored slot, at public launch.
- **Options:** (a) Ban creator-paid promotion on the creator's own token. (b) Allow it with a visible label. (c) Allow it and rely on the conduct process only.
- **Q41.** Is a promotion that a token's creator buys, shown on that token's own page, a paid promotion that must be disclosed under the conduct list?
- **Q42.** What disclosure wording is enough for it?

---

## Part 5. Base and BNB venue licences

Repeated from the BNB licence report (§8, **R**, `res-bnb-licence-artefacts.md`), the Base venue dossiers (**R**, `res-base-venue-dossiers.md`) and the Base watch-list recheck (**R**, `res-base-watchlist-recheck.md`). Items L1–L9 in the BNB report are cross-referenced by number. The Base licence register merged to `main` on 9 Dec (`docs/bark/knowledge/licences/base-venues.md`) is cited as **L** where used.

### 5.1 Uniswap v4 copy on BNB testnet or a local fork (BNB report L1) (Q43)

- **Rests on:** The BUSL-1.1 text says: "The Licensor hereby grants you the right to copy, modify, create derivative works, redistribute, and make non-production use of the Licensed Work." Parameters: Licensor "Universal Navigation Inc."; Additional Use Grant "Any uses listed and defined at v4-core-license-grants.uniswap.eth"; Change Date "The earlier of 2027-06-15 or a date specified at v4-core-license-date.uniswap.eth"; Change License "MIT License" (**V**, `https://raw.githubusercontent.com/Uniswap/v4-core/main/licenses/BUSL_LICENSE`).
- **Why Bark needs it:** Owner 9 Dec night P6 sets the BNB rehearsal as local BSC forks from public bytecode, plus BSC-testnet rehearsals on PancakeSwap v2 and Infinity only. P6 does not list a Uniswap v4 testnet rehearsal. A Bark-deployed Uniswap v4 copy on testnet is therefore a new proposal that needs Charlie's sign-off; this question asks whether legal allows it at all.
- **Gates:** A venue: the BNB rehearsal (P6). Not the Solana devnet work.
- **Options:** (a) Local fork and testnet use only, if legal confirms "non-production". (b) Read-only fork. (c) No Uniswap v4 deployment until legal answers.
- **Q43.** May Bark deploy its own copy of the Uniswap v4 contracts on BSC testnet or on a local fork under the BUSL-1.1 "non-production use" right?

### 5.2 Calling the deployed Uniswap v4 contracts (BNB report L1, second half) (Q44–Q45)

- **Rests on:** The BUSL-1.1 text above (**V**). The grant text is at an ENS name whose contents were not readable: the ENS app pages `https://app.ens.domains/v4-core-license-grants.uniswap.eth` and `https://app.ens.domains/v4-core-license-date.uniswap.eth` show "Registered", and the text records are not in the static HTML (**R**, BNB report §3 and D15; **U** for the grant text).
- **Why Bark needs it:** Uniswap v4 is a primary venue on both chains (8 Dec evening B6; **R**, `res-base-venue-dossiers.md` §3; `res-bnb-licence-artefacts.md` §3).
- **Gates:** A venue: any Uniswap v4 read or trade on BNB or Base. Not gated on the Solana launchpad: 8 Dec evening B5 allows first trade and read through existing venues with their fees disclosed. Only Bark's own zero-fee launch contracts on those chains wait for the launchpad and an outside audit (B5). The answers still decide between options (a) and (b).
- **Options:** (a) Read-only calls through the deployed contract. (b) Trade only after the grant is confirmed. (c) Wait for the change date.
- **Q44.** Does a call to the deployed Uniswap v4 PoolManager on BSC or Base, with no code copied, need the Additional Use Grant?
- **Q45.** Does such a call count as "production" use before the change date?

### 5.3 The Uniswap grant and change date (BNB report L2) (Q46–Q47)

- **Rests on:** BNB report L2 and D15 (**R**): the ENS records could not be read in the run that wrote that report. This pack did not read them (**U**). The Base licence register notes that reading them needs Charlie's go-ahead for a mainnet read (**L**, `base-venues.md` §12, BL2).
- **Why Bark needs it:** Q43–Q45 depend on the grant text and the date.
- **Gates:** A venue: Uniswap v4 on any chain.
- **Options:** Legal reads the ENS records directly and states the text in writing.
- **Q46.** What does the ENS record `v4-core-license-grants.uniswap.eth` say?
- **Q47.** What change date does `v4-core-license-date.uniswap.eth` give (the licence default is 2027-06-15)?

### 5.4 Calling GPL and AGPL deployed contracts (BNB report L3) (Q48)

- **Rests on:** Sourcify check of 9 Dec (**R**, `res-bnb-licence-artefacts.md` §7 N3–N5): the Infinity Universal Router has 9 GPL-3.0-or-later files and 4 AGPL solmate files; the Uniswap Universal Router has GPL-3.0 21, GPL-2.0 15 and AGPL 2 files; the deployed Permit2 contracts carry AGPL-3.0 solmate files. Owner 9 Dec night P7: "invoke only; no GPL code copied into Bark".
- **Why Bark needs it:** PancakeSwap Infinity and Uniswap routing both use these contracts.
- **Gates:** A venue: any BNB or Base swap route through a GPL or AGPL contract.
- **Options:** (a) Invoke-only with written clearance from legal. (b) Avoid routers with GPL or AGPL files. (c) Read-only use until cleared.
- **Q48.** Is invoking deployed contracts whose verified source carries GPL-2.0, GPL-3.0 or AGPL-3.0 files acceptable, when no code is copied and only the ABI is used?

### 5.5 PancakeSwap v2 core licence (BNB report L4) (Q49–Q50)

- **Rests on:** The verified source has no licence header. The official core repositories return HTTP 404 (GitHub REST `https://api.github.com/repos/pancakeswap/{pancake-smart-contracts,pancake-contracts,pancake-swap-core}`, read 2026-12-09; BNB report §4.1 and evidence index). The npm package `@pancakeswap-libs/pancake-swap-core@0.1.0` is GPL-3.0-or-later, but it is a different code version (0.2% fee formula against 0.25% on the deployed pair) (**R**, `res-bnb-licence-artefacts.md` §4.2–4.3, D1 and N6). **U**: not re-checked here.
- **Why Bark needs it:** PancakeSwap v2 is a primary BNB venue (8 Dec evening B6) and is in the P6 rehearsal plan.
- **Gates:** A venue: PancakeSwap v2 on BSC.
- **Options:** (a) Invoke-only, with a written clearance for the deployed version. (b) Skip v2 and use v3 or Infinity instead, subject to their own clearance. (c) No copy of any v2 code.
- **Q49.** Which licence applies to the deployed PancakeSwap v2 factory and pair contracts?
- **Q50.** Is a written clearance needed before Bark invokes them?

### 5.6 AGPL files inside the Permit2 contracts (BNB report L8) (Q51)

- **Rests on:** The repositories are MIT. The deployed source has AGPL-3.0-only solmate files: Pancake's self-deployed copy 2 files, Uniswap's canonical copy 6 files (**R**, `res-bnb-licence-artefacts.md` §7 N3, Sourcify 2026-12-09).
- **Why Bark needs it:** Permit2 approvals are used in swap flows on both chains.
- **Gates:** A venue: any BNB or Base swap that uses Permit2.
- **Options:** (a) Invoke-only with a note in the licence register. (b) Avoid Permit2 where a route allows it. (c) Ask for a written statement that invocation does not carry the AGPL terms.
- **Q51.** Does calling the deployed Permit2 contracts (Pancake's and Uniswap's) create any obligation for Bark, given that some solmate files inside them carry AGPL-3.0?

### 5.7 Clanker SDK: MIT field, no LICENSE file (BNB report L5) (Q52–Q53)

- **Rests on:** npm registry for `clanker-sdk`, version 5.1.1: `"license":"MIT"` (**V**, `https://registry.npmjs.org/clanker-sdk/latest`). The tarball has no LICENSE file and the repository LICENSE returned 404 (**R**, `res-bnb-licence-artefacts.md` D13).
- **Why Bark needs it:** The SDK is the MIT path for Clanker v5 (Base and BNB).
- **Gates:** A venue: Clanker, on both chains. Not the read-only ABI reference.
- **Options:** (a) Accept the npm field and record it. (b) Ask the publisher for a LICENSE file first. (c) Use the ABI without the SDK.
- **Q52.** Is an MIT `license` field in the npm package, with no LICENSE file in the tarball, enough for Bark to ship the SDK code?
- **Q53.** Should Bark ask the publisher for a LICENSE file before shipping it?

### 5.8 Clanker v5 deployed source: mixed licences (BNB report L7; Base dossier DV-04) (Q54–Q55)

- **Rests on:**
  - Sourcify, 9 Dec (**R**, `res-bnb-licence-artefacts.md` §1; source endpoint `https://sourcify.dev/server/v2/contract/{56|97}/{address}?fields=sources`, read 2026-12-09): the BNB factory has MIT 61, BUSL-1.1 3 and UNLICENSED 1 files; the hook, Dividend Deployer, Dividend Implementation, Launch Operations, Launch Validation and Launch Buy Adapter also carry BUSL or UNLICENSED files.
  - Base: the Clanker bundle is mixed (**R**, `res-base-venue-dossiers.md` DV-04; dossier E9, Basescan verified source `https://basescan.org/address/<addr>#code`, read 2026-12-09).
  - The LICENSE of `clanker-devco/v4-contracts`, the repository the Base dossier checked, could not be retrieved (raw path 404; **R**, DV-04 and Venue 1). That repository is v4. The v5 source repository is not linked in the docs (**U**).
- **Why Bark needs it:** Clanker is a primary launch venue on both chains (8 Dec evening B6).
- **Gates:** A venue: Clanker on Base and BNB. Any copy of Clanker code.
- **Options:** (a) ABI and deployed-contract invocation only. (b) Copy only per-file-verified MIT files, after review. (c) No Clanker integration until clearance.
- **Q54.** May Bark copy a Clanker v5 source file that is itself MIT, when the same deployed bundles contain BUSL-1.1 and UNLICENSED files?
- **Q55.** Is referencing the ABI and invoking the deployed contracts the only route open to Bark?

### 5.9 Four.meme: docs licence and terms (BNB report L6) (Q56–Q58)

- **Rests on:** The docs repository licence is MIT, "Copyright (c) 2026 four-meme-community" (**V**, `https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/LICENSE`). The deployed implementation is closed source (**R**, BNB report §2 and D3). Four.meme's own terms: **U**, not read. The off-chain metadata path is labelled "private" (**R**, E15 in the data report).
- **Why Bark needs it:** Four.meme is a primary BNB venue (8 Dec evening B6).
- **Gates:** A venue: Four.meme read coverage now; trading only after a read-only authority probe and a net-receipt preview pass CRITICAL review (9 Dec night P8; 9 Dec morning C1).
- **Options:** (a) Read-only coverage (on-chain reads). (b) Trading after the P8 probe and legal sign-off. (c) No Four.meme trading in v1.
- **Q56.** Does the MIT docs licence cover only the docs, the lite ABIs and the interface files in that repository?
- **Q57.** Do Four.meme's terms restrict automated trading?
- **Q58.** Do Four.meme's terms restrict use of its off-chain token API?

### 5.10 Attribution wording (BNB report L9) (Q59–Q62)

- **Rests on:**
  - Clanker SDK `clanker-sdk` 5.1.1: npm `"license":"MIT"` (**V**, registry URL in 5.7). The tarball has no LICENSE file (**R**, BNB report D13), so no copyright line is stated.
  - Uniswap v4 SDK `@uniswap/v4-sdk`: the licence file reads "MIT License" and "Copyright (c) 2024 Uniswap Labs" (**V**, `https://raw.githubusercontent.com/Uniswap/sdks/main/sdks/v4-sdk/LICENSE`). BNB report §3 records the same string in the 2.4.7 tarball (**R**).
  - Four.meme docs: "Copyright (c) 2026 four-meme-community" (**V**, URL in 5.9; also **R**, BNB report §2).
  - Uniswap v4 periphery: "Copyright 2023 Universal Navigation Inc." (**V**, `https://raw.githubusercontent.com/Uniswap/v4-periphery/main/LICENSE`; also **R**, BNB report §3).
  - The question itself is BNB report §8 L9 (**R**).
- **Why Bark needs it:** Attribution goes in the root NOTICE (LEGAL-BRIEF A2 and brief Q1). The overall NOTICE wording, and whether attribution alone is enough, are asked in brief Q1 and Q7 and are not repeated here. The draft NOTICE wording is in [NOTICE-DRAFT.md](../recon-import/NOTICE-DRAFT.md) (LEGAL-BRIEF A2, point 2). The root `NOTICE` file itself does not exist yet (**L**, NOTICE-DRAFT.md "Status": "No root `NOTICE` exists and this item creates none").
- **Gates:** Any public step. Not the private import (8 Dec evening B9).
- **Options:** Legal supplies the wording, or the standard MIT notice is used for each package.
- **Q59.** What attribution text should Bark use for the Clanker SDK, which states MIT but gives no copyright line?
- **Q60.** Is "Copyright (c) 2024 Uniswap Labs" with the MIT notice the right attribution for the Uniswap v4 SDK?
- **Q61.** Is "Copyright (c) 2026 four-meme-community" with the MIT notice the right attribution for the Four.meme docs, lite ABIs and interfaces?
- **Q62.** Is "Copyright 2023 Universal Navigation Inc." with the MIT notice the right attribution for the Uniswap v4 periphery?

### 5.11 Zora coins: invocation through the MIT SDK (Base) (Q63)

- **Rests on:** The Zora coins licence (SPDX `ZORA-DELAYED-OSL-v1`) says "Commercial Purpose" means "any use that generates, or is intended to generate, revenue, monetary value, or other commercial benefit, whether through fees, subscriptions, token issuance, staking incentives, or other monetization mechanisms" (**V**, `https://docs.zora.co/coins/license`). "Open Date" means "the earlier of: (i) the third anniversary of the first public ..." (**V**, same page). The MIT SDK `@zoralabs/coins-sdk` 0.8.0 is **R** (report E14). The Zora protocol root LICENSE is MIT, "Copyright (c) 2023 Zora Labs" (**V**, `https://raw.githubusercontent.com/ourzora/zora-protocol/main/LICENSE`).
- **Why Bark needs it:** Zora is a secondary Base venue, read only (8 Dec evening B6). The dossier says "Any Bark product is commercial" (**R**, `res-base-venue-dossiers.md` §Zora).
- **Gates:** A venue: Zora on Base. Watchlist only today.
- **Options:** (a) Watchlist only. (b) Invocation after legal confirms the SDK route. (c) No Zora integration in v1.
- **Q63.** Is calling Zora's deployed coin contracts through the MIT SDK a permitted "use" for a commercial Bark product, given that the Zora licence bars commercial use until its Open Date?

### 5.12 Aerodrome: BUSL-1.1 with a GPL-2.0-or-later change licence (Q64–Q65)

- **Rests on:** The Aerodrome contracts LICENSE: Licensor "Perpetual Cyclist Services LLC"; "Additional Use Grant: Any uses listed and defined at" an ENS name; Change License "GNU General Public License v2.0 or later" (**V**, `https://raw.githubusercontent.com/aerodrome-finance/contracts/main/LICENSE`). The ENS grant text and the change date were **not read** (**U**; **R**, `res-base-venue-dossiers.md` E11).
- **Why Bark needs it:** Aerodrome is a primary Base venue (8 Dec evening B6).
- **Gates:** A venue: Aerodrome on Base.
- **Options:** (a) Invoke deployed pools and routers only, after the grant text is read. (b) Read-only. (c) No copy of gauge code.
- **Q64.** May Bark invoke the deployed Aerodrome pools and routers on Base before the Additional Use Grant text is read?
- **Q65.** Is copying Aerodrome's gauge code blocked until the grant text is read?

### 5.13 Flaunch: MIT repository with BUSL-1.1 and UNLICENSED parts (Q66–Q67)

- **Rests on:**
  - The old repository `https://github.com/flayerlabs/flaunch` returned HTTP 404 (**V**, HTTP 404). The contract source moved to `flayerlabs/flaunchgg-contracts` (**R**, `res-base-watchlist-recheck.md` W03 and Summary). GitHub reports that repository's licence as MIT (**V**, `https://api.github.com/repos/flayerlabs/flaunchgg-contracts`, `license.spdx_id` "MIT"). Its `LICENSE.md` is MIT, "Copyright (c) 2025 Flayer Labs" (**L**, `docs/bark/knowledge/licences/base-venues.md` §7).
  - 95 of the 96 `src/**/*.sol` files are MIT. One, `src/interfaces/ISubscriber.sol`, is UNLICENSED (**R**, watch-list recheck, notes under the findings). Line 1 of that file reads `// SPDX-License-Identifier: UNLICENSED` (**V**, `https://raw.githubusercontent.com/flayerlabs/flaunchgg-contracts/main/src/interfaces/ISubscriber.sol`).
  - `src/` imports `@uniswap/v4-core`. The vendored `lib/v4-hooks-public/lib/v4-periphery/lib/v4-core/src/PoolManager.sol` starts with `SPDX-License-Identifier: BUSL-1.1`, so a copy of the repository is not MIT as a whole (**R**, W01). Per-file licences for the rest of `lib/` were not read (**U**).
  - The deployed Base bundles also carry BUSL-1.1 and UNLICENSED files, and four of nine contracts are partial Sourcify matches (**L**, `base-venues.md` §7 and BL-05).
  - The Flaunch SDK `@flaunch/sdk` 0.17.1 is MIT (**R**, W11; **L**, `base-venues.md` §7).
- **Why Bark needs it:** Flaunch is a secondary Base venue (8 Dec evening B6).
- **Gates:** A venue: Flaunch on Base. Watchlist only. Also any copy of Flaunch code.
- **Options:** (a) Invoke the deployed contracts only, with no copy. (b) Copy only per-file MIT `src/` files, after legal answers and review. (c) Watchlist only.
- **Q66.** May Bark copy individual MIT files from Flaunch's `src/`, given that they import BUSL-1.1 Uniswap v4-core code from the vendored `lib/` and that one `src/` file is UNLICENSED?
- **Q67.** May Bark invoke the deployed Flaunch contracts on Base, given that their verified source bundles include BUSL-1.1 and UNLICENSED files?

### 5.14 Virtuals: licence gap (9 Dec evening D3) (Q68–Q72)

- **Rests on:**
  - The deployed BondingV5 implementation's Sourcify source is all SPDX MIT, including `contracts/launchpadv2/BondingV5.sol` (**R**, `res-base-watchlist-recheck.md` W04; **L**, `base-venues.md` §8).
  - The repository `Virtual-Protocol/protocol-contracts` has no licence file: GitHub reports `license: null` (**V**, `https://api.github.com/repos/Virtual-Protocol/protocol-contracts`), and `LICENSE` on `main` returns HTTP 404 (**V**, HTTP 404, `https://raw.githubusercontent.com/Virtual-Protocol/protocol-contracts/main/LICENSE`).
  - W04 says the repository files `contracts/launchpadv2/BondingV5.sol` and `BondingConfig.sol` have no SPDX line (**R**). **This pack's fetch found otherwise:** line 1 of both files on `main` reads `// SPDX-License-Identifier: MIT` (**V**, `https://raw.githubusercontent.com/Virtual-Protocol/protocol-contracts/main/contracts/launchpadv2/BondingV5.sol` and `.../BondingConfig.sol`). The last commits to those files are dated 2026-07-30 and 2026-07-13 (**V**, GitHub commits API for each path), so a recent edit does not explain the difference. Which reading is right is **unverified**; legal should read the files directly.
  - Line 2 of `BondingV5.sol` reads: "// Modified from https://github.com/sourlodine/Pump.fun-Smart-Contract/blob/main/contracts/PumpFun.sol" (**V**, same URL). That repository returned HTTP 404 from the GitHub API (**V**, HTTP 404, `https://api.github.com/repos/sourlodine/Pump.fun-Smart-Contract`), so its licence is **unknown**.
  - bondv5-trader (W13): the README of `Virtual-Protocol/bondv5-trader`, "License" section, says: "MIT. Adapted from a private fleet-based market maker. Share at will — no warranty. You signed the txs, you own the outcome." (**V**, `https://raw.githubusercontent.com/Virtual-Protocol/bondv5-trader/main/README.md`; **R**, W13). GitHub reports its licence as `null` (**V**, `https://api.github.com/repos/Virtual-Protocol/bondv5-trader`; W13 says "none"), and `LICENSE` on `main` returns HTTP 404 (**V**, HTTP 404).
  - The Virtuals whitepaper names no licence (**R**, `res-base-venue-dossiers.md` E17).
- **Current status (10 Dec Money 4 A):** "Read-only coverage. Bark shows Virtuals tokens with the single-key facts as a labelled venue disclosure. No trading route." (**L**, live `DECISIONS.md`, read 2026-12-10). Only read-only display is planned: Bark reads the deployed contracts and shows what it reads, with that disclosure. It does not trade through Virtuals. The single-key facts: two externally owned accounts control the whole BondingV5 stack on Base, and "Neither is a multisig and neither sits behind a timelock" (**R**, `res-virtuals-admin-map.md`, Summary, read 2026-12-10).
- **Why Bark needs it:** Virtuals is a secondary Base venue (8 Dec evening B6). The Base licence register marks its copy status "unknown (BL5)" (**L**, `base-venues.md` §8).
- **Gates:** A venue: Virtuals on Base, where only read-only display is planned (Money 4 A). Also any copy or adaptation of Virtuals or bondv5-trader code.
- **Options:** (a) Watchlist and read only. (b) Invoke the deployed contracts after legal answers, with no copy. (c) Adapt code only after a written licence is found. (d) Drop Virtuals from the Base list. Money 4 A chose read-only display with a labelled venue disclosure and no trading route; the answer to Q68 decides whether that display may reach users (8 Dec evening B9).
- **Q68.** May Bark invoke the deployed Virtuals BondingV5 contracts on Base?
  - Only read-only calls are planned (Money 4 A): Bark reads the contracts and shows the results with the venue disclosure. It sends no trades.
- **Q69.** May Bark adapt (copy and modify) the BondingV5 source?
- **Q70.** Which text governs the BondingV5 source: the SPDX MIT lines in the deployed and repository files, or the repository's lack of any licence file?
- **Q71.** Does the "Modified from …Pump.fun-Smart-Contract…" line in `BondingV5.sol`, which points to a repository that is no longer reachable, limit what Bark may do under Q69?
- **Q72.** May Bark rely on the bondv5-trader README's "MIT" line, with no licence file and a note that the code is "Adapted from a private fleet-based market maker", to reuse that code?
  - Money 4 A plans no trading route, so Bark has no planned use for this trading code today.

### 5.15 Venue fees next to a 0% Bark fee (Q73–Q74)

- **Rests on:** The Base dossiers say no venue gives a 0% total trader cost by itself (**R**, `res-base-venue-dossiers.md` §Summary). Clanker's tax floor and fee floor are factory policy (**R**, DV-02; `https://docs.clanker.world/references/core-contracts/v5.md` and `https://docs.clanker.world/general/creator-rewards-and-fees.md`, read 2026-12-09, dossier E1 and E3). The Uniswap v4 protocol fee of up to 0.1% is from `https://developers.uniswap.org/docs/get-started/concepts/fees` (dossier E5, read 2026-12-09). Zora tax: `https://docs.zora.co/coins` (dossier E13, read 2026-12-09). Owner 8 Dec F2 and F5: venue, LP and network fees are disclosed, not zeroed; an unreported fee shows as "unknown", never as 0.
- **Why Bark needs it:** The zero-fee goal (7 Dec 17:22) is the product goal, and the disclosure wording is a consumer-law and advertising point.
- **Gates:** Any public claim of zero fees, at public launch.
- **Options:** (a) Say "Bark fee 0%" with a visible list of venue fees. (b) Say "no Bark fee" only where the total is shown. (c) Avoid the zero claim in public copy.
- **Q73.** Is it lawful to show "0% Bark fee" next to venue fees that Bark does not control (Uniswap v4 protocol fee up to 0.1%, Clanker floors, Zora tax) when the total trader cost is not zero?
- **Q74.** Which wording avoids a misleading zero-fee claim?

---

## Part 6. Data sources and their terms

### 6.1 Etherscan: "Personal & Research" use and business use (Q75–Q77)

- **Rests on:**
  - Etherscan API terms (**V**, `https://etherscan.io/apiterms`): "The Free, Lite and Standard Plans are licensed for Personal & Research use only." "Personal & Research use" means use: "by an individual for personal projects, non-commercial purposes, such as tracking or analysing their own wallets, transactions or portfolio"; "for non-commercial academic, educational or independent research, including the preparation of research papers, reports or analysis that are not sold, licensed or offered as a paid product or service"; or "for developing, prototyping and testing an application before it is deployed commercially, provided that, in each case, the use does not generate revenue, does not support a revenue-generating product or service, and is not made on behalf of, or for the benefit of, a business, organisation or other third party." The proviso is the clause these questions turn on. Also: "Advanced and higher-plan customers may use API Content for Commercial Application use, subject to these Terms."
  - The Advanced price ($299 a month) is from the data report (**R**, E2), not re-checked. Base and BNB data endpoints are "Paid tier only" (**R**, data report B4, `https://docs.etherscan.io/supported-chains.md`).
  - Bark already uses a free key: 9 Dec morning B3 lets research items use one free Etherscan v2 key read-only within the free limits, and the Base licence register used it for `getsourcecode` cross-checks (**L**, `base-venues.md` "Method").
- **Why Bark needs it:** Etherscan is the only free source of Base and BNB logs in the qualification work (**R**, data report E1, E7). Bark is a business that plans revenue-generating products (9 Dec morning C2), so the proviso may cover its research use as well as product use.
- **Gates:** Q75–Q76: a data source, any production dependency on Etherscan. Q77: Bark's current research and qualification use under B3.
- **Options:** (a) Advanced plan, after Charlie approves the spend with the amount. (b) No Etherscan in the product; Sourcify and RPC only. (c) Qualification use only. **Option (c) is unverified, not a safe path, until Q77 is answered.**
- **Q75.** May Bark use Etherscan's Free, Lite or Standard API in a production product that a business runs?
- **Q76.** On what terms does the Advanced plan cover that production use?
- **Q77.** Does Bark's current research and qualification use of the free key (9 Dec morning B3), by a business that plans a revenue-generating product, fall within "Personal & Research use"?

### 6.2 Etherscan: non-competition clause (Q78–Q79)

- **Rests on:** Etherscan API terms (**V**): "you agree not to develop, create or offer any software services that directly compete with any software services provided by us, for example, but not limited to our Explorer Services. This non-competition clause shall remain applicable during the duration of your access and usage of our API services and shall remain in effect after the cancellation of your subscription to our API".
- **Why Bark needs it:** Bark plans token-inspection pages (VISION, modules A and D). Bark already uses the free key for research (9 Dec morning B3), so the clause may already apply (**U**).
- **Gates:** A data source: Etherscan. Also the product design of any explorer-like page.
- **Options:** (a) Do not use Etherscan. (b) Legal confirms that Bark's pages do not compete. (c) Remove explorer-like pages from the plan.
- **Q78.** Does a Bark token-inspection or explorer-style page "directly compete" with Etherscan's services, which the clause names as "Explorer Services"?
- **Q79.** Would the clause still bind Bark after its use of the API ends?

### 6.3 Etherscan keyless MCP server (Q80–Q82)

- **Rests on:** The keyless MCP "needs no API key and has limited tools and rate limits" (**R**, data report B4, `https://docs.etherscan.io/build-with-ai/mcp.md`, read 2026-12-09). The report says the Personal & Research terms apply to it, which it calls "unverified but likely" (**U**).
- **Current status (9 Dec night M9):** M9 covers "Free keyless sources with unclear commercial terms": they "may be used for **internal research and qualification only**: nothing shown to users, every source recorded, no product code depending on them. Legal confirms each before private alpha (B9)." M9's list does not name the MCP server. It is keyless and its terms are unclear (above), so this pack treats it under M9, as its queue item (`legal-02-r2`) asks. 9 Dec morning B3 is about the free Etherscan key, not the keyless MCP server.
- **Why Bark needs it:** It closes the free log gap for qualification (**R**, data report E7).
- **Gates:**
  - Q80–Q81: Bark's current research and qualification use (M9). Whether even that use falls within "Personal & Research use" is **unverified** until Q77 and Q80 are answered, so it is not a safe path either.
  - Q82: any product dependency on the MCP server, private alpha onward (M9, 8 Dec evening B9).
- **Options:** (a) Research and qualification only, once legal confirms Q77 and Q80. (b) Product use only after legal answers Q82. (c) Do not use.
- **Q80.** Do the Etherscan API terms, including the "Personal & Research use" limit, apply to the keyless MCP server?
- **Q81.** Do any other terms limit use of the keyless MCP server?
- **Q82.** Under what terms, if any, may Bark use the keyless Etherscan MCP server in a product, from the private alpha onward?

### 6.4 GeckoTerminal public API (Q83)

- **Rests on:** The API docs say it "is in its Beta release, and is subject to frequent changes" and is "limited to approximately 10 calls/minute" (**R**, data report B2, `https://api.geckoterminal.com/api/v2`, read 2026-12-09). "No explicit grant was found" for commercial use (**R**, B2). Top-holder lists are paid (**R**).
- **Current status (9 Dec night M9):** M9 names the "GeckoTerminal public API": internal research and qualification only, nothing shown to users, every source recorded, no product code depending on it, until legal confirms it before private alpha (B9).
- **Why Bark needs it:** The data report calls it the best free source for Four.meme, Uniswap v4, Zora, Virtuals and Aerodrome data (**R**, E6).
- **Gates:** A data source: any product dependency on the GeckoTerminal public API, private alpha onward (M9, 8 Dec evening B9). Research and qualification sampling under M9 is not in question.
- **Options:** (a) Research and qualification only (M9). (b) Paid plan, with the price approved by Charlie first. (c) Another source.
- **Note (not a legal question):** whether the beta status and the rate limit are acceptable for production is an engineering decision.
- **Q83.** Does the keyless GeckoTerminal public API permit commercial production use?

### 6.5 CoinGecko API terms (Q84–Q87)

- **Rests on:** From `https://www.coingecko.com/en/api_terms` (**R**, data report B2, read 2026-12-09): "The scope of use that is granted by our licence to you hereunder this API Terms will be dependent on the usage plan that you select"; "you are not permitted to sell, rent, lease, sub-license, re-distribute or syndicate access"; attribution "Powered by Coingecko". The keyless on-chain endpoints returned HTTP 401 (**R**). A later report could not get text from the terms page with a plain fetch on the same day (**R**, `res-evm-free-log-sources.md` §A3). Which Demo plan column includes commercial use is **U**.
- **Why Bark needs it:** A market-data source for the token pages.
- **Gates:** A data source: any CoinGecko use.
- **Options:** (a) Demo plan, with attribution. (b) Paid plan, with the price approved by Charlie. (c) Do not use.
- **Q84.** Does CoinGecko's free Demo plan allow Bark's commercial use?
- **Q85.** May Bark display CoinGecko-derived data to its users?
- **Q86.** What attribution text must Bark show (the terms name "Powered by Coingecko")?
- **Q87.** Would a paid Bark data product that includes CoinGecko-derived data count as re-distributing or syndicating access?

### 6.6 DEX Screener API: "compete directly" (Q88–Q89)

- **Rests on:** DEX Screener API terms, "Last updated: August 18, 2023" (**R**, data report B3 and `res-evm-free-log-sources.md` §A3, `https://docs.dexscreener.com/api/api-terms-and-conditions.md`, read 2026-12-09): "The API Services may be used for both non-commercial and commercial purposes"; "Users cannot utilize the API Services to construct, enhance, or market a product or service whose primary purpose is to compete directly with DEX Screener's product"; "You are prohibited from … making the API Services, or any portion thereof, available for third parties". The paid tier price is not public (**U**).
- **Why Bark needs it:** DEX Screener is the main fast discovery source (**R**, data report B3, E8).
- **Gates:** A data source: DEX Screener in product code. Qualification use is allowed by the report.
- **Options:** (a) Qualification only. (b) Ask DEX Screener for written permission. (c) Drop DEX Screener from the product.
- **Q88.** Is a Bark token-discovery or inspection page a product "whose primary purpose is to compete directly with DEX Screener's product"?
- **Q89.** Does showing DEX Screener data in Bark's product count as "making the API Services ... available for third parties"?

### 6.7 GoPlus security API (Q90)

- **Rests on:** "1" means true; "0" means false; "No return means unknown" (**R**, data report B5, `https://docs.gopluslabs.io/reference/tokensecurityusingget_1.md`, read 2026-12-09). The marketing page calls it "an open, license-free Web3.0 security data API service" (**R**). Its terms are **U**.
- **Current status (9 Dec night M9):** M9 names GoPlus: internal research and qualification only, nothing shown to users, every source recorded, no product code depending on it, until legal confirms it before private alpha (B9). On Solana, 9 Dec night M2 plans GoPlus as a labelled second source next to Bark's own mint-account read, and M3 shows its "malicious address" flag only as a labelled provider warning. Under M9, neither reaches users before legal confirms GoPlus.
- **Why Bark needs it:** GoPlus supplies tax, honeypot and holder fields (**R**, data report E3).
- **Gates:** A data source: any product dependency on GoPlus, including its tax and safety fields on any product screen, private alpha onward (M9, 8 Dec evening B9).
- **Options:** (a) Ask GoPlus for written commercial terms. (b) Use GoPlus only as one labelled source, with the states "unknown", "not detected" and "observed". (c) Do not use GoPlus in v1.
- **Note (not a legal question):** rate limits and pricing are facts to obtain from GoPlus (**U**). Bark shows "no return" as unknown, never as safe (**L**, `VISION.md`, "Principles").
- **Q90.** Under what terms may Bark use the GoPlus security API in a product?

### 6.8 Clanker public API (Q91)

- **Rests on:** The endpoints are "publicly accessible and require no authentication" (**R**, data report B8, `https://docs.clanker.world/api-reference/public.md`, read 2026-12-09). The data report found no published rate limit and no terms of service (**R**, E13). The Clanker API relays Codex data (**R**). "Aggregators do not route Clanker V5 pools" (**R**).
- **Current status (9 Dec night M9):** M9 names "the Clanker public API": internal research and qualification only, nothing shown to users, every source recorded, no product code depending on it, until legal confirms it before private alpha (B9).
- **Why Bark needs it:** Clanker is a launch venue on Base and BNB.
- **Gates:** A data source: any product dependency on the Clanker public API, including Clanker-specific facts (factories, fee configuration), private alpha onward (M9, 8 Dec evening B9).
- **Options:** (a) Use only for Clanker-specific facts, cross-checked on-chain. (b) Ask Clanker for terms. (c) No Clanker API.
- **Note (not a legal question):** which Clanker facts need an on-chain cross-check is an engineering decision.
- **Q91.** May Bark call the Clanker public API from a production product when no terms of use and no rate limit are published?

### 6.9 Sourcify public API (Q92)

- **Rests on:** Sourcify returned ABI, deployer and creation transaction for verified contracts (**R**, data report B6; endpoint `https://sourcify.dev/server/v2/contract/{8453|56}/{address}?fields=abi,deployment`, read 2026-12-09). Sourcify returned 404 for the Four.meme token on BSC (**R**, B6). Its terms were **not read** (**U**).
- **Why Bark needs it:** It is the planned first source for ABI and verified source (**R**, data report E11).
- **Gates:** A data source: verified source and ABI in any product.
- **Options:** (a) Confirm terms, then use it. (b) Use it for qualification only. (c) Use on-chain reads only, with no verified-source lookup.
- **Q92.** Under what terms may Bark use Sourcify's public API (source code, ABI and deployer data on Base and BNB) in a product?

### 6.10 Redistribution of derived market data (Q93–Q94)

- **Rests on:** The revenue report says reselling data derived from Helius, Birdeye or DEX Screener "depends on their redistribution terms, which are unknown" (**R**, `res-revenue-model-options.md` §2.4, finding R8). 9 Dec morning C2: API access to Bark's own data comes later, under module J. Module J (later ecosystem, team/API) needs a separate go or no-go (**L**, `VISION.md`, module J).
- **Why Bark needs it:** An API on Bark's own launch data is the clean option the report recommends (**R**, §5.4).
- **Gates:** A data source: any paid API. Not the v1 critical path.
- **Options:** (a) Sell only Bark's first-party launch data, with evidence provenance. (b) Licensed feed for third-party data. (c) No data API in v1.
- **Q93.** May Bark show or sell, in a paid API or data product, aggregated data derived from third-party sources (holder counts, prices, liquidity, pool lists)?
- **Q94.** Does the answer differ for data that Bark computes itself from its own on-chain reads?

### 6.11 Helius and QuickNode: derived-data terms (Q95–Q97)

- **Rests on:** Owner 6 Dec #19: evaluate Helius and QuickNode with AstraSol, outside the v1 critical path. Owner 7 Dec 16:44 #5: Charlie already has a Helius key; it is never copied into repos or context. Helius is one of the two paid services approved so far ("Approved today: Claude Ultra and Helius", **L**, `CLAUDE.md`, "Money, keys and networks"). **U**: neither provider's terms were read, and no key was used.
- **Why Bark needs it:** Charlie holds a Helius key and Helius is an approved service, so Helius is the likely source of Bark's Solana reads. The provider choice itself stays outside the v1 critical path (6 Dec #19). Any product use or redistribution of their data needs these terms.
- **Gates:** A data source: Solana reads in production, and any redistribution.
- **Options:** (a) Read the terms, then decide on redistribution. (b) Keep derived data internal. (c) Choose another provider.
- **Note (not a legal question):** paid-plan prices are facts to obtain from the providers (**U**).
- **Q95.** Do Helius's terms allow Bark to show or redistribute data derived from Helius responses in its product or in a paid plan?
- **Q96.** Do QuickNode's terms allow the same?
- **Q97.** What do the two providers' terms allow for caching their responses?

### 6.12 TradingView charts in a paid product (Q98–Q99)

- **Rests on:** The revenue report cites a "TradingView library licence for a paid product" as a question (**R**, `res-revenue-model-options.md` §2.1, referencing the BLOOM strategy file `06_…STRATEGY.md:31`). The revenue report cites TradingView prices of €12.95 to €199.95 a month (**R**, revenue report §2.1, `https://www.tradingview.com/pricing/`). The Lightweight Charts Apache-2.0 licence is covered by brief Q10 (**L**, LEGAL-BRIEF Q10). **U**: TradingView's service terms were not read.
- **Why Bark needs it:** Paid tiers may include charts. Basic charting is always free (9 Dec morning C5).
- **Gates:** Public launch of a paid chart feature. The chart UI is paused (7 Dec 17:26 #4).
- **Options:** (a) Apache-2.0 library only, without the TradingView name. (b) Own chart library. (c) No paid chart feature.
- **Q98.** May a paid Bark product use the TradingView name?
- **Q99.** Is the Apache-2.0 licence of the chart library (brief Q10) enough for a paid product, or do TradingView's service terms add limits?

### 6.13 Free public RPC endpoints (9 Dec evening D3) (Q100–Q107)

- **Rests on (shared):**
  - `res-evm-free-log-sources.md` (**R**; all its pages accessed 2026-12-09): §A3 (terms, quoted), finding L3 (archive logs come only from Pocket and Sentio, "whose RPC terms were not found"), finding L4 ("PublicNode is the only source with an explicit production and display grant, and its archive tier needs a key (a sign-up, not allowed under K8)"; disposition "FM4 history is research evidence only"), finding L6 (use a pool of endpoints; no single free endpoint on the critical path), and the Evidence index (terms URLs, and the pages that were not readable).
  - Each terms page was fetched again for this pack (**V**; codes in each group below).
  - 9 Dec afternoon K8: no RPC-provider sign-ups now. 9 Dec night P9: a paid plan comes back to Charlie with a price only if free paths fail.
- **Current status (9 Dec night M9):** M9 names "public RPCs such as Pocket and Sentio": internal research and qualification only, nothing shown to users, every source recorded, no product code depending on them, until legal confirms each before private alpha (B9). M9 does not name Tenderly, dRPC or NodeFlare. PublicNode is the one provider here with a written production and display grant (**R**, L4; Q100).
- **Why Bark needs it:** Bark's EVM read layer for Base and BNB would use a pool of these free endpoints for live tailing and recent history (**R**, L1, L3, L6). The Four.meme upgrade and role history (FM4) was built from Pocket and Sentio archive data.
- **Gates:** A data source: any product dependency on these endpoints, private alpha onward (M9 for Pocket and Sentio; 8 Dec evening B9). Today the FM4 history is research evidence only (**R**, L4). Whether research use is within each provider's terms is also **unverified**.
- **Options:** (a) Research and qualification only until each provider's terms are confirmed in writing. (b) Product use only of endpoints with an explicit production grant (today only PublicNode, **R**, L4). (c) Ask each provider for written terms. (d) A paid plan, which comes back to Charlie with a price (P9); no sign-ups now (K8).

**PublicNode (Q100–Q101).** Rests on (**V**, `https://www.publicnode.com/terms`): "You may access the Endpoints by automated means, including scripts, bots, indexers and AI agents, for development and production purposes." "Blockchain data returned by the Endpoints is not Service Content. You may use it in your own applications and services, including displaying it to your users, but you may not resell access to the Endpoints or such data as a standalone product, such as an RPC or data API service, without our prior written consent." "Higher Usage Limits, archive data and Yellowstone gRPC are available with an API key issued through the Allnodes dashboard." That key needs a sign-up, which K8 rules out now.

- **Q100.** Does Bark's planned use, showing data read from PublicNode endpoints to its own users inside Bark's app, fall within PublicNode's grant?
- **Q101.** Would a later Bark API or data product (module J; 9 Dec morning C2) that includes data first read from PublicNode be reselling "such data as a standalone product"?

**NodeFlare (Q102).** Rests on (**V**, `https://nodeflare.app/terms`, "Last updated: 15 October 2026"): "By creating an account or making any API request you agree to be bound by them." "Access is authenticated with an API key tied to your account and plan." Prohibited: "Reselling, sublicensing, or white-labelling API access without prior written permission from NodeFlare." and "Circumventing, disabling, or otherwise working around rate limits, usage quotas, or authentication mechanisms." The keyless limit of 17 heavy calls a day is observed from an error message, not documented on the pages read (**R**, §A1 and §A3).

- **Q102.** May Bark use NodeFlare's keyless public endpoint in a product, under terms that describe keyed, account-based access?

**Pocket (Q103–Q104).** Rests on (**V**): `https://api.pocket.network` advertises "Free Public RPC Endpoints" and "No API key required." Its terms link `https://api.pocket.network/terms` returned HTTP 404. The Pocket Network Foundation's Terms of Use (`https://pocket.network/terms-of-use/`, "Last Revised: November 19, 2024") cover "each website that links to these Terms of Use together with our applications, APIs, and online services", and say its Services "are not intended to be utilized as a forum for self-promotion or for commercial gain by its users". The report found no clause on RPC data use, commercial use or attribution (**R**, §A3).

- **Q103.** Do the Pocket Network Foundation's Terms of Use govern Bark's use of Pocket's free public RPC endpoints?
- **Q104.** If they do, does the sentence that the Services are "not intended to be utilized ... for commercial gain by its users" bar Bark's product use?

**Sentio (Q105).** Rests on (**V**): `https://www.sentio.xyz/terms` serves a privacy notice ("This privacy notice for Sentio XYZ Inc. ..."), not terms for the public RPC. No RPC terms were found (**R**, §A3).

- **Q105.** Which terms govern Bark's use of Sentio's public RPC endpoints (`bsc.rpc.sentio.xyz`, `base.rpc.sentio.xyz`)?

**Tenderly (Q106).** Rests on: `https://tenderly.co/terms-of-service` returned HTTP 429 (**V**, HTTP 429; also **R**, Evidence index).

- **Q106.** Which terms govern Bark's use of Tenderly's public Base gateway (`gateway.tenderly.co/public/base`)?

**dRPC (Q107).** Rests on: `https://drpc.org/terms-of-service` returned HTTP 404 (**V**, HTTP 404; also **R**, Evidence index). The free plan's range limit is known only from an error message (**R**, §A2).

- **Q107.** Which terms govern Bark's use of dRPC's public endpoint (`base.drpc.org`)?

### 6.14 RugCheck as a labelled Solana safety provider (9 Dec night M4) (Q108–Q115)

- **Rests on:**
  - 9 Dec night M4 (**L**): "RugCheck becomes a second free Solana safety provider, shown as a labelled provider view. Bark's decoder takes facts only from its raw on-chain fields. Its terms go into the legal pack; nothing user-facing uses it before legal answers (B9)." M2: GoPlus, RugCheck and Jupiter show as labelled second sources next to Bark's own slot-stamped mint-account read, and until private alpha these mainnet reads stay behind the `BARK_MAINNET_READ` opt-in. M3: a provider's "malicious address" flag shows only as a labelled provider warning, never as a Bark verdict.
  - `res-safety-live-shape-verification.md` (**R**, read 2026-12-09; its requests ran 2026-12-09, 01:27–01:33 UTC):
    - Source endpoints: `https://api.rugcheck.xyz/v1/tokens/<mint>/report` and `…/report/summary`, "Keyless, HTTP 200".
    - Finding L11: "keyless; `x-rate-limit-limit: 15` (window **unverified**); reports up to 2.55 MB (needs a body-size bound); unknown mint → HTTP 400 (not 404); terms of use **not read**."
    - Question Q-C, option (a): "as a labelled provider interpretation (risks, creator rug history, lockers). The decoder takes facts only from its raw on-chain fields, and the terms of use are checked first (B9 legal gate before anything public)." RugCheck is "the only source seen here with creator rug history (`"Creator history of rugged tokens"`, level `danger`, on the curve token) and Jupiter Lock coverage."
    - Findings L5 and L7: RugCheck's top-level `transferFee` "is a wrong zero" for a token that charges 2.69%, and it lists an expired Jupiter lock. This is why Bark's decoder reads only the raw on-chain fields and why RugCheck's own risk data is shown as RugCheck's view, never as a Bark verdict.
  - RugCheck's website (**V**, `curl -sL`, 2026-12-09): `https://rugcheck.xyz`, `https://rugcheck.xyz/terms`, `/terms-of-service`, `/tos`, `/legal` and `/privacy` all returned HTTP 200 with the same 4,656-byte page. It is a JavaScript app shell titled "RugCheck — Solana & Fogo Token Risk Scanner" and has no terms text in it. **No terms were found by `curl -sL`.** A browser, or a request to RugCheck, may find them (**U**).
  - RugCheck's API description (**V**, `https://api.rugcheck.xyz/swagger/doc.json`, 2026-12-09): "The RugCheck API provides token scoring across multiple markets." Its `info` block has no `termsOfService` and no `license` field, and `contact` is empty. `GET /v1/tokens/{id}/report` declares no authentication and lists a 429 "Rate limit exceeded" response. The bulk endpoints and the separate `/v1/tokens/{id}/lockers` endpoint need an API key ("JWT token for authentication"). The token-verification request requires a `termsAccepted` field, so RugCheck seems to have terms of some kind. Their text and scope were not found (**U**). `https://api.rugcheck.xyz` itself returned HTTP 404.
- **Why Bark needs it:** M4 makes RugCheck Bark's second free Solana safety provider, and it is the only source seen with creator rug history and Jupiter Lock coverage (**R**, Q-C). Nothing user-facing uses it before legal answers (M4). Creator rug history is about a creator's address, so data-protection rules may also bear on Q110 (**U**: not read).
- **Gates:** A data source: any user-facing RugCheck use (risk data, creator rug history, locker data), and any product dependency on RugCheck, private alpha onward (M4, 8 Dec evening B9). Until private alpha, Solana mainnet reads also stay behind the `BARK_MAINNET_READ` opt-in (M2; 7 Dec 23:15 Q8).
- **Options:** M4 has chosen RugCheck as a labelled provider view (report Q-C (a)); the options are about how. (a) Show it with the attribution, caching and rate limits that legal and RugCheck's terms set. (b) Ask RugCheck for written terms first, then show it. (c) If the terms do not allow it, show no RugCheck view and rely on Bark's own mint-account read, which M2 makes primary anyway.
- **Q108.** May Bark show RugCheck's risk data (its risk list and score) to users as a labelled provider view?
- **Q109.** May Bark's own decoder use the raw on-chain fields in RugCheck's report (for example `token_extensions`) in a product, where Bark shows the result as on-chain facts and not as RugCheck's view?
- **Q110.** May Bark show RugCheck's creator rug history ("Creator history of rugged tokens") for a named creator address to users?
- **Q111.** May Bark show RugCheck's locker data (locker program, locked share, unlock date), read from the keyless report, to users?
- **Q112.** What attribution must Bark show next to RugCheck data?
- **Q113.** Under what conditions, if any, may Bark cache or store RugCheck responses?
- **Q114.** Do RugCheck's terms allow use in a product that a business runs, including a later paid plan?
- **Q115.** Which rate limits or usage conditions bind Bark's use of the keyless report endpoint, given the observed `x-rate-limit-limit: 15` with an unverified window?

---

## Part 7. OpenFour terms, private-alpha eligibility and the root licence (added 10 Dec 2026)

Added by `legal-03-pack-licence-openfour-regions` after the 10 Dec owner decisions in the header. In this Part, **V** means fetched with `curl -sL` on **2026-12-10** between 12:50 and 12:51 UTC, and **R** and **L** mean read on 2026-12-10.

### 7.1 OpenFour: its "do not decompile" rule and Bark's read-only watch (Q116–Q118)

- **Rests on:**
  - OpenFour is Four.meme's newer launch system on BNB Chain. It is separate from Four.meme classic (Part 5.9), with its own contracts and its own docs repository (**R**, `res-openfour-terms.md`, scope note).
  - OpenFour's public docs repository `four-meme-community/openfour-docs`, file `AGENTS.md`, line 31, in the list headed "Hard rules" (line 27): "Do not compile, decompile, or copy Core / Registry / FeeRouter / CreateDeployer implementations. Use `contracts/interfaces/` only." (**V**, `https://raw.githubusercontent.com/four-meme-community/openfour-docs/main/AGENTS.md`; `main` was at `079a45e9`, and the file last changed in commit `76cec8cc` of 2 Nov 2026, per the GitHub commits API). Line 3 of the same file: "This repo does **not** contain OpenFourCore, Registry, FeeRouter, or CreateDeployer implementation source." The other rules in that list address work with the repository's developer toolkit, for example line 29, "Write only to a **developer-owned Fork Registry**", and line 30, "Stop all chain writes when `chainId` is `56` or `4663`." (**V**, same file).
  - The repository has no licence: the GitHub API reports `license: null` (**V**, `https://api.github.com/repos/four-meme-community/openfour-docs`). Each of the 32 files in `contracts/interfaces/` at `079a45e9` starts with the line `// SPDX-License-Identifier: MIT` (**V**, raw files at that commit). Whether such a line is a licence grant in a repository with no licence file is **U**; Q70 asks the same about Virtuals.
  - openfour.dev shows no terms. The home page (HTTP 200, title "OpenFour — The Meme Launchpad OS") has no "terms of service", "terms of use", "license", "licence" or "decompile" text in its HTML, and `/terms`, `/terms-of-service`, `/tos` and `/legal` returned HTTP 404 (**V**). A browser might show text that the HTML does not (**U**). Four.meme's own terms were not read (**U**; Q57–Q58 ask about them).
  - The Core, Registry and FeeRouter implementations have no verified source (Sourcify 404). The proxies in front of them are verified OpenZeppelin code, and all three are owned by the same Safe multisig as Four.meme classic (**R**, `res-openfour-terms.md` §2.1, §2.2 and §6). The same report's rule R-7: "Bark bytecode reading of these would be decompilation of closed code" (**R**, §7).
  - Review finding M3 on bark-recon pull request #61, the EVM authority-watch spec: "OpenFour's own AGENTS.md forbids the bytecode reading that the spec requires for OpenFour", and "Unverified: whether AGENTS.md binds a third party that only reads the code. That is for legal." (**R**, `rev-night-61-b1f526fc.md`, M3).
  - Settled on 10 Dec (the owner doc's "Settled without you" item, "published interfaces and code hashes only"), with an interim rule until the legal answer: Bark reads OpenFour only through code hashes, its published interfaces and simulation (`eth_call`); every OpenFour upgrade counts as an authority change, which pauses Bark's read-only OpenFour coverage; and a code-hash comparison plus a new simulation replaces any bytecode or selector comparison (**L**, live `DECISIONS.md`, the 10 Dec 13:45 note, point 2; 9 Dec evening D1).
  - 9 Dec afternoon K3: OpenFour is read-only now; trading comes only after the C1 gates (a pinned authority disclosure on each token, the pause-on-change watcher and the net-receipt preview) and a CRITICAL review. 10 Dec Money 3 A sets the pinned disclosure text for Four.meme and OpenFour: "Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells. A single venue key can also stop buys and sells. None of this has a delay." (**L**, live `DECISIONS.md`).
- **Why Bark needs it:** The interim rule lets Bark watch OpenFour's authority and halt state without decompiling anything. If even code hashes, the published interfaces and `eth_call` simulation fall outside OpenFour's terms, Bark cannot watch OpenFour at all, and without that watch it cannot show OpenFour tokens with a current authority disclosure and pause state. Missing evidence is never shown as safe (**L**, `VISION.md`, "Principles").
- **Gates:** A venue: OpenFour on BNB Chain, read-only (K3). Q118 also gates showing any OpenFour result to users, private alpha onward (8 Dec evening B9). The terms of the public RPC endpoints used for the reads are asked separately (Part 6.13, Q100–Q107).
- **Options:** (a) Keep the interim rule and show the results with the disclosure, once legal confirms. (b) Ask OpenFour or Four.meme for written permission first. (c) Watch OpenFour internally, with nothing shown to users, until legal answers. (d) No OpenFour coverage.
- **Q116.** Does the rule in line 31 of OpenFour's `AGENTS.md` bind Bark, which does not use OpenFour's developer toolkit and only reads OpenFour's deployed contracts?
- **Q117.** If that rule, or any other OpenFour or Four.meme term, binds Bark: may Bark read OpenFour's on-chain state, compare the code hashes of its deployed contracts (the hash of the deployed bytecode, read without disassembling or decompiling it), call the contracts through the function signatures in the published `contracts/interfaces/` files, and simulate calls with `eth_call` on public RPC endpoints?
- **Q118.** May Bark show the results of those reads to its users, for example token data, the venue-authority disclosure, and a pause notice or an "upgraded at <time>, under review" banner?

### 7.2 Private-alpha eligibility: adults only and region checks (10 Dec Q18 A) (Q119–Q122)

- **Rests on:**
  - 10 Dec Q18 A: "**Eligibility.** Adults only, plus region checks from the legal team before the first invitation." (**L**, live `DECISIONS.md`). It answers question 6 of the private-alpha draft (**L**, `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md`, "Question 6", option A).
  - The draft's access rules (**L**, same file). Charlie approved the draft with his answers to its eight questions on 10 Dec 2026 (Money 13 and Q14–Q20). 10 Dec Q20 A: "Q11 (private alpha) is answered by the approved draft (D6 B, O6, B10)." (**L**, live `DECISIONS.md`). The repository copy keeps its heading "DRAFT for owner approval" (**L**, same file) until the docs item `docs-alpha-owner-answers` lands; that item writes the eight answers into the file (**L**, live `DECISIONS.md`, the Q14 row, "Applied").
    - A2: the alpha "runs on devnet and localnet only. There are no real funds, no mainnet transactions and no custody."
    - A4: "Bark Research and market data shown in the alpha is either real public read-only data with its source and observation time, or synthetic data labelled as synthetic. Missing data shows as unknown, never as safe." The draft bases A4 on, among others, 6 Dec #4, the owner decision on mainnet reads ("public read-only data only"; **L**, `docs/bark/context/DECISIONS.md`), so its real data is read from mainnet.
    - A6 and A10–A12: three waves, growing to 15, then 30, then 60 people in total. Wave 1 is invitation only, and Charlie or a person Charlie names issues every invitation. Later places come from a controlled waitlist.
    - A8: "Participants are adults."
    - A15: participants connect their own external wallets.
    - A20: before joining, each participant agrees to a plain notice that includes "What Bark records about you, why, and how to ask for a copy or deletion".
    - G3: no access while "The legal team has not answered for the participant's region or for the service. The service stays off for that region."
  - 9 Dec morning C2 and 10 Dec Money 8 A: nothing is charged in the alpha. 8 Dec evening B9: legal answers gate the private alpha.
  - No rule on age limits, regional restrictions or data protection was read for this group (**U**). Part 3's MiCA, AML and sanctions texts concern launches and trades with real value; whether any of them reach a devnet alpha with test tokens is part of Q119.
- **Why Bark needs it:** Q18 A holds the first invitation until the legal team has said which regions are open (G3). Bark wants the age and region checks to collect as little personal data as possible, and the participant notice has to say what Bark records (A20).
- **Gates:** Private alpha: the first invitation (Q18 A, B9), and each later wave.
- **Options:** (a) The invitee declares their age and country when accepting; no document is collected, and only the answer is kept. (b) A self-declaration plus a check of the connection's country (for example from the IP address) at sign-up, keeping only the result. (c) A third-party age or identity check, keeping only the result. (d) Invitations only in a short list of regions that the legal team clears first.
- **Q119.** For an invitation-only private alpha that runs only on Solana devnet, with test tokens that have no value, no real funds and nothing charged, but that may show research and market data about real tokens on mainnet (public read-only data, with its source and observation time) next to synthetic data labelled as synthetic (A4), which countries or regions must Bark exclude?
- **Q120.** Which countries or regions need extra steps before Bark may invite someone there, and what are those steps (for example a notice in the local language, a different minimum age, or a registration)?
- **Q121.** Which age check should Bark use so that it collects and keeps as little personal data as possible (for example a self-declaration with only the answer kept, a document check, or a third-party check)?
- **Q122.** Which region check should Bark use so that it collects and keeps as little personal data as possible (for example a self-declaration, or a self-declaration plus a check of the connection's country)?

### 7.3 Root licence of the combined repository (10 Dec t189-6 and Q26 A) (Q123)

- **Rests on:** 10 Dec t189-6: the root `LICENSE` becomes "Copyright (c) 2026 Bark. All rights reserved.", superseding 8 Dec I6 for that file; bark-recon pull request #78 (`lic-01`) makes the change. 10 Dec Q26 A: every own package manifest and its lockfile entry get `"license": "UNLICENSED"` and `"private": true`, the README line and `docs/licences.md` follow, and the licence check accepts `UNLICENSED` only for the repository's own manifests (`lic-02`, before the import). Both **L**, live `DECISIONS.md`.
- **Why Bark needs it:** The import makes that `LICENSE` the only licence file at the root of a repository that also keeps third-party research excerpts. LEGAL-BRIEF Q1 asked about the earlier root licence and was rewritten on 10 Dec for these decisions.
- **Gates:** Private alpha and any later public step; not the import between the two private repositories (8 Dec evening B9).
- **Options:** As in LEGAL-BRIEF Q1: a root `NOTICE` that limits the all-rights-reserved `LICENSE` to Bark's own work ([NOTICE-DRAFT.md](../recon-import/NOTICE-DRAFT.md)), or, if legal does not accept that root, a layout that keeps recon's files under a `recon/` sub-folder.
- **Q123.** Please answer [LEGAL-BRIEF.md](../recon-import/LEGAL-BRIEF.md) Q1 as rewritten on 10 Dec 2026. It is not repeated here; this number only points to it.

---

## Part 7A. Grants and more Virtuals licence questions (added 15 Dec 2026)

Added by `legal-02c-virtuals-grants-questions`, which merges the two report proposals `legal-02c-grants-questions` (report `res-grants-verify`, findings GV2–GV4) and `res-virtuals-licence-legal-pack` (report `res-base-watchlist-recheck`, W04 and W13). Q1–Q123 keep their numbers and wording. In this Part, **R** and **L** mean read on **2026-12-15**. Nothing was fetched from the web for this Part, so it has no **V** tags. Owner rows cited as "live" are local reads (**L**) of `/home/bark/bark-context/DECISIONS.md`; the repository copy of `docs/bark/context/DECISIONS.md` does not have the 10 Dec Money 4, Money 5 and Q24 rows yet.

The two Virtuals points that `res-virtuals-licence-legal-pack` asked for are **already in this pack**: the repository's missing licence file (W04) is Q70, and the bondv5-trader provenance line (W13) is Q72 (Part 5.14). They are not repeated. Part 7A.5 adds only what the 12 Dec Virtuals research raised after Part 5.14 was written.

Nothing here is an application. No grant has been applied for, and none is applied for before the legal answers (9 Dec afternoon K6).

### 7A.1 Grant agreements: intellectual property and open-source clauses (Q124–Q126)

- **Rests on:**
  - 9 Dec afternoon K5: "No equity, SAFE, convertible or token terms from grants, accelerators or funds for now. Only equity-free programmes, after their terms are verified." K6: "Equity-free grants: prepare now, apply later. [...] Charlie applies after the B9 legal answers." (**L**, `docs/bark/context/DECISIONS.md`, K5 and K6). 10 Dec Money 10 A: K5 stands (**L**, live).
  - 10 Dec Q3 A: the only component Bark may offer as a public good is "the token-facts reader (a slot-stamped mint and Token-2022 fact reader with observed, unknown and unavailable states). It is released only after the B9 legal answers and a clean O7 licence gate." (**L**, `docs/bark/context/DECISIONS.md`, Q3 (A)).
  - Solana Foundation standard grant: "Milestone-based grants for public goods", and "the usable parts should be available to all" (**R**, `res-grants-verify.md`, row D and S8; unchanged on 15 Dec per `res-grants-recheck.md` row 1). Its grant agreement was **not read**: the application form returned HTTP 403 on 9 Dec, and on 15 Dec it loaded but renders in JavaScript, so its questions are still unread (**R**, both reports).
  - Superteam Earn, Agentic Engineering grant: "open-source repos are encouraged, you may keep your repo private"; if private, the grantee shares code access with a named reviewer (**R**, `res-grants-verify.md`, row B and GV7). Superteam's Solana Foundation country listings "support teams that intend to open source soon after deploying on Solana's Mainnet Beta" (**R**, row A).
  - BNB Chain Grants: grantees "may be required to agree to additional terms and conditions" (**R**, row F). 10 Dec Q24 A: BNB Chain's grant terms stay unverified until Bark's BNB code starts (**L**, live).
  - The repository root `LICENSE` line 1 reads "Copyright (c) 2026 Bark. All rights reserved." and `packages/solana/package.json` says `"private": true` and `"license": "UNLICENSED"` (**L**, both files at `main` `4bf83d3e`).
  - The reader is only partly built on `main`: the Token-2022 decoder and the evidence-state combiner exist, but nothing yet reads a mint over RPC with its slot (**R**, `res-grants-recheck.md`, finding R3).
- **Why Bark needs it:** A public-goods grant asks Bark to publish code. Q3 A allows one component only, and the rest of the repository stays all rights reserved. Bark needs to know which licence to use and which agreement terms would reach further than that one component.
- **Gates:** Any grant application (K6). Any open-source release of the token-facts reader (Q3 A, O7, 8 Dec evening B9).
- **Options:** (a) Apply only for the Solana Foundation standard grant, offering the reader under a licence legal chooses. (b) Read the grant agreement first and choose the licence after. (c) No grant applications for now.
- **Q124.** Which open-source licence should Bark use for the token-facts reader if it releases that one component for a public-goods grant, while the rest of the repository stays all rights reserved?
- **Q125.** Which grant-agreement clauses should Bark refuse or ask to change before signing (for example an assignment of intellectual property, a licence back to the funder, a duty to publish more than the reader, or repayment on a missed milestone)?
- **Q126.** For a grant that lets the repository stay private but requires code access for a named outside reviewer (Superteam Agentic), what confidentiality terms must be in place before Bark gives that access?

### 7A.2 Tax and VAT on grants paid in tokens, in Sweden (Q127–Q129)

- **Rests on:**
  - Superteam Earn pays in USDG on Solana. The Agentic grant pays "50% upfront (post KYC …) and 50% upon shipping"; the country listings pay "25% of your requested funding in your SOL wallet" (**R**, `res-grants-verify.md`, rows A and B). For the Solana Foundation direct route, the payout chain and asset are **unverified** (**R**, row D).
  - The draft applications give the team's location as Sweden (**R**, `res-grants-verify.md`, draft D, "Team and legal entity").
  - No legal entity is named yet; Q6–Q7 ask about the seller entity (Part 1.2).
  - **U:** no Swedish tax or VAT rule on grants was read.
- **Why Bark needs it:** A grant paid in a stablecoin or a token is a receipt of crypto-assets. Bark needs to know the tax and VAT treatment before it accepts any grant.
- **Gates:** Any grant application (K6).
- **Options:** (a) Accept token-paid grants only after a written tax answer. (b) Prefer programmes that pay fiat to a bank account. (c) Receive grants through a company once one exists.
- **Q127.** How is a grant paid in a stablecoin (for example USDG) or another token taxed in Sweden when it is received, and which value and date set the taxable amount?
- **Q128.** Is a milestone-based grant, where money is paid against agreed deliverables, a supply of services for VAT purposes, and if so, who accounts for the VAT?
- **Q129.** Do the answers to Q127 and Q128 change if Charlie receives the grant as a private person rather than through a company?

### 7A.3 Identity checks (KYC) for grant payouts (Q130–Q131)

- **Rests on:**
  - Superteam Earn pays out after a Sumsub identity check that collects name, country, date of birth and ID number (**R**, `res-grants-verify.md`, GV4 and S6; the report read Superteam's AGPL-3.0 source and copied nothing).
  - The BNB Chain grant form asks for the "Name of legal entity", "Fundraising History" and "Have you launched a token? (Y/N)" (**R**, row F and S11). The Solana Foundation and BNB identity checks are **unverified** (**R**, rows D and F).
  - **U:** no data-protection rule on sharing identity data with a grant provider was read. Part 2.4 and 2.5 (Q20–Q27) ask about personal data in other Bark contexts.
- **Why Bark needs it:** A grant payout needs one or more people to give identity data to a third-party checker. Bark wants to know what it must check before anyone does that.
- **Gates:** Any grant payout (K6).
- **Options:** (a) Only Charlie goes through grant identity checks. (b) Only programmes whose checker and data terms legal has read. (c) No grants that need an identity check.
- **Q130.** Before Charlie gives identity data to a grant programme's identity-check provider, what must Bark check about that provider (for example who the controller is, the purpose, how long the data is kept, and transfers outside the EU)?
- **Q131.** If a grant programme asks for the identity of team members other than Charlie, what notice or consent does Bark need from them first?

### 7A.4 Receiving grant tokens on mainnet (Q132–Q133)

- **Rests on:**
  - Every paying grant programme pays into a mainnet wallet: USDG on Solana for Superteam; for the Solana Foundation and BNB the payout is **unverified** (**R**, `res-grants-verify.md`, GV2).
  - 10 Dec Money 5 A: "Grant money lands in a wallet Charlie holds himself, outside every agent environment. It is treasury, not product money path. No agent ever sees its key, and it is never the devnet test wallet." (**L**, live).
  - The repository rules keep mainnet, real funds and custody out of the product until the outside security audit and Charlie's approval (**L**, `CLAUDE.md`, "Money, keys and networks"). Money 5 A treats grant money as treasury, outside that product rule.
  - Part 3 (Q28–Q36) asks about MiCA, AML/KYC and sanctions for token launches and trades in the product. It does not ask about treasury receipts.
- **Why Bark needs it:** Holding grant tokens is the first time Bark, as a business, would hold crypto-assets of real value. Bark needs to know whether that alone brings any duty.
- **Gates:** Any grant payout (K6, Money 5 A).
- **Options:** (a) Receive into Charlie's treasury wallet (Money 5 A) once legal confirms. (b) Convert to fiat on receipt. (c) Only programmes that pay fiat.
- **Q132.** Does receiving and holding a grant in stablecoins or other tokens, in a wallet Charlie holds as treasury (Money 5 A), bring Bark or Charlie under any registration, licensing or AML duty (for example under MiCA or the AMLR, Part 3)?
- **Q133.** Which records must Bark keep of grant receipts in that wallet, for accounting, tax or AML purposes, and for how long?

### 7A.5 Virtuals: reading unverified bytecode, and showing what it found (Q134–Q137)

- **Rests on:**
  - Part 5.14 (Q68–Q72) as written: no licence file in `Virtual-Protocol/protocol-contracts`, SPDX MIT lines in the verified sources, the unreachable "Pump.fun-Smart-Contract" upstream, and 10 Dec Money 4 A (read-only coverage with a labelled single-key venue disclosure and no trading route).
  - The live FFactoryV3 implementation `0xc818…1b6a` and the BondingV5 implementation `0xcceb…3fab` on Base have **no published source**: Sourcify returned HTTP 404 and Basescan showed them as not verified, both on 2026-12-12 (**R**, `res-virtuals-factory-impl-bytecode.md`, §1, "Verification status").
  - That report read both from public bytecode and labels every conclusion "bytecode reading, not source verification": function names are 4-byte selector matches against the reference ABI, positions are program-counter offsets, revert strings were read from the code, and the trade and launch selectors were compared by opcode diff (**R**, same report, header and "What differs"). It also reproduced the metadata hash of the embedded FPairV2 contract from the verified reference sources (**R**, Summary 3).
  - From that reading the report proposes disclosure text that one Virtuals key "can change taxes at any time, up to 99% of a trade, silently". It marks the wording as a proposal only, and `eth_call` confirmed each bound (**R**, Summary 1 and 4, finding VB-01).
  - The report works to the rule that "no Virtuals bytecode or decompiled logic goes into Bark" and cites P7 for it (**R**, "Binding decisions used"). P7 as recorded names only the GPL venues PancakeSwap v2 periphery and Infinity (**L**, `docs/bark/context/DECISIONS.md`, P7). So for Virtuals this is the research's working rule, not a recorded owner decision.
  - **U:** Virtuals' own terms of use were not read, so whether they say anything about reading or decompiling its contracts is unknown. For OpenFour an explicit "do not decompile" rule was found (Part 7.1, Q116–Q117); for Virtuals none was looked for.
- **Why Bark needs it:** Bark's Virtuals disclosure (Money 4 A) rests partly on reading contracts that publish no source. Before that disclosure reaches users (8 Dec evening B9), Bark needs to know whether the method is allowed and whether facts found this way may be shown.
- **Gates:** A venue: Virtuals on Base, read-only display (Money 4 A). Showing the disclosure to users, private alpha onward (B9). Any later bytecode reading of unverified venue contracts.
- **Options:** (a) Keep bytecode reading for internal research only, and show users only facts from verified source and `eth_call` results. (b) Show the disclosure with the label "bytecode reading, not source verification" once legal confirms. (c) Ask Virtuals for the source or for written permission. (d) Stop bytecode reading of unverified contracts.
- **Q134.** May Bark read the runtime bytecode of Virtuals contracts that publish no source (matching function selectors, reading revert strings, and comparing the code with verified reference source), given that the repository has no licence file?
- **Q135.** Does any copyright rule on decompiling software apply to that kind of reading, and if it does, which exception, if any, covers it?
- **Q136.** May Bark show users a venue disclosure whose facts come partly from that reading, labelled "bytecode reading, not source verification"?
- **Q137.** Do Virtuals' own terms of use, which were not read here, bind Bark when it only reads Virtuals contracts on chain?

## Part 7B. Record note (added 15 Dec 2026)

A record for the legal team. It adds no question number and changes no existing question.

- **Note (14 Dec 2026, T3 t329), Orca Whirlpool quote (BLOOM #195, `venue-orca-whirlpool-quote`):** while writing this item, the implementer fetched and read about nine `orca-so/whirlpools` source files at the repository HEAD, which is under the non-commercial "Orca License" (from 28 Feb 2025). It then deleted those files and rebuilt the module from Orca's commit `e528dd23` (26 Feb 2025, Apache-2.0). T3 accepted the module as an independent implementation of the Apache-2.0 `e528dd23` maths, with no code change, following the reviewer's recommendation. Legal is asked whether anything more is needed before anything goes public.
  - Source of the note: **L**, live `DECISIONS.md`, entry t329 (14 Dec 2026). The module is `packages/venues/src/whirlpool-quote.ts` on `main`; its header (lines 7–8) names `e528dd23` and gives the licence change as "From 27 Feb 2025". The day of the change (27 or 28 Feb 2025) was not re-checked here (**U**).

## Part 7C. EVM venue artefacts and data terms (added 17 Dec 2026)

Added by `legal-02d-evm-licence-questions` from the report `res-evm-licence-questions` (15 Dec 2026, findings F1–F8, sections 2–4; **R**, `/home/bark/code/bark-queue/reports/2026-12-15/res-evm-licence-questions.md`). Q1–Q137 keep their numbers and wording. In this Part, **V** means fetched with `curl -sL` on **2026-12-17**, about 15:50–16:10 UTC, with no keys; **R** and **L** mean read on 2026-12-17. HTTP 200 unless another code is stated. Where the report's E-question asked two things, this Part splits it so that each number asks one; each number names its E-item.

Nothing in this Part has been sent. Charlie sends the pack (8 Dec evening B9). No fee code is touched; Bark's fee stays 0 bps (7 Dec 17:22; 8 Dec F-all).

Not added, as the report proposes: Etherscan, Sourcify, DEX Screener, GoPlus, GeckoTerminal, CoinGecko, the Clanker API and the free RPCs (already Q75–Q107); viem (MIT, no question); paid EVM data providers (report F9, held until P9 brings a priced plan to Charlie); openchain selector labels and the `@flaunch/sdk` copyright line (report F10 and F11, file-only).

### 7C.1 E1: decided. Runtime-bytecode copies in the repository are kept (no number)

A record for the legal team. It adds no question number.

- **Decision (Charlie, 17 Dec 2026, 01:07 CET, t266u, point 4):** "EVM bytecode copies (source: Charlie t266u): KEEP them. Charlie's legal team reviewed this, says there is no problem, and has contacted the HyperEVM team to confirm." The same entry says the later combined-tree licence gate "must allow the seven observed-runtime/*.hex files (T-37) rather than require their removal" (**L**, live `/home/bark/bark-context/DECISIONS.md`, section "17 Dec 2026 - owner t266u"; the repository copy of `docs/bark/context/DECISIONS.md` does not have this entry yet).
- **What it covers:** the seven runtime-bytecode files under `docs/product-decisions/2026-10-21/launchpad-technical-feasibility-2026-10-23/observed-runtime/`: two HyperSwap v2 files, two Uniswap v4 PoolManager and two PositionManager files (HyperEVM and Robinhood), and one Robinhood router (**L**, directory listing). Their sha256 values are pinned in `docs/DOCUMENTATION_SYNC_MANIFEST_2026-10-23.sha256` lines 143–149 (**L**). The report found the same bytes in two archived zips in the repository (**R**, report F1).
- **Effect on this pack:** the report's draft questions E1a–E1c (keeping the copies, a BUSL notice on each copy, removal before a public step) are **not asked**. The EVM licence-gate spec's earlier recommendation to remove the files (**L**, `docs/runbooks/licence-gate-evm.md`, "Needs Charlie's decision") is superseded by this decision. If the HyperEVM team's reply changes anything, Charlie records it as a new dated decision.

### 7C.2 Four.meme classic: analysing closed bytecode (E2) (Q138–Q139)

- **Rests on:**
  - The current Four.meme classic implementations (TokenManager2, TokenManager and Helper3 on BNB Chain) have no published source: Sourcify returned HTTP 404 for all three on 2026-12-09 (**R**, `res-fourmeme-impl-bytecode.md`, the contract table).
  - That report's method: "runtime bytes were disassembled and walked **offline** with a small, self-written abstract interpreter". It labels every conclusion "bytecode reading, not source verification", and says "No Four.meme bytecode or decompiled logic is copied into Bark" (**R**, same report, header).
  - Its findings feed the Four.meme watch list of Bark's authority-watch spec (**L**, `docs/venues/evm-authority-watch.md` §8.1, which names "the bytecode reading's section 4"). The report says they also support the pinned Four.meme disclosure that 10 Dec Money 3 A set, quoted in Part 7.1 (**R**, report F3).
  - The Four.meme docs repository has no `AGENTS.md`. Its root holds only `LICENSE`, `README.md`, `abi`, `assets`, `contracts` and `docs` (**V**, `https://api.github.com/repos/four-meme-community/fourmeme-docs/contents`). OpenFour's docs repository has a "do not decompile" rule (Part 7.1); none was found for Four.meme classic.
  - No Four.meme terms page was found: the paths `/terms` and `/terms-of-service` on the four.meme site, and `/en/terms` on its www host, returned **HTTP 404** (**V**). Missing terms are missing evidence, not permission.
  - Q134–Q137 (Part 7A.5) ask the same kind of question for Virtuals. Q116–Q118 (Part 7.1) ask it for OpenFour. Nothing in the pack asks it for Four.meme classic.
- **Why Bark needs it:** The Four.meme authority watch and the pinned disclosure rest partly on this reading. Before the disclosure reaches users (8 Dec evening B9), Bark needs to know whether the method is allowed and whether its facts may be shown.
- **Gates:** A venue: Four.meme classic on BNB Chain, read-only now (9 Dec morning C1; 9 Dec night P8). Showing the disclosure to users, private alpha onward (B9). Any later bytecode reading of closed venue contracts.
- **Options:** (a) Keep bytecode reading for internal research; show users only facts from `eth_call` results and verified source. (b) Show the disclosure with the label "bytecode reading, not source verification" once legal confirms. (c) Ask Four.meme for the source or for written permission. (d) Stop bytecode reading of closed contracts.
- **Q138.** (E2a) May Bark disassemble and analyse, without copying, the public runtime bytecode of deployed contracts that publish no source and for which no licence or terms were found, such as the Four.meme classic TokenManager2, TokenManager and Helper3 implementations, for its internal research?
- **Q139.** (E2b) May Bark show users facts derived partly from that analysis in a pinned venue disclosure (for example who can upgrade the contract, withdraw funds or stop trading)?

### 7C.3 ABIs as factual reference (E3) (Q140–Q141)

- **Rests on:**
  - The EVM licence-gate spec lists two ABI choices under "Needs Charlie's decision" (**L**, `docs/runbooks/licence-gate-evm.md`, that section). For a BUSL-1.1 target such as the Uniswap v4 PoolManager its default is "allow, with a row that lists L1 and L2". For a target with no licence line, such as PancakeSwap v2, its default is "block", using human-readable signatures until legal answers L4. No owner pick on either was found in the live `DECISIONS.md` (**L**, text search for ABI rows).
  - The BNB register lists only the MIT Uniswap v4 periphery files and the MIT v4-sdk as Uniswap references (**L**, `docs/bark/knowledge/licences/bnb-venues.md` §0, the Uniswap v4 row). The read-adapter spec says "ABIs only, no code copied" for PancakeSwap v2 (**L**, `docs/venues/evm-read-adapters.md` §6.5).
  - The Uniswap v4-core BUSL-1.1 grants "the right to copy, modify, create derivative works, redistribute, and make non-production use of the Licensed Work" (**V**, `https://raw.githubusercontent.com/Uniswap/v4-core/main/licenses/BUSL_LICENSE`, line 27).
  - The deployed PancakeSwap v2 core has no licence line, and its core repositories return 404 (**R**, Part 5.5). Q49–Q50 ask only about the licence and about invoking the contracts.
- **Why Bark needs it:** Bark's EVM read adapters need function and event signatures for every venue they read. An ABI file is the plainest way to pin them. The licence gate can only settle the two defaults above once legal and Charlie have answered.
- **Gates:** A venue: Uniswap v4 and PancakeSwap v2 reads on Base and BNB Chain. The EVM licence-gate PR's ABI rows.
- **Options:** (a) Keep ABI files for both kinds, as factual interface data, each with a register row. (b) ABI files for BUSL-1.1 targets only; human-readable signatures written by Bark for targets with no licence line. (c) Human-readable signatures written by Bark for both, with no copied ABI file.
- **Q140.** (E3a) May Bark keep in its repository, and use in its product, an ABI (function and event signatures only, with no comments and no bytecode) taken from verified source whose contract file is BUSL-1.1, such as the Uniswap v4 PoolManager, before the BUSL change date?
- **Q141.** (E3b) May Bark do the same for contracts whose verified source has no licence line at all, such as the PancakeSwap v2 factory, router and pair?

### 7C.4 Birdeye: terms that bar automated capture and sharing (E4) (Q142–Q144)

- **Rests on:**
  - Birdeye's Terms of Service, "(Last updated: 11-April-2025)", from Wings Lab Pte. Ltd., describe themselves as "The terms that govern your use of Birdeye Data services and APIs." (**V**, `https://data.birdeye.so/docs/resources/terms.md`, lines 15, 19 and 21).
  - Clause 2, point 8: "You will only use the Services for your personal own use and will not resell it to a third party" (**V**, same file, line 188).
  - Clause 10.2, point 1: no "copy, scrape, extract, download, store, reproduce, replicate, record, or otherwise capture any data [...] in any form or by any means, whether manual or automated. This prohibition includes, without limitation, the use of bots, crawlers, scripts, APIs, or any other tools or methods to access, collect, or aggregate data from the Services" (**V**, same file, line 249).
  - Clause 10.2, point 3: no "resell, sublicense, lease, rent, distribute, transfer, share, or otherwise provide access to the Services, or any data, content, or information obtained therefrom, to any third party, whether for commercial or non-commercial purposes, without the prior written consent of Wings Lab" (**V**, same file, line 251).
  - Two pages that might hold separate API terms, `/docs/terms-of-service` and `/docs/data-api-terms-of-service` on the Birdeye docs host, returned **HTTP 404** (**V**). Whether paid API plans carry other terms is **U**.
  - Bark already has a key-gated Solana Birdeye adapter (**L**, `packages/venues/src/birdeye.ts`, `BirdeyeVenue`, line 25 sets its base URL; `docs/env.md` line 132). The report found it is not wired into the server, API or CLI (**R**, report F2). The EVM read-adapter spec plans to make the Birdeye adapter chain-aware (**L**, `docs/venues/evm-read-adapters.md`, line 90).
  - Q93 names Birdeye only for reselling derived data. No question in the pack asks about reading and showing Birdeye data.
- **Why Bark needs it:** An adapter exists, and an EVM version is planned. If the terms bar API capture and any sharing with Bark's users, no product path can depend on Birdeye.
- **Gates:** A data source: any product dependency on Birdeye, on Solana or EVM, private alpha onward (8 Dec evening B9).
- **Options:** (a) No product path depends on Birdeye until legal answers. (b) Ask Wings Lab for written consent or written API terms. (c) Drop Birdeye and use other sources.
- **Q142.** (E4a) Do clause 10.2, points 1 and 3, of Birdeye's Terms of Service forbid Bark from reading Birdeye data through its API and showing that data to Bark's users?
- **Q143.** (E4b, first part) Do separate terms for Birdeye's paid API plans, if any exist, replace those clauses for API customers?
- **Q144.** (E4b, second part) If they do, which plan or written consent allows display of Birdeye data in a product that a business runs?

### 7C.5 Clanker v5: calling the deployed contracts (E5) (Q145)

- **Rests on:**
  - Every Clanker v5 bundle is SPDX MIT except vendored Uniswap files. The Factory, Hook, Dividend Deployer, Dividend Implementation, Launch Validation and Launch Operations bundles carry three BUSL-1.1 v4-core libraries, and the Launch Buy Adapter carries one. The UNLICENSED Uniswap test file `LiquidityAmounts.sol` sits in the Factory, Launch Validation and Launch Operations bundles. The split is the same on Base and BNB Chain (**L**, `docs/bark/knowledge/licences/base-venues.md` §2).
  - The BNB register rates Clanker v5 "clear to invoke\*", where the star means legal still confirms invocation before trading or any public use (**L**, `bnb-venues.md`, "Status key" and §6, the Clanker v5 invoke row). Its question L1 and the Base question BL2 ask this only together with Uniswap v4 (**L**).
  - The BUSL-1.1 grant covers "non-production use"; production use needs the Additional Use Grant (**V**, Uniswap BUSL file above, line 27). Q44 asks this for Uniswap's own PoolManager only. Q55 asks whether invocation is "the only route", which assumes invocation is allowed.
- **Why Bark needs it:** Clanker is a primary launch venue on Base and BNB Chain (8 Dec evening B6). Bark reads it now and may trade through it later.
- **Gates:** A venue: Clanker v5 on Base and BNB Chain, read-only now (M8), trading later.
- **Options:** (a) Read-only calls now; trades only after legal answers. (b) Read-only calls only. (c) No Clanker integration until legal answers.
- **Q145.** (E5) May Bark call the deployed Clanker v5 contracts on Base and BNB Chain, read-only now and for trades later, given that seven of their verified source bundles embed BUSL-1.1 Uniswap v4-core library files and three embed one UNLICENSED Uniswap test file?

### 7C.6 Base and BNB register questions not yet in the pack (E6) (Q146–Q156)

- **Rests on (shared):** The Base licence register lists BL1–BL6 (**L**, `base-venues.md` §12) and the BNB register lists L1–L9 (**L**, `bnb-venues.md` §10). Part 8 left BL1–BL6 unmerged. This group asks the parts that no earlier number asks: BL1, the velodrome ENS records of BL2, BL3's "Competitive Product" and Open Date, BL4, BL6 and the per-version date of BNB L2. Reading the ENS records needs Charlie's go-ahead for a mainnet read (**L**, `base-venues.md` §12, BL2).
- **Gates:** A venue: Clanker, Aerodrome, Uniswap v4, Zora and Virtuals on Base and BNB Chain, as named in each question.

**Bark-deployed Clanker v5 copy (BL1) (Q146–Q147).** Rests on: Clanker's `src/tax/TaxLaunchValidation.sol` imports the UNLICENSED `LiquidityAmounts.sol`, so a copy cannot drop that file without a code change (**L**, `base-venues.md` §1 and §2). 9 Dec night M8 rules out Bark-deployed venue copies, so these two are for the record only, at the lowest priority. Options: (a) Answer for the record; no copy is planned. (b) Defer until a copy is ever proposed.

- **Q146.** (E6a, first part) Would a Bark-deployed copy of Clanker v5 on a testnet or a local fork, used only for rehearsal, be "non-production use" under BUSL-1.1?
- **Q147.** (E6a, second part) May the UNLICENSED Uniswap test file `LiquidityAmounts.sol`, which Clanker's code imports, be compiled into such a copy?

**Aerodrome and Slipstream ENS records (BL2, second half) (Q148–Q150).** Rests on: the Aerodrome contracts licence names its Additional Use Grant at `v2-license-grants.velodrome.eth` and its Change Date at `v2-license-date.velodrome.eth` (**V**, `https://raw.githubusercontent.com/aerodrome-finance/contracts/main/LICENSE`, lines 15–19). The Slipstream licence names its Change Date at `slipstream-license-date.velodrome.eth` (**L**, `base-venues.md` §5). The records were not read (**U**). Q64–Q65 ask what Bark may do before the grant text is read; they do not ask what the records say. Options: legal reads the ENS records directly and states the text in writing, as for Q46–Q47.

- **Q148.** What does the ENS record `v2-license-grants.velodrome.eth` say? (E6b)
- **Q149.** What change date does the ENS record `v2-license-date.velodrome.eth` give? (E6b)
- **Q150.** What change date does the ENS record `slipstream-license-date.velodrome.eth` give? (E6b)

**Aerodrome v2 Router (BL4) (Q151).** Rests on: the deployed Router's verified source has one BUSL-1.1 header, while the repository's `contracts/Router.sol` starts with `SPDX-License-Identifier: GPL-3.0-or-later` and the repository NOTICE lists it under GPL-3.0. The register treats it as BUSL-1.1 until legal answers (**L**, `base-venues.md` §1 and §5, "Conflict (BL4)"). Options: (a) Treat the Router as BUSL-1.1 (the register's default). (b) Follow the repository's GPL line if legal says it governs.

- **Q151.** (E6c) For the Aerodrome v2 Router, where the deployed verified source says BUSL-1.1 and the repository file says GPL-3.0-or-later, which licence governs reference to or copying of that code?

**Uniswap v4-core per-version date (BNB L2, second half) (Q152–Q153).** Rests on: "Effective on the Change Date, or the fourth anniversary of the first publicly available distribution of a specific version of the Licensed Work under this License, whichever comes first, the Licensor hereby grants you rights under the terms of the Change License", and "This License applies separately for each version of the Licensed Work and the Change Date may vary for each version" (**V**, Uniswap BUSL file above, lines 29 and 33). The Aerodrome licence has the same clause (**V**, lines 32–36). Q47 asks only for the date the ENS record gives. Options: legal states the date per deployed version in writing.

- **Q152.** (E6d) For each Uniswap v4-core version deployed on Base and BNB Chain, which date counts as "the first publicly available distribution" of that version under the clause?
- **Q153.** (E6d) Does that clause move any deployed version's change to MIT earlier than 2027-06-15?

**Zora coins (BL3, second and third parts) (Q154–Q155).** Rests on: "'Competitive Product' means a Product provided for Commercial Purposes, and provides functionality substantially similar to or substitutable for, in whole or in part, the Licensed Work, and that is made available to third parties directly or indirectly". "'Open Date' means the earlier of: (i) the third anniversary of the first public distribution of the Licensed Work, and (ii) the date specified by the Licensor as the official date the Licensed Work shall become available under the MIT License." (**V**, `https://docs.zora.co/coins/license`). `@zoralabs/coins` was first published on npm on 2025-01-27; whether that is the "first public distribution" is open (**L**, `base-venues.md` §6). Q63 asks only about commercial use through the SDK. Zora is watchlist and read only (8 Dec evening B6). Options: (a) Watchlist only until legal answers. (b) No Zora integration in v1.

- **Q154.** (E6e) Could Bark's product be a "Competitive Product" under the ZORA-DELAYED-OSL-v1 licence?
- **Q155.** (E6e) What is the Open Date for the deployed Zora coins version?

**VIRTUAL token (BL6) (Q156).** Rests on: the VIRTUAL token on Base embeds two LZBL-1.2 files (`AddressCast.sol` and `PacketV1Codec.sol` from LayerZero). That licence allows non-production use and says "Permissioned Applications shall not have a Change Date and may not use the Licensed Work" (**L**, `base-venues.md` §8, quoting the LayerZero licence at `9c741e7f`). The licence text was not re-fetched here (**R** through the register). Bark shows VIRTUAL with Virtuals tokens, read only, with no trading route (10 Dec Money 4 A, Part 5.14). Options: (a) Read and show only, as Money 4 A sets. (b) Ask LayerZero how "Permissioned Applications" applies to a token.

- **Q156.** (E6f) Does reading, showing or routing the VIRTUAL token put any duty on Bark under the LZBL-1.2 licence of the two files it embeds?

### 7C.7 Safe Transaction Service API (E7) (Q157)

- **Rests on:**
  - Bark's authority-watch spec names the Safe Transaction Service as a possible supplement for decoding Safe multisig steps: "The Safe Transaction Service can never decode a step on its own: at most it supplements the logs". It is "Pending qualification", and a log host also needs "a terms record" (**L**, `docs/venues/evm-authority-watch.md` §4.6 and line 4030).
  - Safe's API page lists three plans: Builder (free), Growth (€199 a month) and Scale (from €499 a month), each with "Authentication Required". It says: "You can start Unauthenticated but for anything continuous, move to Builder, upgrade to Growth for production" (**V**, `https://safe.global/api`).
  - Safe's Terms and Conditions ("Version 1.0, effective October 2025") are with Safe Labs GmbH, Berlin. For consumers they grant "a simple, limited license [...] solely for your own personal, non-commercial use"; their body speaks of the Safe{Wallet} App (**V**, `https://safe.global/terms`). Whether they, or separate API terms, govern the Transaction Service API is **U**.
  - An API key needs a sign-up. 9 Dec afternoon K8 holds sign-ups, so Charlie decides on a key before any use; the prices above are facts, not a spend request.
- **Why Bark needs it:** Safe multisigs hold the admin keys of several EVM venues that Bark watches (Part 7.1). Decoding a pending Safe step early helps the authority watch.
- **Gates:** A data source: any use of the Safe Transaction Service, internal or in the product. A sign-up first needs Charlie's go-ahead (K8).
- **Options:** (a) Decode from on-chain Safe logs only, with no Safe API. (b) Use the API as a supplement after legal answers and Charlie approves a key. (c) Ask Safe for written API terms.
- **Q157.** (E7) Under which terms may Bark use the Safe Transaction Service API to help decode Safe multisig transactions for its authority watch, first internally and later in the product?

### 7C.8 Blockscout keyless API (E8) (Q158)

- **Rests on:**
  - Blockscout's site links to its Terms & Conditions, "Last Updated: December 6, 2024", "Version: 1.1" (**V**, `https://eaas.blockscout.com/terms-and-conditions`, linked from `https://www.blockscout.com/`). They define "Products" as "Website, Explorer, DAppscout Apps Marketplace, Token Approval Tracker, the Underlying Infrastructure and other products", and "Underlying Infrastructure" includes the "Application Programming Interface (API)". They say: "Provision of the Services shall require a separate agreement between you and us" (**V**, same page).
  - The two terms paths the report tried, `/about/terms-of-service` on the Blockscout docs host and `/terms` on its www host, returned **HTTP 404** (**V**).
  - Bark's Virtuals research used keyless Blockscout for Base logs. A later review found it behind a Cloudflare challenge (HTTP 403, 2026-12-09) (**L**, `docs/venues/evm-authority-watch.md` §8.4). On 2026-12-17 the keyless Base stats endpoint `https://base.blockscout.com/api/v2/stats` still returned **HTTP 403** with a Cloudflare challenge page (**V**).
  - Whether these Terms & Conditions govern keyless API use on the Base explorer is **U**.
- **Why Bark needs it:** Bark has no qualified Base log source for the Virtuals role sets (**L**, `evm-authority-watch.md` §10, the open Virtuals log-source row). Blockscout is one candidate.
- **Gates:** A data source: Blockscout, for research now and for any product use later. Low priority.
- **Options:** (a) Research use only until legal answers. (b) Ask Blockscout for written API terms. (c) Use another log source.
- **Q158.** (E8) Which terms govern Bark's keyless use of Blockscout's API for Base event logs, for research now and in a product later?

---

## Part 8. Not in this pack

- **LEGAL-BRIEF Q1–Q12** (the root licence, rewritten on 10 Dec for the all-rights-reserved root and `UNLICENSED` private manifests, which Q123 points to; Meteora DBC and DAMM v2, Squads, Raydium SDK and cp-swap, pump.fun program code reconstruction, retained docs and files, Chart and SDK notices, Python dependencies, sign-off). See [LEGAL-BRIEF.md](../recon-import/LEGAL-BRIEF.md).
- **Base licence register BL1–BL6** (`docs/bark/knowledge/licences/base-venues.md` §12, merged to `main` on 9 Dec, after this pack was first drafted). The register asks that they be merged with the BNB L1–L9 questions. This round does not merge them. Overlaps: BL2 with Q44–Q47 and Q67; BL3 with Q63; BL5 with Q52, Q54 and Q70. Charlie may send them together with this pack.
- **Now asked in Part 7C (17 Dec 2026):** BL1 (Q146–Q147), BL3's "Competitive Product" and Open Date (Q154–Q155), BL4 (Q151), BL6 (Q156), the part of BL2 on the three velodrome ENS records (Q148–Q150) and the per-version date of BNB L2 (Q152–Q153). BL2's Clanker clause is Q145.
- **Business decisions, not legal questions:** the payment rail (revenue report Q5, decided at the public-launch gate), alpha pricing (revenue report Q6; the alpha is free, 9 Dec morning C2), and the choice between premium tiers and creator add-ons (revenue report §5). Charlie decides these from the revenue report (9 Dec night P10).
- **Fee code:** none. No item here changes a fee amount, rate or split (7 Dec 17:22; 8 Dec F-all).

## Part 9. What stays unverified

| Item | Status |
| --- | --- |
| EU consumer, withdrawal and auto-renewal rules (Q1–Q5) | **U**: not read. |
| Seller entity (Q6–Q7) | No entity named in the context files (**L** search); only Charlie can supply it. |
| VAT and one-stop-shop rules (Q8–Q10) | **U**: not read. |
| Refund rules for creator add-ons (Q11–Q12) | **U**: no refund rule checked. |
| Swedish investment-advice and financial-marketing rules (Q13–Q17) | **U**: not read. The MiCA advice definition is **V**. |
| Provider terms for AI output (Q18–Q19) | **U**: no provider chosen and no terms read. |
| GDPR and Swedish data-protection rules (Q20–Q27) | **U**: not read. |
| MiCA: Swedish national rules, competent-authority guidance, the Article 2 scope exclusions, and any amendments (Q28–Q30) | **U**: not read. The quoted MiCA articles are **V** (Official Journal text). |
| Swedish AML law before 10 July 2027 (Q32) | **U**: not read. |
| EU sanctions regimes other than Regulation 269/2014, their consolidated texts, how "funds or economic resources" apply to crypto-assets, and the EU consolidated sanctions list (Q34–Q36) | **U**: not read. Regulation 269/2014 Article 2(2) is **V** as first published. |
| Advertising and crypto-marketing rules (Q37–Q40) | **U**: not read. |
| Creator-paid promotion of the creator's own token (Q41–Q42) | **U**: no legal view requested before this pack. |
| ENS grant text and change date for Uniswap v4 (Q44–Q47) and Aerodrome (Q64–Q65) | **U**: ENS records not readable. |
| PancakeSwap v2 core licence (Q49–Q50) | **U**: no licence found for the deployed version. |
| Clanker SDK licence file (Q52–Q53) | **R** only: no LICENSE file in the tarball and the repository LICENSE returned 404 (BNB report D13). The npm field is **V**. |
| Clanker v5 source repository (Q54–Q55) | **U**: the v5 source repository is not linked in the docs; the checked repository is v4. |
| Four.meme's own terms (Q57–Q58) | **U**: not read. |
| Attribution strings (Q59–Q62) | Uniswap v4 SDK, Uniswap v4 periphery and Four.meme docs strings are **V**. The Clanker SDK has **no copyright line** in any file read (**U** what to attribute). |
| Zora SDK MIT licence (Q63) | **R** only (report E14). |
| Flaunch per-file licences under `lib/` beyond v4-core (Q66–Q67) | **U**: not read. The `src/` counts are **R**; the UNLICENSED line and the repository licence field are **V**. |
| Virtuals SPDX lines (Q70) | **Conflict:** W04 (**R**) says the repository files have no SPDX line; this pack's fetch (**V**) found `SPDX-License-Identifier: MIT` on line 1 of both. Unresolved. |
| Licence of the "Pump.fun-Smart-Contract" upstream named in `BondingV5.sol` (Q71) | **U**: repository returned 404. |
| bondv5-trader licence (Q72) | README says MIT (**V**); no licence file (**V**, 404); provenance "Adapted from a private fleet-based market maker" (**V**). Whether the README line is a valid grant is **U**. |
| Venue-fee wording for a 0% configuration (Q73–Q74) | **U**: no consumer-law or advertising source read. The venue fee facts are **R** (Base dossiers). |
| Etherscan Advanced price (Q76) | **R** only, not re-checked. |
| Etherscan research use under the free key (Q77) | **U**: the proviso may exclude use for a business; option (c) in 6.1 is not a safe path until answered. |
| Etherscan keyless MCP terms and product use (Q80–Q82) | **U**: the data report calls the Personal & Research terms "unverified but likely". M9 does not name the MCP server; this pack treats it under M9 (Part 6.3). |
| GeckoTerminal commercial use (Q83) | **R**: "No explicit grant was found". Research and qualification only until legal confirms (M9). |
| CoinGecko plan scope and terms text (Q84–Q87) | **R** from the data report; the Demo plan's commercial scope is **U**, and a plain fetch of the terms page gave no text (**R**). |
| DEX Screener terms (Q88–Q89) | **R** only; the paid tier price is **U**. |
| GoPlus terms, rate limits and pricing (Q90) | **U**. Research and qualification only until legal confirms (M9). |
| Clanker API terms (Q91) | **U**: none published, per the data report (**R**). Research and qualification only until legal confirms (M9). |
| Sourcify terms (Q92) | **U**: not read. |
| Redistribution of derived market data (Q93–Q94) | **U**: the revenue report says the redistribution terms are "unknown". |
| Helius and QuickNode terms and prices (Q95–Q97) | **U**: not read. |
| TradingView service terms (Q98–Q99) | **U**: not read. |
| PublicNode archive tier (Q100–Q101) | Needs an API key, which needs a sign-up; not used (K8). |
| NodeFlare keyless quota (Q102) | Observed from an error message (**R**); not documented on the pages read. |
| Pocket RPC-specific terms (Q103–Q104) | **U**: the `/terms` page returned 404; the foundation terms do not mention RPC data. |
| Sentio, Tenderly and dRPC RPC terms (Q105–Q107) | **U**: Sentio's page is a privacy notice; Tenderly returned 429; dRPC returned 404. Pocket and Sentio are research and qualification only until legal confirms (M9). |
| RugCheck terms (Q108–Q115) | **U**: no terms text found by `curl -sL` on six rugcheck.xyz paths (one JavaScript shell for all) or in the API description (**V**). A `termsAccepted` field suggests terms exist (**V**); their text is **U**. The rate-limit window is **U** (**R**, L11). Nothing user-facing before legal answers (M4). |
| OpenFour terms (Q116–Q118) | Line 31 of `AGENTS.md`, the repository's missing licence, the SPDX lines of the 32 interface files and the openfour.dev 404s are **V** (2026-12-10). Whether `AGENTS.md` binds a reader that does not use the toolkit is **U** (finding M3: "That is for legal"). Whether an SPDX line without a licence file is a grant is **U**. Four.meme's own terms are **U** (Q57–Q58). |
| Alpha eligibility (Q119–Q122) | **U**: no rule on age limits, regional restrictions or data protection read. Q18 A is **L** (live `DECISIONS.md`). The draft's rules are **L**. Charlie approved the draft with his answers on 10 Dec 2026 (Money 13 and Q14–Q20; Q20 A, **L**, live `DECISIONS.md`). The repository copy keeps its "DRAFT" heading until `docs-alpha-owner-answers` lands. |
| Root licence (Q123) | See LEGAL-BRIEF Part B, B3: `lic-01` (pull request #78) and `lic-02` had not merged at bark-recon trunk `ad70f52e` (10 Dec 2026, 13:32). |
| Grant agreements (Q124–Q126) | **U**: no grant agreement read. The Solana Foundation form was unreadable (HTTP 403 on 9 Dec; client-rendered on 15 Dec) (**R**). BNB terms stay unverified until BNB code starts (Q24 A, **L** live). The page quotes are **R** from `res-grants-verify`. |
| Swedish tax and VAT on token-paid grants (Q127–Q129) | **U**: not read. Payout assets are **R**; the Solana Foundation payout chain and asset are **U**. |
| Grant identity checks (Q130–Q131) | Superteam's Sumsub fields are **R** (from its source code). Solana Foundation and BNB checks are **U**. No data-protection rule read (**U**). |
| Treasury receipt of grant tokens (Q132–Q133) | **U**: no MiCA, AMLR or accounting rule read for treasury receipts. Money 5 A is **L** (live). |
| Virtuals bytecode reading (Q134–Q137) | The bytecode findings are **R** (`res-virtuals-factory-impl-bytecode`, 12 Dec), labelled there "bytecode reading, not source verification". Virtuals' terms of use and any decompilation rule are **U**. |
| Orca Licence date (Part 7B note) | **U**: the note says 28 Feb 2025; the module header says 27 Feb 2025. Not re-checked. |
| Four.meme classic bytecode reading (Q138–Q139) | The bytecode findings are **R** (`res-fourmeme-impl-bytecode`, 9 Dec), labelled there "bytecode reading, not source verification". No Four.meme terms page found (three paths, HTTP 404, **V** 2026-12-17); the docs repository has no `AGENTS.md` (**V**). Four.meme's terms, if any, are **U**. |
| ABI reference for BUSL-1.1 and no-licence targets (Q140–Q141) | The BUSL grant line is **V** (2026-12-17). The gate-spec defaults and the open owner pick are **L**. The legal status of an ABI copy is **U**. |
| Birdeye terms (Q142–Q144) | Clause 2 point 8 and clause 10.2 points 1 and 3 are **V** (2026-12-17). Separate API or paid-plan terms: two candidate pages returned HTTP 404 (**V**); whether such terms exist is **U**. |
| Clanker v5 invocation (Q145) | Bundle file licences are **L** (`base-venues.md` §2, read from Sourcify on 9 Dec). The BUSL grant line is **V**. The Additional Use Grant text is **U** (as Q46). |
| Velodrome ENS records (Q148–Q150) | **U**: not read; a mainnet read needs Charlie's go-ahead. The record names for Aerodrome v2 are **V** (licence file); the Slipstream record name is **L** (register). |
| Uniswap v4-core per-version dates (Q152–Q153) | The clause is **V**. The first public distribution date of each deployed version is **U**. |
| Zora "Competitive Product" and Open Date (Q154–Q155) | Definitions are **V** (2026-12-17). The npm first-publish date is **L** (register); whether it is the first public distribution is **U**. |
| LZBL-1.2 in the VIRTUAL token (Q156) | **R** through the register (`base-venues.md` §8); the LayerZero licence text was not re-fetched. |
| Safe Transaction Service terms (Q157) | Plans, prices and the consumer licence line are **V** (2026-12-17). API-specific terms are **U**. No key and no sign-up (K8). |
| Blockscout API terms (Q158) | The Terms & Conditions page (Version 1.1) and the Base endpoint's HTTP 403 are **V** (2026-12-17). Whether those terms cover keyless API use is **U**. |
| Bytecode copies (Part 7C.1, no number) | Decided: kept (Charlie, t266u, 17 Dec 2026; **L**, live `DECISIONS.md`). The HyperEVM team's reply is **U** (not yet recorded). |

## Part 10. Sources

Fetched with `curl -sL` on 2026-12-09 for this pack (**V**). HTTP 200 unless stated:

- https://etherscan.io/apiterms (Q75–Q79)
- https://raw.githubusercontent.com/Uniswap/v4-core/main/licenses/BUSL_LICENSE (Q43–Q47)
- https://raw.githubusercontent.com/Uniswap/sdks/main/sdks/v4-sdk/LICENSE (Q60)
- https://raw.githubusercontent.com/Uniswap/v4-periphery/main/LICENSE (Q62)
- https://docs.zora.co/coins/license (Q63)
- https://raw.githubusercontent.com/ourzora/zora-protocol/main/LICENSE (Q63)
- https://registry.npmjs.org/clanker-sdk/latest (Q52–Q53, Q59)
- https://raw.githubusercontent.com/aerodrome-finance/contracts/main/LICENSE (Q64–Q65)
- https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/LICENSE (Q56, Q61)
- http://publications.europa.eu/resource/celex/32023R1114, MiCA (Q13, Q28–Q31, Q39–Q40), fetched with `Accept: application/xhtml+xml` and `Accept-Language: eng`
- http://publications.europa.eu/resource/celex/32024R1624, AMLR (Q31–Q32), same headers
- http://publications.europa.eu/resource/celex/32023R1113, TFR (Q33), same headers
- http://publications.europa.eu/resource/celex/32014R0269, Council Regulation (EU) No 269/2014 (Q34), same headers
- https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32023R1114: **HTTP 202, empty body** (why the Publications Office copy was used)
- https://github.com/flayerlabs/flaunch: **HTTP 404** (Q66)
- https://api.github.com/repos/flayerlabs/flaunchgg-contracts (Q66–Q67)
- https://raw.githubusercontent.com/flayerlabs/flaunchgg-contracts/main/src/interfaces/ISubscriber.sol (Q66)
- https://api.github.com/repos/Virtual-Protocol/protocol-contracts (Q68–Q70)
- https://raw.githubusercontent.com/Virtual-Protocol/protocol-contracts/main/LICENSE: **HTTP 404** (Q70)
- https://raw.githubusercontent.com/Virtual-Protocol/protocol-contracts/main/contracts/launchpadv2/BondingV5.sol (Q69–Q71)
- https://raw.githubusercontent.com/Virtual-Protocol/protocol-contracts/main/contracts/launchpadv2/BondingConfig.sol (Q70)
- https://api.github.com/repos/Virtual-Protocol/protocol-contracts/commits?path=contracts/launchpadv2/BondingV5.sol and `...?path=contracts/launchpadv2/BondingConfig.sol` (Q70)
- https://api.github.com/repos/sourlodine/Pump.fun-Smart-Contract: **HTTP 404** (Q71)
- https://api.github.com/repos/Virtual-Protocol/bondv5-trader (Q72)
- https://raw.githubusercontent.com/Virtual-Protocol/bondv5-trader/main/README.md (Q72)
- https://raw.githubusercontent.com/Virtual-Protocol/bondv5-trader/main/LICENSE: **HTTP 404** (Q72)
- https://www.publicnode.com/terms (Q100–Q101)
- https://nodeflare.app/terms (Q102)
- https://api.pocket.network (Q103)
- https://api.pocket.network/terms: **HTTP 404** (Q103)
- https://pocket.network/terms-of-use/ (Q103–Q104)
- https://www.sentio.xyz/terms (Q105)
- https://tenderly.co/terms-of-service: **HTTP 429** (Q106)
- https://drpc.org/terms-of-service: **HTTP 404** (Q107)
- https://rugcheck.xyz, https://rugcheck.xyz/terms, https://rugcheck.xyz/terms-of-service, https://rugcheck.xyz/tos, https://rugcheck.xyz/legal and https://rugcheck.xyz/privacy: HTTP 200, one identical 4,656-byte JavaScript shell, **no terms text** (Q108–Q115)
- https://api.rugcheck.xyz/swagger/doc.json (Q108–Q115)
- https://api.rugcheck.xyz: **HTTP 404** (Q108–Q115)

Quoted from the queue reports, read 2026-12-09 (**R**, not re-fetched unless listed above):

- `/home/bark/code/bark-queue/reports/2026-12-09/res-revenue-model-options.md` (Q1–Q5, Q8–Q27, Q37–Q40, Q93–Q94, Q98–Q99)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-bnb-licence-artefacts.md` (Q43–Q62; §1–§4, §7, §8)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-evm-free-data-qualification.md` (Q58, Q75–Q92; B2–B8, E1–E15)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-base-venue-dossiers.md` (Q44–Q45, Q54–Q55, Q63–Q74; DV-02, DV-04, E1–E17)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-base-watchlist-recheck.md` (Q66–Q72; W01, W03, W04, W11, W13)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-evm-free-log-sources.md` (Q84–Q89, Q100–Q107; §A1–§A3, L1, L3, L4, L6, Evidence index)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-safety-live-shape-verification.md` (Q108–Q115; "Sources read", the RugCheck shape section, L5, L7, L11, Q-C)

Read locally on 2026-12-09 (**L**):

- `docs/bark/context/DECISIONS.md` (owner decisions to 9 Dec night M1–M14, including 9 Dec evening D3, after the second merge of `origin/main` into this branch)
- `docs/bark/recon-import/NOTICE-DRAFT.md` ("Status"; Q59–Q62)
- `docs/bark/context/VISION.md` (Principles; modules A, D, J)
- `CLAUDE.md` ("Product honesty"; "Money, keys and networks")
- `docs/bark/recon-import/LEGAL-BRIEF.md` (A2, Q1, Q7, the Q8 title, Q10)
- `docs/bark/knowledge/licences/base-venues.md` ("Method", §7, §8, §12)

Fetched with `curl -sL` on 2026-12-10, 12:50–12:51 UTC, for Part 7 (**V**). HTTP 200 unless stated:

- https://raw.githubusercontent.com/four-meme-community/openfour-docs/main/AGENTS.md (Q116–Q117)
- https://api.github.com/repos/four-meme-community/openfour-docs (Q116–Q117)
- https://api.github.com/repos/four-meme-community/openfour-docs/commits/main and `.../commits?path=AGENTS.md` (Q116)
- https://api.github.com/repos/four-meme-community/openfour-docs/contents/contracts/interfaces, and the 32 files in it at `https://raw.githubusercontent.com/four-meme-community/openfour-docs/079a45e9c3358c9f357c84f336c7d915c9f0e9fc/contracts/interfaces/<file>` (Q117)
- https://openfour.dev (Q116–Q118)
- https://openfour.dev/terms, https://openfour.dev/terms-of-service, https://openfour.dev/tos and https://openfour.dev/legal: **HTTP 404** (Q116–Q118)

Quoted from the queue reports, read 2026-12-10 (**R**, not re-fetched unless listed above):

- `/home/bark/code/bark-queue/reports/2026-12-09/res-openfour-terms.md` (Q116–Q118; scope note, §2.1, §2.2, §6, §7 R-7)
- `/home/bark/code/bark-queue/reports/2026-12-10/rev-night-61-b1f526fc.md` (Q116–Q118; finding M3)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-virtuals-admin-map.md` (Part 5.14 note; Summary)

Read locally on 2026-12-10 (**L**):

- `/home/bark/bark-context/DECISIONS.md`, the live copy: row t189-6 in the "R12 (cont.)" table; the section "Owner decisions 10 Dec 2026 about 13:00-13:10" (Q18 A, Q20 A and the Q14 row's "Applied" note, Q25 B, Q26 A, Money 3 A, Money 4 A, Money 8 A); the 10 Dec 13:45 note, point 2 (the settled M3 item) (Part 5.14 and Part 7)
- `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` (the heading, A2, A4, A6, A8, A10–A12, A15, A20, G3, "Question 6") (Q119–Q122)
- `docs/bark/context/DECISIONS.md`, the repository copy (6 Dec #4) (Q119)
- `docs/bark/recon-import/LEGAL-BRIEF.md` (Q1 as rewritten on 10 Dec 2026) (Q123)
- `docs/bark/context/VISION.md` ("Principles") (Q116–Q118)

Quoted from the queue reports, read 2026-12-15 for Part 7A (**R**, not re-fetched; nothing was fetched from the web for Part 7A):

- `/home/bark/code/bark-queue/reports/2026-12-09/res-grants-verify.md` (Q124–Q133; programme rows A, B, D, F; GV2, GV4, GV7; S6, S8, S11; draft D)
- `/home/bark/code/bark-queue/reports/2026-12-15/res-grants-recheck.md` (Q124–Q126; verdict row 1; finding R3)
- `/home/bark/code/bark-queue/reports/2026-12-12/res-virtuals-factory-impl-bytecode.md` (Q134–Q137; header, Summary 1, 3 and 4, "Binding decisions used", §1, "What differs", VB-01)

Read locally on 2026-12-15 (**L**):

- `/home/bark/bark-context/DECISIONS.md`, the live copy: 10 Dec Money 4 A, Money 5 A, Money 10 A and Q24 A; entry t329 of 14 Dec 2026 (Part 7A and Part 7B)
- `docs/bark/context/DECISIONS.md`, the repository copy: K5, K6, 10 Dec Q3 A, P7 (Q124–Q126, Q134)
- `LICENSE` line 1 and `packages/solana/package.json` (Q124)
- `CLAUDE.md` ("Money, keys and networks") (Q132)
- `packages/venues/src/whirlpool-quote.ts`, lines 7–8 (Part 7B)

Fetched with `curl -sL` on 2026-12-17, about 15:50–16:10 UTC, for Part 7C (**V**). No keys. HTTP 200 unless stated:

- https://api.github.com/repos/four-meme-community/fourmeme-docs/contents (Q138)
- the four.meme site paths `/terms` and `/terms-of-service`, and `/en/terms` on its www host: **HTTP 404** (Q138–Q139)
- https://raw.githubusercontent.com/Uniswap/v4-core/main/licenses/BUSL_LICENSE, lines 27, 29 and 33 (Q140, Q145, Q152–Q153)
- https://data.birdeye.so/docs/resources/terms.md, lines 15, 19, 21, 188, 249 and 251 (Q142–Q144)
- the Birdeye docs host paths `/docs/terms-of-service` and `/docs/data-api-terms-of-service`: **HTTP 404** (Q143)
- https://raw.githubusercontent.com/aerodrome-finance/contracts/main/LICENSE, lines 15–19 and 32–36 (Q148–Q149, Q152)
- https://docs.zora.co/coins/license (Q154–Q155)
- https://safe.global/api (Q157)
- https://safe.global/terms (Q157)
- https://www.blockscout.com/ (the link to the terms) and https://eaas.blockscout.com/terms-and-conditions (Q158)
- the Blockscout docs host path `/about/terms-of-service` and `/terms` on its www host: **HTTP 404** (Q158)
- https://base.blockscout.com/api/v2/stats: **HTTP 403**, Cloudflare challenge page (Q158)

Quoted from the queue reports, read 2026-12-17 (**R**, not re-fetched unless listed above):

- `/home/bark/code/bark-queue/reports/2026-12-15/res-evm-licence-questions.md` (Part 7C; sections 2–4, findings F1–F11)
- `/home/bark/code/bark-queue/reports/2026-12-09/res-fourmeme-impl-bytecode.md` (Q138–Q139; header, contract table)

Read locally on 2026-12-17 (**L**):

- `/home/bark/bark-context/DECISIONS.md`, the live copy: "17 Dec 2026 - owner t266u", point 4 (Part 7C.1); a text search for ABI owner rows (Q140–Q141)
- `docs/product-decisions/2026-10-21/launchpad-technical-feasibility-2026-10-23/observed-runtime/` (listing) and `docs/DOCUMENTATION_SYNC_MANIFEST_2026-10-23.sha256`, lines 143–149 (Part 7C.1)
- `docs/runbooks/licence-gate-evm.md`, "Needs Charlie's decision" (Part 7C.1, Q140–Q141)
- `docs/bark/knowledge/licences/base-venues.md` §1, §2, §5, §6, §8 and §12 (Q145–Q156)
- `docs/bark/knowledge/licences/bnb-venues.md`, "Status key", §0, §6 and §10 (Q140, Q145, Q152–Q153)
- `docs/venues/evm-read-adapters.md` §6.5 and line 90 (Q141–Q144)
- `docs/venues/evm-authority-watch.md` §4.6, §8.1, §8.4 and §10 (Q138–Q139, Q157–Q158)
- `packages/venues/src/birdeye.ts`, line 25, and `docs/env.md`, line 132 (Q142–Q144)

Same-model review only. Not an audit, not legal advice. Nothing here is cleared for real funds.
