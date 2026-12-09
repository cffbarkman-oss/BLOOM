# Launch conduct enforcement with corroboration: spec

Queue item `spec-conduct-enforcement`, written 9 Dec 2026. **Spec only. No code is changed by this document**, in BLOOM or in bark-recon. It changes no fee amount, rate or split (7 Dec 17:22 H17, 8 Dec F-all).

| Fact | Value |
| --- | --- |
| Why | `res-launchpad-readiness-gaps` (queue report, 8 Dec 2026), gaps G5 and G6: conduct enforcement against token and launch targets is stuck at `policy-pending (Q04)`; several listed grounds have no taxonomy entry; the "speed, wallet size or buying early alone" rule is not encoded anywhere. |
| Code read | bark-recon `origin/frontier/round3b-2026-12` at `821ddd97` (9 Dec 2026, the recon trunk), with `git show` only. Nothing was built or run. Every `path:line` below is at that commit. |
| Owner decisions applied | 5 Dec N9; 6 Dec #4, #5, #12, #14, #17, #18, #24, #25; 7 Dec 16:44 #2; 7 Dec 23:15 Q2, Q6 (b); 8 Dec 11:27; 8 Dec 19:10 D1-D5, I1, I2, F9, F-all; 8 Dec 23:10 A5, B9, B11, C. |
| Where the code goes | New feature work goes to BLOOM after the bark-recon import (7 Dec 23:15 Q6 b). The paths in section 7 are recon paths; after the root-level import they are the same in BLOOM (8 Dec I1). |

Same-model review only; not an audit; nothing here is cleared for real funds.

Words used below:

- **Ground**: one named reason in the moderation taxonomy (`MODERATION_GROUNDS`).
- **Evidence item**: one captured piece of evidence with its own digest.
- **Protective action**: an effect that shields users and is easy to undo: hide a link, hide a post, show a warning, throttle reports.
- **Lasting penalty**: an effect on a person or project that stays until an appeal or a correction removes it: delisting, a posting ban, a launch ban (Q-C7), loss of the right to report.
- **Trading fact**: anything that describes only how, when or how much someone traded or holds (see CE-I1).

## 1. What the code does today (as read, not run)

1. **Grounds.** Six grounds exist: `spam`, `harassment`, `threatening-content`, `prohibited-link`, `impersonation-report`, `scam-report` (`packages/community/src/types.ts:71-73`). The wire schema repeats the same list by hand (`packages/api/src/wire-moderation.ts:74`).
2. **Policy areas and targets.** The workspace has a `launch-conduct` policy area and accepts `token` and `launch` targets (`packages/community/src/moderation-workspace.ts:9-10`).
3. **Token and launch targets have no effect.** Every decision on a `token` or `launch` target is recorded as `escalated: policy-pending (Q04)` (`moderation-workspace.ts:14`, `:199-208`). Replay refuses any other result for those targets (`:315-317`). `active()` returns nothing for them (`:587-588`), so `isRemovedFromListings` never fires for a token or launch (`:597-599`).
4. **Evidence is opaque.** A report carries up to 32 opaque evidence ids (`moderation-workspace.ts:173-181`). The workspace never fetches evidence (`:74`). Only the count is shown in the case view (`:391`).
5. **No corroboration provider.** The attribution evidence port says "No provider implemented" (`packages/community/src/attribution.ts:10`). Every attribution is `verification: unknown` (`attribution.ts:21`). Social labels can only say `reported-not-verified` (`packages/community/src/social-types.ts:4-9`).
6. **Heuristics are advisory.** `abuse.ts` raises signals such as `lookalike-domain`, `address-poisoning`, `room-raid` and `new-account-raid`, explicitly "not reports of verified misconduct" (`packages/community/src/abuse.ts:9-16`). `market-intel` detects lookalike tokens with named rules (`packages/market-intel/src/lookalike.ts:1-13`).
7. **Reviewer roster denies by default.** `ReviewerAssignment` is a port with no default assignments (`packages/community/src/moderation.ts:203-212`). An appeal reviewer must pass `independent()` (`moderation-workspace.ts:457-465`). So no appeal can be decided until a host wires a roster (Q06).
8. **Native anti-snipe controls stay off.** `checkPlannerOptions` calls `requireDecision("Q04")` for any enabled control, including `native-fee-decay` (`packages/frontier-solana/src/conduct.ts:26-35`). `requireDecision` always throws (`packages/frontier-gates/src/decisions.ts:24-26`). Recording Q04 as answered does not switch these on.
9. **Register.** `ASSUME-Q04-NONE` says "no conduct rule active; controls built off" (`docs/frontier/ASSUMPTIONS.md:15`). Q04 is still `unanswered` in `docs/frontier/decisions.json:6`. gates-01 owns that register update (8 Dec D1-D5), not this spec.
10. **Listings.** Delisting has four reasons: `owner-request`, `listing-policy`, `source-unavailable`, `administrative` (`packages/market/src/listing.ts:7`). A listing appeal cannot restore a listing; restoration is a separate correction (`packages/market/src/listing-workflow.ts:9-19`).
11. **Policy version is pinned on replay.** A stored decision must carry exactly the current `MODERATION_WORKSPACE_POLICY_VERSION` (`moderation-workspace.ts:15`, `:281`). A later version bump would make every existing journal fail replay and the workspace would go `unavailable` (`:428`). CE-R3 covers this.

Two framings of Q04 must be reconciled (report G6). bark-recon's frontier README frames Q04 as the concentrated-start and sniping policy plus launch conduct (`docs/frontier/README.md:213`). The 6 Dec #18 answer is the published conduct list plus the rule that speed, wallet size or buying early alone is never misconduct. This spec covers the conduct list and that rule only. It does **not** approve any native anti-snipe control: those stay off (item 8 above; 6 Dec #14 defers sniper execution; 8 Dec F9 says no decaying anti-sniper fee in v1 and sniper protection is solved without fees). Any later control must still meet CE-I1.

## 2. The published list, mapped to grounds

Rests on 6 Dec #18 (the list and "corroborated enforcement") and 8 Dec evening B11 (the evidence threshold).

Rules for the table:

- **CE-G1.** Only the grounds in this table can lead to a conduct effect on a token, launch, post or profile. `scam-report` stays a community label but cannot by itself support a conduct effect; a reviewer must re-file the case under a listed ground. (6 Dec #18: enforcement is against the published list.)
- **CE-G2.** New grounds are **appended** to `MODERATION_GROUNDS`. No ground is renamed or removed, because replay validates every stored `reasonCode` against that list (`moderation-workspace.ts:184`, `:270-271`). (Engineering rule; keeps history replayable, 8 Dec I2 spirit.)
- **CE-G3.** `prohibited-link` keeps its current community meaning (a link the policy does not allow). Phishing gets its own ground, so a link that is merely not allow-listed is never shown as phishing. (6 Dec #18; VISION: keep fact and interpretation distinct.)
- **CE-G4.** A heuristic signal (`abuse.ts`, `lookalike.ts`) may route a case to a reviewer. It is never an evidence item and never counts toward B11's thresholds. (B11 needs "reviewer-verified" evidence; `abuse.ts:9` says signals are not verified misconduct.)

| # | Published list item | Ground (status) | Evidence that proves it (hard evidence) | Protective action (1 reviewer-verified item) | Lasting penalty (2 independent items) |
| --- | --- | --- | --- | --- | --- |
| L1 | Phishing or wallet-draining link | `phishing-link` (new) | The link as stored in Bark's own journal, **plus** a reviewer capture of where it leads (digest, time) showing it asks for a seed phrase or private key, or asks for a signature or transaction that moves assets other than what it claims. A match against a lookalike of a protected host is a signal only (CE-G4). The reviewer never connects a wallet and never signs anything (standing no-signing rule). | Hide the link (CE-E1); warn on the token or launch page if the link was posted there. | Posting ban on the account; delisting if attributable to the creator (Q-C3). |
| L2 | Impersonation | `impersonation-report` (existing) | For Bark staff or a Bark project: Bark's own role records show the account holds no such role, and the post claims it. For outside parties: off-platform identity cannot be checked yet (`attribution.ts:10`), so that evidence is `unavailable` (Q-C5). A lookalike token name or symbol alone is a signal, not proof (CE-G4). | Label or hide the post; warning on the token page. | Posting ban; delisting if attributable to the creator (Q-C3). |
| L3 | Fake official announcement | `impersonation-report` (existing, sub-type `fake-announcement`) | The announcement as stored in Bark's journal, and Bark's role records showing the author is not the creator or Bark. Announcements already require the creator role (`moderation.ts:43-47`), so on Bark this mostly arises in chat or social posts. | Hide the post; warning on the affected token page. | Posting ban. |
| L4 | Undisclosed paid promotion | `undisclosed-paid-promotion` (new) | Both: (a) the promotional post with no disclosure, and (b) proof of payment from the project to the promoter: a public on-chain transfer (signature, slot, finality, observation date, 6 Dec #4) or the promoter's own statement on Bark. Off-platform posts: Q-C5. | Label the post "undisclosed paid promotion (reviewer-verified)"; warning on the token page. | Posting ban for the promoter; delisting only if the creator paid (Q-C3). |
| L5 | Fabricated performance claim | `fabricated-performance-claim` (new) | The claim as stored on Bark, **plus** Bark's own observed data that contradicts it (source, slot, observation time, coverage, 6 Dec #4). If Bark's data is `unknown` or `unavailable`, the claim cannot be verified either way: it stays `reported`, never "fabricated" and never "true". | Label the post "claim contradicted by observed data"; warning on the token page. | Posting ban; delisting if the creator made the claim (Q-C3). |
| L6 | Threats | `threatening-content` (existing) | The post as stored in Bark's journal. | Hide the post at once. | Posting ban. |
| L7 | Doxxing | `doxxing` (new) | The post as stored in Bark's journal. The reviewer records only that private personal data is present and of what kind. The data itself is never copied into case notes, reasons, labels or notices. | Hide the post at once. | Posting ban. |
| L8 | Targeted harassment | `harassment` (existing) | Two or more posts in Bark's journal aimed at the same person. | Hide the posts. | Posting ban. |
| L9 | Spam | `spam` (existing) | Repeated content in Bark's journal (the `repeated-content` signal points at it; the journal records are the evidence). | Hide the posts; slow mode for the account. | Posting ban. |
| L10 | Coordinated raid | `coordinated-raid` (new) | Journal records showing several accounts posting the same or near-same content in one room within a short window, verified by a reviewer as coordinated. The `room-raid` and `new-account-raid` signals only route the case. | Hide the posts; slow mode on the room. | Posting bans on the coordinating accounts. |
| L11 | Appeals abuse | `appeals-abuse` (new) | Reports or appeals with evidence the reviewer finds fabricated, or many duplicate reports against one target from linked accounts. | Throttle new reports from that account. | Loss of the right to file reports. **Never** removes a person's own free appeal against an action on their own content (6 Dec #12). |

Each ground's test (the "Evidence" column) is written into the code as a named predicate with a version, as `conduct.ts:3-10` already shapes (`predicateRef`, `evidenceRequirementsRef`).

## 3. Evidence and corroboration states

Rests on B11 (8 Dec evening) and 6 Dec #18. Missing evidence never implies safety (VISION; CLAUDE.md "Product honesty").

### 3.1 Evidence item

- **CE-S1.** Every evidence item has: `id`, `kind` (closed list), `source`, `capturedAt`, `digest` (sha256 of the captured bytes), `subjectRef`, `derivedFrom` (ids, may be empty), `state`, and, once checked, `verifiedBy`, `verifiedAt`, `groundTest` (predicate id and version). (B11 "reviewer-verified".)
- **CE-S2.** `source` is one of: `bark-journal` (first-party, hash-chained), `bark-observed-data`, `onchain-public-read`, `reviewer-capture`, `reporter-supplied`, `external-unverified`. `external-unverified` can never be verified until a trusted provider is approved (Q-C5). (`attribution.ts:10`; 6 Dec #4.)
- **CE-S3.** Item states are separate and never merged:
  - `reported`: supplied, not yet checked.
  - `reviewer-verified`: one reviewer opened it, checked it against the ground's test, and recorded the result with the digest.
  - `rejected`: a reviewer checked it and it does **not** meet the test.
  - `unavailable`: it cannot be checked now (fetch failed, link dead, provider missing, data unknown). `unavailable` is never `rejected` and never `verified`. (VISION: unknown, unavailable and observed stay distinct.)
- **CE-S4.** A reviewer who is the reporter, the affected person, or the creator of the target project cannot verify an item in that case. This reuses `hasConflict` (`moderation-workspace.ts:257-259`). (6 Dec #17 independence.)

### 3.2 Case corroboration level

- **CE-S5.** A case's level is computed from its items, never typed in by hand:
  - `reported`: no verified item.
  - `reviewer-verified`: at least one verified item.
  - `independently-corroborated`: at least two verified items that are independent (CE-S6).
- **CE-S6.** Two items are **independent** only if all hold:
  1. their digests differ;
  2. neither lists the other (directly or through a chain) in `derivedFrom`;
  3. they are not both `reporter-supplied` by the same reporter or by linked reporter accounts;
  4. they are not two captures of the same underlying post, link or transaction (two screenshots of one message are one item).
  5. they do not belong to the same **ground proof**. When a ground's test needs several records together, all the records that together meet the test count as **one** item. This covers every "plus" or "both" test in the table: L1's link plus the reviewer capture of where it leads, L2's and L3's post plus Bark's role record, L4's post plus the proof of payment, L5's claim plus the observed data that contradicts it. It also covers the multi-record tests: L8's two or more posts at one person, L9's repeated content, L10's records from several accounts, L11's duplicate reports. The parts of one ground proof are one item even when each part has its own digest (CE-S1) and a different `source` (CE-S2). A lasting penalty needs a second item that is independent of that one under rules 1 to 4 and that a reviewer verifies against the same ground's test on its own (for harassment: a separate set of posts at a separate time, not a third post in the same thread). (B11: a lasting penalty needs more than a protective action, so one proof split into parts must not reach the lasting bar.)
  Who must verify each of the two items is Q-C1.
- **CE-S7.** Trading facts never count toward the level (CE-I1).

### 3.3 B11 thresholds

- **CE-S8.** A protective action needs a case at `reviewer-verified` or higher. (B11.)
- **CE-S9.** A lasting penalty needs a case at `independently-corroborated`. (B11.)
- **CE-S10.** Every lasting penalty is appealable. The person gets one free independent appeal plus correction of material error (6 Dec #12, B11). The existing rules carry over: only the affected person appeals (`moderation-workspace.ts:321`), the appeal reviewer is not the decider, the reporter or the appellant (`:325-326`), and an overturn stops the effect in the same journal append (`:405-407`, `:590`).
- **CE-S11.** Protective actions are appealable under the same one-appeal rule. (Existing code allows an appeal on any decision, `:537-552`; 6 Dec #12 for listing pages.)
- **CE-S12.** A report alone (level `reported`) has **no public effect** on a token, launch or profile. A public warning is a protective action, so it needs a verified item first. (B11.)
- **CE-S13.** If the ground's test cannot be run because data is `unknown` or `unavailable`, the case stays at its current level. It is never closed as "no misconduct found" on that basis, and never shown as "checked, clean". (VISION; 5 Dec N9 spirit: unattributed never reads as safe.)

### 3.4 Lasting penalties and the published list

- **CE-S14 (new: needs Charlie, Q-C6).** Recommended: a lasting penalty may only cite conduct that happened after the conduct-list version in force was shown to that person (for a creator, accepted at launch). Protective actions apply regardless, because they protect users from imminent harm (6 Dec #25: imminent user harm first). 6 Dec #18 says the list is published but says nothing about timing, so the timing rule itself is a new choice.
- **CE-S15.** The public conduct page text is not written here. Anything that makes the list public waits for the legal answers (8 Dec evening B9).

## 4. The invariant: speed, wallet size or buying early alone is never misconduct

Rests on 6 Dec #18 ("Speed, wallet size or buying early alone never counts as misconduct"). The readiness report found no code that encodes it (G6).

- **CE-I1 (trading facts).** These evidence kinds are **trading facts**: trade timing (slot, block, seconds after open, position among the first buyers), trade size, number of trades, wallet balance, share of supply held, priority fee or tip paid, RPC or relay used, and any score or label computed only from these. The kind list is closed and lives next to the ground predicates.
- **CE-I2 (never alone).** No ground predicate may be satisfied by trading facts alone. A case whose verified items are all trading facts stays at level `reported` and allows **no** action, protective or lasting.
- **CE-I3 (zero weight, pending Q-C2).** Removing every trading-fact item from a case never changes its level or the actions it allows. (Recommended reading of "alone"; see Q-C2.)
- **CE-I4 (no hidden route).** No ranking, warning, label, throttle or listing rule may use trading facts to produce a conduct effect, including the abuse heuristics and any later anti-snipe control. An anti-snipe control that limits early buying (if Charlie ever approves one) is a market rule, not a misconduct finding: it never labels, warns about or penalises a person. (6 Dec #18; 8 Dec F9.)

Tests the later code item must ship (written as test-only checks by a session that did not write the code, like the money checks in CLAUDE.md CRITICAL rules):

| Test | What it checks |
| --- | --- |
| T-I1 property | For any generated case whose items are only trading facts (any count, any values, including buying in the first slot and holding 50% of supply), every action request is refused and the level is `reported`. |
| T-I2 metamorphic | For any generated case, removing all trading-fact items leaves the level and allowed actions unchanged. |
| T-I3 fixture | "Early whale": a wallet that bought first, in the opening slot, with a large size and a high priority fee, and nothing else. No action allowed; no label or warning appears on any page. |
| T-I4 positive control | The same early whale **plus** one reviewer-verified phishing link it posted: protective action allowed. (Trading facts neither cause nor excuse misconduct.) |
| T-I5 heuristics | No `abuse.ts` reason and no `lookalike.ts` match, alone or combined with trading facts, raises a case level. |
| T-I6 native controls | `checkPlannerOptions` still throws for every enabled control after Q04 is recorded answered in the register. |

The same test-only session also ships these B11 threshold checks (CE-S6 rule 5, CE-S8, CE-S9):

| Test | What it checks |
| --- | --- |
| T-B1 fixture | One phishing link plus its reviewer capture (L1), both verified: the case reaches `reviewer-verified`, never `independently-corroborated`. Hiding the link is allowed; a posting ban or delisting is refused. |
| T-B2 fixture | One undisclosed promotional post plus its on-chain proof of payment (L4), both verified: the case reaches `reviewer-verified`, never `independently-corroborated`. The label and warning are allowed; a posting ban or delisting is refused. |
| T-B3 positive control | The T-B1 case plus a second, separately posted phishing link with its own capture, verified on its own and independent under CE-S6 rules 1 to 4: the case reaches `independently-corroborated` and a lasting penalty is allowed (subject to Q-C1 and Q-C3). |

## 5. Effects on a token or launch page, and who sees what

Rests on B11 and 6 Dec #18, with the user-exit principle from VISION ("The user keeps control and an independent exit") and 6 Dec #5 (earned claims are preserved).

### 5.1 Effects

- **CE-E1 Hidden link (protective).** The link is replaced by a placeholder: "Link hidden: reported as phishing and checked by a Bark reviewer." It is not clickable and the URL is not shown. Other content in the post stays.
- **CE-E2 Warning (protective).** A banner on the token or launch page. It names the ground, the level (`reviewer-verified` or `independently-corroborated`), the date, and the appeal status. It always carries: "This is not a safety rating. No warning does not mean safe."
- **CE-E3 Hidden post (protective).** Existing `hide` action.
- **CE-E4 Delisting (lasting).** The token is removed from Bark's discovery, search and launch promotion, with a new delist reason `conduct` next to the four in `listing.ts:7`. **New: needs Charlie (Q-C7):** recommended, the token page stays reachable by direct link and shows the delisting notice. What happens to new buys through Bark is Q-C4.
- **CE-E5 Bans (lasting).** Posting ban (existing `restrict-posting` for profiles). **New: needs Charlie (Q-C7):** recommended, a launch ban (cannot start a new launch on Bark) as a further lasting penalty for creators.
- **CE-E6 No money effect.** No conduct effect changes any fee, claim, balance, payout, or a holder's ability to sell, withdraw or claim. Earned creator and holder claims stay. (6 Dec #5; VISION independent exit; 7 Dec 17:22 H17 and F-all: no fee change.) Any later wish to freeze claims is a separate owner decision and money-path work.
- **CE-E7 Third-party conduct.** Whether a token or launch can be penalised for someone else's conduct is Q-C3.

### 5.2 Who sees what

| Viewer | Sees | Never sees |
| --- | --- | --- |
| Trader on the token or launch page | Warnings, hidden-link placeholders, the delisting notice, the appeal status ("appeal pending" / "upheld" / "overturned"). | Reports at level `reported`, report counts, reporter identity, evidence ids or contents. |
| Creator (affected person) | A first-party notice in their inbox (allowed by 6 Dec #14 as an informational alert about their own item): the effect, the ground, the level, the ground's test, a redacted summary of each verified item (for example "the link you posted in announcement X"), and the appeal button with "one free independent appeal". | Reporter identity, reviewer identity, private data quoted from a doxxing post, other cases. |
| Reporter | Status of their own report: received, checked, action taken or no action taken, appeal outcome. | The other side's evidence or identity, other reports. |
| Reviewer | The full case file for cases they may handle. | Cases where they have a conflict (CE-S4). |

Reporter identity and evidence ids already stay in the private journal (`moderation-workspace.ts:385-386`); the new views keep that.

## 6. Delivery shape (proposal for T3; not queued by this document)

- **CE-R1 Where.** New feature work, so it is built in BLOOM after the import (7 Dec 23:15 Q6 b; 8 Dec 11:27), at the same paths as below (8 Dec I1).
- **CE-R2 Prerequisites.** gates-01 records Q04 as answered (8 Dec D1-D5); answers to Q-C1 to Q-C7; a reviewer roster wired through `ReviewerAssignment` (Q06; Charlie is the named human reviewer up to devnet, 7 Dec 16:44 #2).
- **CE-R3 Replay.** The new policy version is written only on new decisions. Replay still accepts the old `conservative-Q04-local-v1` version and old `escalated: policy-pending (Q04)` decisions on token and launch targets, so existing journals stay valid (`moderation-workspace.ts:15`, `:278-281`, `:315-317`).
- **CE-R4 Off by default.** Token and launch effects stay off until a config switch is turned on, and the switch is refused outside test, localnet and devnet until Charlie approves release (6 Dec #24 gated milestones; devnet-only rule).
- **CE-R5 Generated documents.** Adding grounds and actions changes generated files (`docs/api-reference.md`, `docs/openapi.json`, `packages/api-client/src/generated.ts`). While the #11/#12 folds are open, no item may touch them (7 Dec 23:15 Q2, 8 Dec evening A5). After the import this no longer applies.

Suggested items (one draft PR each, Charlie merges each):

| Item | Scope | Tier and model |
| --- | --- | --- |
| ce-01 | Grounds (CE-G1-G4), wire enums, generated docs. | STANDARD, Opus. |
| ce-02 | Evidence items, corroboration levels, B11 thresholds, CE-I1-I4, replay compatibility (CE-R3). | CRITICAL (security and authority), two fresh reviewers from different Claude models (8 Dec evening C). |
| ce-02t | Test-only checks T-I1 to T-I6 and T-B1 to T-B3, written by a session that did not write ce-02. | Same review as ce-02. |
| ce-03 | Token and launch effects (CE-E1-E6), delist reason `conduct`. | CRITICAL; Fable if Q-C4 (a) is chosen, because blocking buys touches the execution path. |
| ce-04 | HTTP routes for verifying evidence and applying effects. | CRITICAL (auth path). |
| ce-05 | Creator and reporter notices. Check overlap with `spec-alerts-first-party` first. | STANDARD. |

## 7. bark-recon files a later item would change (proposal only)

Paths at `821ddd97`. **Auth** marks parts that decide who may act; any item touching them escalates to CRITICAL review (CLAUDE.md: "auth or security").

| File | Change | Auth? |
| --- | --- | --- |
| `packages/community/src/types.ts:71-74` | Append `phishing-link`, `undisclosed-paid-promotion`, `fabricated-performance-claim`, `doxxing`, `coordinated-raid`, `appeals-abuse`. | No |
| `packages/community/src/moderation-workspace.ts:9-23` | Evidence item shape, case level, new actions (`hide-link`, `warning`, `delist`, `launch-ban`). | No |
| `moderation-workspace.ts:199-208`, `:315-317`, `:587-599` | Replace the `POLICY_PENDING` dead end for token and launch targets with the B11 thresholds, behind CE-R4; keep old events replayable (CE-R3). | No |
| `moderation-workspace.ts:368-379`, `:457-465`, `:509-536` | `staff()`, `globalRole()`, `independent()` and `decide()`: who may verify evidence and who may apply a lasting penalty (Q-C1). | **Yes** |
| `packages/community/src/moderation.ts:38-41`, `:203-212` | `hasRole` and the `ReviewerAssignment` port for conduct reviewers. | **Yes** |
| `packages/community/src/attribution.ts:10-15` | Trusted evidence provider port (port only; no provider until Q-C5 and an approved source). | No |
| `packages/community/src/abuse.ts:9-16` | Map signals to grounds for routing only (CE-G4). | No |
| `packages/community/src/social-types.ts:4-9` | Label status gains the verified levels. | No |
| `packages/community/src/social-moderation.ts:67`, `packages/messaging/src/moderation.ts:84` | They accept any ground in `MODERATION_GROUNDS`; decide whether conduct-only grounds are allowed in project-level moderation. | No |
| `packages/community/src/social-backend.ts:16-25`, `:92-104` | `externalTargets.ownerOf` / `canReport` for token and launch targets. | **Yes** (decides who may report and who is the affected person) |
| `packages/api/src/wire-moderation.ts:7`, `:74-75` | Wire enums for grounds and actions. | No |
| `packages/server/src/routes/moderation/http.ts:20-30`, `:53-73`, `:106-149` | Request shapes; credential parse, principal binding and role checks for the new routes. | **Yes** |
| `packages/market/src/listing.ts:7`, `packages/market/src/listing-workflow.ts` | Delist reason `conduct`; the delisting path. | No (money path only if Q-C4 a blocks buys) |
| `packages/frontier-solana/src/conduct.ts` | No change. T-I6 asserts the controls still deny. | No |
| `docs/frontier/ASSUMPTIONS.md:15`, `docs/frontier/decisions.json:6` | Not changed by these items; gates-01 owns them (8 Dec D1-D5). | No |

## 8. Unverified

- The readiness report's statements about `notify` moderation adapters and about one-appeal rules in social and message moderation were **not** re-read for this spec. **Unverified.**
- No test was run in bark-recon. All behaviour in section 1 is **as read, not run**.
- Whether `docs/frontier/README.md:213` reflects any later owner text beyond 6 Dec #18 is **unverified**; DECISIONS.md has no other Q04 text.

## 9. Questions for Charlie

Each is new and needs Charlie. Nothing in sections 2 to 7 that depends on them is built until he answers.

**Q-C1. Who verifies the two items for a lasting penalty?** (CE-S6, CE-S9)
- (a) One reviewer may verify both items, as long as the items are independent.
- (b) Two different reviewers each verify one item; neither has a conflict.
- (c) Two different reviewers each verify both items.
- **Recommendation: (b).** It matches the two-independent-reviewers idea for serious decisions (6 Dec #17) at low cost, because lasting penalties are rare. Before the private alpha this needs a second named human besides Charlie.

**Q-C2. May trading facts count as supporting context?** (CE-I3)
- (a) Zero weight: removing them never changes the outcome.
- (b) They may appear as context for the reviewer, but never as one of the counted items.
- (c) They may count as one of the two items for a coordinated raid.
- **Recommendation: (a).** It is the simplest testable reading of "alone never counts" (T-I2), and no listed ground needs trading facts to be proven.

**Q-C3. Can a token or launch be penalised for someone else's conduct?** (CE-E7)
- (a) Lasting penalties on a token or launch only when the conduct is by the creator or the project's official accounts; protective warnings for users ("phishing links copying this token are circulating") are allowed regardless.
- (b) Any verified conduct promoting the token can lead to delisting.
- (c) Token and launch targets get protective actions only; no delisting for conduct at all.
- **Recommendation: (a).** Under (b) a rival could raid in a token's name to get it delisted; (c) leaves a creator who runs a drainer listed.

**Q-C4. What happens to new buys of a delisted token through Bark?** (CE-E4)
- (a) New buys through Bark are blocked; selling, claims and support stay open.
- (b) Buys and sells stay open, with the delisting notice shown before consent.
- (c) Buys stay open but need an extra confirmation that names the ground.
- **Recommendation: (a).** Bark should not route new buys into a token it found running, for example, a drainer, while holders keep their independent exit (VISION). This touches the execution path, so ce-03 becomes money-path work on Fable.

**Q-C5. Can off-platform evidence (X, Telegram, websites) be verified before a trusted provider exists?** (CE-S2, L2, L4)
- (a) No: off-platform evidence stays `unavailable` until a provider is approved.
- (b) A reviewer capture with digest and time counts as one verified item for protective actions only; a lasting penalty needs at least one item from `bark-journal`, `bark-observed-data` or `onchain-public-read`.
- (c) A reviewer capture counts for both protective actions and lasting penalties.
- **Recommendation: (b).** Under (a), impersonation of outside projects and undisclosed paid promotion could almost never be acted on, since they mostly happen off Bark. Under (c) a lasting penalty could rest only on screenshots, which are easy to fake.

**Q-C6. From when can conduct lead to a lasting penalty?** (CE-S14)
- (a) Only conduct after the person was shown the conduct-list version in force (creators accept it at launch; other users see it when they sign up or first post). Protective actions apply regardless.
- (b) Any conduct after the list is published, whether or not that person was shown it.
- (c) No timing rule: any verified conduct, even from before the list was published, can lead to a lasting penalty.
- **Recommendation: (a).** It gives fair notice before a lasting penalty at little cost (one screen at sign-up or launch), while protective actions still stop imminent harm at once (6 Dec #25). (b) has no fixed date yet, because publishing the list waits for the legal answers (B9). (c) penalises people for rules they could not have read.

**Q-C7. Which lasting penalties exist for a token, launch or creator?** (CE-E4, CE-E5)
- (a) A delisted token page stays reachable by direct link with the delisting notice, and a launch ban (cannot start a new launch on Bark) is added as a lasting penalty for creators, under the same two-item bar and appeal (CE-S9, CE-S10).
- (b) The delisted page stays reachable by direct link, but there is no launch ban: posting bans and delisting only.
- (c) The delisted page is removed except for the notice and the holder exit (sell, claim, support), and a launch ban is added.
- **Recommendation: (a).** Holders need the page to read the notice, sell and claim (VISION independent exit; CE-E6). Without a launch ban, a creator delisted for running a drainer can simply launch again. (c) hides price and history from holders who still need them.
