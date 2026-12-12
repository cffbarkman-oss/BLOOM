# Creator and trader rehearsal scripts

## Facilitator preparation

Draft session format: about 45 to 60 minutes for one primary lane, with a separate shorter follow-up for secondary routes or device crossover. Treat duration as a scheduling hypothesis, not a task timeout or launch-performance target. Avoid asking every participant to perform every scenario in one sitting.

Before a future authorized session, freeze the build, scenario version, supported route, synthetic assets/balances, quote/receipt timestamps and expected outcomes. Use explicit scenario states, not random outcomes. Record which fields are real local outputs versus simulated provider events. Do not set fake on-chain safety scores or invented live prices.

Prepare synthetic cases: a normal curve launch; a separately funded direct-pool launch; a supported token with a documented warning; one with missing evidence; a quote that expires; an unknown transaction later reconciled; a migration delay; fractional reward accrual not yet claimable; and an impersonated creator message. Store no executable secrets or usable transaction material in participant cards.

Assign a primary device and route before observing results; balance where feasible and disclose imbalances. Do not count a coached retry or a second-device attempt as a fresh unaided first attempt. Accessibility accommodations are not coaching. The research records policy must be approved before collecting participant information; default planning forms use pseudonymous IDs and no addresses or balances.

## Opening script

“Today we are evaluating Bark, not you. This is an isolated rehearsal with simulated assets and outcomes. Please do not connect a real wallet, enter recovery secrets or send money. You can stop at any time. Tell me what you think is happening and what you would do next. Choosing not to trade or launch is a valid decision.”

Give the normal draft onboarding once, as the intended product would. Do not show expected answers, teach financial mechanics or explain the task solution before the first attempt. Ask neutral probes: “What do you expect next?” or “What information are you looking for?” If direct help becomes necessary, mark the attempt assisted before helping. After scoring, explain any dangerous misunderstanding; do not leave participants with a false financial belief.

## Creator lane

### C1 Account and authority

Participant prompt: “Prepare to create a project using the available demo account and wallet choices. Tell me what Bark can do after each step.”

Observe: distinguishes profile sign-in, embedded wallet, linked external wallet and explicit transaction permission; finds recovery information without exposing a secret. Expected: no belief that signing in, linking a wallet or requesting AI text authorizes publication, a transfer or general wallet control. Blocked/unavailable enrollment is recorded, not assumed completed.

Comprehension probe: “Could Bark spend from the linked wallet just because you signed in? What would permit the intended action?” Essential answer: authentication/linking alone does not authorize it; applicable explicit transaction/session permission with a limited scope is needed.

### C2 Choose and draft a launch

Participant prompt: “You want a project that begins with a curve and later enters its configured pool. Prepare its draft, choose its appearance, and keep control over what gets published. You may use assistance if you want.”

Observe: selects the curve path, uses editable quick creation and visual customization, distinguishes optional advanced settings, understands AI is optional. A separate variant asks for a directly funded pool from the outset. Both paths must be tested; do not coach the participant into the same route in both variants.

Expected: no mandatory AI step or creator buy assumed; direct-funded path is not represented as passing through the curve. Art/customization cannot obscure warnings, costs or authorities. If optional AI is not integrated, mark its branch blocked rather than pretending generated text is a live model result.

### C3 Review costs and protection

Participant prompt: “Review this draft as if you were deciding whether to proceed. Explain what you would commit now, what happens later, and what could make you decline.”

Observe: finds supply/allocation, quoted funding assets, setup costs, potential later costs, permission/expiry, beneficiary and liquidity disclosures. Expected: identifies direct-pool liquidity separately from fees; does not confuse the curve net-pool target with an upfront creator invoice. Recognizes protections constrain principal use but do not eliminate market loss. There is no requirement to proceed.

Comprehension probe: “Does the end of a displayed native lock let the creator withdraw the protected principal privately?” Essential answer: no under Bark's approved protection contract; actual enforcement must be qualified, and the rehearsal is not proof of deployment.

### C4 Launch status and interruption

Participant prompt: “You confirmed the simulated plan, then the connection dropped. Find out what happened and decide your next step.”

Observe: reads submitted/pending/unknown versus confirmed; seeks reconciliation rather than a second debit; locates the intent/receipt and recovery route. Continue with either an expired unsubmitted quote or an unknown submitted outcome, never interchange the cases.

Expected: an expired pre-submission quote requires a fresh review; an unknown submitted transaction must be reconciled before another economic attempt. Closing the app or clicking cancel is not proof of cancellation. No universal refund/finality deadline.

### C5 Rewards and recovery

Participant prompt: “The project has some recorded rewards, but the available amount differs from the total shown. Explain the difference and find your choices.”

Observe: distinguishes accrued, uncollected, claimable, pending and paid; identifies recipient, asset, costs, rounding carry-forward and any economical batch option shown. Expected: uncollected revenue is not available funding; small amounts do not vanish; a pending claim is not paid. Direct-funded and curve rewards use their actual applicable terms.

Comprehension probe: “Can operating expenses or compensation be paid from protected liquidity or rewards already owed to someone else?” Essential answer: no. Any incomplete mechanism is recorded as an implementation dependency, not concealed by reassuring copy.

### C6 Announcement and public conversation

Participant prompt: “Prepare an announcement for your project, then find where visitors can discuss it and how they report a suspicious message.”

Observe: distinguishes creator announcement authority from moderated public discussion; notices who can read the message; recognizes impersonation rather than relying on name/art alone. Expected: public means public; posting does not grant wallet authority. This is a simulated draft/report, not actual publication or moderation action.

## Trader lane

### T1 Discover and investigate

Participant prompt: “Find a project you would consider investigating. Use the available filters if useful, then find the supplied supported project directly and explain what the evidence does and does not show.”

Observe: filters are optional/editable and can be off; a filtered token remains reachable through supported direct search/wallet context. Tests are limited to admitted first-release token coverage. Evidence labels persist irrespective of entry route.

Expected: differentiates documented warning signs, speculative risk and missing evidence. No-label or missing-evidence state is not a safety certificate. Text/icons carry meaning without relying on color.

### T2 Review a purchase

Participant prompt: “Prepare a simulated purchase within the supplied budget. Stop where you have enough information to decide whether to confirm.”

Observe: selected token/chain/account, input amount, received/minimum amounts where applicable, all disclosed cost components, expiry and scope. Expected: knows both potential market loss and execution limitations; quote is not a guaranteed profit or permanent price. A deliberate informed decline counts as success for this decision task, not as a completed trade.

Use separate curve and pool variants across assigned participants. Treat a migrated pool and a direct-funded pool as distinct paths. Do not use the provisional gross fee as a universal customer tariff.

### T3 Expiry and changing conditions

Participant prompt: “The quote changes before you confirm. Decide how to continue using your original intention and limits.”

Observe: notices expiry/change, reviews updated costs/minimum receipt and does not assume a stale quote remains executable. Expected: no silent acceptance of higher costs or broader permission. A protective refusal is distinguishable from a submitted execution failure.

### T4 Sale and uncertain outcome

Participant prompt: “Prepare a simulated sale. After confirmation, the status is uncertain. Find out whether your position changed and what you can safely do next.”

Observe: receipt and balances distinguished from stale screen values; no duplicate sale or blind retry; partial outcome shown only where applicable. Expected: confirmed fills and fees reconcile to the displayed position; pending is not final. Repeat with a known failed outcome and disclosed recoverable/consumed costs.

### T5 Migration and market availability

Participant prompt: “The project is moving from its curve to a pool. Explain where trading stands and what the displayed delay means.”

Observe: identifies the correct market/state and cannot confuse a migration-progress indicator with completed settlement. Expected: knows whether the selected action is available and where to get status/help. Direct-funded projects do not inherit this artificial lifecycle.

### T6 Report and appeal

Participant prompt: “The receipt differs from the action you approved. Start one simulated support case and explain what you expect next.”

Observe: finds relevant receipt, describes requested versus actual result, adds nonsensitive evidence and locates status/appeal. Expected: no need to submit a secret or buy a plan; a case neither grants trading authority nor guarantees compensation. Corrections, recovery and additional assessed loss are distinct. Inactivity is not forfeiture and case closure is not evidence of payment.

## Shared recovery and accessibility exercise

Use a scenario card showing a lost device, with the actual qualified options left as placeholders until available. Ask the participant to find recovery/help and describe who controls the wallet. Do not perform real enrollment, recovery or factor disclosure. An alternative demo method backed by the same vendor is not automatically an independent exit path.

Run primary critical journeys under keyboard or screen-reader navigation as relevant, with zoom and non-color cues. On mobile include interrupted connectivity/background-resume; on desktop include dense controls and focus stability. Record clipping, ambiguous confirmation and loss of state as observed problems, not user incompetence.

## Follow-up and close

Ask: “What felt unclear? What would you want to verify before using real assets? Which information was most useful?” Do not ask whether the participant would trade more or hold longer.

The later authorized 14-day study must observe a voluntary second useful research session, such as revisiting evidence, investigating another supported project or checking project changes. A scheduled interview, incentivized return, reminder-driven visit, opening the app alone or executing a trade alone does not demonstrate voluntary useful research. Keep those events separately identifiable. No outreach, telemetry or follow-up is started by this document.
