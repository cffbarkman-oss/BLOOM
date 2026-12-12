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
| Willingness-to-pay pick **C2**: the private alpha stays free and measures willingness to pay ("no target set", O6). The first paid product is a "Bark Pro" subscription, "tested at about $15 and $30 a month". Always-free list **C5**. | `/home/bark/bark-context/DECISIONS.md`, "Owner decisions 9 Dec 2026 (morning picks A1–C7)", rows C2 (line 370) and C5 (line 373), read 2026-12-09; same rows in BLOOM `docs/bark/context/DECISIONS.md` lines 370 and 373 (read 2026-12-09). Also `res-revenue-model-options` §5 point 1. |
| Pro-interest pick **K1**: "the 'interested in Bark Pro' opt-in is a separate, purpose-specific record with its own privacy-map row and notice; the alpha waitlist stays access-only. Settled together with legal Q05." | BLOOM `docs/bark/context/DECISIONS.md` line 386, "Owner decisions 9 Dec 2026 (afternoon picks K1–K10)", read 2026-12-09. |
| Paid plans go on sale only when the promised capability and production pricing qualify. | Vision file `/home/bark/code/round4-prompts/BARK-VISION-2026-12-03.md`, decided row 107 (2026-10-25). |
| Experiments must not weaken warnings. Essential status, security and recovery stay reachable regardless of subscription. | Same file, line 25 (decided, optimise for comprehension). |
| No profit guarantees, trading streaks, loss-chasing prompts or urgency tricks. | Same file, line 25. |
| Trading frequency and participant profit are not measures of success. | Same file, line 204 (vision §13); `DRAFT-Q11-Q16.md` A39. |
| Undisclosed paid promotion and fabricated performance claims are banned. | `DECISIONS.md` 6 Dec #18. |
| Zero Bark fees on launch and trade is the product goal from day one (H17). Owner pick **F1 (B)** makes **0% the approved default in every profile**; 0.68% is kept only as a named "under review" profile and is never shown as the default. The implementing fee PR has not merged yet: repository files still carry the 0.68% hypothesis (for example `phase-a/launchpad/entitlement/ACCEPTANCE-PROPOSAL.json` line 7) until that PR merges with Charlie's sign-off (F-all). This item changes no fee code. | `DECISIONS.md` 7 Dec 17:22 (H17, pt101u); 8 Dec F1 (B) (BLOOM `docs/bark/context/DECISIONS.md` line 255) and F-all (line 266), read 2026-12-09. |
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
- **Active user:** a pseudonymous participant with a current consent grant and at least one accepted product event or metered AI call in the period: the calendar month for M12 and M13, the ISO week for M14. This is a working definition, not yet confirmed (section 2.1).
- **Consent and coverage.** Product events (M03, M16, and the sessions behind M06 and M15) are collected only with a current consent grant (section 1). There is no event total for participants without consent. Two kinds of total are reported unlinked: provider invoice totals, and the AI and data meter totals. For participants without a current consent grant, the meters keep only running sums per calendar month (and per ISO week for M14), with no per-call row and no participant reference; per-call rows with a pseudonymous reference exist only for consented participants (ST2). That these unlinked sums need no consent is a **proposal, pending Q05** (section 7, item 1), not a settled legal position; until Q05 answers, nothing is collected. Per-user figures (M06, and the per-user views of M12–M14) are computed only over participants with a current consent grant. Each per-user figure carries a coverage line: "covers N of M active participants". N is the consented active users. M is the participants whose access state was `active` in the window, from the access records (`DRAFT-Q11-Q16.md` A23, A31), which need no analytics consent. Cost from participants without consent is never spread over consented users; it stays in the unlinked total.
- **Withdrawal.** A participant who withdraws consent is left out of every window that starts after the withdrawal. Data already collected about them goes through the Q05 erasure route (section 7, item 1). Reports already published hold counts only and are not rewritten.
- **Unknown is not zero.** If a source or meter is missing, the report says `unknown` or `unavailable`.
- **Collection is minimised.** No wallet address, transaction, amount or free text goes into a metric. Wallet-linked data needs the consent gate in section 1 and the legal basis in section 7.
- **Every metric is labelled "no target set".**

| ID | Metric | Unit | Definition and denominator | How collected | Retention | Privacy basis and minimisation | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M01 | Invitations sent, used, expired | count, per wave and role | Invitations issued in the wave. Denominator: invitations sent. | Invite records (access measures, `DRAFT-Q11-Q16.md` A13–A18). | ST6 (section 2.2) | Invitee contact details are personal data. Store them only in the invite store. Reports carry counts only. | no target set |
| M02 | Waitlist size and wait time | count; days from join to invite | Waitlist size at snapshot. Wait = join date to invite date, per person, then median. | Waitlist records. | ST6 | Same as M01. No waitlist reason text in reports. | no target set |
| M03 | Critical-journey starts and completions | count per journey; completion as a ratio of starts | Journeys: launch (`launch` started → review viewed), trade intent (`trade_intent` started → review viewed), claim (`claim_view`), support (`support` opened → request started). **An event ratio, not a per-person completion rate:** completions ÷ starts, both counted as accepted events, so repeats count. For trade intent, "complete" means `review_viewed` only; it does not mean a trade was made. Per-person completion is M04. | Allowlisted product events only (section 1). Consent required. | ST1 | Closed event list. No address, amount or free text. Hour set at ingestion. | no target set |
| M04 | Unaided completion | count of journeys completed without facilitator help ÷ journeys attempted, per journey | Denominator: attempts observed by a facilitator. A facilitator note records "help given: yes or no" and the step. | Facilitator note in the session (no recording). | ST7 | Facilitator note holds no personal data. No recording. | no target set |
| M05 | Scenario comprehension | correct ÷ asked, per question, per wave | Short quiz on money at risk and permissions (vision §13 "answer scenario questions about money at risk and permissions"). | Quiz answers, linked to the participant's pseudonymous reference (not the wallet). | ST3 | Pseudonymous reference only. | no target set |
| M06 | Return use | participants with a second useful session within 14 days ÷ participants with a first session | "Useful session" must be defined before the first wave. **Not yet defined** (unverified gap). Consented participants only, with the coverage line (common rules). | Needs pseudonymous linkage across sessions, consent-gated. | ST1 | This is the most linkable metric. Only with consent and only if Q05 clears it. If not cleared, report M06 as `unavailable`. | no target set |
| M07 | Defects by severity | count by severity (S1–S4) per wave | Defects logged in the tracker during the alpha. | Tracker labels. | ST9 | No personal data. Reporter names are not in reports. | no target set |
| M08 | Support cases by category | count per category per wave | Cases opened in the support trail (vision module G). | Support records, category only. | ST9 | Category only in reports. | no target set |
| M09 | Incidents by level | count by level (S1/S2 per `DRAFT-Q11-Q16.md` §3) | Incidents opened, and their level changes. | Incident log. | ST9 | Summaries are redacted (`DRAFT-Q11-Q16.md` I28). | no target set |
| M10 | WTP answers by arm | count per answer per arm; share of arm respondents | Section 3. Denominator: respondents in that arm. Read out by the wave of first exposure (section 3.2). | Survey store, keyed to the pseudonymous participant reference. | ST3; free text ST4 | Free text is optional and redacted before storage (section 3.4). | no target set |
| M11 | Pro interest opt-ins by arm | count per arm; share of the arm's participants who reached screen 4 | **Numerator:** opt-ins per arm, counted from the Pro-interest record (ST5, section 3.4). **Denominator:** participants per arm who reached screen 4, counted from the survey exposure rows (ST3, section 3.4), which have no opt-in field. The two sides meet only as per-arm counts, never row by row. If either store is missing, the share is `unavailable`. Read out by the wave of first exposure. | Numerator: Pro-interest record. Denominator: survey exposure rows. | ST5 (numerator); ST3 (denominator) | Contact detail only in the Pro-interest record. No opt-in or contact detail in survey data. Reports carry counts only. | no target set |
| M12 | AI cost per active user per month | USD in total; USD per consented active user per month, median and 90th percentile | Token counts per AI call × the provider price in force at the call (price version recorded). **Total:** all metered calls in the month, unlinked. **Per-user view:** consented active users (common rules) only, with the coverage line. | Server-side meter in the AI path, counts only. No prompt or output stored in the meter. | ST2 | Pseudonymous account reference only for consented participants. No prompt content. | no target set |
| M13 | Data cost per active user per month | USD in total; USD per consented active user per month, median and 90th percentile | **Total:** provider cost in the month (RPC credits, market API units, from invoices or price pages), unlinked (no consent needed: proposal, pending Q05; common rules). **Per-user view:** where a per-call count exists, provider cost is allocated to each consented active user by their calls; the distribution covers consented active users only, with the coverage line. Calls by participants without consent, and cost with no per-call count, stay in the total as "unallocated" and are never spread over consented users. | Provider invoices plus call counters. | ST2 | No addresses in the meter. | no target set |
| M14 | AI calls per active user per week | count in total; per consented active user, median and 90th percentile | **Total:** all metered calls in the ISO week, unlinked. **Per-user view:** consented active users (common rules) in the ISO week, with the coverage line. | Call counter in M12. | ST2 | As M12. | no target set |
| M15 | Cost per research session | USD per session, per calendar month | **One population: consented active users** (common rules). **Numerator:** their AI cost (the M12 per-user view, summed over them) plus their allocated data cost (the M13 per-user view, summed over them) in the month. **Denominator:** research sessions by the same consented active users in the same month. The result carries the coverage line "covers N of M active participants". It never uses the unlinked AI total or unallocated data cost, and says "excludes cost from participants without consent and unallocated data cost". A missing input makes the result "incomplete", never a smaller number. "Research session" is not yet defined (section 2.1); until it is, M15 is `unavailable`. | Derived from the M12 and M13 per-user meters and consent-gated session counts. | ST2; the result is an aggregate (ST8) | As M12. | no target set |
| M16 | Feature usage: views per surface | count per surface per wave; share of all accepted view events | Accepted `page_view` and `screen_view` events for each surface in the closed list `home`, `launch`, `market`, `claims`, `support` (bark-recon `packages/telemetry/src/product-events.ts:4`, `:7–8`). **Denominator: accepted view events in the wave, not people.** Repeats count. A missing or incomplete source is `unavailable`, not 0. | Allowlisted product events only (section 1). Consent required. | ST1 | Closed surface list. No dynamic path, label or user-supplied name. | no target set |

**Excluded on purpose:** trading frequency, trade volume as a success measure, participant profit, leaderboards, and any measure that ranks users by money made (vision §13, A39). These would push users toward trading and away from comprehension.

### 2.1 Gaps that block the metrics as written

- **M04 needs a help signal.** The current event list has no "help requested" event. Until the facilitator note exists, M04 is not reported.
- **M06 needs a definition of "useful session"** and a legal basis for linkage.
- **"Active user" needs confirmation.** The working definition in section 2 must be confirmed in the alpha protocol before the first wave. Every per-user cost (M12–M15) depends on it.
- **M15 needs a definition of "research session"** in the alpha protocol, and a consent-gated way to count it. The current event list has no session event. Until both exist, M15 is `unavailable`.
- **M12 and M13 need a live meter and provider prices.** Neither exists in BLOOM. Per-user AI cost is **unknown** (`res-revenue-model-options` §2.2: "must be measured in the alpha before any price is set").

### 2.2 Retention per store (proposal, pending Q05 and Charlie's approval)

Every period below is a **proposal, pending Q05 and Charlie's approval**. None is in force. Until Q05 answers, nothing is collected (section 7), and `DRAFT-Q11-Q16.md` A33 applies to participant logs (only Charlie and the people he names can read them). Bark-recon already has a per-store knob for this: each privacy-map row has a `retention.<row>.seconds` key, and the map says each key "has **no default duration**" (bark-recon `docs/privacy-data-map.md`, read at `368be4b0` on 2026-12-09). The periods below are the values proposed for those keys once the stores exist.

| Store | Holds | Proposed retention | Privacy-map row |
| --- | --- | --- | --- |
| ST1 Product events | Allowlisted events, ingestion hour, optional wallet HMAC pseudonym, for consented participants | 90 days after the wave's report is published, then deleted. | Existing recon row `product-analytics` (`retention.product-analytics.seconds`, `review-required`, `TODO(Q05)`). |
| ST2 AI and data meters | For consented participants: per-call rows (token counts, feature, price version, provider call counts) with a pseudonymous account reference. For participants without consent: running sums per calendar month and per ISO week only, with no per-call row and no participant reference (section 2, common rules) | 90 days after the wave's report is published, then deleted. Provider invoices are business records and follow accounting rules, not this table. | New row needed. |
| ST3 Survey and quiz answers, and survey exposure rows | Fixed-choice answers, quiz answers, arm shown, "reached screen 4", pseudonymous participant reference | Until the alpha ends, plus 90 days, so arms can be read out across waves; then deleted. | New row needed. |
| ST4 Free-text answers | Redacted text only. Unredacted text waits in a review queue and is never stored | Unredacted text: deleted unread if not reviewed within 7 days. Redacted text: 90 days after the wave's report is published. | New row needed (same row as ST3 or its own; Q05 decides). |
| ST5 Pro-interest record (K1) | Participant reference, arm shown, opt-in time, contact detail. Two purposes only: one "Bark Pro can be bought" message, and per-arm opt-in counts for M11 (counts only). Never joined to ST3 or any other store by participant reference (section 3.4) | Until the one "Bark Pro can be bought" message is sent, or 12 months after opt-in, whichever is first. Deleted at once when the participant withdraws. | New row needed, its own (K1). |
| ST6 Waitlist and invite records | Contact detail, role, join, invite, use and expiry times, access-state history (A23) | Contact detail: 30 days after the person leaves the waitlist or the alpha, or 90 days after the alpha ends, whichever is first. Access-state history without the contact detail: as Q05 sets (A33). | New row needed. |
| ST7 Facilitator notes (M04) | Journey, step, "help given: yes or no"; no personal data | Until the alpha ends, plus 90 days. | New row needed only if Q05 finds the notes linkable. |
| ST8 Aggregate counts in wave reports | Counts and derived values only, no participant reference | Kept for the life of the project. | None (no personal data). |
| ST9 Defect tracker, support records, incident log | Their own records; the metrics take only counts by severity, category or level, which go to ST8 | Not set by this spec. The defect tracker holds no participant data. Support records follow recon row `support` (`retention.support.seconds`, `retain-history`, `TODO(Q05)`). Incident records follow `DRAFT-Q11-Q16.md` §3.6 (I23: raw evidence outside the repository). | Their own rows. |

---

## 3. Willingness-to-pay instruments

### 3.1 Principle: no money in the alpha

- The alpha is free. No payment, card, deposit, checkout, pre-payment, deposit to a wallet or "reserve" step.
- C2 (9 Dec 2026 morning picks): nothing is charged before a payment rail is decided at the public-launch gate.
- **No fake door.** No button that looks like a purchase and does nothing. No countdown, "limited places" or other urgency copy. A fake checkout would be a misleading offer (`DECISIONS.md` 6 Dec #18; vision line 25).
- Interest is measured with a survey and an opt-in flag, never with a purchase.

### 3.2 Price test: two experiment points

Source for the two points: owner pick **C2** (9 Dec 2026 morning picks, BLOOM `docs/bark/context/DECISIONS.md` line 370, read 2026-12-09): Bark Pro is "tested at about $15 and $30 a month". The report proposed the same points (`res-revenue-model-options` §5 point 2: "two tiers to test, about $15 and about $30/mo … These are experiment points, not prices").

| Arm | Monthly price shown | Assignment |
| --- | --- | --- |
| A | $15 per month | **Once per participant, for the whole alpha.** A keyed hash of the pseudonymous participant reference only (no wave id), so a participant who stays across waves always gets the same arm, and the split can be reproduced. The key stays out of reports. |
| B | $30 per month | As A. |

**Each participant takes the survey once**, in the first wave in which it is offered to them. Waves are cumulative (`DRAFT-Q11-Q16.md` A6; vision line 197), so a participant from wave 1 is not surveyed again in wave 2 or 3 and never sees the other price.

Rules:

- **The arms are not prices.** Nothing is sold at either price. Both screens say so.
- **Same wording in both arms**, except the price.
- **Context is the same.** Both screens state Bark's own fee on trades and launches as the owner-approved figure (a bracketed placeholder in section 3.3 until the F1 fee PR merges; section 7, item 6), and say that Pro does not change it. Both list what is always free (section 5).
- **C2 sets the arms, and replaces the vision hypothesis for this test.** Vision §7 (line 143) lists "$49/month Pro, $149/month Max as price hypotheses" (preferred, 3 Dec 2026). C2 (9 Dec 2026) is newer and sets the test points at about $15 and $30 a month, so this test uses C2's points, not the vision's. The report's earlier BLOOM test points ($29/$49/$79) are **unapproved** and are not used here.
- **Read-out:** per arm, by the wave of first exposure (the wave in which the participant took the survey), the counts and shares in M10 and M11, each with its denominator. The all-waves figure is the sum over those waves; nobody is counted twice. Small arms do not support a claim of difference. A difference between arms is a question to discuss, not a price decision.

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
> **This does not change your access or your place in the alpha.**
>
> If you tick the box, Bark keeps a separate record with your alpha participant reference, the price you were shown, the time you ticked the box and the contact detail you type below. Bark uses it for two things only: to send you one message when Bark Pro can be bought, and to count how many people ticked the box at each price (counts only). It is never linked to your survey answers. It is kept until that message is sent, or for 12 months, whichever comes first. You can withdraw at any time **[withdrawal route: set with Q05]**, and the record is then deleted. It is not added to the alpha waitlist and is never used to decide who gets in.
>
> [ ] Tell me when Bark Pro can be bought
>
> Contact detail: [ ____________ ]

The contact detail is typed in on this screen. It is not copied from the invite or waitlist records. The notice text, the 12-month period and the withdrawal route are proposals, pending Q05 and Charlie's approval (section 2.2, ST5; section 7).

Rules for the wording:

- No "only", "last chance", "most people", or other urgency or social-proof claims.
- The "not sure" and "would not pay" options must be as easy to choose as "yes".
- The survey does not ask about trading size, profit, wallet balance or holdings.

### 3.4 Storage and minimisation

- Answers are keyed to the participant's pseudonymous reference, never to a wallet address. The reference is one per participant for the whole alpha, so the arm (section 3.2) stays the same across waves.
- Free text is optional. Before it is stored, it is redacted for wallet addresses, names and contact details. The redaction is reviewed by a human, not only by a filter. A human therefore reads each free-text answer before storage. That is a new access path to participant text, and it is an open item in section 7 (item 1).
- **Pro-interest record (ST5, K1).** A ticked opt-in creates one record in its own store: participant reference, arm shown, opt-in time and the contact detail typed on screen 4. It is a separate, purpose-specific record with its own privacy-map row and its own notice (screen 4). It has **two purposes only**: one "Bark Pro can be bought" message, and the per-arm opt-in counts for M11 (counts only). Its legal basis is settled together with Q05 (K1). **ST5 is never joined to ST3, or to any other store, by participant reference.** The reference is kept only so a participant has at most one record and can withdraw it. Nothing in it is copied into the waitlist or invite records, and they never read it.
- **The waitlist stays access-only.** It is ordered only by the role the cohort still needs, then join time (`DRAFT-Q11-Q16.md` A13), never by Pro interest, a WTP answer or an arm (K1; C2 "The private alpha stays free"; C5).
- **Exposure rows (ST3).** When screen 4 is shown, the survey store writes one exposure row: participant reference, arm, "reached screen 4". The row has no opt-in field. M11 takes its denominator from these rows and its numerator from ST5, as per-arm counts only.
- No survey row carries an opt-in or a contact detail.
- **Withdrawal.** Withdrawing from the Pro-interest record deletes it. Withdrawing analytics consent follows the common rules in section 2.
- Survey storage (ST3, ST4) and the Pro-interest record (ST5) are new stores. Each must be added to the privacy data map, in its own row, before it is used. The map is bark-recon `docs/privacy-data-map.md` (gate 48); BLOOM has no privacy map until the import (I7, I9). No survey is run until that row exists and Q05 has an answer.

### 3.5 Tools

No survey vendor, sign-up or paid service is chosen by this spec. A survey tool that needs a new account, a new paid service or a third-party data transfer needs Charlie's approval with the amount first (`CLAUDE.md`). The default is a form inside the alpha app, once the UI comes later (7 Dec 16:44: UI after most backend work).

---

## 4. Per-user AI and data cost tracking (no target set)

Owner pick O6: "Metric targets are set after the first alpha cohort gives real numbers; until then metrics are recorded and labelled 'no target set'." This section records cost. It sets no ceiling, price, budget or target.

### 4.1 What is recorded

- **AI cost (M12, M14):** input and output tokens per call, the feature that made the call, and the provider price version in force. Cost in USD is derived from these. No prompt text and no model output are stored in the meter. Per-call rows are kept only for consented participants; for everyone else only the running sums are kept (ST2, section 2.2).
- **Data cost (M13):** calls and credits per provider, and provider invoice totals per month. The report used public price pages (accessed 2026-12-09) only for context, not as measured cost: Helius Free $0 (1M credits), Developer $49, Business $499, Professional $999 per month; Birdeye Lite $39 to Business $499 per month (`res-revenue-model-options` §1, §3).
- **Per-user view:** each cost is per consented active user per month, with the median and the 90th percentile, and with the coverage line "covers N of M active participants" (section 2, common rules). The unlinked total is reported beside it. A user with unknown cost is counted as "unknown", not as zero.

### 4.2 What is not known

- The AI provider and its price for Bark's use are **unknown** in this repository. Nothing in BLOOM measures them.
- The per-user AI usage distribution is **unknown**. The 19 Oct study's section "Illustrative unit economics, not a forecast" (`docs/recovery/2026-10-19/06_BUSINESS_AND_COMPETITIVE_STRATEGY.md`, BLOOM, read 2026-12-09; unapproved; cited in `res-revenue-model-options` §2.2) models a stress case. With a $39 a month price, a $6,000 base cost, $15 per user of variable usage and a 3% payment cost, the modelled count is **263 paid users** to cover those modelled costs (`ceil(6000 / (39 × 0.97 − 15)) = 263`; without the 3% payment cost it would be 250). Its own base case, with a $650 base cost, $4 per user of variable usage and the same 3% payment cost, needs **20 paid users** (`ceil(650 / (39 × 0.97 − 4)) = 20`). These are illustrative scenarios with stated assumptions. They are not a threshold at which margin collapses, and they are not measured values here.

### 4.3 Caps (proposal, not set here)

`res-revenue-model-options` R9 proposes "hard per-user AI caps". A cap changes what users can do, so the cap level and its reset are an owner decision and are **not** set by this spec. Any cap must show the user that a limit was reached, and must not hide warnings, evidence states, recovery or support (section 5).

### 4.4 Reporting rule

Each wave's cost report shows: the unlinked totals, the number of consented active users with the coverage line, the median and 90th percentile, the cost per session, and a line for every unknown, unavailable or unallocated input. A report with a missing meter is marked "incomplete", never summed as if complete.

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

1. **Q05 legal basis** for product analytics, survey answers and wave records (privacy map rows `product-analytics`, and any new store), and for the **Pro-interest record** (ST5; K1 settles its legal basis together with Q05; two purposes: one "Bark Pro can be bought" message and per-arm opt-in counts for M11): purpose, basis, notice, retention term (section 2.2 proposals) and erasure route, including the erasure route for a participant who withdraws consent (section 2). This includes the **human review of free-text answers** before storage (section 3.4), which is a new access path to participant text. Today it is `TODO(Q05)`.
2. **Legal answers (B9)** for the alpha's regions and participant notice (`DRAFT-Q11-Q16.md` A47). The legal questions list is `res-import-licence-inventory` §6 and `res-revenue-model-options` Q-list; Charlie sends them.
3. **Survey, Pro-interest (ST5) and meter stores** added to the privacy data map, each in its own row (bark-recon `docs/privacy-data-map.md`, or BLOOM's map after the import), with gate 48 green.
4. **Charlie's approval** of this spec, of the survey wording and screen 4 notice (section 3.3), and of the retention proposals (section 2.2). The two arms are set by C2 (section 3.2).
5. **Consent flow** in place for any linked metric (M03, M06, M10, M12–M14, M16), including withdrawal.
6. **Fee copy.** The bracketed fee figure in screen 1 (section 3.3) may be filled only from an owner-approved fee profile. F1 (B) (8 Dec, BLOOM `DECISIONS.md` line 255) makes 0% the approved default in every profile; 0.68% is only a named "under review" profile (H17) and must never be shown as the default. Repository files still carry 0.68% (`phase-a/launchpad/entitlement/ACCEPTANCE-PROPOSAL.json` line 7) until the F1–F10 implementing PR merges with Charlie's sign-off (F-all, 8 Dec, line 266). Until that PR merges, the figure stays a placeholder and the survey does not run.

---

## 8. Open items and unverified statements

**Decisions Charlie must make (not made here):**

- Approve or change the retention proposals in section 2.2, together with the Q05 answer.
- Confirm the always-free list (section 5) against C5 and the report Q3 proposal (Q3 is not yet approved).
- Set the AI cap rule, if any (section 4.3).
- Set any target, only after the first cohort gives real numbers (O6).
- Fill the bracketed fee figure in the survey copy from an approved fee profile (section 7, item 6).

**Unverified or unknown:**

- **Coinbase One prices** are **€4.99 (Basic) and €24.99 (Preferred) per month**, from the report: `res-revenue-model-options` §1 table (line 39), summary (line 10) and the comparables line (line 56). Report R12 (line 137) says the en-us URL returned 404 and the page was read in German, so the Premium tier was truncated. Source: `https://www.coinbase.com/one`, as cited by the report (fetch date 2026-12-09). Not re-read here.
- **TradingView prices** were read here from `https://www.tradingview.com/pricing/` on 2026-12-09: €12.95, €29.95, €59.95 and €199.95. Plan names Essential, Plus and Premium appear in the page data. The report says these are annual-billing prices; the page wording for billing period was not checked here. Access date 2026-12-09.
- **Helius and Birdeye prices** are from the report (`https://www.helius.dev/pricing`, `https://birdeye.so/data-api/pricing`, accessed 2026-12-09). Not re-read here.
- **Bark's own fee on trades and launches.** The report says "Bark is already fee-free for everyone" (`res-revenue-model-options` line 97). That is only half right. Owner pick F1 (B) (8 Dec, BLOOM `docs/bark/context/DECISIONS.md` line 255) makes 0% the approved default in every profile and keeps 0.68% only as a named "under review" profile. But the implementing fee PR has not merged (F-all, line 266): repository files still carry the 0.68% hypothesis (`phase-a/launchpad/entitlement/ACCEPTANCE-PROPOSAL.json` line 7, read 2026-12-09), and no product is live. So 0% is the approved default, not yet the implemented one. This spec keeps the fee figure as a placeholder (section 7, item 6).
- **Per-user AI cost, AI provider price and per-user usage** are unknown (section 4.2).
- **"Unaided completion"** needs a help signal that does not exist yet (M04).
- **"Useful session"**, **"research session"** and **"active user"** are not confirmed (section 2.1; M06, M12–M15).
- **Legal basis** for every store is `TODO(Q05)`. **Retention periods** are proposals only (section 2.2), pending Q05 and Charlie's approval.
- **Consumer and tax questions** (subscription withdrawal and auto-renewal, VAT on digital services, whether AI or research output is investment advice, crypto marketing rules, TradingView licence for a paid product) are open for the legal team (`res-revenue-model-options` §2.1, §2.3; R10). Not answered here.
- **Survey tool**: none chosen. No sign-up, spend or data transfer has been made.

**Sources (all read on 2026-12-09):**

- `/home/bark/code/bark-queue/reports/2026-12-09/res-revenue-model-options.md` (§§1–5, R1–R12, Q1–Q8).
- `/home/bark/code/round4-prompts/BARK-VISION-2026-12-03.md` (lines 22, 25, 107, 116, 143, 197, 204 and its section 13).
- `/home/bark/bark-context/DECISIONS.md`: "Owner decisions 9 Dec 2026 (morning picks A1–C7)", rows C2 (line 370) and C5 (line 373), and C6 (line 374); O6 (9 Dec 00:16); 6 Dec #4, #5, #14, #18, #23; 7 Dec 17:22 (H17); 8 Dec F1–F10, F-all.
- BLOOM `docs/bark/context/DECISIONS.md`: F1 (B) (line 255) and F-all (line 266), C2 (line 370), C5 (line 373) and K1 (line 386, "Owner decisions 9 Dec 2026 (afternoon picks K1–K10)").
- BLOOM `phase-a/launchpad/entitlement/ACCEPTANCE-PROPOSAL.json` (line 7, the 0.68% curve hypothesis).
- BLOOM `docs/bark/context/VISION.md` (line 26, AI assistance; line 31, "Payment does not imply expertise").
- BLOOM `docs/recovery/2026-10-19/06_BUSINESS_AND_COMPETITIVE_STRATEGY.md` (section "Illustrative unit economics, not a forecast").
- BLOOM `docs/bark/recon-import/GATE-INVENTORY.md` (row 48, privacy data map).
- bark-recon `origin/frontier/round3b-2026-12`: `docs/privacy-data-map.md` (rows `product-analytics` and `support`; the "no default duration" rule for `retention.<row>.seconds`; Q05 section), `packages/telemetry/src/product-events.ts` (lines 4, 7–8), `product-analytics.ts`, `product-metrics.ts`. The privacy map and `product-events.ts` were re-read at `368be4b0` on 2026-12-09.
- BLOOM `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` (A6, A13–A18, A23, A31, A33, A34–A47, §3.6 I23, I25–I28).
- `https://www.tradingview.com/pricing/` (curl, 2026-12-09).

**Not verified by this item:** the external price pages other than TradingView, the Q05 and legal answers, and every "unknown" above. No statement in this file is cleared for real funds, and no outside audit has been done.
