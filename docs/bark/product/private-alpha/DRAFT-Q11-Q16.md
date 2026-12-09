# DRAFT for owner approval: nothing here is decided until Charlie approves it in DECISIONS.md

**Draft: private-alpha access measures (Q11) and incident rules (Q16)**

- Status: draft by T3 (queue item `spec-private-alpha-incident-texts`, 9 Dec 2026). Charlie edits and approves it (owner pick B10, 8 Dec 2026 23:10).
- Until Charlie approves this text and T3 copies the approved text into `docs/bark/context/DECISIONS.md`, Q11 and Q16 stay unanswered (owner pick D6 B, 8 Dec 2026 19:10).
- This is a docs-only draft. It changes no code, no fee amount, rate or split, and no gate.
- It is same-model review only, not an audit. Nothing here is cleared for real funds.

## How to read this

- Each rule says what it rests on, in brackets.
  - `[rests on: …]` names a dated owner decision.
  - `[new: needs Charlie]` means T3 proposes it and no owner decision covers it yet.
  - `[proposed by T3, not recovered]` means the original option text could not be found, so T3 wrote a replacement.
- Charlie can approve a rule as written, edit it or strike it.
- The questions at the end are the choices that are genuinely open.

## 1. Sources

### 1.1 What Charlie answered on 6 Dec 2026

Charlie's reply, relayed word for word by T3 (`/home/bark/code/round4-prompts/OWNER-DECISIONS-2026-12-06.md`, line 9; same bytes in `/home/bark/code/claude-review/OWNER-DECISIONS-2026-12-06.md`):

> 21 B, adopt the proposed private-alpha measures; … 24 B, gated public milestones; 25 B, eligibility and security gates with imminent user harm first in incidents; … These are product and research directions. Procurement, mainnet execution, custody and public release retain their existing approvals.

The same file, line 3, says: "Numbering follows the 26-question list sent to T3 on 6 Dec 22:2x. Charlie's letters use his own A/B/C option sets, not ours."

### 1.2 The original option text: not recovered

The A/B/C option text behind #21 and #25 was **not found**. Searched (read-only):

- `/home/bark/bark-context/CHATGPT-HISTORY-DECISIONS.md`: no match for "private alpha" or "incident".
- `/workspace/bark-research/decisions/` and `/workspace/bark-research/reports/`: these paths do not exist on netcup.
- Both copies of `OWNER-DECISIONS-2026-12-06.md` (above): they hold Charlie's picks only, not the options.
- bark-recon `docs/frontier/owner/decisions.json` on `origin/frontier/round4-astra-2026-12`: it keeps the verbatim picks ("B, adopt the proposed private-alpha measures"; "B, eligibility and security gates with imminent user harm first in incidents") and marks Q11 and Q16 unanswered under D6 B. No option text.
- BLOOM `docs/bark/` (this repo): no copy of the 26-question list.

So the full text of option B for #21 and #25 is unknown. Every rule below that goes beyond the decided rows in 1.3 is marked `[proposed by T3, not recovered]` or `[new: needs Charlie]`.

### 1.3 Older decided text this draft builds on

From the 3 Dec 2026 vision (`/home/bark/code/round4-prompts/BARK-VISION-2026-12-03.md`):

- Line 197: "[DECIDED] Private evaluation uses invitation, then a controlled waitlist. The 15 → 30 → 60 pilot waves count **cumulative unique participants**."
- Line 255: "[DECIDED] 002 | 2026-10-25 | **Private-alpha access.** Invite cohort, then controlled waitlist."
- Line 376: "[DECIDED] 123 | 2026-10-25 | **Always-on incident, moderation and recovery staffing.** Defined human coverage with specialist escalation."
- Line 206: "[DECIDED] Sampling | Report the 60-person mix from section 2 and actual participant counts. Repeated sessions do not add people. Pilot enrollment is not a paid-customer target, and a passing fixture is not a human result."
- Line 219: "[DECIDED] Operational and legal readiness | A funded customer cannot exit independently, a case lacks an accountable backup, or a product becomes available where eligibility is unresolved. A local mock or AI review is presented as independent specialist acceptance."

What the open questions actually ask (same file):

- Line 434, Q11: "Which launch business measures and six-month outcomes matter most to you? For each, what target, cohort, denominator, observation window and data source should be used?"
- Line 439, Q16: "Which risk in section 14 worries you most, and is there another concern or explicit no-go you want recorded in your own words?"

From the October planning pack in this repo (`docs/bark/production-plan/2026-10-25/baseline/sources/bloom-release-specification-and-budget-2026-10-24/`):

- `01-LAUNCH-ACCEPTANCE-AND-DESIGN.md`, line 31: "**T — first invited external tester:** an earlier, clearly labelled research/paper/social experience, using licensed or explicitly synthetic data and no real-money authority. … Proposed first wave 15 adults, then 30 and 60; total cohort mix 30 experienced traders, 15 beginners, 10 creators and 5 community organizers."
- `06-OPERATIONS-AND-READINESS.md`, line 15: "Emergency authority can pause new risk or compromised pathways immediately; it cannot seize funds, weaken a granted protection or invent new user consent. Unpause requires a recorded reason and independent approval."
- `06-OPERATIONS-AND-READINESS.md`, line 25: "Active threats to funds trigger immediate containment. Account/recovery disputes require trained humans, never an AI bot alone."
- `docs/bark/amendments/2026-10-25-launchpad-first/DECISION-REGISTER-149.json`, entries `002` and `123`: same directions as vision lines 255 and 376.

The October pack also lists pilot user gates with percentages. Under owner pick O6 (9 Dec 2026) these are **not** targets. This draft does not adopt them.

### 1.4 Gap this draft closes

`/home/bark/code/bark-queue/reports/2026-12-08/res-launchpad-readiness-gaps.md`, finding G4: "Private alpha: measures unwritten, zero invite/waitlist code". Its recommendation 3 asks for the measures to be written and for a ruling on "whether Q11's recon meaning (business metrics) and #21 (alpha access) are one question or two". Owner pick O6 settled that: two questions. This draft writes the access measures only.

## 2. Q11: private-alpha access measures

These are access measures only (O6). Metric targets are a separate question and are not set here.

### 2.1 What the alpha is

- **A1.** The private alpha is an evaluation, not a product release. It is not the first public product and must never be described as one. [rests on: 6 Dec #24; vision line 219]
- **A2.** It runs on devnet and localnet only. There are no real funds, no mainnet transactions and no custody. [rests on: 7 Dec 16:44 #2; 7 Dec 17:26 #3; 8 Dec evening B1]
- **A3.** Real funds, even small capped amounts, are not allowed in the alpha until the outside security audit is done and Charlie approves. [rests on: 7 Dec 16:44 #2]
- **A4.** Bark Research and market data shown in the alpha is either real public read-only data with its source and observation time, or synthetic data labelled as synthetic. Missing data shows as unknown, never as safe. [rests on: 6 Dec #4; VISION principles; vision line 206]
- **A5.** Fees in the alpha follow the 0% default as configuration only. This draft changes no fee code. [rests on: 7 Dec 23:15 Q13; 8 Dec F1, F-all]

### 2.2 Who takes part

- **A6.** The alpha has three waves: 15, then 30, then 60 people. The counts are cumulative unique people. A returning person never counts twice. [rests on: vision line 197, decided 26 Oct 2026]
- **A7.** The full cohort follows the approved pilot mix: 30 experienced traders, 15 beginners, 10 creators and 5 community organizers. Each wave keeps roughly the same proportions. [mix rests on: VISION.md "Target users"; per-wave proportions are new: needs Charlie]
- **A8.** Participants are adults. [rests on: vision line 160 for financial services and the October "15 adults" proposal; applying it to a devnet alpha is new: needs Charlie, see question 6]
- **A9.** Each participant has one role in the mix. A person may use other parts of the alpha, but counts once, under the role they joined with. [new: needs Charlie]

### 2.3 Invitation, then a controlled waitlist

- **A10.** Wave 1 is invitation only. Charlie, or a person Charlie names, issues every invitation. An agent may draft a list but never issues an invitation. [invite-first rests on: vision line 255; who issues is new: needs Charlie]
- **A11.** An invitation is for one named person and one role. It can be used once. It expires if unused. Charlie sets the expiry when issuing. [proposed by T3, not recovered]
- **A12.** After wave 1, new places come from a controlled waitlist. Joining the waitlist grants nothing. [rests on: vision lines 197, 255]
- **A13.** The waitlist is ordered by the role the cohort still needs, then by the time the person joined. Charlie can admit a person out of order and the reason is recorded. [new: needs Charlie, see question 3]
- **A14.** A wave opens only when Charlie opens it. No wave opens automatically. [rests on: 6 Dec #24 gated milestones]

### 2.4 Wallets

- **A15.** The alpha uses external wallets only. Participants connect their own wallet. There is no embedded wallet in the alpha. [rests on: 6 Dec #16]
- **A16.** Bark never holds, sees or rebuilds a participant's key or seed phrase. A wallet connection grants no trading authority. Every transaction needs the participant's own signature. [rests on: VISION principles; 8 Dec evening B1]
- **A17.** Bark builds devnet transactions only. Before building one, it checks the cluster. If the cluster is not devnet, it refuses. [rests on: AGENTS.md devnet rule; applying the genesis-hash check to participant sessions is new: needs Charlie]
- **A18.** Bark asks participants to use a wallet that they keep only for the alpha. This keeps their real holdings and mainnet history away from the alpha. [new: needs Charlie, see question 5; supports 6 Dec #4 "minimise unrelated wallet history"]
- **A19.** Bark's own capped devnet test wallet is never used to fund participants. Participants get devnet SOL from public faucets. [rests on: 6 Dec #3 (cap, no auto top-up); funding route is new: needs Charlie]

### 2.5 What a participant sees before joining

- **A20.** Before joining, the participant sees one plain notice and agrees to it. The notice says:
  1. This is a private test of Bark. It is not the real product.
  2. It runs on Solana devnet. Devnet tokens have no value. No real money is used.
  3. Some data is synthetic. Synthetic data is always labelled.
  4. Missing information is shown as "unknown". "Unknown" never means "safe".
  5. Use a wallet that you keep only for this test. Bark never asks for your seed phrase. Anyone who asks for it is not Bark.
  6. What Bark records about you, why, and how to ask for a copy or deletion.
  7. How to leave at any time, and what happens to your data when you leave.
  8. Who to contact, and how to report a problem or a suspicious link.
  9. The conduct list, and that you can appeal a lasting penalty.

  [items 2–4 rest on: 7 Dec 16:44 #2, VISION principles; items 5 and 9 rest on: 6 Dec #16, #18, 8 Dec evening B11; the notice as a whole is proposed by T3, not recovered]
- **A21.** Bark records which version of the notice each participant agreed to. If the notice changes, the participant agrees again before the next session. [new: needs Charlie]
- **A22.** Every transaction still shows the full preview before consent: action, asset, recipient, total possible debit, costs, minimum receipt, expiry and cancel or recovery conditions. Each is labelled "devnet". [rests on: VISION principles]

### 2.6 Granting, pausing and removing access

- **A23.** Access has four states: invited, active, paused and removed. Every change of state records who made it, when, and why. [proposed by T3, not recovered]
- **A24.** Charlie, or a person Charlie names, grants access. An agent never grants or restores access. [rests on: 7 Dec 16:44 #2 (Charlie named human up to devnet); 6 Dec #9]
- **A25.** Access may be paused for one participant, one role, one wave or the whole alpha. A pause uses the smallest scope that stops the problem. [new: needs Charlie]
- **A26.** A pause never takes a participant's assets and never blocks them from using their own wallet outside Bark. [rests on: VISION principles (independent exit); October ops line 15]
- **A27.** A protective action needs one reviewer-verified piece of hard evidence. Examples: hide a link, add a warning, pause one account. A lasting penalty, such as removal, needs two independent items and stays appealable. [rests on: 8 Dec evening B11; 6 Dec #18]
- **A28.** Speed, wallet size or buying early alone is never a reason to pause or remove anyone. [rests on: 6 Dec #18]
- **A29.** A participant may leave at any time. Leaving ends access and frees the place only for a new person. The leaver still counts in the cumulative total. [leaving rests on: VISION principles; counting rests on: vision line 197]
- **A30.** A removed participant is told the reason and how to appeal, unless telling them would put other users at risk. [new: needs Charlie]

### 2.7 What is logged

- **A31.** Bark logs: invitation issued, used or expired; waitlist join and admission; notice version agreed; role and wave; each access state change with who, when and why; each devnet transaction with signature, slot, finality and observation time; support cases; incident records. [transaction fields rest on: 6 Dec #4; the rest is proposed by T3, not recovered]
- **A32.** Bark never logs keys, seed phrases, signed-but-unsent transactions or secrets. It keeps as little unrelated wallet history as possible. [rests on: AGENTS.md secrets rule; 6 Dec #4]
- **A33.** How long logs are kept, and who may read them, waits for the legal team's answer. Until then, only Charlie and the people he names can read participant logs. [retention rests on: 6 Dec #10 (legal team, Q05); access rule is new: needs Charlie]

### 2.8 The named human

- **A34.** Charlie is the named human for the alpha: accountable owner, reviewer and payments owner up to devnet. [rests on: 7 Dec 16:44 #2; 6 Dec #9]
- **A35.** No agent is ever the only on-call backup. Agents may watch, triage and draft. They do not decide access, appeals or unpauses. [rests on: 6 Dec #9; October ops line 25 "never an AI bot alone"]
- **A36.** Whether a second named human must exist before the first invitation is open. See question 1. [new: needs Charlie]

### 2.9 Metrics: recorded, no target set

- **A37.** The alpha records these measures, per wave and per role, with actual participant counts:
  - invitations sent, used and expired; waitlist size and wait time;
  - completion of each critical journey without help;
  - answers to scenario questions about money at risk and permissions;
  - whether a participant comes back for a second useful research session;
  - defects found, by severity; support cases; incidents.

  [the measures come from vision lines 203–206 and October `01-LAUNCH-ACCEPTANCE-AND-DESIGN.md` line 43; recording them rests on: O6]
- **A38.** Every one of these measures is labelled **"no target set"**. No pass mark is applied to any of them until Charlie sets targets from the first cohort's real numbers. [rests on: O6 (9 Dec 2026 00:16)]
- **A39.** Trading frequency and participant profit are not used as measures of success. [rests on: vision line 204]

### 2.10 Leaving the alpha: exit criteria to the next gated milestone

The alpha ends, and the next milestone may start, only when all of these hold. Meeting them does not start anything by itself. Charlie decides.

- **A40.** All three waves have run, or Charlie has closed the alpha early with a recorded reason. [rests on: vision line 197; 6 Dec #24]
- **A41.** No S1 or S2 incident (section 3.1) is open. Every S1 and S2 incident has a published record (section 3.6). [new: needs Charlie]
- **A42.** The recovery cases have been run with participants: an unknown outcome, a failed migration, a claim that is too small to pay out. Each ended in the right state. [rests on: 6 Dec #7; vision roadmap "deterministic mock … recovery"; 8 Dec R1–R5 zero-amount claim drill]
- **A43.** Every measure in A37 has real numbers, and Charlie has set targets for the next milestone. [rests on: O6]
- **A44.** If the next milestone uses real funds: the outside security audit is done, a payments owner and an independent approver are named, and named human coverage is in place. [rests on: 7 Dec 16:44 #2; 6 Dec #9]
- **A45.** The legal team has answered for every region and service the next milestone covers. [rests on: 6 Dec #10; 8 Dec evening B9]
- **A46.** Charlie records the go decision as a dated entry in DECISIONS.md. [rests on: 6 Dec #24; 7 Dec 16:44 #6]

What the next milestone is (a real-funds private beta or the public launchpad) is open. See question 4.

### 2.11 Legal gate

- **A47.** Pick B9 says legal answers gate "anything that makes the repository or product public (private alpha onward)". So the private alpha itself does not start until the legal team has answered for the alpha's regions and its participant notice. [rests on: 8 Dec evening B9; 6 Dec #10]

## 3. Q16: incident rules

Scope: these are incident rules. They are not Charlie's own ranking of the risks in vision section 14 or his own no-go list, which is what bark-recon's Q16 literally asks (vision line 439). See question 8.

### 3.1 Severity levels

| Level | Meaning | Examples |
| --- | --- | --- |
| **S1: imminent user harm** | Someone can lose funds, keys, safety or private data now, or the harm is already happening. | A phishing or wallet-draining link is live in a project chat. A preview shows the wrong recipient or amount. Bark builds a transaction for the wrong cluster. A secret or key is exposed. The system retries an attempt whose outcome is unknown. Doxxing or threats are in progress. |
| **S2: serious, harm not yet happening** | Bark shows something false that could lead to harm, or a safety path is broken. | Missing evidence is shown as safe. Synthetic data appears without its label. A venue program change is detected. A claim or recovery path fails without a loss. Ledger and chain records disagree. Personal data reaches the wrong person, with no sensitive data. |
| **S3: degraded** | A feature is down or slow, and it says so honestly. | Stale data labelled stale. A devnet RPC outage shown as "unavailable". Charts slow. |
| **S4: minor** | No effect on safety or truth. | Wording, layout, a broken help link. |

- **I1.** Devnet does not lower the level. A participant's real wallet can still be drained by a phishing link, and a devnet bug in a preview would be a mainnet bug later. [new: needs Charlie]
- **I2.** When in doubt between two levels, use the higher one. [proposed by T3, not recovered]

[the four levels and examples are proposed by T3, not recovered; "imminent user harm" as the top class rests on: 6 Dec #25]

### 3.2 Ordering rule: imminent user harm first

- **I3.** S1 comes before everything else, including other incidents, releases and planned work. [rests on: 6 Dec #25]
- **I4.** Within one level, harm that cannot be undone comes before harm that can. Then more people before fewer. [new: needs Charlie]
- **I5.** Contain first, explain later. Stop the harm before finding the cause. [rests on: October ops line 25 "Active threats to funds trigger immediate containment"]
- **I6.** Keeping a feature running, or keeping an incident quiet, never comes before user safety. [rests on: 6 Dec #25; VISION principles]

### 3.3 Who is paged and who decides

- **I7.** Charlie is the incident lead and decides up to devnet. He is paged for every S1 and S2. [rests on: 7 Dec 16:44 #2; 6 Dec #9]
- **I8.** Agents watch, detect and triage. They draft the incident record, the user wording and a fix. They may apply only the automatic pauses listed in 3.4. [new: needs Charlie]
- **I9.** An agent is never the only on-call backup. An agent never unpauses anything, never decides an appeal and never publishes a statement on its own. [rests on: 6 Dec #9; October ops line 25]
- **I10.** Account and recovery disputes are handled by a human. [rests on: October ops line 25]
- **I11.** Response times are not set in this draft. [new: needs Charlie]
- **I12.** Before any real funds: a second named human, a payments owner and an independent approver are in place. [rests on: 6 Dec #9; 7 Dec 16:44 #2]

### 3.4 Eligibility and security gates that pause launches, trades or claims

A gate pauses the smallest scope that stops the harm: one token, one venue, one feature, one participant or the whole alpha.

Eligibility gates (no access while any one fails):

- **G1.** No valid invitation or waitlist admission. [rests on: vision line 255]
- **G2.** The current participant notice has not been agreed. [new: needs Charlie]
- **G3.** The legal team has not answered for the participant's region or for the service. The service stays off for that region. [rests on: 6 Dec #10; 8 Dec evening B9; vision line 219]
- **G4.** The participant is paused or removed. [rests on: A23–A27]

Security gates (pause automatically, then page Charlie):

- **G5.** The cluster check fails. All transaction building stops. [rests on: AGENTS.md devnet rule]
- **G6.** A venue program change is detected on real read data. That venue shows "unavailable: venue program changed" until a reviewed decoder update. [rests on: 6 Dec #4; 8 Dec evening A8]
- **G7.** A secret or key may be exposed. Signing with the capped test wallet stops, and the secret is replaced. [rests on: AGENTS.md secrets rule]
- **G8.** Ledger and chain records disagree for a launch or a claim. Claims for that launch stop until the records agree. [new: needs Charlie]
- **G9.** A transaction attempt has an unknown outcome. Retry of that attempt is blocked (3.5). [rests on: 6 Dec #7; 8 Dec evening B2]
- **G10.** A reported link is verified as phishing or wallet-draining. The link is hidden at once. [rests on: 8 Dec evening B11; 6 Dec #18]
- **G11.** Any open S1. The affected launches, trades or claims stop. [rests on: 6 Dec #25]

Rules for every pause:

- **I13.** A pause never takes funds, never weakens a protection already granted and never invents consent. [rests on: October ops line 15]
- **I14.** A pause never blocks a user's own exit. Their wallet still works outside Bark. [rests on: VISION principles]
- **I15.** Unpausing needs a recorded reason and Charlie's approval. Whether a second approver is needed is open. See question 2. [rests on: October ops line 15; second approver is new: needs Charlie]

### 3.5 User wording for "Outcome unknown. Don't retry."

The status line is fixed by 6 Dec #7: **"Outcome unknown. Don't retry."** The rest is draft wording. [status line rests on: 6 Dec #7; the rest is proposed by T3, not recovered]

While unknown:

> **Outcome unknown. Don't retry.**
> We can't yet tell if your [buy / sell / claim] went through.
> Sending it again could make it happen twice.
> Still open: [quantity] [token], up to [total possible cost] (devnet).
> We are checking. We will tell you here when we know.

When Bark has proved the attempt can no longer land **and** did not execute (the validity window has passed, checked at finality, and there is no matching transaction on your address in that window):

> **This attempt did not go through, and it can no longer go through.**
> Nothing was taken for it.
> Still open: [quantity] [token], about [current cost] (devnet).
> You can place a new order. You will review and confirm it again.

[rests on: 6 Dec #7; 8 Dec evening B2]

When it executed successfully:

> **This attempt went through.**
> Here is your receipt: [receipt link].
> Don't send it again.

When it reached the network but failed (for example, the price moved past your slippage limit):

> **This attempt reached the network but failed.**
> Only the network fee was charged (devnet). Nothing else changed.
> You can place a new order. You will review and confirm it again.

[proposed by T3, not recovered]

- **I16.** Expiry alone is never enough to show the second message. [rests on: 6 Dec #7]
- **I17.** A new order always needs fresh consent with a full preview. [rests on: 6 Dec #7; VISION principles]
- **I18.** Translations of this wording are checked by a human before use. [rests on: vision line 172 (money and recovery copy verified by humans)]

### 3.6 What is recorded and published after an incident

Recorded, for every S1 and S2:

- **I19.** A timeline: when it started, was found, was contained and was fixed. [proposed by T3, not recovered]
- **I20.** The level, and any change of level, with the reason. [proposed by T3, not recovered]
- **I21.** Every decision, pause and unpause, with who, when and why. [rests on: October ops line 15]
- **I22.** Who was affected and what they saw. The cause. The fix and its PR. Follow-up items. [proposed by T3, not recovered]
- **I23.** Raw evidence stays outside the repository. A redacted summary goes into the repository through a docs PR. [rests on: 8 Dec R6–R11 (same rule for rehearsal evidence)]
- **I24.** The record never calls something safe when it is only unknown. [rests on: VISION principles]

Published:

- **I25.** Affected participants are told directly, in plain words, as soon as containment allows. [new: needs Charlie]
- **I26.** All participants see a short redacted summary after every S1 or S2. [new: needs Charlie, see question 7]
- **I27.** Nothing about an incident is published outside the alpha until the legal team has answered. [rests on: 8 Dec evening B9]
- **I28.** A summary names no participant and contains no personal data. [rests on: 6 Dec #4 (minimise wallet history); new beyond that: needs Charlie]

## 4. Questions for Charlie

Each question has three options and a recommendation. Answers go into DECISIONS.md as a dated entry. After that, T3 updates this draft or replaces it.

**Question 1. Is a second named human needed before the first invitation?** (rules A36, I7–I12)
6 Dec #9 says "named human coverage before live operations" and "no agent may be the only on-call backup". The alpha is devnet, but its participants use real wallets.

- A. Yes. A second named human is in place before the first invitation.
- B. No. Charlie alone covers the whole devnet alpha. A second human is needed before real funds.
- C. Charlie alone covers wave 1 (15 people), with the automatic pauses in 3.4. A second named human is in place before wave 2 opens.

Recommendation: **C.** Wave 1 is small and devnet-only. The automatic pauses stop the worst S1 cases (phishing links, wrong cluster, retries) while Charlie is unavailable. A real backup exists before the cohort doubles.

**Question 2. Who approves an unpause?** (rule I15)
The October pack says "Unpause requires a recorded reason and independent approval."

- A. Charlie alone, with a recorded reason.
- B. Charlie plus a second named human.
- C. Charlie decides, with a recorded reason. A fresh review session checks the fix first. That review is recorded as same-model review, not as an independent approval. A second human approver is needed before real funds.

Recommendation: **C.** It keeps the rule honest (an agent is not an independent approver) without blocking a devnet alpha on a person who does not exist yet.

**Question 3. How is the waitlist ordered?** (rule A13)

- A. First come, first served.
- B. The role the cohort still needs first, then join time. Charlie may admit out of order with a recorded reason.
- C. Charlie picks each person by hand.

Recommendation: **B.** It fills the approved mix without making Charlie pick every person.

**Question 4. What is the next gated milestone after the devnet alpha?** (section 2.10)

- A. The first public product (standalone launchpad) directly.
- B. A private beta with real funds and per-person caps, after the outside audit. Then the public launchpad.
- C. Decide after the first cohort's numbers.

Recommendation: **B** as the shape, with caps and timing set later. It tests real-money recovery with small exposure before anything public. Nothing about it starts without the audit and a dated decision.

**Question 5. Which wallets may participants use?** (rule A18)

- A. Any external wallet, including their main one.
- B. Any external wallet, but Bark asks participants to use one kept only for the alpha, and says why.
- C. Only wallets from a short list Bark has tested.

Recommendation: **B.** It keeps real holdings away from alpha links and keeps unrelated wallet history out of Bark's logs (6 Dec #4), without blocking anyone.

**Question 6. Which eligibility checks apply to a devnet alpha?** (rules A8, G3)

- A. Adults only, and region checks from the legal team before the first invitation.
- B. Adults only. Region checks only once real funds are involved.
- C. No eligibility checks while everything is devnet.

Recommendation: **A.** Pick B9 already gates the private alpha on legal answers, so the region check costs nothing extra. Adults only matches the October tester proposal.

**Question 7. What is published after an S1 or S2 incident?** (rules I25–I27)

- A. Tell only the participants who were affected.
- B. Tell affected participants directly, and give all participants a short redacted summary.
- C. B, plus a public post-incident note.

Recommendation: **B.** Participants learn what went wrong, and nothing goes public before the legal team has answered (B9).

**Question 8. Does this incident text answer bark-recon's Q16?** (section 3)
bark-recon's Q16 asks which risk worries Charlie most and whether he has an explicit no-go "in your own words" (vision line 439). That is not the same as incident rules. O6 split Q11 the same way.

- A. Split Q16 in two. These incident rules answer the incidents part. Charlie's own risk ranking and no-go list stay open for him to write.
- B. Treat these incident rules as the full answer to Q16.
- C. Charlie ranks the six risks in vision section 14 now, and these rules are added to that.

Recommendation: **A.** It matches O6, keeps D6 B honest, and does not put words in Charlie's mouth.

## 5. Not covered here

- Metric targets for the alpha or for later milestones (O6).
- Any fee amount, rate or split (7 Dec 17:22; 8 Dec F-all).
- Code for invitations, the waitlist, gates or incident tooling. BLOOM gets docs only until the bark-recon import (8 Dec 11:27). The build spec (`spec-alpha-invite-waitlist`, proposed in `res-launchpad-readiness-gaps`) waits for Charlie's approval of this draft.
- Dates. No date is promised.
