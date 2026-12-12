# Appeal and correction operations: spec

Queue item `spec-appeals-operations`, written 9 Dec 2026. **Spec only. No code is changed by this document**, in BLOOM or in bark-recon. The code it implies is built later in bark-recon, or in BLOOM after the import (8 Dec 11:27).

| Fact | Value |
| --- | --- |
| Gap source | `bark-queue/reports/2026-12-08/res-launchpad-readiness-gaps.md`, gaps G2 and G3 |
| Code read | bark-recon `origin/frontier/round3b-2026-12` at `821ddd97` (9 Dec 2026 01:12 CET), with `git show` only. Nothing was built or run. |
| Owner decisions applied | 6 Dec #4, #9, #12, #18, #25; 7 Dec 16:44 #2; 8 Dec evening B11; VISION principles |
| Status | Draft for Charlie. Every requirement names the decision it rests on, or says **new: needs Charlie**. Those are collected in [Questions for Charlie](#questions-for-charlie). |

Every statement about recon behaviour below is **as read at `821ddd97`, not run**. All `path:line` cites are at that commit. Same-model review only; not an audit; nothing here is cleared for real funds.

## 0. Words used here

- **Decision**: a recorded moderation step against a user's listing, post, message, profile or account. Examples: a listing rejection, a listing removal, a hidden post, a posting restriction.
- **Appeal**: the affected user's one free request that an independent human looks at a decision again.
- **Correction**: a separate step that sets aside a rejection or removal because it rested on a material error. It is not an appeal and does not use up the appeal (6 Dec #12).
- **Hold**: an automatic, heuristic block placed by abuse detection. No human has decided it. Code calls these "advisory content-review signals, not reports of verified misconduct" (`packages/community/src/abuse.ts:9-12`).
- **Protective action** and **lasting penalty**: the two tiers of B11 (8 Dec evening). Protective: hide a link, add a warning. Lasting: delisting, ban.
- **Roster**: the list of named humans allowed to review appeals, record corrections and adjudicate holds.
- **Unknown**, **unavailable** and **observed** stay separate states everywhere (6 Dec #4, VISION). A missing reviewer, missing evidence or a missing record never reads as a decision in the user's favour or against them.

## 1. Reviewer roster and assignment

### 1.1 What exists

- Every appeal path asks a host port whether a reviewer is assigned. Nothing implements the port. The community default is `noReviewer`, which says no to everyone (`packages/community/src/moderation.ts:203-212`, `:220`).
- Listing appeals ask the host `independentReviewer(requestId, principalId)` grant (`packages/market/src/listing-workflow.ts:68-71`, `:381`).
- Corrections ask a separate `materialErrorCorrector` grant (`listing-workflow.ts:490-495`, `:446`).
- The moderation workspace asks `reviewers.isAssigned(actor, "moderation-workspace", appealId)` (`packages/community/src/moderation-workspace.ts:457-465`). Social moderation does the same with its own scope (`packages/community/src/social-moderation.ts:252-256`).
- Escalation is a port that returns `unavailable` by design (`moderation.ts:207-211`).

So the appeal right is built but cannot be used: no human can ever be assigned (report G2).

### 1.2 Requirements

| ID | Requirement | Rests on |
| --- | --- | --- |
| ROS-1 | Every roster entry is one **named human**. A service account, bot or AI agent is never on the roster and can never be assigned. | 6 Dec #9 (named human coverage; no agent as the only backup) |
| ROS-2 | Charlie approves each roster entry. The entry records the person's principal id, the scopes they hold, a start date, an optional end date and who approved it. The person's real name is stored privately, never in the public record. | 7 Dec 16:44 #2 (Charlie is the named human reviewer up to devnet) |
| ROS-3 | Scopes are separate grants: `listing-appeal`, `listing-correction`, `community-appeal`, `social-appeal`, `message-appeal`, `hold-review`. Holding one scope never implies another. The correction grant in particular is never implied by an appeal-reviewer grant, as the code already says (`listing-workflow.ts:491-493`). | 6 Dec #12 (correction is separate from the appeal) |
| ROS-4 | Before any live listing moderation, the roster has enough people that the first decision and the appeal can always be taken by different humans. See **Q1**. | 6 Dec #9, 6 Dec #12; the minimum size is **new: needs Charlie** (Q1) |
| ROS-5 | Until the roster exists, every port stays deny-by-default, exactly as today. No code adds an implicit admin grant. | Current code (`moderation.ts:203`, `listing-workflow.ts:68-69`); 6 Dec #12 |

### 1.3 Conflict checks (a reviewer never reviews their own decision)

The assignment port refuses a reviewer when **any** of these is true. The first group is already enforced in code. The roster port must enforce them too, so the same rule holds on every surface.

| ID | Conflict | Already in code | Rests on |
| --- | --- | --- | --- |
| CON-1 | Reviewer is the person who asked for the listing, reviewed it, decided it, removed it, or recorded or was set aside by an earlier correction. | `listing-workflow.ts:167-169`, `:497-500` | 6 Dec #12 ("independent") |
| CON-2 | Reviewer is the moderator who took the action, or the appellant. | `moderation.ts:289-291`; `social-moderation.ts:252-253`; `moderation-workspace.ts:325-326`, `:460-461` | 6 Dec #12 |
| CON-3 | Reviewer is the reporter or the affected owner of the case. | `moderation-workspace.ts:257-259` | 6 Dec #12 |
| CON-4 | For messages: reviewer owns the room, is in the DM, or filed the report. | `packages/messaging/src/moderation.ts:141-149`, `:181` | 6 Dec #12 |
| CON-5 | Reviewer holds a creator or moderator role in the same project. | `moderation.ts:283-285` | 6 Dec #12 |
| CON-6 | Reviewer has declared an interest in the asset or the people involved (holds the token, works for or with the creator, has a personal tie). The roster keeps a self-declared interest list; the reviewer must recuse if a case touches it. | Not in code. The listing port's doc asks the host to check "separation from any different affected asset owner" (`listing-workflow.ts:68-70`) but nothing implements it. | 6 Dec #12 ("independent"); the declaration process is **new: needs Charlie** (Q2) |

### 1.4 Assignment

| ID | Requirement | Rests on |
| --- | --- | --- |
| ASG-1 | One roster port serves all surfaces. It replaces the separate `ReviewerAssignment.isAssigned`, `independentReviewer` and `materialErrorCorrector` callbacks with one lookup over recorded assignments. The callbacks keep their signatures, so domain code does not change. | 6 Dec #12; report G2 |
| ASG-2 | An assignment is a recorded event: case reference, scope, assigned principal, time, and who or what assigned it (rotation rule or a named person). A reviewer may recuse; recusal is also recorded and frees the case for another reviewer. | 6 Dec #12; audit rule in section 2.4 |
| ASG-3 | Assignment picks only from people with the right scope who pass every check in 1.3. If nobody passes, there is no assignment. The port never relaxes a check to find someone. | 6 Dec #12 |
| ASG-4 | **No reviewer available.** The appeal waits in a visible state, "waiting for an independent reviewer". The user is told in plain words (section 6). The appeal is **never** auto-denied, auto-upheld or closed by a timer. It keeps its place and is assigned as soon as an eligible reviewer exists. | 6 Dec #12; item brief; 6 Dec #4 (unknown is not a decision) |
| ASG-5 | While an appeal waits, the system tells Charlie (and later the named payments-and-operations owner) once a day how many appeals wait and for how long. This is a count, not case content. How long a wait may last before Charlie must act is in **Q3**. | 6 Dec #9 (named human coverage); time limit **new: needs Charlie** (Q3) |
| ASG-6 | The `AppealEscalation` port stays `unavailable` until Q3 is answered. When it is answered, escalation means "tell a named human", never "decide the case". | Current code (`moderation.ts:207-211`); 6 Dec #9 |
| ASG-7 | An AI may prepare a neutral case summary for the reviewer. It never records a decision, never chooses an outcome and never appears as the reviewer. | VISION principles ("neither Bark personnel nor an AI may ... override a mandate"); 6 Dec #9 |

## 2. The correction route

### 2.1 What exists

`ListingWorkflow.correct` (`listing-workflow.ts:427-462`) already does what 6 Dec #12 asks:

- separate grant `materialErrorCorrector` (`:490-495`, `:446`);
- at least one evidence reference (`:441`, `:516`);
- an actor who took no earlier part in the request (`:446`, `:536`, `:497-500`);
- the rejection or removal it sets aside is kept in `corrections[].superseded` (`:454-460`, `:477-482`);
- the appeal is left exactly as it was, used or unused (`:427-434`, `:549`). Because the appeal is held per request, a used appeal also blocks an appeal against any later removal. A merged review test pins that behaviour; this spec treats it as a gap and reverses it (section 5.1);
- it only restores when the current origin evidence admits the token; otherwise nothing is recorded (`:447-453`);
- public history shows the first decision and the correction, and drops nothing (`:553-578`, called from `:237`).

What is missing (report G3):

- The HTTP handler accepts only submit, review, decide, remove, appeal and appeal-decision (`packages/server/src/routes/listing/http.ts:84-107`). There is no correction route.
- The wire has no correction route (`packages/api/src/wire-listing.ts:77-87`).
- The `ListingRequestDto` schema has no `corrections` field (`wire-listing.ts:62-71`). So a superseded record cannot be seen through the API at all. Whether the handler strips the field or the response check rejects it is **unverified**.
- The domain method is tested, but not under `packages/market/test/`. The review test `review-tests/community-intel/CLAUDE-community-intel-004.review.test.mjs` (called **RT-004** below) covers it. It was added by `b08d778b` (8 Dec 2026 02:50 CET) and merged through bark-recon PR #26 (`97a06a92`, 8 Dec 10:33). Its body was read at `821ddd97`. It checks the grant, evidence, uninvolved actor, correctable state, retained superseded record, append-only history and the origin re-check (see INV-7 to INV-11). Only the HTTP route and the wire are untested, because they do not exist.

### 2.2 Route

| ID | Requirement | Rests on |
| --- | --- | --- |
| COR-1 | Add `POST /v1/listing/requests/:requestId/correction` with body `{ "evidenceRefs": [ ... ] }`: 1 to 32 opaque ids, no duplicates, same identifier rules as the appeal body (`listing-workflow.ts:110-118`). It returns the existing `ListingMutationReceipt` (`http.ts:83`). It uses the same idempotency, key and route-window handling as the other listing mutations. | 6 Dec #12; report G3 |
| COR-2 | The handler calls `ListingWorkflow.correct`. It adds no rule of its own; the domain method is the single source of truth. | 6 Dec #12 |
| COR-3 | Error mapping, in user words: `invalid` = "add at least one piece of evidence"; `denied` = "you are not assigned to correct this request"; `conflict` = "this request is not in a state that can be corrected, or the listing policy does not admit this token right now"; `unavailable` = "the record could not be checked; nothing was changed". `unavailable` never reads as success. | 6 Dec #4; current error codes (`listing-workflow.ts:81-88`) |
| COR-4 | Add `corrections` to `ListingRequestDto`, each entry with actor, time, evidence ids, `corrected` (`rejection` or `removal`) and the full superseded entry. The requester and roster members with a listing scope can read it. | 6 Dec #12 ("superseded record retained"); report G3 |
| COR-5 | The R2 listing-ops view keeps `appeal: unavailable(...)` (`packages/api/src/views/r2/market.ts:479-482`) until the route and roster exist, and then shows correction as a separate action from appeal. | 6 Dec #12; VISION (UI later, labelled states) |

### 2.3 Grant model

| ID | Requirement | Rests on |
| --- | --- | --- |
| GRT-1 | `materialErrorCorrector(requestId, principal)` returns true only for a roster member with the `listing-correction` scope who is assigned to that request and passes every conflict check in 1.3. | 6 Dec #12; ROS-3 |
| GRT-2 | A correction can start in three ways: (a) the affected user asks for one, with evidence; (b) an appeal ends with `reconsideration-requested`; (c) a roster member finds a material error. In each case a corrector is assigned through the roster port. Whether a user may ask more than once, and whether the appeal reviewer may also correct, is **Q4**. | 6 Dec #12; limits **new: needs Charlie** (Q4) |
| GRT-3 | A correction is always free. No fee, charge, escrow or payment field exists on the correction path, as on the appeal path (`listing-workflow.ts:59-61`). | 6 Dec #12 ("free" appeal; the correction sits beside it); 7 Dec 17:22 H17 (no fee code is changed) |

### 2.4 Audit record

| ID | Requirement | Rests on |
| --- | --- | --- |
| AUD-1 | Every assignment, recusal, appeal, appeal decision, correction and hold decision is an append-only event. Nothing is edited or deleted. The listing record already enforces append-only corrections (`listing-workflow.ts:527-552`). | 6 Dec #12; VISION (keep what happened) |
| AUD-2 | Events are hash-chained, in the same style as the moderation workspace (`moderation-workspace.ts:125-135`, `:220-222`): sequence, previous hash, hash. A break in the chain makes reads `unavailable`, never "clean". | 6 Dec #4 |
| AUD-3 | **A superseded record stays visible.** The listing history shows the original rejection or removal, then the correction, with both dates (`listing-workflow.ts:553-578`). The public notice shows reason and time only, with no actor or evidence ids (`listing-workflow.ts:52-58`, `:404-406`). After a corrected removal, `request.removal` is `null`, so `publicNotice` returns nothing (`:399-406`). The public then sees the history through `lookup`, not through a notice. Whether that is enough is **Q5**. | 6 Dec #12; public wording **new: needs Charlie** (Q5) |
| AUD-4 | Every audit event names the decision it rests on, the scope used, and the evidence ids. It never holds message text, wallet history or private profile data, as the existing views already avoid (`packages/messaging/src/service.ts:792-803`). | 6 Dec #4 (minimise unrelated data) |

## 3. Abuse holds

### 3.1 What exists

- Automatic holds come from heuristic signals: repeated content, link shorteners, lookalike domains, address poisoning, mass mention, room raid, new-account raid, slow mode (`abuse.ts:13-16`).
- The affected author can see their holds and file one appeal per hold (`service.ts:805-824`; `moderation.ts:262-271`).
- After that nothing happens. "No reviewer assignment or release is implied" (`abuse.ts:153-159`). "No automatic or reviewer decision path exists for heuristic holds pending Q07" (`service.ts:805-807`).

### 3.2 Who adjudicates

| ID | Requirement | Rests on |
| --- | --- | --- |
| HLD-1 | A roster member with the `hold-review` scope adjudicates a hold. For a message hold they must also pass CON-4 (not room owner, not a DM participant, not the reporter). | 6 Dec #12 (independent review); B11 ("reviewer-verified") |
| HLD-2 | The reviewer records one of two outcomes. **Confirm**: the reviewer has checked one piece of hard evidence (for example the link really is a lookalike of a protected host). The hold becomes a protective action under B11 (section 4). **Release**: the evidence does not hold; the content is published as the author sent it. | B11 |
| HLD-3 | A confirmed hold may only do what a protective action may do: hide the link, add a warning, or keep the single message hidden. It never becomes a ban, a posting restriction or a delisting. Those need the lasting-penalty rule (section 4). | B11 |
| HLD-4 | Speed, wallet size or buying early alone is never hard evidence. A hold whose only signal is one of those cannot be confirmed. Of the current heuristics, `new-account-raid` and `slow-mode` are rate signals and must be checked against this rule. | 6 Dec #18 |
| HLD-5 | The author's request for human review of an automatic hold is the trigger for HLD-2. Whether that request uses up the user's one free appeal, or whether the one free appeal applies only to the human decision that follows, is **Q6**. | **new: needs Charlie** (Q6) |

### 3.3 Time limits

| ID | Requirement | Rests on |
| --- | --- | --- |
| HLD-6 | A hold is never permanent without a human decision. It has a time limit for the first human look. The length, and what happens if no human looks in time, is **Q7**. | 6 Dec #25 (imminent user harm first); B11 (a protective action needs a reviewer-verified item); the length and fallback are **new: needs Charlie** (Q7) |
| HLD-7 | Holds whose signal points at imminent harm (lookalike domain, address poisoning, link shortener hiding a destination) go to the front of the review queue. | 6 Dec #25 |
| HLD-8 | A hold that times out is never shown as "checked" or "safe". If it is released by the fallback, the content carries a label that says it was released without review. | 6 Dec #4; VISION ("missing evidence never implies safety") |

### 3.4 User-facing wording (draft; Charlie edits)

| State | Words the author sees |
| --- | --- |
| Held, not reviewed | "Your message is held for a check. An automatic signal flagged it: *{reason in plain words}*. No person has looked at it yet. You can ask for a person to review it." |
| Review asked, waiting | "A person will review your message. We have not reached a decision. We will tell you when we do." |
| Waiting, no reviewer free | "Your request is waiting for an independent reviewer. Nobody who is free right now is independent of this case. Your request keeps its place and will not be closed without a review." |
| Confirmed | "A reviewer checked this and confirmed it: *{plain reason}*. The link is hidden / a warning is shown. The rest of your message is visible. You can appeal this once, free." (Last sentence depends on Q6.) |
| Released | "A reviewer checked your message and released it. It is now visible as you sent it." |
| Released at time limit (if Q7 allows) | "Your message is visible. It was released because no review happened in time. It was not checked." |

Other users never see the hold reason or the author's identity in a hold notice. They see only the narrow effect ("link hidden" or a warning).

## 4. B11: protective action and lasting penalty, and how appeal applies

B11 (8 Dec evening): one reviewer-verified piece of hard evidence is enough for a protective action (hide a link, add a warning). A lasting penalty (delisting, ban) needs two independent items and stays appealable.

### 4.1 Rules

| ID | Requirement | Rests on |
| --- | --- | --- |
| B11-1 | A protective action records exactly which evidence item was verified, by whom and when. Without a verified item it cannot be recorded. | B11 |
| B11-2 | A lasting penalty records at least two evidence items, each verified. "Independent" means they do not come from the same reporter and are not two copies of the same source. Each item names its own source. | B11; 6 Dec #18 (corroborated enforcement) |
| B11-3 | Speed, wallet size or buying early alone never counts as an evidence item. | 6 Dec #18 |
| B11-4 | Today the listing `remove` takes only a reason, with no evidence (`listing-workflow.ts:361-365`), and the reasons are `owner-request`, `listing-policy`, `source-unavailable`, `administrative` (`packages/market/src/listing.ts:7`). Community `moderate` also takes no evidence (`moderation.ts:229-244`). Both must accept evidence ids before a conduct removal or ban can be recorded under B11. The moderation workspace already accepts up to 32 opaque evidence ids per report (`moderation-workspace.ts:16-23`). Adding conduct grounds is the job of `spec-conduct-enforcement`, not this spec. | B11 |

### 4.2 Appeal path for each tier

| | Protective action (one item) | Lasting penalty (two items) |
| --- | --- | --- |
| Examples | Hide a link; add a warning; keep one held message hidden after confirmation | Listing removal; ban; posting restriction |
| Who may appeal | The affected user only (`moderation-rules.ts:90-92`; `listing-workflow.ts:373`) | Same |
| Is it appealable | Recommended yes, with the same one free appeal. B11 says only that the lasting penalty stays appealable. See **Q6**. | Yes (B11) |
| What the reviewer checks | That the one item is real, verified and actually shows the ground | That **both** items are real, verified and independent, and that each shows the ground |
| Outcome if the evidence holds | Upheld. The action stays. | Upheld. The penalty stays. |
| Outcome if the evidence fails | Overturned. The action is reversed, as community code already does (`moderation-rules.ts:104-109`). | If one item fails, the penalty has lost its basis and is lifted. A protective action may stay if the remaining item supports it (B11-1). If both fail, everything is lifted. |
| Listing special case | — | A listing appeal cannot restore a listing; it ends `upheld` or `reconsideration-requested` (`listing-workflow.ts:9-18`, `:20`, `:377-384`). Restoring needs a correction (section 2). So for listings, "lifted" means a correction is opened at once (GRT-2 b). If the restored listing is later removed again, that removal is a new lasting penalty with its own free appeal (INV-1a). Today's code refuses that appeal, because it allows one appeal per request (`listing-workflow.ts:372`); see 5.1. |
| While the appeal is pending | The action stays in force. The original moderator cannot quietly reverse it while the appeal is open (`moderation-rules.ts:80`). | Same |
| Material error | A correction is possible on the listing surface before, after or without an appeal (`listing-workflow.ts:427-434`). | Same |

## 5. One-free-appeal invariants (testable)

Each invariant is a requirement for the build item. The "Code today" column cites what enforces it at `821ddd97`. The "Test today" column names the existing test, or says none was found.

| ID | Invariant | Rests on | Code today | Test today |
| --- | --- | --- | --- | --- |
| INV-1 | A user can file at most one appeal per decision. A second appeal on the same decision is refused and nothing is recorded. Every new rejection or removal opens a fresh appeal, including a removal recorded after a correction. | 6 Dec #12; B11 ("stays appealable") | Community, social and messages: shared projection refuses a duplicate (`moderation-rules.ts:85-87`), used by `social-moderation.ts:123` and `messaging/src/moderation.ts:202`. Listing: **code gap, not enforced.** The listing code allows one appeal **per request**, not per decision; see 5.1. | `market/test/listing-workflow.synthetic.test.ts:113` (second appeal on the same decision); `community/test/harden-wave1.synthetic.test.ts:258`. RT-004 `:59-63`: when the appeal was **unused** before a correction, a later removal can be appealed once. RT-004 `:75-77` asserts the **opposite** of this invariant: when the appeal was used before a correction, an appeal against a later removal is refused with `conflict`. INV-1a reverses that assertion (section 5.1). |
| INV-2 | Only the affected party may appeal. | 6 Dec #12 | `listing-workflow.ts:373`; `moderation-rules.ts:90-92`; messages hold appeal `service.ts:819` | `community/test/moderation.test.ts:65`; `messaging/test/moderation.synthetic.test.ts:201` |
| INV-3 | The appeal reviewer is independent of every earlier step (section 1.3). | 6 Dec #12 | `listing-workflow.ts:167-169`, `:381`; `moderation.ts:283-291`; `social-moderation.ts:246-256`; `messaging/src/moderation.ts:144-149`, `:181`; `moderation-workspace.ts:325-326`, `:457-465` | `market/test/listing-workflow.synthetic.test.ts:140`; `community/test/moderation-workspace.synthetic.test.ts:102`, `:164`; `community/test/social-moderation.synthetic.test.ts:96` |
| INV-4 | A reviewer must be explicitly assigned. With no roster wired, nobody can decide. | 6 Dec #12; 6 Dec #9 | `moderation.ts:212`, `:220`, `:286`; `listing-workflow.ts:381` | `community/test/moderation.test.ts:65` |
| INV-5 | The appeal is free: no appeal or correction input or record has an amount, fee, charge or payment field. | 6 Dec #12 | `listing-workflow.ts:59-61`; appeal inputs `wire-listing.ts:59-60`, `http.ts:102-105` | **None found.** Add a schema test that lists every appeal and correction input and record field and fails on any money field. |
| INV-6 | An appeal never auto-resolves. There is no timer, default outcome or batch close. An appeal with no eligible reviewer stays pending across restart and replay. | 6 Dec #12; item brief | No timer path found in the appeal code read. Pending state survives replay for holds. | `messaging/test/abuse.synthetic.test.ts:58`; `community/test/social-abuse.synthetic.test.ts:97`. **None found** for a listing appeal waiting with no reviewer. |
| INV-7 | A correction is separate from the appeal: it does not use the appeal, and an appeal cannot restore a listing. | 6 Dec #12 | `listing-workflow.ts:9-18`, `:427-434`, `:473-475`, `:549` | `market/test/listing-workflow.synthetic.test.ts:49` (no appeal-to-admitted edge); RT-004 `:34-38` (transition table), `:47` (appeal still unused after a correction), `:73` (used appeal left unchanged), `:96` (unused after a corrected rejection). |
| INV-8 | A correction needs at least one evidence id and a separate grant. | 6 Dec #12 | `listing-workflow.ts:441`, `:446`, `:490-495`, `:516` | RT-004 `:105` (no grant supplied: `denied`), `:106` (appeal-reviewer assignment is not a correction grant), `:123-124` (no or bad evidence: `invalid`). |
| INV-9 | A corrector took no earlier part in the request, including earlier corrections. | 6 Dec #12 | `listing-workflow.ts:446`, `:497-500`, `:536` | RT-004 `:108-112` (requester, reviewer, decider, remover refused), `:79` (the earlier corrector refused on a second correction). |
| INV-10 | The superseded decision or removal stays in the record, append-only, and shows in history. | 6 Dec #12 | `listing-workflow.ts:454-460`, `:527-552`, `:553-578` | RT-004 `:48`, `:95` (superseded entry kept), `:52-58`, `:98-99` (history and append-only revisions), `:135-157` (dropped or rewritten corrections read as `unavailable`). |
| INV-11 | A correction only restores when the current origin evidence admits the token. Otherwise it is refused and nothing is recorded. | 6 Dec #12; 6 Dec #4 | `listing-workflow.ts:447-453` | RT-004 `:86-87` (refused, `corrections` still absent), `:89`, `:126-127` (unavailable origin refused). |
| INV-12 | Overturning an appeal reverses the action. | 6 Dec #12; B11 | `moderation-rules.ts:104-109` | `community/test/harden-wave1.synthetic.test.ts:258` (overturn branch at `:279`); `community/test/moderation-composition.synthetic.test.ts:41` |
| INV-13 | A hold appeal is owner-only and implies no release. | 6 Dec #12 | `service.ts:815-824`; `abuse.ts:153-159`; `moderation.ts:262-271` | `community/test/project-abuse.synthetic.test.ts:32`; `messaging/test/abuse.synthetic.test.ts:58` |
| INV-14 | Unknown or unavailable origin evidence never reads as admitted. | 6 Dec #4 | `listing-workflow.ts:132-140` (origin states) | `market/test/listing-workflow.synthetic.test.ts:100` |
| INV-15 | An AI or service principal can never be assigned or record a decision. | 6 Dec #9; VISION | Not in code (roster absent). | **None.** New test with the roster port. |

### 5.1 INV-1 code gap: listing appeals are per request

At `821ddd97` the listing record holds a single `appeal` field for the whole request:

- `appeal` is set to `null` only at submit (`listing-workflow.ts:343`).
- `remove` keeps whatever `appeal` already holds (`:364`).
- A correction carries `appeal` over unchanged, on purpose (`:549`).
- `appeal` refuses when `current.appeal !== null` (`:372`).

**Example that fails today.** A listing is rejected. The user appeals. The reviewer records `reconsideration-requested`. A correction admits the listing. Later the listing is removed on a new ground. The user calls `appeal` and gets `conflict` at `:372`. The new removal can never be appealed. That breaks INV-1, 6 Dec #12 and B11 ("a lasting penalty … stays appealable"). The same happens after an `upheld` appeal followed by a correction and a later removal.

**This reverses a merged, reviewed test.** RT-004 `:75-77` asserts exactly the behaviour above: "The one appeal was used before the correction; a later removal cannot be appealed again", then `refused(() => appeal(9), "conflict")`. That test was written on 8 Dec 2026 at 02:50 under 6 Dec #12 alone. B11 was decided later, on 8 Dec 2026 at 23:10, and says a lasting penalty "stays appealable". A later removal is a lasting penalty. On conflict the latest dated owner decision wins (7 Dec 16:44 #6), so B11 governs and the test assertion must change.

Per-request scoping is therefore not offered as an alternative: it leaves a lasting penalty without an appeal, which B11 rules out. No owner question is needed. Charlie's merge of the build item (step 5 in section 7) is where he sees the reversal and signs it off.

| ID | Requirement | Rests on |
| --- | --- | --- |
| INV-1a | A listing appeal targets one decision: the rejection or removal in force when it is filed. The record keeps every appeal, each naming its target (`rejection` or `removal`, with that decision's actor and time). An appeal is refused only when an appeal already exists **for the current target**. | 6 Dec #12; B11 |
| INV-1b | A correction sets aside a decision. The appeal filed against that decision stays in the record next to it, marked as belonging to the superseded decision. It does not count against any later decision. | 6 Dec #12 ("superseded record retained"); B11 |
| INV-1c | `decideAppeal` acts on the appeal for the current target only. Its result state follows that target (today `:382` picks `rejected` or `removed` from `current.removal`; that stays correct once the appeal is scoped). | 6 Dec #12 |
| INV-1d | Test: reject, appeal, `reconsideration-requested`, correct, remove on a new ground, appeal again. The second appeal is accepted and names the new removal. A third appeal on that same removal is refused with nothing recorded. RT-004 `:75-77` is changed to expect the appeal to be accepted; RT-004 `:59-63` (appeal unused before the correction) keeps passing. | 6 Dec #12; B11 |

This is build-plan step 5 in section 7.

The RT-004 cites come from reading its body at `821ddd97`. The other test cites were found by name with `git grep` at `821ddd97`, and that each covers its invariant was judged from its title only. Treat those other cites as **unverified** beyond the title.

## 6. User-facing wording for appeals and corrections (draft; Charlie edits)

| State | Words the user sees |
| --- | --- |
| Appeal available | "You can appeal this decision once. It is free. An independent person who took no part in the decision will review it." |
| Appeal filed | "Your appeal is filed. You have now used your one appeal for this decision." |
| Waiting, no reviewer free | Same as the hold wording in section 3.4. |
| Listing appeal upheld | "A reviewer looked at your appeal and kept the decision." |
| Listing appeal: reconsideration requested | "A reviewer found a reason to look again. Your listing is not restored yet. A separate correction will decide that, and we will tell you the result." |
| Correction applied | "Your listing was restored because the earlier decision rested on an error. The earlier decision stays in the record with today's correction next to it." |
| Correction refused by current policy | "The correction could not be applied: the listing policy does not admit this token right now. Nothing was changed." |
| Unavailable | "We could not check this request right now. Nothing was changed. Please try again later." |

Financial claims and transaction disputes are separate rights and use the support trail, not this path (6 Dec #12, last sentence).

## 7. Build plan (later, not here)

Code items, for bark-recon before the import or BLOOM after it (8 Dec 11:27). Each touches a protected or auth-adjacent path and follows the one-at-a-time rule (7 Dec 23:15 Q4, 8 Dec N8).

1. Roster port and assignment events (section 1), with conflict checks CON-1 to CON-6 and INV-4, INV-15 tests.
2. Correction HTTP route, wire schema and `corrections` in the DTO (section 2), with an INV-5 test and route-level tests for INV-7 to INV-11 (the domain method is already covered by RT-004).
3. Hold adjudication: confirm/release events, time limit per Q7, wording (section 3).
4. Evidence ids on listing `remove` and community `moderate`, with the B11 one-item and two-item checks (section 4). Coordinate with `spec-conduct-enforcement`.
5. Listing appeals scoped to the decision they target (section 5.1, INV-1a to INV-1c), with the INV-1d test. This deliberately reverses the merged assertion at RT-004 `:75-77` (8 Dec 02:50), because B11 (8 Dec 23:10) is newer; the PR must say so and change that assertion, not delete it. Must land before live listing moderation, so a removal after a correction is always appealable.

## Questions for Charlie

Each question has three options and a recommendation.

**Q1. Minimum roster before live listing moderation (ROS-4).**
- (a) At least two named humans with listing scopes, so the decider and the appeal reviewer can always differ.
- (b) Charlie alone until private alpha. Charlie never both decides and reviews; when he decided, the appeal waits.
- (c) At least three named humans, so one can be absent and appeals still move.
- **Recommendation: (a).** It is the smallest roster that makes the free independent appeal usable. Under (b), every appeal against Charlie's own decision would wait indefinitely.

**Q2. Declared-interest conflicts (CON-6).**
- (a) Each roster member keeps a private self-declared list (tokens held, creators they work with). The port refuses a case that touches it. Charlie sees the lists.
- (b) No declarations; rely on CON-1 to CON-5 only.
- (c) Declarations plus a check against public on-chain holdings of the reviewer's known wallets.
- **Recommendation: (a).** Simple, private, and it covers the obvious conflicts. (c) needs wallet data and adds privacy cost.

**Q3. How long an appeal may wait for a reviewer before Charlie must act (ASG-5, ASG-6).**
- (a) 72 hours. After that Charlie is told by name and must assign someone or add a roster member. The appeal still waits; it is never auto-decided.
- (b) 7 days, same follow-up.
- (c) No limit; daily counts only.
- **Recommendation: (a).** It keeps the right real without ever closing an appeal by timer.

**Q4. Correction limits (GRT-2).**
- (a) The user may ask for a correction any number of times, but each new ask needs new evidence not in an earlier ask. The appeal reviewer may also record the correction if they hold the correction scope and pass the checks.
- (b) One user-initiated correction ask per decision. Only a different person from the appeal reviewer may correct.
- (c) Users cannot ask; only roster members start corrections.
- **Recommendation: (a).** A material error must always be fixable (6 Dec #12). The new-evidence rule stops repeat asks. The domain code already allows the appeal reviewer to correct, because `independent()` does not list the appeal reviewer (`listing-workflow.ts:167-169`).

**Q5. Public visibility of a corrected removal (AUD-3).**
- (a) Keep a public note after a corrected removal: "Removed on {date} for {reason}. Restored on {date} after a correction."
- (b) Public sees the listing history only; no notice once restored (today's behaviour).
- (c) Remove all public trace of the corrected removal.
- **Recommendation: (a).** It keeps the superseded record visible and clears the creator's name in the same place the removal was shown. (c) breaks "nothing is dropped".

**Q6. Which steps use the one free appeal (HLD-5, section 4.2).**
- (a) Asking for human review of an automatic hold does **not** use the appeal. The one free appeal applies to the first human decision (a confirmed hold, a protective action or a lasting penalty). Protective actions are appealable.
- (b) Asking for review of an automatic hold **is** the one appeal. Protective actions are appealable only if no hold review came first.
- (c) Only lasting penalties are appealable (the minimum B11 states).
- **Recommendation: (a).** No human has decided an automatic hold, so a review of it is not an appeal of a decision. This also gives protective actions the same free appeal as listing decisions (6 Dec #12).

**Q7. Hold time limit and fallback (HLD-6).**
- (a) 24 hours to the first human look. If nobody looks in time, the content is released with a "released without review" label, except holds for lookalike domain, address poisoning or link shortener: for those only the link stays hidden and the rest is released.
- (b) 24 hours, then full release with the label for every hold type.
- (c) No time limit; the hold stays until a human looks, and the author is told it is waiting.
- **Recommendation: (a).** It never keeps speech blocked indefinitely without a human, and it keeps the narrowest protection where the harm is imminent (6 Dec #25). The label keeps "not checked" distinct from "checked" (6 Dec #4).

---

Same-model review only; not an audit; nothing here is cleared for real funds.
