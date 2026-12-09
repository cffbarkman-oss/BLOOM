# Private alpha: metrics, willingness to pay and per-user cost

**Status:** spec draft for owner review. Docs only. Nothing here is decided until Charlie approves it in `docs/bark/context/DECISIONS.md`.
**Queue item:** `spec-alpha-wtp-metrics` (repo BLOOM, docs PR).
**Same-model review only.** Any AI review of this file is not an independent audit and does not clear anything for real funds.

What this file does:

1. Defines the alpha metrics: definition, unit, collection, denominator, retention and privacy basis.
2. Sets out the willingness-to-pay (WTP) instruments: survey wording and a two-point price test for the "Bark Pro" experiment points. **No money is collected in the alpha.**
3. Sets out per-user AI and data cost tracking. Every target is labelled **"no target set"** (owner pick O6, 9 Dec 2026 00:16).
4. Lists what stays always free, so no metric or test pushes a user away from a safety surface.

What this file does not do: set any target or price, change any fee amount, rate or split, add code, add a gate, or collect data. Nothing here starts collection. Collection waits for the legal basis in section 7.

---

## 0. Rules this rests on

| Rule | Source (read 2026-12-09) |
| --- | --- |
| Alpha measures are recorded with **no target set**. Targets come later, from real numbers. | O6, `DECISIONS.md` 9 Dec 2026 00:16 (queue text and `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` §2.9, A37–A39) |
| Willingness-to-pay pick **C2**: the private alpha stays free and measures willingness to pay ("no target set", O6). Always-free list **C5**. | `/home/bark/bark-context/DECISIONS.md`, "Owner decisions 9 Dec 2026 (morning picks A1–C7)", rows C2 (line 370) and C5 (line 373), read 2026-12-09. Also `res-revenue-model-options` §5 point 1. |
| Paid plans go on sale only when the promised capability and production pricing qualify. | Vision file `/home/bark/code/round4-prompts/BARK-VISION-2026-12-03.md`, decided row 107 (2026-10-25). |
| Experiments must not weaken warnings. Essential status, security and recovery stay reachable regardless of subscription. | Same file, line 25 (decided, optimise for comprehension). |
| No profit guarantees, trading streaks, loss-chasing prompts or urgency tricks. | Same file, line 25. |
| Trading frequency and participant profit are not measures of success. | Same file, line 204 (vision §13); `DRAFT-Q11-Q16.md` A39. |
| Undisclosed paid promotion and fabricated performance claims are banned. | `DECISIONS.md` 6 Dec #18. |
| Zero Bark fees on launch and trade is the product goal from day one (H17). It is not yet in effect: the 0.68% curve profile is under review and this item does not change it. | `DECISIONS.md` 7 Dec 17:22 (H17, pt101u); 8 Dec F1–F10 and F-all. |
| Missing evidence is never "safe". Unknown, unavailable and observed stay separate. A missing value is never shown as 0. | `CLAUDE.md` "Product honesty"; `VISION.md` principles. |
| No custody, no mainnet, no real funds. Devnet only. No new paid service or spend without Charlie's approval with an amount. | `CLAUDE.md` "Money, keys and networks". |
| Billing and paid plans are not in the alpha. Charging today is not possible: on-chain receipts need a mainnet key (blocked until the outside audit), and card billing needs a new paid service. | `res-revenue-model-options` §4 R1 (report, 2026-12-09). |
| Q14: third-party wallet-following alerts stay deferred. First-party informational alerts are allowed. | `DECISIONS.md` 6 Dec #14. |

---

## 1. What the alpha already has in code (reference only, not deployed)

The bark-recon round-3b branch has a **synthetic** product-analytics model. It is not in BLOOM and not deployed. Read with `git show origin/frontier/round3b-2026-12:<path>` on 2026-12-09:

- `packages/telemetry/src/product-events.ts`: a closed event list. Views (`home`, `launch`, `market`, `claims`, `support`), launch steps (`started`, `details_viewed`, `review_viewed`), trade-intent steps (`started`, `review_viewed`), `claim_view`, and support steps (`opened`, `request_started`). No free text, no address field in the stored record. The hour is set at ingestion, not by the client.
- `packages/telemetry/src/product-analytics.ts`: collection needs an explicit, current consent grant per subject. Missing, revoked or invalid subjects are off. A wallet pseudonym is an HMAC with a host salt. It is "still a sensitive pseudonym, not an anonymous identity".
- `packages/telemetry/src/product-metrics.ts`: counts are **absolute event counts** for a half-open UTC hour window. The denominator is "accepted product events", **not people**. Repeats are not de-duplicated. A missing or incomplete source returns `null`, not zero. The file has `target: "TODO(Q11)"` on every metric.
- `docs/privacy-data-map.md` (same branch), row `product-analytics`: disposition `review-required`, legal basis `TODO(Q05)`, and "unavailable to privacy jobs without a qualified adapter".

**Consequence for this spec:** the event list is a good starting point for counts. It cannot yet answer "unaided completion" or "return use", and nothing may be collected until section 7 is cleared.

---

## 2. Metric list

Common rules for every metric:

- **Unit and denominator are stated.** Counts are never presented as rates of people unless the denominator is people.
- **Window:** per wave (the 15 → 30 → 60 pilot waves, counted as cumulative unique participants, vision §12, line 197) and, for event counts, the explicit UTC hour window above.
- **Active user:** a pseudonymous participant with at least one accepted product event or AI call in the period: the calendar month for M12 and M13, the ISO week for M14. This is a working definition, not yet confirmed (section 2.1).
- **Unknown is not zero.** If a source or meter is missing, the report says `unknown` or `unavailable`.
- **Collection is minimised.** No wallet address, transaction, amount or free text goes into a metric. Wallet-linked data needs the consent gate in section 1 and the legal basis in section 7.
- **Every metric is labelled "no target set".**

| ID | Metric | Unit | Definition and denominator | How collected | Retention | Privacy basis and minimisation | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M01 | Invitations sent, used, expired | count, per wave and role | Invitations issued in the wave. Denominator: invitations sent. | Invite records (access measures, `DRAFT-Q11-Q16.md` A13–A18). | TODO(Q05) | Invitee contact details are personal data. Store them only in the invite store. Reports carry counts only. | no target set |
| M02 | Waitlist size and wait time | count; days from join to invite | Waitlist size at snapshot. Wait = join date to invite date, per person, then median. | Waitlist records. | TODO(Q05) | Same as M01. No waitlist reason text in reports. | no target set |
| M03 | Critical-journey starts and completions | count per journey; completion as a ratio of starts | Journeys: launch (`launch` started → review viewed), trade intent (`trade_intent` started → review viewed), claim (`claim_view`), support (`support` opened → request started). **An event ratio, not a per-person completion rate:** completions ÷ starts, both counted as accepted events, so repeats count. For trade intent, "complete" means `review_viewed` only; it does not mean a trade was made. Per-person completion is M04. | Allowlisted product events only (section 1). Consent required. | TODO(Q05) | Closed event list. No address, amount or free text. Hour set at ingestion. | no target set |
| M04 | Unaided completion | count of journeys completed without facilitator help ÷ journeys attempted, per journey | Denominator: attempts observed by a facilitator. A facilitator note records "help given: yes or no" and the step. | Facilitator note in the session (no recording). | TODO(Q05) | Facilitator note holds no personal data. No recording. | no target set |
| M05 | Scenario comprehension | correct ÷ asked, per question, per wave | Short quiz on money at risk and permissions (vision §13 "answer scenario questions about money at risk and permissions"). | Quiz answers, linked to the wave's pseudonymous participant reference (not the wallet). | TODO(Q05) | Pseudonymous reference only. | no target set |
| M06 | Return use | participants with a second useful session within 14 days ÷ participants with a first session | "Useful session" must be defined before the first wave. **Not yet defined** (unverified gap). | Needs pseudonymous linkage across sessions, consent-gated. | TODO(Q05) | This is the most linkable metric. Only with consent and only if Q05 clears it. If not cleared, report M06 as `unavailable`. | no target set |
| M07 | Defects by severity | count by severity (S1–S4) per wave | Defects logged in the tracker during the alpha. | Tracker labels. | Per tracker policy (TODO) | No personal data. Reporter names are not in reports. | no target set |
| M08 | Support cases by category | count per category per wave | Cases opened in the support trail (vision module G). | Support records, category only. | TODO(Q05) | Category only in reports. | no target set |
| M09 | Incidents by level | count by level (S1/S2 per `DRAFT-Q11-Q16.md` §3) | Incidents opened, and their level changes. | Incident log. | Per incident policy (TODO) | Summaries are redacted (`DRAFT-Q11-Q16.md` I28). | no target set |
| M10 | WTP answers by arm | count per answer per arm; share of arm respondents | Section 3. Denominator: respondents in that arm. | Survey, keyed to the pseudonymous participant reference. | TODO(Q05) | Free text is optional and redacted before storage (section 3.4). | no target set |
| M11 | Pro interest opt-ins by arm | count; share of participants shown the offer | Participants who ticked "tell me when Pro can be bought" ÷ participants shown the arm. | Waitlist record: opt-in flag and the arm shown (section 3.4). Contact detail stays in the waitlist store. | TODO(Q05) | Opt-in flag only. No contact detail in survey data. | no target set |
| M12 | AI cost per active user per month | USD per active user per month; median and 90th percentile | Token counts per AI call × the provider price in force at the call (price version recorded). Denominator: active users (common rules) in the month. | Server-side meter in the AI path, counts only. No prompt or output stored in the meter. | TODO(Q05) | Pseudonymous account reference. No prompt content. | no target set |
| M13 | Data cost per active user per month | USD per active user per month | Provider cost (RPC credits, market API units, from invoices or price pages) ÷ active users (common rules) in the month. Where a per-call count exists, allocate by call; otherwise pooled and labelled "pooled". | Provider invoices plus call counters. | TODO(Q05) | No addresses in the meter. | no target set |
| M14 | AI calls per active user per week | count, median and 90th percentile | Denominator: active users (common rules) in the ISO week. | Call counter in M12. | As M12 | As M12. | no target set |
| M15 | Cost per research session | USD per session | (M12 + allocated M13) ÷ sessions. A session is defined in the alpha protocol (not yet defined; unverified gap). | Derived from M12, M13 and session logs. | As M12 | As M12. | no target set |

**Excluded on purpose:** trading frequency, trade volume as a success measure, participant profit, leaderboards, and any measure that ranks users by money made (vision §13, A39). These would push users toward trading and away from comprehension.

### 2.1 Gaps that block the metrics as written

- **M04 needs a help signal.** The current event list has no "help requested" event. Until the facilitator note exists, M04 is not reported.
- **M06 needs a definition of "useful session"** and a legal basis for linkage.
- **"Active user" needs confirmation.** The working definition in section 2 must be confirmed in the alpha protocol before the first wave. Every per-user cost (M12–M15) depends on it.
- **M12 and M13 need a live meter and provider prices.** Neither exists in BLOOM. Per-user AI cost is **unknown** (`res-revenue-model-options` §2.2: "must be measured in the alpha before any price is set").

---

## 3. Willingness-to-pay instruments

### 3.1 Principle: no money in the alpha

- The alpha is free. No payment, card, deposit, checkout, pre-payment, deposit to a wallet or "reserve" step.
- C2 (9 Dec 2026 morning picks): nothing is charged before a payment rail is decided at the public-launch gate.
- **No fake door.** No button that looks like a purchase and does nothing. No countdown, "limited places" or other urgency copy. A fake checkout would be a misleading offer (`DECISIONS.md` 6 Dec #18; vision line 25).
- Interest is measured with a survey and an opt-in flag, never with a purchase.

### 3.2 Price test: two experiment points

Source for the two points: `res-revenue-model-options` §5 point 2 ("two tiers to test, about $15 and about $30/mo … These are experiment points, not prices").

| Arm | Monthly price shown | Assignment |
| --- | --- | --- |
| A | $15 per month | Per participant, once per wave. A keyed hash of the pseudonymous participant reference plus the wave id (a per-wave salt), so each wave gives a fresh split that can be reproduced. The key stays out of reports. |
| B | $30 per month | As A. |

Rules:

- **The arms are not prices.** Nothing is sold at either price. Both screens say so.
- **Same wording in both arms**, except the price.
- **Context is the same.** Both screens state Bark's own fee on trades and launches as the owner-approved figure (a bracketed placeholder in section 3.3 until approved; section 7, item 6), and say that Pro does not change it. Both list what is always free (section 5).
- **Not a replacement for the vision hypothesis.** Vision §7 (line 143) lists "$49/month Pro, $149/month Max as price hypotheses" (preferred, 3 Dec 2026). The $15 and $30 arms come from the report, not from the vision. The report's earlier BLOOM test points ($29/$49/$79) are **unapproved** and are not used here. Charlie picks the arms (section 8).
- **Read-out:** per arm, the counts and shares in M10 and M11, each with its denominator. Small arms do not support a claim of difference. A difference between arms is a question to discuss, not a price decision.

### 3.3 Survey wording (draft for owner approval)

Screen 1 (before the price, same in both arms):

> **Bark Pro is not for sale yet.** During the private alpha Bark takes no payment, and nothing you answer here commits you to pay.
>
> Bark Pro would add deeper research tools and a monthly research allowance. Bark's own fee on trades and launches is **[fee figure: pending owner-approved profile]**, and Pro does not change that. Network and venue fees are shown on each screen.
>
> Warnings, evidence states, recovery and support stay free, with or without Pro.

Screen 2 (price arm; the price changes):

> If Bark Pro cost **[$15 / $30] a month**, would you pay for it?
>
> - Yes, I would pay this
> - I would probably pay this
> - I am not sure
> - I would probably not pay this
> - No, I would not pay this

Screen 3 (optional, free text):

> What would make Bark Pro worth paying for to you? Please do not include wallet addresses, names or other personal details. A member of the Bark team reads your answer to remove any personal details before it is stored.

Screen 4 (opt-in, no pressure):

> Tell me when Bark Pro can be bought. Ticking this box does not commit you to anything. You can leave it unticked and still use the alpha.
>
> [ ] Tell me when Bark Pro can be bought

Rules for the wording:

- No "only", "last chance", "most people", or other urgency or social-proof claims.
- The "not sure" and "would not pay" options must be as easy to choose as "yes".
- The survey does not ask about trading size, profit, wallet balance or holdings.

### 3.4 Storage and minimisation

- Answers are keyed to the wave's pseudonymous participant reference, never to a wallet address.
- Free text is optional. Before it is stored, it is redacted for wallet addresses, names and contact details. The redaction is reviewed by a human, not only by a filter. A human therefore reads each free-text answer before storage. That is a new access path to participant text, and it is an open item in section 7 (item 1).
- **Opt-in join point (M11).** A ticked opt-in is written to the waitlist record, which holds the contact detail. At that moment the record also stores the arm the participant saw (price arm or no-price arm). No survey row carries an opt-in or a contact detail. M11 is counted per arm from the waitlist records, and only those counts (numerator and denominator) reach the report. The waitlist record is not yet specified (`DRAFT-Q11-Q16.md` §2.3, A12–A14; section 7). Its arm field and the survey store both need privacy-map rows before use.
- Survey storage is a new store. It must be added to the privacy data map before it is used. The map is bark-recon `docs/privacy-data-map.md` (gate 48); BLOOM has no privacy map until the import (I7, I9). No survey is run until that row exists and Q05 has an answer.

### 3.5 Tools

No survey vendor, sign-up or paid service is chosen by this spec. A survey tool that needs a new account, a new paid service or a third-party data transfer needs Charlie's approval with the amount first (`CLAUDE.md`). The default is a form inside the alpha app, once the UI comes later (7 Dec 16:44: UI after most backend work).

---

## 4. Per-user AI and data cost tracking (no target set)

Owner pick O6: "Metric targets are set after the first alpha cohort gives real numbers; until then metrics are recorded and labelled 'no target set'." This section records cost. It sets no ceiling, price, budget or target.

### 4.1 What is recorded

- **AI cost (M12, M14):** input and output tokens per call, the feature that made the call, and the provider price version in force. Cost in USD is derived from these. No prompt text and no model output are stored in the meter.
- **Data cost (M13):** calls and credits per provider, and provider invoice totals per month. The report used public price pages (accessed 2026-12-09) only for context, not as measured cost: Helius Free $0 (1M credits), Developer $49, Business $499, Professional $999 per month; Birdeye Lite $39 to Business $499 per month (`res-revenue-model-options` §1, §3).
- **Per-user view:** each cost is per active user per month, with the median and the 90th percentile, and with the count of active users. A user with unknown cost is counted as "unknown", not as zero.

### 4.2 What is not known

- The AI provider and its price for Bark's use are **unknown** in this repository. Nothing in BLOOM measures them.
- The per-user AI usage distribution is **unknown**. The 19 Oct study's section "Illustrative unit economics, not a forecast" (`docs/recovery/2026-10-19/06_BUSINESS_AND_COMPETITIVE_STRATEGY.md`, BLOOM, read 2026-12-09; unapproved; cited in `res-revenue-model-options` §2.2) models a stress case. With a $39 a month price, a $6,000 base cost, $15 per user of variable usage and a 3% payment cost, the modelled count is **263 paid users** to cover those modelled costs (`ceil(6000 / (39 × 0.97 − 15)) = 263`; without the 3% payment cost it would be 250). Its own base case, with a $650 base cost, $4 per user of variable usage and the same 3% payment cost, needs **20 paid users** (`ceil(650 / (39 × 0.97 − 4)) = 20`). These are illustrative scenarios with stated assumptions. They are not a threshold at which margin collapses, and they are not measured values here.

### 4.3 Caps (proposal, not set here)

`res-revenue-model-options` R9 proposes "hard per-user AI caps". A cap changes what users can do, so the cap level and its reset are an owner decision and are **not** set by this spec. Any cap must show the user that a limit was reached, and must not hide warnings, evidence states, recovery or support (section 5).

### 4.4 Reporting rule

Each wave's cost report shows: the number of active users, the median and 90th percentile, the cost per session, and a line for every unknown or unavailable input. A report with a missing meter is marked "incomplete", never summed as if complete.

---

## 5. What stays always free (C5)

These stay free in the alpha and in any later plan. No metric, experiment or plan may gate them, or make them harder to reach, to move a user toward a paid plan. The list follows C5 (9 Dec 2026 morning picks, `DECISIONS.md` line 373), vision lines 25 and 116, and the decided rows below.

| Always free | Basis |
| --- | --- |
| Warnings, identity and fee disclosures, and the "unknown / unavailable / observed" evidence states | C5; vision principles; `CLAUDE.md` product honesty. Decided. |
| The full pre-consent preview: action, asset, recipient, total possible debit, costs, minimum receipt, expiry, cancel or recovery conditions | Vision principles and line 22. Decided. |
| Recovery, support and the support trail for uncertain funding, trades, migration and claims | C5; vision line 25 ("Essential status, security and recovery remain accessible regardless of subscription"); module G. Decided. |
| Claims that are owed | Earned rights are preserved (6 Dec #5; F10 claim charges are 0 in the zero-fee profile). Decided. |
| First-party informational alerts ("your transaction finalized", "your claim is available") | C5; `DECISIONS.md` 6 Dec #14. Decided. |
| Basic trading and charting | C5 (9 Dec 2026 morning picks, row C5). Decided. |
| Creator AI assistance (optional, free) | C5 (9 Dec 2026 morning picks, row C5); BLOOM `docs/bark/context/VISION.md` line 26 ("optional free AI assistance"); round-4 vision line 116. Decided. |
| Accessibility features | `DECISIONS.md` 6 Dec #23 (accessible, dark-first, responsive). Decided. |

Rules that follow:

- **No experiment may weaken a warning, a consent step, a preview or a recovery path** (vision line 25). An A/B test that changes any of these is out of scope.
- **Missing protection never reads as safety.** A metric that falls because a user saw a warning is a success, not a problem to fix.
- **No plan may hide an always-free item** to make a paid plan look bigger. Paid plans sell depth, convenience and quotas (C2 "AI research quota"; report Q3 proposal).
- **A paid plan never gives rank, badges or trust signals** (C5, 9 Dec 2026 morning picks).
- **No paid ranking or boosts** (C6, 9 Dec 2026 morning picks). A later paid promotion is one separate, clearly labelled "Sponsored" slot, conduct-reviewed, and never in organic, trending or risk surfaces.
- **Paid plans grant no trading authority** (vision line 22; subscription, support case and wallet connection grant none).

---

## 6. Checks this spec must keep

- Every metric cites its source and has a denominator and a window.
- Every metric is labelled "no target set" until Charlie records targets (O6).
- No metric uses trading frequency or profit as a success measure (vision §13, A39).
- No wallet address, transaction, amount or free text is stored in a metric.
- No missing value is shown as 0 (unknown, unavailable and observed stay separate).
- Every store the spec adds is registered in the privacy data map before use (gate 48). The map is bark-recon `docs/privacy-data-map.md` (`origin/frontier/round3b-2026-12`). BLOOM has no privacy map yet; after the import the rule applies to the combined repo (I7, I9).

---

## 7. What must happen before any collection

Nothing in this file may be collected until these are done. Each item is an owner or legal step, not a code step:

1. **Q05 legal basis** for product analytics, survey answers and wave records (privacy map rows `product-analytics`, and any new store): purpose, basis, notice, retention term and erasure route. This includes the **human review of free-text answers** before storage (section 3.4), which is a new access path to participant text. Today it is `TODO(Q05)`.
2. **Legal answers (B9)** for the alpha's regions and participant notice (`DRAFT-Q11-Q16.md` A47). The legal questions list is `res-import-licence-inventory` §6 and `res-revenue-model-options` Q-list; Charlie sends them.
3. **Survey and meter stores** added to the privacy data map (bark-recon `docs/privacy-data-map.md`, or BLOOM's map after the import) with gate 48 green.
4. **Charlie's approval** of this spec, of the two WTP arms, and of the survey wording (section 3.3).
5. **Consent flow** in place for any linked metric (M03, M06, M10, M12).
6. **Fee copy.** The bracketed fee figure in screen 1 (section 3.3) may be filled only from an owner-approved fee profile. The 0.68% curve profile is provisional and under review (`DECISIONS.md` 7 Dec 17:22, H17). Any change to fee code needs Charlie's sign-off (F-all, 8 Dec). Until then the survey does not run.

---

## 8. Open items and unverified statements

**Decisions Charlie must make (not made here):**

- Choose the two price arms ($15 and $30 are the report's experiment points). Reconcile with the vision's $49 / $149 price hypotheses (vision line 143).
- Confirm the always-free list (section 5) against C5 and the report Q3 proposal (Q3 is not yet approved).
- Set the AI cap rule, if any (section 4.3).
- Set any target, only after the first cohort gives real numbers (O6).
- Fill the bracketed fee figure in the survey copy from an approved fee profile (section 7, item 6).

**Unverified or unknown:**

- **Coinbase One prices** are **€4.99 (Basic) and €24.99 (Preferred) per month**, from the report: `res-revenue-model-options` §1 table (line 39), summary (line 10) and the comparables line (line 56). Report R12 (line 137) says the en-us URL returned 404 and the page was read in German, so the Premium tier was truncated. Source: `https://www.coinbase.com/one`, as cited by the report (fetch date 2026-12-09). Not re-read here.
- **TradingView prices** were read here from `https://www.tradingview.com/pricing/` on 2026-12-09: €12.95, €29.95, €59.95 and €199.95. Plan names Essential, Plus and Premium appear in the page data. The report says these are annual-billing prices; the page wording for billing period was not checked here. Access date 2026-12-09.
- **Helius and Birdeye prices** are from the report (`https://www.helius.dev/pricing`, `https://birdeye.so/data-api/pricing`, accessed 2026-12-09). Not re-read here.
- **Bark's own fee on trades and launches.** The report says "Bark is already fee-free for everyone" (`res-revenue-model-options` line 97). That is **not established** here. The 0.68% curve profile is still a provisional, under-review figure (for example `phase-a/launchpad/entitlement/ACCEPTANCE-PROPOSAL.json`), and no owner-approved change has moved the product to 0%. This spec does not rely on the report's statement.
- **Per-user AI cost, AI provider price and per-user usage** are unknown (section 4.2).
- **"Unaided completion"** needs a help signal that does not exist yet (M04).
- **"Useful session"** and **"active user"** are not confirmed (section 2.1; M06, M12–M15).
- **Legal basis and retention** for every metric are `TODO(Q05)`.
- **Consumer and tax questions** (subscription withdrawal and auto-renewal, VAT on digital services, whether AI or research output is investment advice, crypto marketing rules, TradingView licence for a paid product) are open for the legal team (`res-revenue-model-options` §2.1, §2.3; R10). Not answered here.
- **Survey tool**: none chosen. No sign-up, spend or data transfer has been made.

**Sources (all read on 2026-12-09):**

- `/home/bark/code/bark-queue/reports/2026-12-09/res-revenue-model-options.md` (§§1–5, R1–R12, Q1–Q8).
- `/home/bark/code/round4-prompts/BARK-VISION-2026-12-03.md` (lines 22, 25, 107, 116, 143, 197, 204 and its section 13).
- `/home/bark/bark-context/DECISIONS.md`: "Owner decisions 9 Dec 2026 (morning picks A1–C7)", rows C2 (line 370) and C5 (line 373), and C6 (line 374); O6 (9 Dec 00:16); 6 Dec #4, #5, #14, #18, #23; 7 Dec 17:22 (H17); 8 Dec F1–F10, F-all.
- BLOOM `docs/bark/context/VISION.md` (line 26, AI assistance; line 31, "Payment does not imply expertise").
- BLOOM `docs/recovery/2026-10-19/06_BUSINESS_AND_COMPETITIVE_STRATEGY.md` (section "Illustrative unit economics, not a forecast").
- BLOOM `docs/bark/recon-import/GATE-INVENTORY.md` (row 48, privacy data map).
- bark-recon `origin/frontier/round3b-2026-12`: `docs/privacy-data-map.md` (row `product-analytics`; Q05 section), `packages/telemetry/src/product-events.ts`, `product-analytics.ts`, `product-metrics.ts`.
- BLOOM `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` (A13–A18, A34–A47, I25–I28).
- `https://www.tradingview.com/pricing/` (curl, 2026-12-09).

**Not verified by this item:** the external price pages other than TradingView, the Q05 and legal answers, and every "unknown" above. No statement in this file is cleared for real funds, and no outside audit has been done.
