# Map: bark-recon owner questions to the 5–8 Dec 2026 owner answers

| | |
| --- | --- |
| Date | 8 Dec 2026 (Europe/Stockholm); Q11 and Q16 updated 10 Dec 2026 |
| Status | Register wording **approved** by Charlie, 8 Dec 2026 19:10 (D1–D5; `gates-01-decisions-register` applies it with D6–D8). Q11 and Q16 updated 10 Dec 2026 (see "Update 10 Dec 2026: Q11 and Q16"). Written as a proposal under owner decision 7 Dec 2026 23:15, queue-Q9 (a). |
| Queue item | `decisions-01-question-answer-map`; 10 Dec update: `docs-alpha-owner-answers` |
| BLOOM `main` read | `5a1b24be46d94b156a3eec8508884b128939d92b`; 10 Dec update: `cacf144db8b71f9cb571747230c5646e76f8843a` |
| bark-recon read | `526347a97407f8c1c51bb9831b557cbf6c10688c` (`origin/frontier/round3b-2026-12`). Every file listed under "Sources" has the same blob on `origin/review/claude-r3b-2026-12` (`ac91d411`). |
| Owner answers read | BLOOM `docs/bark/context/DECISIONS.md` at `5a1b24be`, and the live copy `/home/bark/bark-context/DECISIONS.md` (read 8 Dec 2026). The live copy adds four 8 Dec rows (00:13, 10:02, 10:30, 10:35). They are about workflow; only 10:30 touches a register question (N7). For the 10 Dec update: the live copy, read 10 Dec 2026, section "Owner decisions 10 Dec 2026 about 13:00-13:10 (batches 2-5, Money 3-13)". BLOOM's copy at `cacf144d` does not have that section yet. |
| Scope | Read-only. No bark-recon file was changed. Recording an answer releases no fence. The bark-recon register `docs/frontier/decisions.json` is updated by `gates-01-decisions-register`, not by this map. |

## Update 10 Dec 2026: Q11 and Q16

On 10 Dec 2026, about 13:00-13:10, Charlie approved the private-alpha document BLOOM `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` with his answers to its eight questions (live copy, section "Owner decisions 10 Dec 2026 about 13:00-13:10 (batches 2-5, Money 3-13)"). Queue item `docs-alpha-owner-answers` recorded them in that document. Until then, 8 Dec 19:10 D6 (B) kept Q11 and Q16 unanswered "until their full text is in DECISIONS.md".

- **Q11: answered.** The approved access measures (section 2 of that document) answer it (dec10-Q20 (A)). They set no metric targets: every alpha measure is recorded and labelled "no target set" until the first cohort's real numbers (9 Dec 00:16 O6).
- **Q16: answered in part** (dec10-Q20 (A); 8 Dec 19:10 D7). The incident rules (section 3 of that document) answer its incidents part. Charlie's own risk ranking and no-go list stay open for him to write.

This update changes no bark-recon file. The bark-recon register `docs/frontier/decisions.json` is updated by the queue item `gates-01-decisions-register`, not by this BLOOM update. Recording either answer releases no fence (section 3).

The update is in the summary table, section 1 (Q11, Q16), section 4 (the Q11 and Q16 rows) and section 6. The rest of this map is the 8 Dec text.

## Summary

`docs/frontier/decisions.json` holds **26** questions: Q01–Q17 and N1–N9. All 26 are `unanswered`, with `source: null` and `date: null`. Each appears exactly once below.

| Status | Count | Questions |
| --- | --- | --- |
| answered | 13 | Q02, Q04, Q05, Q07, Q12, Q14, Q15, N1, N2, N3, N4, N8, N9 |
| answered, refined later | 11 | Q01, Q06, Q08, Q09, Q10, Q11, Q13, Q16 (in part), N5, N6, N7 |
| under review | 1 | Q03 |
| unmatched | 1 | Q17 |
| **Total** | **26** | equals the number of rows in `decisions.json` |

On 8 Dec this table listed Q11 and Q16 as answered. 8 Dec 19:10 D6 (B) then held both unanswered. Charlie answered them on 10 Dec 2026, Q16 in part (see "Update 10 Dec 2026: Q11 and Q16").

Main points:

1. **Recording an answer opens nothing.** `requireDecision` throws on every call ("G6 is open. Editing a status cannot authorize a production export."). `requireOwnerDecision` still denies an answered row: no runtime call site pins a decision ID, and even a matching ID is denied pending independent G6 review.
2. **Recording an answer would shut the test lanes.** `requireAssumption` admits an assumption only while its question is `unanswered` with a null source and date. Recording any of Q01–Q09, Q13 or Q14 makes their `ASSUME-*` rows throw `OwnerDecisionPending("Assumption unavailable")`. Many frontier modules call `requireAssumption` at load time, so the synthetic, test and localnet suites would break. That is the safe direction, but `gates-01-decisions-register` must settle it first (Question 1 for Charlie).
3. **Five checks pin "all unanswered"** and must change together with the register (section 2).
4. **The schema needs a change.** The proposed row (section 4) adds `answeredOn` and `fenceRelease`. The current parser (`parseDecisionRegister`) takes exactly `question, status, source, date, decisionId` for an answered row. With unknown keys it rejects the whole register, and every recon fence then denies with "invalid decision register".
5. **money-curve-012:** if `BARK_FRONTIER_PROFILE` is unset, the profile defaults to `test`, so the profile fence fails open (section 5).

Mainnet, real funds and fee code stay blocked whatever the register says (CLAUDE.md "Money, keys and networks"; DECISIONS.md 7 Dec 16:44 #2 and 17:22 H17).

## How to read this document

**Row citations.** All rows are in BLOOM `docs/bark/context/DECISIONS.md` unless marked "live copy":

- **6 Dec #n**: row *n* of "Owner decisions 5–6 Dec 2026" (Charlie, 6 Dec 2026 22:26).
- **5 Dec N8 / N9**: the two rows dated 5 Dec 18:32 in the same table.
- **7 Dec HH:MM**: a row of "Owner decisions 7 Dec 2026". H-numbers such as H09 and H17 are from that table.
- **7 Dec 17:26 #n**: row *n* of "Owner decision 7 Dec 2026 17:26".
- **7 Dec 23:15 queue-Qn**: an answer in "Owner decisions 7 Dec 2026 23:15 — queue owner questions". Those Q-numbers belong to the queue's own question list (`OWNER-QUESTIONS.md`). They are **not** bark-recon's Q-ids. They carry the `queue-` prefix here so the two never get confused.
- **8 Dec HH:MM (live copy)**: the dated bullets at the end of `/home/bark/bark-context/DECISIONS.md`.
- **8 Dec 19:10 Dn**: a row of "Owner decisions 8 Dec 2026 (queue, import, gates, zero-fee, devnet, register, runner)" (Charlie, 8 Dec 2026 19:10).
- **8 Dec 23:10 Bn**: a row of "Owner decisions 8 Dec 2026 evening (open PRs, research questions)" (Charlie, 8 Dec 2026 23:10).
- **9 Dec 00:16 On**: a row of "Owner decisions 9 Dec 2026 (gates, liquidity controller, private alpha, licence gate)" (Charlie, 9 Dec 2026 00:16).
- **10 Dec 13:00-13:10 dec10-Qn and Money n (live copy)**: a row of "Owner decisions 10 Dec 2026 about 13:00-13:10 (batches 2-5, Money 3-13)" (Charlie, 10 Dec 2026, about 13:00-13:10) in `/home/bark/bark-context/DECISIONS.md`. BLOOM's copy at `cacf144d` does not have this section yet. Its Q-numbers belong to the doc "Bark owner decisions: 10 Dec". They are **not** bark-recon's Q-ids. DECISIONS.md writes them as plain Q14–Q20; they carry the `dec10-` prefix here so the two never get confused.

**Question wording.** `decisions.json` holds only the IDs. The fullest wording inside bark-recon is the "Decisions for Charlie" table in recon `docs/handoff/PR-ROUND3.md` (lines 146–171). Each "Question" line below quotes that table word for word. N8 and N9 are not in that table, so their wording comes from the same file's "Two owner decisions are answered" list (lines 173–181). The original 3 Dec vision §16 text is not on this server.

**How the questions were matched.** DECISIONS.md tags most 6 Dec rows with a question ID (for example "Q01 curve" or "N6 mainnet reads"). Rows 19–26 have topic names only. For those rows the match was cross-checked against bark-recon's own unmerged record `docs/frontier/owner/decisions.json` on `origin/frontier/round4-astra-2026-12` (`69e5e6b6`, 7 Dec 08:25). That record maps items 19–25 to Q09, Q10, Q11, Q12, Q13, Q15 and Q16. It leaves item 26 unmapped and lists Q17 as open. That record is evidence of the match only; the answer text quoted here comes from DECISIONS.md.

**Fence types.** This document uses these names for the code that blocks things:

- **`requireDecision(Q)`** (`packages/frontier-gates/src/decisions.ts:24-27`) always throws `OwnerDecisionPending`.
- **`requireAssumption(id)`** (`decisions.ts:28-40`) returns the assumption only if all of these hold:
  - the assumption row is well-formed;
  - the current profile is in the row's `profiles`;
  - the question's register row is `unanswered` with a null `source` and `date`.
- **`requireOwnerDecision(Q, site, id?)`** (recon `packages/frontier/src/decision.ts:84`) denies in four cases:
  - the register is invalid ("invalid decision register");
  - the question is unanswered ("unanswered or unknown question");
  - the pinned ID is missing or does not match ("expected decision ID missing or mismatched");
  - the pinned ID matches ("independent review (G6) and implementation authorization required").

  It has no allow path.
- **Recon fence inventory:** recon `docs/frontier/recon-fences.md` lists 9 runtime `requireOwnerDecision` sites. None of them pins an expected decision ID.

## 1. Question-by-question map

Each entry gives the question, the dated answer that applies now, its status, the assumptions and fences the question controls, and what recording the answer would change.

"Common pins" means the five checks in section 2, which every recording trips. "Stays closed" lists the fences that remain shut after the answer is recorded.

### Q01

- **Question (PR-ROUND3):** "Production route/deployment, reserve representation and endpoint/final-fill policy, quote asset, protection and successor rights, funding and recovery limits, beneficiaries and settlement/fallback."
- **Answers:**
  - **6 Dec #1 (Q01 curve):** "R, with venue-exact atomic-unit qualification. Exact fractions in the model; balances and venue params in representable units. Disclose any integer-init difference before admitting a config. Test small trades, the final curve trade and graduation against 1bn max supply / 200m net pool tokens / 25k net quote target."
  - **6 Dec #2 (Q01/N4 controller):** "A, per funded launch. Protected rights fixed before the first deposit. Keep migration, claims and recovery, incl. the approved 11% timed / 89% controller-protected design. Verify upgrade keys and venue authorities."
  - **6 Dec #13 (A14):** "A: Option 3 primary, Option 2 dormant." The register keys the settlement assumption to Q01.
  - **Refined by 7 Dec 23:15 queue-Q11 (a):** "document the fee-mint limit of the liquidity-controller program now; the fee asset policy is decided together with the venue-exact qualification."
- **Status:** answered, refined later (7 Dec 23:15 queue-Q11 (a)).
- **Assumptions (6):**
  - `ASSUME-Q01-CONFIG-A` matches 6 Dec #1.
  - `ASSUME-Q01-CANDIDATE-PATHS`. Note that 6 Dec #6 holds the Meteora DBC program copy for legal.
  - `ASSUME-Q01-CANDIDATE-A-PROTECTION` matches 6 Dec #2.
  - `ASSUME-Q01-QUOTE-ASSET`.
  - `ASSUME-Q01-GRAD-CROSSING`.
  - `ASSUME-SETTLEMENT-OPTION-3` says "Option 2 is the exactly funded fallback". 6 Dec #13 says Option 2 is "dormant".
- **Fences:**
  - `requireDecision("Q01")` sites:
    - frontier-curve: `index.ts:7`, `engine.ts:7`, `model.synthetic.ts:4`, `policy.ts:6`
    - frontier-e2e: `index.ts:6`
    - frontier-liquidity: `index.ts:4`, `controller.synthetic.ts:8`
    - frontier-localnet: `index.ts:4`, `harness.localnet.ts:15`
    - frontier-migration: `index.ts:5`, `coordinator.synthetic.ts:8`
    - frontier-reconcile: `index.ts:6`, `model.synthetic.ts:6`
    - frontier-settlement: `index.ts:5`, `destination.localnet.ts:7`
    - frontier-solana: `index.ts:6`, `pause.synthetic.ts:4`
    - `scripts/frontier/sdk-quotes.synthetic.mjs:14`
  - `requireAssumption` sites:
    - frontier-curve: `engine.ts:8-9`, `model.synthetic.ts:5`, `policy.ts:7`
    - frontier-liquidity: `controller.synthetic.ts:9`
    - frontier-migration: `coordinator.synthetic.ts:9-11`
    - frontier-reconcile: `model.synthetic.ts:7`
    - frontier-settlement: `destination.localnet.ts:22`
    - frontier-ledger: `session.ts:133`
    - frontier-solana: `instruction-data.ts:19,104`, `pause.synthetic.ts:5`
    - `scripts/frontier/devnet-meteora.mjs:27`, `meteora-probe.mjs:85`, `sdk-quotes.synthetic.mjs:15`
  - No `requireOwnerDecision` site.
- **Recording would change:**
  - **Register entry:** Q01 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** all six assumptions above stop resolving, so the F1/F2/F4/F7/F8/F10 synthetic and localnet modules fail at import.
  - **Stays closed:** every `requireDecision("Q01")` site, all non-test profiles and flags F01/F02/F04/F07/F08/F10, plus the G2, G7 and G8 gates. Mainnet and real funds stay blocked.

### Q02

- **Question:** "Wallet/sign-in providers, external versus embedded custody, scoped signing, independent exit and recovery."
- **Answer, 6 Dec #16 (Q02 wallets):** "B: external-wallet pilot first. The approved public release keeps BOTH embedded and linked wallets."
- **Status:** answered.
- **Assumption:** `ASSUME-Q02-EXTERNAL-WALLET` ("external wallets only; embedded behind a disabled port"). This fits the pilot; the public-release direction is wider.
- **Fences:**
  - `requireDecision("Q02")`: frontier-wallet `connection.ts:13` (`embeddedWallet`), `index.ts:5`, `session.ts:10`.
  - `requireAssumption`: frontier-wallet `session.ts:8`.
  - `requireOwnerDecision("Q02")`: `auth.fileTelegramBinding` and `auth.telegramBinding` (runtime).
- **Recording would change:**
  - **Register entry:** Q02 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** the wallet session assumption stops resolving.
  - **Stays closed:** the embedded wallet, delegation and Telegram binding. The two auth sites change their deny reason to "expected decision ID missing or mismatched" but still throw. G8 stays closed, and custody stays out of scope.

### Q03

- **Question:** "Fee schedule, notional basis and residual ownership, payer/recipient rules, usage prices, funding and rewards."
- **Answer, 6 Dec #5 (Q03 fees):** "B: publish rounding and preserve earned claims. Bark keeps a disclosed residual only within its approved allocation. Accrued creator/beneficiary claims are preserved, even when too small to pay out. 0.68% gross stays provisional until a fee sheet is approved. **UNDER REVIEW as of 7 Dec 17:22 (not removed)**"
- **Later rows:**
  - **7 Dec 17:22 H17 (pt101u):** "Zero fees on launchpad and trading are the product goal from day one. Fee code and interfaces must support a 0% fee configuration from the start. The provisional 0.68% gross fee and the 6 Dec #5 fee residual become **UNDER REVIEW (not removed)**. **Do not change any fee code.**"
  - **7 Dec 23:15 queue-Q13 (a):** the devnet rehearsal uses 0% fees, "as configuration only".
  - **7 Dec 23:15 queue-Q5 (b):** prot-03 and prot-04 wait for the fees-01 report.
- **Status:** under review (6 Dec #5, under review since 7 Dec 17:22 H17).
- **Assumptions:**
  - `ASSUME-Q03-SYNTHETIC-FEE-SHEET` (provisional) fits "under review".
  - `ASSUME-Q03-ZERO-FEE-PLANNING` fits the zero-fee goal.
- **Fences:**
  - `requireDecision("Q03")`: frontier-fees `index.ts:7`, `guard.ts:4`; frontier-ledger `index.ts:6`, `delivery.synthetic.ts:15`, `session.ts:131`.
  - `requireAssumption`: frontier-curve `engine.ts:97-98`, `model.synthetic.ts:7`; frontier-fees `guard.ts:5`; frontier-ledger `session.ts:132`.
  - `requireOwnerDecision("Q03", "launch.splitFee")` (runtime).
- **Recording would change:**
  - **Proposal:** do **not** record Q03 as answered while it is under review (Question 2).
  - **If it were recorded anyway:** common pins. In addition, `decision.synthetic.test.ts:118` expects `/unanswered/` for Q03 on the packaged copy, and both fee assumptions would stop resolving.
  - **Stays closed:** every Q03 fence, the fee code, and G3 and G5.

### Q04

- **Question:** "Conduct thresholds and actions for concentrated starts, prohibited mechanics, impersonation and repeat abuse."
- **Answer, 6 Dec #18 (Q04 launch conduct):** "B: published conduct list (phishing/wallet-draining links; impersonation/fake official announcements; undisclosed paid promotion or fabricated performance claims; threats, doxxing, targeted harassment; spam, coordinated raids, appeals abuse), with corroborated enforcement. Speed, wallet size or buying early alone never counts as misconduct."
- **Status:** answered.
- **Assumption:** `ASSUME-Q04-NONE` ("no conduct rule active; controls built off"). This is stricter than the answer. Building the list is separate work.
- **Fences:**
  - `requireDecision("Q04")`: frontier-solana `conduct.ts:33`, `index.ts:9` (flag F11).
  - `requireAssumption`: frontier-solana `conduct.ts:77`, `measurement.ts:175`.
- **Recording would change:**
  - **Register entry:** Q04 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** F11 measurement stops resolving.
  - **Stays closed:** enabling any conduct control, flag F11, and G8.

### Q05

- **Question:** "Counsel-approved service/jurisdiction/age eligibility, verification, terms, privacy/retention and offboarding policy."
- **Answer, 6 Dec #10 (Q05 legal):** "B: use the existing legal team, now."
- **Status:** answered. The answer settles who reviews. It approves no eligibility matrix.
- **Assumption:** `ASSUME-Q05-DENY-EFFECTFUL` ("deny effectful use until counsel approves"). This is still accurate.
- **Fences:**
  - `requireDecision("Q05")`: frontier-compliance `index.ts:5`, `hooks.ts:20`, `review.ts:6`, `test-kit/index.ts:9`.
  - `requireAssumption`:
    - frontier-compliance: `hooks.ts:20`, `review.ts:6`, `test-kit/index.ts:8`
    - frontier-fees: `guard.ts:6`
    - frontier-wallet: `session.ts:9`
    - `scripts/frontier/r1-devnet-smoke.mjs:11`
- **Recording would change:**
  - **Register entry:** Q05 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** the deny-effectful assumption stops resolving in compliance, fees, wallet and the R1 smoke test.
  - **Stays closed:** all effectful compliance paths, flag F14, and G10 (counsel approval).

### Q06

- **Question:** "Incident, moderation, appeal, payment and security owners, approval roles, operational reserves and response coverage."
- **Answers:**
  - **6 Dec #9 (Q06 accountability):** "B: named human coverage before live operations. No agent may be the only on-call backup. A payments owner plus an independent approver are needed before payments go live. (7 Dec #2 names Charlie up to devnet.)"
  - **Refined by 7 Dec 16:44 #2:** "Charlie is the named human reviewer and payments owner up to devnet. An external security audit is required before mainnet or real funds."
- **Status:** answered, refined later (7 Dec 16:44 #2).
- **Assumption:** `ASSUME-Q06-UNASSIGNED` ("owner `unassigned`, which blocks"). This is stricter than the answer. No independent approver is named, so payments stay off either way.
- **Fences:**
  - `requireDecision("Q06")`: frontier-ledger `payment-review.synthetic.ts:4`, `approvePayment` (`:7`), `executePayment` (`:8`).
  - `requireAssumption`: frontier-ledger `payment-review.synthetic.ts:5`; frontier-reconcile `model.synthetic.ts:8`.
- **Recording would change:**
  - **Register entry:** Q06 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** payment review and reconcile modules stop resolving.
  - **Stays closed:** `approvePayment` and `executePayment` (they always throw), plus G8 and G11.

### Q07

- **Question:** "Release-two asset/venue admission, listing, removal, verification, appeal and marketplace acceptance policy."
- **Answer, 6 Dec #12 (Q07 moderation appeals):** "B: listing moderation gets one free independent appeal plus material-error correction. Separately approved financial-claim and transaction-dispute rights stay."
- **Status:** answered, for the appeal part only. The answer does not settle admission scope.
- **Assumption:** `ASSUME-Q07-BARK-LAUNCHED-ONLY`. This still stands.
- **Fences:**
  - `requireDecision("Q07")`: apps/web `listing-history.synthetic.ts:8`, `release-two-fixture.ts:82,130`.
  - `requireAssumption`: apps/web `listing-history.synthetic.ts:7`, `release-two-fixture.ts:83`.
- **Recording would change:**
  - **Register entry:** Q07 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** the release-two fixtures stop resolving.
  - **Stays closed:** non-Bark assets (`policy-pending`), and G9 and G10.

### Q08

- **Question:** "Canonical repository and reuse authorization, operational stack, host, persistence/driver, isolation, regions and failover."
- **Answers:**
  - **6 Dec #15 (Q08):** "B: frontier stays in bark-recon frontier packages; MIT UI deps in `apps/`."
  - **Refined by 7 Dec 16:14:** "All bark-recon work … is reviewed by Claude, fixed where needed, merged, and consolidated into the real Bark repo (believed to be BLOOM)."
  - **Refined by 7 Dec 16:44 #1:** "Review and merge in bark-recon first, then move into BLOOM."
  - **Refined by 7 Dec 23:15 queue-Q6 (b):** "new feature work goes to BLOOM after the bark-recon import."
  - The latest row wins: the canonical repo becomes BLOOM after the import.
- **Status:** answered, refined later (7 Dec 16:14, 16:44 #1, 23:15 queue-Q6 (b)).
- **Assumption:** `ASSUME-Q08-ACID-STORE` (in-memory fake). No database has been chosen.
- **Fences:**
  - `requireDecision("Q08")`: frontier-gates `src/index.ts:4` (any frontier flag).
  - `requireAssumption`: frontier-fees `store.ts:89`; frontier-reconcile `model.synthetic.ts:9`.
- **Recording would change:**
  - **Register entry:** Q08 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** the store and reconcile assumptions stop resolving.
  - **Stays closed:** any flag-enabled frontier load. No production store or host is chosen.

### Q09

- **Question:** "Qualified observation/AI fields, data rights, licensed providers, AstraSol contracts, coverage and calibration."
- **Answers:**
  - **6 Dec #19 (Data providers):** "B: evaluate Helius and QuickNode with AstraSol, outside the v1 critical path." Matched to Q09 by topic, consistent with recon item 19.
  - **Refined by 7 Dec 17:26 #1:** "Bark builds its own intelligence … and uses AstraSol only through an approved interface, never on the v1 critical path."
  - **Refined by 7 Dec 17:22 H25:** no-duplication rule dropped.
- **Status:** answered, refined later (7 Dec 17:22 H25, 17:26 #1).
- **Assumption:** `ASSUME-Q09-NO-CALIBRATION-SOURCE`. This stands, because no provider is qualified.
- **Fences:**
  - `requireDecision("Q09")`: frontier-curve `calibration.synthetic.ts:5`.
  - `requireAssumption`: frontier-curve `calibration.synthetic.ts:6`; apps/web `release-two-fixture.ts:86`.
- **Recording would change:**
  - **Register entry:** Q09 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** calibration and release-two fixtures stop resolving.
  - **Stays closed:** calibrated views and G11. No procurement is approved.

### Q10

- **Question:** "Later network order, asset identities, quote assets, bridges and independent fallbacks."
- **Answers:**
  - **6 Dec #20 (Chains):** "B: Solana first, then qualify Base and BNB in parallel."
  - **Refined by 7 Dec 17:22 H09:** "Solana first, then Base and BNB. BTC and ETH go on the long-term roadmap."
- **Status:** answered, refined later (7 Dec 17:22 H09).
- **Assumptions and fences:** none. The ASSUMPTIONS.md footer says "Q10 limits network scope."
- **Recording would change:**
  - **Register entry:** Q10 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** nothing is keyed to Q10. Base and BNB code does not exist yet.

### Q11

- **Question:** "Commercial and six-month measures, targets, cohorts and observation windows."
- **Answers:**
  - **6 Dec #21 (Private alpha):** "B: adopt the proposed private-alpha measures." Matched to Q11 by topic, consistent with recon item 21.
  - **Held by 8 Dec 19:10 D6 (B):** "leave Q11 (private alpha) and Q16 (incidents) unanswered until their full text is in DECISIONS.md."
  - **8 Dec 23:10 B10 and 9 Dec 00:16 O6:** T3 drafts the access measures for Charlie to edit and approve. O6 splits the private alpha into two questions: the access measures now, and metric targets after the first alpha cohort gives real numbers. Until then every measure is labelled "no target set".
  - **Answered by 10 Dec 13:00-13:10 dec10-Q20 (A) (live copy):** "Q11 (private alpha) is answered by the approved draft (D6 B, O6, B10)." The approved access measures are section 2 of BLOOM `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md`. Money 13 (B), dec10-Q14 (C), dec10-Q16 (B), dec10-Q17 (B) and dec10-Q18 (A) settle their open choices: the next milestone, coverage, waitlist order, wallets and eligibility.
- **Status:** answered, refined later (8 Dec 19:10 D6 (B); 10 Dec 13:00-13:10 dec10-Q20 (A)). The approved measures set no metric targets (O6). On 8 Dec the recon record listed "Q11 targets, cohorts, denominators and measurement windows" as open.
- **Assumptions and fences:** none ("grant no additional behavior"). recon `packages/telemetry/src/product-metrics.ts:52` has a comment saying Q11 is unanswered.
- **Recording would change:**
  - **Register entry:** Q11 becomes `answered`, with `answeredOn` 2026-12-10 (section 4). `gates-01-decisions-register` records it, not this map.
  - **Tests:** common pins.
  - **Stays closed:** nothing is keyed to Q11. No metric targets are invented ("no target set", O6).

### Q12

- **Question:** "Acquisition segment priority, current tools and evidence of switching motivations."
- **Answer, 6 Dec #22 (Audience):** "B: creators plus active traders and beginners. Financial rankings come later."
- **Status:** answered. VISION.md still lists "Acquisition priority inside those groups" as open.
- **Assumptions and fences:** none.
- **Recording would change:**
  - **Register entry:** Q12 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** competitions and rankings ("unassigned owner decision" in the recon README).

### Q13

- **Question:** "Final art, mascot and tone; light mode; platform rollout approval."
- **Answers:**
  - **6 Dec #23 (UI):** "B: accessible, dark-first, responsive web, with original art on key surfaces."
  - **Refined by 7 Dec 16:44:** "The UI comes later, after most backend work."
- **Status:** answered, refined later (7 Dec 16:44).
- **Assumption:** `ASSUME-Q13-NIGHT-ORCHARD-DARK` ("dark only, responsive web, placeholder art"). The answer says dark-first and original art, so the assumption is narrower than the answer.
- **Fences:**
  - `requireDecision("Q13")`: apps/web `index.ts:4`, `preview.ts:14,36`; `scripts/frontier/r1-devnet-smoke.mjs:9`.
  - `requireAssumption`: apps/web `preview.ts:14,37`; `r1-devnet-smoke.mjs:10`.
- **Recording would change:**
  - **Register entry:** Q13 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** the preview and R1 smoke test stop resolving.
  - **Stays closed:** the production web export, and G9.

### Q14

- **Question:** "Scope and timing of wallet tracking, alerts, sniper, copy and perps functionality; currently dark where decision-dependent."
- **Answer, 6 Dec #14 (Q14 scope):** "A: preserve research code. First-party informational alerts allowed ("your transaction finalized", "your claim is available"). Third-party wallet-following alerts, copy/sniper execution and perps are deferred."
- **Status:** answered.
- **Assumption:** `ASSUME-Q14-OFF`. This matches the answer. The first-party alerts are allowed but not built.
- **Fences:**
  - `requireOwnerDecision("Q14")` (5 runtime sites): `validateCopyTradeConfig`, `planCopyTrade`, `validateSniperConfig`, `planMultiBuy`, `planMigrationSnipe`.
  - `requireAssumption`: apps/web `release-two-fixture.ts:85`.
- **Recording would change:**
  - **Register entry:** Q14 becomes `answered`.
  - **Tests:** common pins.
  - **Side effect:** the release-two fixture stops resolving.
  - **Stays closed:** all copy and sniper sites. They change their deny reason and still throw. The deferral itself says they must stay closed.

### Q15

- **Question:** "Funded dates and milestones; no ship-date promise inferred from this batch."
- **Answer, 6 Dec #24 (Milestones):** "B: gated public milestones." Matched to Q15 by topic, consistent with recon item 24.
- **Status:** answered (direction only). No dates are given.
- **Assumptions and fences:** none.
- **Recording would change:**
  - **Register entry:** Q15 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** nothing is keyed to Q15.

### Q16

- **Question:** "Owner-ranked risks, escalation and explicit no-go criteria."
- **Answers:**
  - **6 Dec #25 (Incidents):** "B: eligibility and security gates, with imminent user harm first in incidents." Matched to Q16 by topic, consistent with recon item 25.
  - **Held by 8 Dec 19:10 D6 (B):** the same hold as Q11.
  - **8 Dec 23:10 B10:** T3 drafts the incident rules for Charlie to edit and approve.
  - **Split by 10 Dec 13:00-13:10 dec10-Q20 (A) (live copy):** "**bark-recon Q16 is split.** The draft's incident rules answer its incidents part. Charlie's own risk ranking and no-go list stay open for him to write." The incident rules are section 3 of the approved BLOOM `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md`. dec10-Q14 (C), dec10-Q15 (C), dec10-Q18 (A) and dec10-Q19 (B) settle their open choices: coverage, unpause, eligibility and what is published after an incident.
- **Status:** answered in part, refined later (8 Dec 19:10 D6 (B); 10 Dec 13:00-13:10 dec10-Q20 (A)). Under 8 Dec 19:10 D7 a partial answer is recorded as `answered`, and its open part stays an open item in the frontier docs:
  - **Answered:** the incidents part, by the incident rules.
  - **Open, for Charlie to write:** his own ranking of the risks (3 Dec vision, section 14) and his explicit no-go list.
- **Assumptions and fences:** none.
- **Recording would change:**
  - **Register entry:** Q16 becomes `answered`, with `answeredOn` 2026-12-10 (section 4). The risk ranking and the no-go list stay open items in the frontier docs (D7). `gates-01-decisions-register` records this, not this map.
  - **Tests:** common pins.
  - **Stays closed:** nothing is keyed to Q16. No gate is waived.

### Q17

- **Question:** "Later initiative sequence, users, economics, token/chain decisions and acceptance criteria."
- **Related rows (not an answer):**
  - **6 Dec #26 (Roadmap):** "B: preserve the interfaces needed for the wider Home of DeFi roadmap."
  - **7 Dec 17:22 H10:** "A Bark marketing coin stays a later go/no-go."
  - **7 Dec 17:22 H09:** "BTC and ETH go on the long-term roadmap."
  - The recon record leaves item 26 unmapped and lists Q17 as open: "Item 26 preserves interfaces only."
- **Status:** unmatched. No row selects a later-initiative sequence or acceptance criteria.
- **Assumptions and fences:** none.
- **Recording would change:** nothing. Q17 stays `unanswered` (Question 3).

### N1

- **Question:** "Evidence required before replacing an uncertain submitted order (AUD-006)."
- **Answer, 6 Dec #7 (N1/AUD-006 unknown outcome):** "B: show "Outcome unknown. Don't retry." Prove it cannot still land AND did not already execute (expiry alone is not enough). Show remaining quantity and cost, and ask for fresh consent."
- **Status:** answered.
- **Assumptions:** none ("N questions grant no assumptions").
- **Fences:** `requireOwnerDecision("N1", "venues.jupiterExecute")` (runtime).
- **Recording would change:**
  - **Register entry:** N1 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** `venues.jupiterExecute`. Its deny reason changes and it still throws. Replacement orders stay off until the proof the answer describes exists.

### N2

- **Question:** "Permission to use third-party program binaries in localnet/LiteSVM."
- **Answer, 6 Dec #6 (N2 program copies):** "B: programme-specific licence clearance. The Meteora DBC copy is held for legal (non-commercial licence). Raydium is cleared per program and version. Record licence and artefact hash before copying."
- **Status:** answered.
- **Assumptions and fences:** none in code. Licence clearance is a process gate (6 Dec #11; 7 Dec 17:22 H22).
- **Recording would change:**
  - **Register entry:** N2 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** the Meteora DBC copy (held for legal). Raydium needs clearance per program and version.

### N3

- **Question:** "Permission to use CC-BY-4.0 documentation facts with attribution for layout evidence."
- **Answer, 6 Dec #11 (N3 CC-BY docs):** "A: factual reference with attribution and exact licence verification."
- **Status:** answered.
- **Assumptions and fences:** none.
- **Recording would change:**
  - **Register entry:** N3 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** nothing is keyed to N3. Attribution and licence checks still apply.

### N4

- **Question:** "Production controller authority and principal-protection model."
- **Answer, 6 Dec #2 (Q01/N4 controller):** "A, per funded launch. Protected rights fixed before the first deposit. Keep migration, claims and recovery, incl. the approved 11% timed / 89% controller-protected design. Verify upgrade keys and venue authorities."
- **Status:** answered.
- **Assumptions:** none of its own. The controller uses `ASSUME-Q01-CANDIDATE-A-PROTECTION` under Q01.
- **Fences:** no N4 site. The controller sits behind `requireDecision("Q01")` (frontier-liquidity).
- **Recording would change:**
  - **Register entry:** N4 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** the controller, the external F7 audit, and G7 and G8.

### N5

- **Question:** "Independent reviewer for G7 deployment/ABI binding."
- **Answers:**
  - **6 Dec #8 (N5):** "B: independent reproduction plus named human sign-off."
  - **Refined by 7 Dec 16:44 #2:** "Charlie is the named human reviewer and payments owner up to devnet. An external security audit is required before mainnet or real funds."
- **Status:** answered, refined later (7 Dec 16:44 #2).
- **Assumptions and fences:** none in code.
- **Recording would change:**
  - **Register entry:** N5 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** G7. It needs the reproduction and Charlie's sign-off.

### N6

- **Question:** "Whether any future public mainnet read-only corpus is permitted; current run permits none."
- **Answers:**
  - **6 Dec #4 (N6 mainnet reads):** "B: public read-only data only. Keep signature/program ID, slot, finality and observation date. Minimise unrelated wallet history. A detected program change pauses that integration."
  - **Refined by 7 Dec 23:15 queue-Q8 (a):** "the CLI defaults to devnet; mainnet reads need the explicit opt-in (`BARK_MAINNET_READ`)."
- **Status:** answered, refined later (7 Dec 23:15 queue-Q8 (a)).
- **Assumptions and fences:** none in the frontier register. The opt-in is the `BARK_MAINNET_READ` runner rule.
- **Recording would change:**
  - **Register entry:** N6 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** mainnet writes and signing. This answer covers read-only data only.

### N7

- **Question:** "Formal independence policy for cross-model, human and third-party review."
- **Answers:**
  - **6 Dec #17 (N7 review policy):** "B: the December risk-based policy (two independent reviewers for critical work; qualified humans on fund-moving, authority and recovery boundaries). **The cross-family requirement was dropped on 7 Dec**".
  - **Refined by 7 Dec 16:14:** "The policy-17 **cross-family reviewer requirement is dropped**. Claude-only review counts as same-model review".
  - **Model routing:** set by 7 Dec 17:26 #3, then 20:24, then **8 Dec 10:30 (live copy)**: "Reviews: Claude items reviewed by the same Claude model at high".
- **Status:** answered, refined later (7 Dec 16:14; 8 Dec 10:30, live copy).
- **Assumptions and fences:** none in code.
- **Recording would change:**
  - **Register entry:** N7 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** nothing is keyed to N7. Same-model review is not the outside audit.

### N8

- **Question (PR-ROUND3, answered list):** "an independent checker of Astra monetary calculations authored by a different model may exist in tests/review tooling only."
- **Answer, 5 Dec N8 (18:32, Money oracles):** "Yes. Independently authored, test-only checks are allowed. They are not qualification artefacts in themselves."
- **Status:** answered.
- **Assumptions and fences:** none. ADR 0010 states that it "authorizes no financial effects".
- **Recording would change:**
  - **Register entry:** N8 becomes `answered`. This fixes the mismatch with the prose noted in wallet-authority-013.
  - **Tests:** common pins.
  - **Stays closed:** no effect.

### N9

- **Question (PR-ROUND3, answered list):** "AUD-044 retains the high-severity not-sellable verdict for an error unattributed to the token program, but the label is "unattributed" rather than "honeypot"."
- **Answer, 5 Dec N9 (18:32, Unattributed simulation verdict):** "Yes. Conservative semantic correction ("unattributed" stays high severity, never safe). The warning is not weakened."
- **Status:** answered.
- **Assumptions and fences:** none.
- **Recording would change:**
  - **Register entry:** N9 becomes `answered`.
  - **Tests:** common pins.
  - **Stays closed:** no effect.

### Owner answers with no register question

- **6 Dec #3 (Devnet SOL):** "B: start at 5, cap at 10 free devnet SOL…" This is a process and test-wallet rule. It has no register question (recon record: `DEVNET-SOL`, unmapped).
- **6 Dec #13 (A14):** covered under Q01, because the register keys `ASSUME-SETTLEMENT-OPTION-3` to Q01.

## 2. Checks that pin "all unanswered"

Every recording trips all five checks. `gates-01-decisions-register` must change them in the same PR as the register. All paths are in recon at `526347a9`:

| # | Check | What it pins | Change needed |
| --- | --- | --- | --- |
| P1 | `packages/frontier/test/gate.test.ts:7-26` | `deepEqual` of the register with 26 `unanswered` rows | Compare with the reviewed register file instead, and assert that no row has `fenceRelease: true` |
| P2 | `packages/frontier/test/decision.synthetic.test.ts:93-98` | The packaged register parses to the all-unanswered synthetic register | Same as P1. The synthetic fixtures at `:20-30` and `:100-188` can stay synthetic |
| P3 | `scripts/frontier-gates.mjs:14-15` | Throws "Decision register must contain all unanswered Q and N questions" | Accept `answered` rows that use the section 4 schema. Keep the check that all 26 IDs are present exactly once |
| P4 | `scripts/frontier-gates.mjs:32` → `docs/frontier/ASSUMPTIONS.md:25` | Generated footer: "Q01–Q17 and N1–N7 remain unanswered" (stale check) | Generate the footer from the register |
| P5 | `scripts/test-todos.mjs:168-169` → `docs/test-todos.md` | Shows the register status on each referenced row (generated) | Regenerate |

Other things that move with the register but do not pin it:

- `scripts/recon-decisions.mjs` checks that `packages/frontier/dist/src/decisions.json` is a byte-for-byte copy, so the package must be rebuilt.
- `decision.synthetic.test.ts:118` (Q03 only).
- The prose in recon `docs/state-of-the-project.md:47-50` and `docs/frontier-boundary.md:186-210`.

## 3. Fences after recording (all questions)

| Fence | Behaviour after an answer is recorded | Effect |
| --- | --- | --- |
| `requireDecision(Q)`, 42 runtime sites | Unchanged. It always throws. | Stays closed |
| `requireOwnerDecision(Q, site)`, 9 runtime sites (Q02 ×2, Q03, Q14 ×5, N1) | The deny reason changes from "unanswered…" to "expected decision ID missing or mismatched". No site pins an ID, and a pinned ID still denies at G6. | Stays closed |
| `requireAssumption(id)`, 17 rows across 11 questions | Throws "Assumption unavailable" once its question is answered | **Closes more**: test, localnet and devnet synthetic lanes stop loading |
| Profiles other than test, flags F01–F17, `NODE_ENV=production` | Unchanged | Stays closed |
| Mainnet, real funds, fee code | Not governed by the register (CLAUDE.md; 7 Dec 16:44 #2; 7 Dec 17:22 H17) | Stays closed |

The 42 `requireDecision` sites counted above are in `packages/` and `apps/` (one call per line). They exclude the two in `scripts/frontier/` (`r1-devnet-smoke.mjs:9`, `sdk-quotes.synthetic.mjs:14`) and the throw inside the definition.

**Releasing a fence is a separate owner step.** It needs three things:

- its own dated row in DECISIONS.md;
- the gate review that the fence names (G6, plus G2–G11 as applicable);
- a code change at the call site that pins `expectedDecisionId` and replaces the always-deny branch.

This proposal includes none of those.

## 4. Proposed register wording (proposal only)

The proposed shape of an answered row:

```json
{
  "question": "Q01",
  "status": "answered",
  "source": "BLOOM docs/bark/context/DECISIONS.md: Owner decisions 5–6 Dec 2026 #1, #2, #13 (Charlie, 2026-12-06 22:26); refined 7 Dec 2026 23:15 queue-Q11 (a)",
  "answeredOn": "2026-12-07",
  "decisionId": "owner-2026-12-06-Q01",
  "fenceRelease": false
}
```

Rules for gates-01 to implement:

1. **`status`:** `"unanswered"` or `"answered"` only. There is no third value. An under-review answer (Q03) or an unmatched question (Q17) stays `unanswered`.
2. **`source`:** a non-empty string naming:
   - the DECISIONS.md file and section;
   - every row number, with its date and time;
   - for refinements, every later row, in date order.

   It never quotes secrets or private chat.
3. **`answeredOn`:** an ISO calendar date (`YYYY-MM-DD`), Europe/Stockholm. It is the date of the **latest** dated row that changed the answer, because the latest decision wins. In the example, Q01 was answered on 6 Dec and refined on 7 Dec 23:15, so the value is `2026-12-07`.
4. **`decisionId`:** unique for each row, in the form `owner-<first answer date>-<question>`. It must be unique for each row because `parseDecisionRegister` rejects duplicate IDs, and 6 Dec #2 answers both Q01 and N4. No call site pins it yet.
5. **`fenceRelease`:** always `false`.
   - The parser and P3 must reject any other value.
   - Recording an answer never changes a fence.
   - Turning this to `true` is not a register edit. It is the separate release step in section 3.
6. **Unanswered rows** keep the current shape: `{ "question", "status": "unanswered", "source": null, "date": null }`. Optionally they gain `"fenceRelease": false` so that every row has the same keys.

Proposed `source` and `answeredOn` per question, following the statuses in section 1:

| Question | `source` rows (DECISIONS.md) | `answeredOn` |
| --- | --- | --- |
| Q01 | 6 Dec #1, #2, #13; 7 Dec 23:15 queue-Q11 (a) | 2026-12-07 |
| Q02 | 6 Dec #16 | 2026-12-06 |
| Q03 | stays `unanswered` (under review: 6 Dec #5, 7 Dec 17:22 H17) | — |
| Q04 | 6 Dec #18 | 2026-12-06 |
| Q05 | 6 Dec #10 | 2026-12-06 |
| Q06 | 6 Dec #9; 7 Dec 16:44 #2 | 2026-12-07 |
| Q07 | 6 Dec #12 | 2026-12-06 |
| Q08 | 6 Dec #15; 7 Dec 16:14; 7 Dec 16:44 #1; 7 Dec 23:15 queue-Q6 (b) | 2026-12-07 |
| Q09 | 6 Dec #19; 7 Dec 17:22 H25; 7 Dec 17:26 #1 | 2026-12-07 |
| Q10 | 6 Dec #20; 7 Dec 17:22 H09 | 2026-12-07 |
| Q11 | 6 Dec #21; 8 Dec 19:10 D6 (B); 8 Dec 23:10 B10; 9 Dec 00:16 O6; 10 Dec 13:00-13:10 Money 13 (B), dec10-Q14 (C), dec10-Q16 (B), dec10-Q17 (B), dec10-Q18 (A) and dec10-Q20 (A) (live copy until T3 syncs it into BLOOM). The answer is the approved BLOOM `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md`, section 2 | 2026-12-10 |
| Q12 | 6 Dec #22 | 2026-12-06 |
| Q13 | 6 Dec #23; 7 Dec 16:44 | 2026-12-07 |
| Q14 | 6 Dec #14 | 2026-12-06 |
| Q15 | 6 Dec #24 | 2026-12-06 |
| Q16 | 6 Dec #25; 8 Dec 19:10 D6 (B), D7; 8 Dec 23:10 B10; 10 Dec 13:00-13:10 dec10-Q14 (C), dec10-Q15 (C), dec10-Q18 (A), dec10-Q19 (B) and dec10-Q20 (A) (live copy until T3 syncs it into BLOOM). Answered in part: the incident rules (same document, section 3) answer the incidents part; Charlie's risk ranking and no-go list stay open (D7) | 2026-12-10 |
| Q17 | stays `unanswered` (unmatched) | — |
| N1 | 6 Dec #7 | 2026-12-06 |
| N2 | 6 Dec #6 | 2026-12-06 |
| N3 | 6 Dec #11 | 2026-12-06 |
| N4 | 6 Dec #2 | 2026-12-06 |
| N5 | 6 Dec #8; 7 Dec 16:44 #2 | 2026-12-07 |
| N6 | 6 Dec #4; 7 Dec 23:15 queue-Q8 (a) | 2026-12-07 |
| N7 | 6 Dec #17; 7 Dec 16:14; 8 Dec 10:30 (live copy until T3 syncs it into BLOOM) | 2026-12-08 |
| N8 | 5 Dec N8 (18:32) | 2026-12-05 |
| N9 | 5 Dec N9 (18:32) | 2026-12-05 |

**Schema compatibility.** Four places must change together:

- `parseDecisionRegister` (recon `packages/frontier/src/decision.ts:46-50`) accepts only the keys `question, status, source, date[, decisionId]`, compared exactly.
- The `OwnerDecision` type (`packages/frontier/src/gate.ts`).
- `frontier-gates.mjs` (P3).
- Tests P1 and P2.

The new keys must be added in all four places, and `date` must either be renamed to `answeredOn` or kept (Question 4). If only the JSON file changed, the parser would reject the whole register. Every recon fence would then deny with "invalid decision register": closed, but every test would break.

## 5. money-curve-012: the profile fence fails open when the variable is unset

The finding (recon `docs/review/CLAUDE-money-curve.md`, CLAUDE-money-curve-012) says:

- **Defect.** `packages/frontier-gates/src/profile.ts:6` returns `"test"` when `BARK_FRONTIER_PROFILE` is unset.
- **Effect.** A process started without the variable loads the provisional F1 engine (`frontier-curve/src/index.ts:7`) and the F3 fee waterfall (`frontier-fees/src/guard.ts:4`) as if it were a test run.
- **Contrast.** `launch.splitFee` (`packages/launch/src/fees.ts:30`) requires the literal value `test` and refuses when the variable is unset.
- **Legacy calculators.** The finding also notes that several legacy calculators have no fence at all: `routePayout`, `splitSurplus`, `splitReferral`, the cashback functions and `feeAtPeriod`.

**Fix owner.** The held item `gates-01-decisions-register` should fix this. `profile.ts` and `packages/frontier-gates/test/guards.test.ts` are already in its declared area.

**Proposed fix:**

- `parseProfile(undefined)` throws `OwnerDecisionPending("Unsupported frontier profile")`.
- Test and localnet scripts set `BARK_FRONTIER_PROFILE=test` (or `localnet`) explicitly.
- A guard test asserts that an unset variable refuses.

This only tightens the fence.

**Owner decisions it needs:**

1. Charlie's approval of the register wording in section 4. This is the approval anticipated by 7 Dec 23:15 queue-Q9 (a).
2. Release of gates-01 as a protected-path item: it touches the protected `frontier-gates` package and the `docs/frontier/owner/decisions.json` file from #12. It follows 7 Dec 23:15 queue-Q2 (a) (no files that #11/#12 also change until those are decided) and queue-Q4 (a) (protected follow-ups are released one at a time). The queue holds gates-01 with "waits for #12 fold".
3. **Separately**, adding fences to the unfenced legacy Q03 calculators changes fee code. 7 Dec 17:22 H17 says "Do not change any fee code" and requires Charlie's sign-off on any money-path change. That work belongs after the fees-01 report (7 Dec 23:15 queue-Q5 (b)), not in gates-01.

The review class for gates-01 is CRITICAL, because it touches fences on the money path.

## 6. Questions for Charlie

Charlie answered these on 8 Dec 2026 19:10 (picks D1–D8, which `gates-01-decisions-register` implements). On question 5, D6 (B) confirmed five matches and kept Q11 and Q16 unanswered until their full text was in DECISIONS.md. Their 10 Dec answers are in "Update 10 Dec 2026: Q11 and Q16".

1. **What happens to an assumption when its question is answered?**
   - **Context:** today `requireAssumption` stops working as soon as its question is recorded, which would break the synthetic test, localnet and devnet lanes for Q01–Q09, Q13 and Q14.
   - **Recommended default:** an assumption keeps resolving while its row has `fenceRelease: false`, whether the row is answered or unanswered. Each assumption is retired only by the work item that implements its answer.
   - **Assumptions narrower than the answer:** Q02 (embedded wallet later), Q04 (conduct list), Q06 (named owner), Q13 (dark-first and original art) and Q14 (first-party alerts). These stay as they are until that work happens.
2. **Q03 fees (under review).**
   - **Recommended default:** leave Q03 `unanswered` in the register until you approve a fee sheet that reconciles the zero-fee goal (7 Dec 17:22 H17) with 6 Dec #5.
   - **Why:** no fee code changes.
3. **Q17 later initiatives (unmatched).**
   - **Recommended default:** leave Q17 `unanswered`.
   - **What exists:** 6 Dec #26 (preserve interfaces), 7 Dec H10 (marketing coin later go/no-go) and H09 (BTC/ETH long-term). These are recorded as related rows only; no later-initiative sequence has been chosen.
4. **Field name `answeredOn` or the existing `date`.**
   - **Recommended default:** rename `date` to `answeredOn` in the parser, type, script and tests in the same gates-01 PR.
   - **Why:** `answeredOn` says which date it is (the latest applicable row). The change is mechanical, and the parser already rejects any mixed shape.
5. **Matches made by topic (6 Dec #19–#25).**
   - **Context:** these rows carry topic names, not question IDs.
   - **Recommended default:** confirm Data providers → Q09, Chains → Q10, Private alpha → Q11, Audience → Q12, UI → Q13, Milestones → Q15, Incidents → Q16. This matches bark-recon's own record on `frontier/round4-astra-2026-12`.
   - **Weakest matches:** Q11, because the "proposed private-alpha measures" text is not in DECISIONS.md, and Q16.
6. **Partial answers.**
   - **Q07:** the answer covers appeals, not admission scope.
   - **Q12:** acquisition priority inside the groups is still open.
   - **Q05:** the legal team is engaged, but no eligibility matrix is approved.
   - **Q15:** no dates are given.
   - **Recommended default:** record each as `answered`, with the `source` row as given. Keep the open parts as open items in the frontier docs rather than holding the row back. Recording opens no fence either way.
