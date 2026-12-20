# Private-alpha invitations and waitlist: spec

Queue item `spec-alpha-invite-waitlist`, written 15 Dec 2026. **Spec only. It adds no code, no test, no route and no store.** It states the rules that the code for invitations and the waitlist must follow, and the tests that code must pass. It changes no fee amount, rate or split (7 Dec 17:22 H17; 8 Dec 19:10 F-all). Bark charges nothing to join, to be invited or to take part (13 Dec t228u: zero fees; 9 Dec C2: the private alpha stays free).

**Review tier for the implementing items: CRITICAL** (access and authorization). Two fresh reviewer sessions that are not the author, then CONTROL, then Charlie's merge as sign-off. Same-model AI review is not an independent or human audit. Nothing here clears anything for mainnet or real funds. The alpha runs on devnet and localnet only (A2, A3).

| Fact | Value |
| --- | --- |
| Why | Gap G4 in `/home/bark/code/bark-queue/reports/2026-12-08/res-launchpad-readiness-gaps.md`: "zero invite/waitlist code". The access rules are approved, but no written contract says how the code issues, redeems, expires and orders. Proposal triage of 9 Dec 23:26 (`/home/bark/bark-context/ledger/PROPOSALS-TRIAGE-20261209.md`, row 3) deferred this spec until after the import; T3 queued it on 13 Dec (t299, under Charlie t221u–t228u). |
| Approved rules this rests on | `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` (approved by Charlie on 10 Dec 2026), rules **A6–A14** (cohort, invitation, waitlist), **A20–A21** (notice), **A23–A30** (access states), **A31–A33** (logging), **A35** (agents never decide access), **A47** (legal gate) and gates **G1–G4**. Cited below as "A*n*" and "G*n*". |
| Owner decisions applied | 10 Dec 13:00–13:10 Q16 (B) "Waitlist order", Q18 (A) "Eligibility", Q14 (C) "Alpha coverage" (live `/home/bark/bark-context/DECISIONS.md`, section "Owner decisions 10 Dec 2026 about 13:00-13:10", read 15 Dec 2026; the repo copy at `4bf83d3e` does not have that section yet); 9 Dec K1 (the waitlist stays access-only), C2, C5, O6; 8 Dec evening B9, B11; 6 Dec #4, #10, #16, #18, #22, #24; 7 Dec 16:44 #2. |
| Neighbouring specs | `docs/bark/product/alpha-metrics/README.md` (metrics M01 and M02, store ST6), `docs/bark/engineering/entitlements/README.md` (C5 free floor; plan state never orders anything), `docs/bark/engineering/support/SPEC.md`. |
| Code read | BLOOM `main` at `4bf83d3e` (15 Dec 2026), read only. Nothing was built or run for this spec. |

Each rule ends with its basis in brackets:

- `[rests on: …]` names an approved rule or a dated owner decision.
- `[engineering: …]` is a build choice inside an approved rule. A reviewer may change it without asking Charlie.
- `[proposal: QW-n]` is a choice no owner decision covers. Section 9 lists it with options and a recommendation. Until Charlie answers, the recommendation is what the code builds, unless the row names another option for the meantime (QW-7, QW-10), and the code marks the value as a proposal.

## 0. What exists today

- **No invitation, waitlist, cohort or access-state code exists on `main`.** `git grep -il "waitlist"` over `packages/` and `apps/` at `4bf83d3e` finds nothing. Every `invite` hit is a social or messaging room invitation, a different meaning (`packages/messaging/src/types.ts:11`: `MembershipState = "invited" | "active" | "left"`). Those room invitations must not be reused for alpha access (rule W34).
- **Bearer-secret conventions already exist** in `packages/auth/src/keys.ts`:
  - only a SHA-256 hash is stored (`:24-27`);
  - the plaintext exists once, in the issuing call's result (`:35-39`);
  - comparison is constant-time over every stored hash (`:137-144`);
  - a recognisable prefix (`:18`) and strict parsing (`:92-102`);
  - times are integer Unix seconds checked with `Number.isSafeInteger` (`:76-82`).
  
  Invitation codes follow the same conventions (section 3).
- **A single-use, short-lived challenge pattern exists** in `packages/auth/src/telegram-binding.ts:28-70`: one pending challenge per subject, consumed on confirm, replaced on reissue, default TTL 300 s. Contact confirmation follows it (W12, W22).
- **Rate budgets exist** in `packages/api/src/limits.ts`. `TokenBucketService` (`:256`) has integer token units and subjects `principal`, `key`, `ip-hash`, `anonymous` and `global` (`:19-21`). Identities are "verified host IDs, never presented credentials, IP addresses, URL parameters or query strings" (`:4-5`). Abuse limits use it (section 6).
- **An eligibility evaluator exists** in `packages/compliance/src/evaluate.ts:17` (`evaluate(matrix, context, now)`). Its matrix axes are `service`, `country`, `ageTier` and `verificationLevel` (`packages/compliance/src/types.ts:9-14`). Today it accepts synthetic, fictitious policy data only (`types.ts:27-31`). G3 (region) and A8 (adults) use it, and fail closed until a counsel-approved matrix exists (W16).
- **Privacy requests and tombstones exist** in `packages/compliance` (`PrivacyRequests`, `PrivacyTombstones`, exported at `packages/compliance/src/index.ts:8`). The privacy data map `docs/privacy-data-map.md` has **no row** for invitation or waitlist data. Gate 48 requires one before any store is used (W38).

## 1. Entities

Times are integer Unix seconds (`Number.isSafeInteger`, ≥ 0), as in `packages/auth/src/keys.ts` and `packages/api/src/limits.ts`. Counts are non-negative safe integers. Every record is append-only. A change is a new event, never an edit. Current state is always recomputed from the events, never stored as a flag. [engineering: same as `entitlements/README.md` §1.1]

| Entity | What it is | Key fields | Rules |
| --- | --- | --- | --- |
| **Role** | One of the four pilot roles. | closed enum: `experienced-trader`, `beginner`, `creator`, `community-organizer`. | A participant has exactly one role, chosen when they join or are invited (A9). The role is self-declared, never inferred from wallet data (6 Dec #4). |
| **Wave** | One cohort step. | `waveId` (1, 2, 3), `seatTarget` (15, 30, 60), `roleTargets{role: n}`, `status`: `planned`, `open`, `closed`, `openedBy`, `openedAt`, `reason`. | Only Charlie opens or closes a wave (A14). At most one wave is `open`. Each wave's `seatTarget` and `roleTargets` are at least those of the wave before it. |
| **Person** | One human in the alpha's books. | `personId` (random, opaque), `role`, `contactRef` (section 7). | One person counts once in the cumulative total, ever (A6). A person who leaves and comes back is the same `personId` while their contact is kept. After deletion or retention expiry this cannot be matched yet (W40; QW-10). |
| **Waitlist entry** | A person's request for a place. | `entryId`, `personId`, `role`, `confirmedAt` or none, `state` (section 2.2). There is no separate join-time field: `confirmedAt` is the only time the order uses (W15). | Joining grants nothing (A12). An entry holds no wallet address, no Pro interest, no survey answer and no free text (K1; W35). |
| **Invitation** | One place offered to one named person for one role in one wave. | `inviteId`, `codeHash`, `codePrefix`, `personId`, `role`, `waveId`, `issuedBy`, `issuedAt`, `expiresAt`, `source`: `direct` (wave 1) or `waitlist` (with `entryId`), `outOfOrderReason` or none, `state` (section 2.3). | Single use (A11). Issued only by Charlie or a person Charlie named (A10). |
| **Access record** | The person's access to the alpha. | `personId`, `state` (section 2.1), `noticeVersion` agreed, history of events with `actor`, `at`, `reason`. | Four access states (A23). Every change records who, when and why (A23). |
| **Access event** | One append-only change. | `eventId`, `at`, `kind`, `personId` or scope, `actor` (account id, or `system` for expiry and automatic gates), `reason`, previous event hash. | The hash chain makes a gap or an edit visible. [engineering: same as `entitlements/README.md` §5] |

**Actors.** `owner` (Charlie), `named-issuer` (a person Charlie named in a dated `DECISIONS.md` entry; A10, A24), `participant` (the person themselves), `system` (expiry timers and the automatic security gates G5–G11). There is **no agent actor**. An agent may draft a list of entries to invite (A10). It never issues an invitation, never grants, restores or unpauses access, and never decides an appeal (A24, A35; DRAFT I9). An action from any actor not allowed for it in section 2 fails with `not-allowed` and writes nothing.

## 2. States a person can be in

A person is in exactly one **waitlist state** (or has no entry), at most one **live invitation**, and exactly one **access state** once they redeem. The user always sees one plain status line, derived in this order (first match wins):

| Shown status | Derived from | What the person may do |
| --- | --- | --- |
| Removed | access `removed` with any cause other than `left` or `left-while-paused` | Read the reason and how to appeal (A30). Ask for a copy or deletion of their data (W39). |
| Paused | access `paused`, or access `removed` with cause `left-while-paused` (W42) | Same as removed, plus see the pause scope. Their own wallet keeps working outside Bark (A26). While access is `paused`, leave at any time (A29); the pause stays even after leaving (W42). |
| Active | access `active` | Use the alpha. Leave at any time (A29). |
| Invited | a live invitation (`issued`, not expired) | Redeem it, or let it expire. |
| On the waitlist | entry `waiting` with `confirmedAt` set | Withdraw. Nothing else. It grants nothing (A12). |
| Confirm your contact | entry `waiting` without `confirmedAt` | Confirm, or let it lapse (W13). |
| You left | access `removed` with cause `left` | Join the waitlist again when it is open (W10), or accept a new invitation (W41). Ask for a copy or deletion of their data (W39). No appeal text: leaving is not a penalty (QW-7). |
| Not on the list | none of the above | Join the waitlist when it is open (W10). |

A live invitation or a `waiting` entry always outranks a `left` access record, because only `invite-issued` moves that record (section 2.1). A leaver who joins the waitlist again therefore sees "Confirm your contact" until they confirm, then "On the waitlist", and never a "You left" line that hides a pending confirmation (W13). A person who left while paused is the exception: "Paused" outranks their `waiting` entry, because that entry cannot lead to an invitation until the owner lifts the pause (W42). They never see "On the waitlist", as if an invitation could still follow.

The shown status never contains a number of places, a queue position, a date or a promise (W36; QW-6).

### 2.1 Access states (A23)

| From | To | Event | Allowed actor | Rule |
| --- | --- | --- | --- | --- |
| (none) | `invited` | `invite-issued` | owner, named-issuer | Section 3. The access record starts at `invited` when the invitation is issued. |
| `invited` | `active` | `redeemed` | participant | Section 4. Needs every eligibility gate G1–G4 to pass and the current notice agreed (A20, A21). |
| `invited` | (none) | `invite-expired` or `invite-revoked` | system or owner, named-issuer | The access record closes. The person may join the waitlist again (W24). |
| `active` | `paused` | `paused` | owner, named-issuer, or system (gates G5–G11 only) | Smallest scope that stops the problem (A25). One reviewer-verified piece of hard evidence (A27). |
| `paused` | `active` | `unpaused` | owner only | A recorded reason, after a fresh review session checks the fix. That review is same-model review, not an independent approval (10 Dec Q15 C; DRAFT I15). Without a reason it is refused with `reason-required`. |
| `active` or `paused` | `removed` | `removed` | owner, named-issuer | Two independent items of evidence. The removal stays appealable. The person is told the reason and how to appeal (A27, A30). Speed, wallet size or buying early alone is never a reason (A28). |
| `active` | `removed` with cause `left` | `left` | participant | Leaving ends access at once and frees the seat (A29). It is not a penalty: no appeal text, no conduct record (QW-7). |
| `paused` | `removed` with cause `left-while-paused` | `left` | participant | The same `left` event and the same rights as leaving while `active`: access ends at once and the seat is freed (A29). The cause comes from the state the person left; the caller never chooses it. The pause is kept on the record (W42). |
| `removed` with cause `left-while-paused` | `removed` with cause `left` | `unpaused` | owner only | Lifts a pause that outlived the person's access, under the same rule as `paused` → `active`: a recorded reason, after a fresh review session checks the fix (10 Dec Q15 C). Without a reason it is refused with `reason-required`. Afterwards the person is an ordinary leaver (W41). |
| `removed` with cause `left` | `invited` | `invite-issued` | owner, named-issuer | A leaver comes back only through a new invitation (W41), which follows W1–W9 like any other. The `personId` stays the same, so the person does not count twice (A6). [proposal: QW-9] |
| `removed` with any cause other than `left` or `left-while-paused` | `active` | `restored` | owner only | Only after an appeal or a material-error correction, with a recorded reason (6 Dec #12). Restoring is never automatic. A removal for conduct never ends through a new invitation. |

Every other transition is refused with `invalid-transition` and writes nothing. A pause or removal never takes funds, never blocks the person's own wallet and never invents consent (A26; DRAFT I13, I14).

The notice: when the notice version changes, an `active` person stays `active`, but every session is refused with `notice-not-agreed` until they agree to the new version (A21; G2). This is a gate, not a fifth state.

### 2.2 Waitlist entry states

| State | Meaning | Ends by |
| --- | --- | --- |
| `waiting` | Joined. Unconfirmed until `confirmedAt` is set. | `admitted`, `withdrawn`, `lapsed` |
| `admitted` | An invitation was issued from this entry. | Terminal for the entry. The invitation's own state takes over. |
| `withdrawn` | The person withdrew, or asked for deletion. | Terminal. |
| `lapsed` | The contact was not confirmed in time (W13). | Terminal. |

### 2.3 Invitation states

| State | Meaning |
| --- | --- |
| `issued` | Live until `expiresAt`. |
| `redeemed` | Used once. Can never be used again (W20). |
| `expired` | `now ≥ expiresAt` and not redeemed. Derived from the clock. No job has to run for it to hold (W23). |
| `revoked` | The issuer withdrew it before use, with a reason. |

## 3. Issuing an invitation

- **W1.** Only `owner` or `named-issuer` issues an invitation. An agent may produce a draft list from section 5. The draft is never an invitation, and no code path turns a draft into one without a human action. [rests on: A10, A24, A35]
- **W2.** An invitation names one person, one role and one wave. The person's role on the invitation must equal their role on their waitlist entry when `source` is `waitlist`. Changing a person's role needs a new waitlist entry. [rests on: A9, A11]
- **W3.** The issuer sets `expiresAt`. It must be later than `issuedAt` and at most `issuedAt + maxInviteSeconds`. The default is 7 days and the maximum is 30 days. Both are named constants in reviewed source. [rests on: A11 (issuer sets the expiry); the default and maximum are proposal QW-5]
- **W4.** Issuing is refused with `wave-not-open` unless the invitation's wave is `open`. [rests on: A14]
- **W5.** Issuing is refused with `seats-full` when it would make `seatsHeld` larger than the open wave's `seatTarget`. `seatsHeld` counts live invitations plus `active` and `paused` people (section 5.1). This cap is never overridden. [rests on: A6, A29; how a seat is counted is proposal QW-1]
- **W6.** Every invitation passes the in-order check of W28 when it is issued. An invitation that fails it is allowed only for `owner` and only with a written `outOfOrderReason`; otherwise issuing is refused with `out-of-order` and nothing is written. [rests on: 10 Dec Q16 B; A13]
- **W7.** The invitation code:
  - is 24 random bytes from `node:crypto` `randomBytes`, base64url, behind a fixed recognisable prefix that differs from the API key prefix `bk_`;
  - is returned only in the issuing call's result and delivered only to the person's confirmed contact;
  - is stored only as its SHA-256 hash and a short display prefix.

  The code never appears in a log, an event, an error or a metric. [engineering: `packages/auth/src/keys.ts` decisions 1–3]
- **W8.** Issuing never asks for, reads or stores a wallet address, a payment, a token holding or a signature. An invitation grants no trading authority and no API key scope. [rests on: VISION principles ("a wallet connection grants no trading authority"); A16; 9 Dec C5]
- **W9.** In wave 1 every invitation has `source: direct`, because there is no waitlist yet. From wave 2, an invitation may have either source. A `direct` invitation in wave 2 or later fails the in-order check (W28) and needs `owner` and a reason (W6). [rests on: A10, A12]
- **W41.** A person whose access is `removed` with cause `left` may be invited again, from a new waitlist entry or directly. The invitation follows W1–W9 and takes a seat like any other (W5). It moves the access record from `removed` (cause `left`) to `invited` (section 2.1). The person keeps their `personId` while their contact is kept (W40), so `cumulativePeople` does not change when they become `active` again. A person removed for any other cause is refused with `invalid-transition`; only `restored` ends that removal, and only the owner's `unpaused` ends cause `left-while-paused` (W42). [rests on: A6 ("a returning person never counts twice"); A29; that a leaver may be invited again is proposal QW-9]
- **W42.** Leaving never ends a pause. A `paused` person may leave at any time (A29), and their record becomes `removed` with cause `left-while-paused`, not `left`. While that cause stands:
  - they may join the waitlist again (W10), and the join answers like any other (W14), but the entry is not invitable (W26) and never appears in the suggested order;
  - every `invite-issued` for them, by `owner` or `named-issuer`, from an entry or `direct`, with or without an `outOfOrderReason`, is refused with `invalid-transition` and writes nothing;
  - `restored` is refused with `invalid-transition`, and G4 fails (W16);
  - their shown status is "Paused" (section 2).

  This access-state check runs before W4–W6 and W28, so the answer is always `invalid-transition`, whatever the wave, the seats or the order.

  Only `owner` lifts the pause, with the `unpaused` event of section 2.1: a recorded reason, after a fresh review session checks the fix. That moves the record to `removed` with cause `left`, and from then on W41 applies as to any leaver. An out-of-order invitation reason (Q16 B) is never a pause lift: the pause and the order are two separate records, each with its own reason. If Charlie picks QW-7 (a), the separate `left` state carries the same pause flag and rules. [rests on: 10 Dec Q15 C (only the owner ends a pause, with a reason, after a fresh review); 10 Dec Q16 B (Charlie's exceptions carry a recorded reason); A25, A27, A29; section 2.1 (`paused` → `active` is owner only)]

## 4. Joining the waitlist and redeeming an invitation

### 4.1 Joining

- **W10.** The waitlist accepts joins only while Charlie has it open. It never opens before the legal team has answered for the alpha's regions and its participant notice. Before that, the join route answers `waitlist-closed`. [rests on: A47; 8 Dec evening B9; A14 (nothing opens by itself)]
- **W11.** A join needs a role and a contact detail, and nothing else. No wallet, no social handle, no referral code, no payment, no free text. [rests on: K1; 6 Dec #4; A12]
- **W12.** A join creates an unconfirmed entry and sends a single-use confirmation to the contact. The confirmation follows the `TelegramBindingStore` pattern: one pending challenge per contact, consumed on use, replaced on reissue. Its TTL is 24 hours. [engineering: `packages/auth/src/telegram-binding.ts:28-70`]
- **W13.** An entry that is not confirmed within the TTL becomes `lapsed`. It has no place in the order and is not counted in M02. [engineering]
- **W14.** One normalized contact holds at most one `waiting` entry. A second join with the same contact leaves the existing entry unchanged (a confirmed entry keeps its `confirmedAt`; an unconfirmed one stays unconfirmed) and answers without saying whether it existed. [engineering: dedupe; no enumeration]
- **W15.** The "join time" of Q16 B is `confirmedAt`, the time the contact was confirmed, not the first submit. An unconfirmed entry has no `confirmedAt` and no place in the order, so an unconfirmed submit reserves nothing. The W13 TTL counts from the `at` of the join event, which is never used for ordering. [engineering: a bulk of unconfirmed joins cannot push real people back]

### 4.2 Redeeming

- **W16.** Redemption passes only if every eligibility gate passes:
  - **G1:** a live invitation exists;
  - **G2:** the current notice is agreed in the same flow (A20, A21);
  - **G3 and A8:** the compliance evaluator, given a counsel-approved matrix, returns `permit` for the alpha service, the person's country and the adult age tier;
  - **G4:** the person is not paused, and not removed for any cause other than `left` (a returning leaver passes G4; W41). Cause `left-while-paused` fails G4 (W42).

  Until a counsel-approved matrix exists, G3 fails, so **every redemption fails closed** with `not-eligible-yet`. That is the intended state before the legal answers. [rests on: G1–G4; 10 Dec Q18 A; A47; how adulthood is checked is proposal QW-4]
- **W17.** Redemption needs the code and proof of control of the invitation's contact: a fresh single-use confirmation sent to that contact (W12 pattern, TTL 300 s). A forwarded code alone is not enough. [rests on: A11 ("one named person"); engineering]
- **W18.** A code is parsed strictly: the exact prefix, base64url only, the exact length, no whitespace, no trailing text. Anything else is `malformed`. [engineering: `packages/auth/src/keys.ts:92-102`]
- **W19.** The lookup hashes the presented code and compares it with every stored live hash in constant time, as `KeyStore.verify` does. [engineering: `packages/auth/src/keys.ts:137-144`]
- **W20.** Redemption is atomic, and a replay is told apart from a second redemption:
  - **Request key.** Every redemption request carries a `requestId` (random, opaque, chosen by the client per attempt). The `redeemed` event records the `requestId` together with the id of the single-use contact confirmation it consumed (W17). That pair is the **replay key**.
  - **Atomic step.** Checking that the invitation is still `issued`, consuming the confirmation and writing `redeemed` happen in one serialized store operation. Inside it, the invitation's state is checked first.
  - **Replay.** A request whose code matches a `redeemed` invitation and whose `requestId` and confirmation id both equal the recorded replay key is a replay. It returns the first result's outcome, writes nothing, and issues no second session or credential.
  - **Any other request with a redeemed code** is a second redemption: a new `requestId`, another confirmation, or no confirmation. It answers `not-valid` publicly and is logged with reason `already-used` (W21). It does not count as a confirmation failure (W31).
  - Two concurrent redemptions of one code with different `requestId`s therefore end with exactly one `redeemed` event and one `already-used` refusal. A redeemed code stays redeemed forever.

  [engineering: single-use; the replay key binds a retry to the first redemption's single-use confirmation, so a copied code cannot reuse it]
- **W21.** The public answer for an unknown, revoked or already-used code is one answer: `not-valid`. `expired` and `malformed` are answered as such, so the person knows to ask for a new invitation. The access log keeps the exact reason. [engineering: no enumeration; the code space is too large to guess]
- **W22.** Redemption does not ask for a wallet. The participant connects an external wallet later, inside the alpha, under the wallet rules A15–A19. [rests on: A15, A16, A18; 6 Dec #16]

### 4.3 Expiry

- **W23.** An invitation is expired when `now ≥ expiresAt`. Every read derives this from the clock. A missed expiry job can never keep a code alive. The `invite-expired` event is written on the first read after expiry, or by a sweep, whichever comes first. Both write the same event once. [engineering]
- **W24.** When an invitation from the waitlist expires or is revoked, the person may join again. The new entry gets a new `confirmedAt` when confirmed, so it goes to the back of their role's order. [proposal: QW-8]
- **W25.** An invitation's expiry is never extended. The issuer revokes it and issues a new one, which follows W3–W6 again. [engineering: one record, one expiry]

## 5. Waitlist order (no paid skipping)

### 5.1 Need and seats

For the open wave and each role:

- `seatsHeld(role)` = live invitations for that role + `active` people with that role + `paused` people with that role. [proposal: QW-1]
- `need(role)` = `roleTargets[role]` − `seatsHeld(role)`.
- `cumulativePeople(role)` = every person who has ever been `active` with that role. It never goes down, even when a person leaves, is removed or asks for deletion (W39). Reports use this count (A6, M01). [rests on: A6, A29]

The default `roleTargets` come from the approved mix of 30 traders, 15 beginners, 10 creators and 5 organizers. Each value is scaled to the wave's `seatTarget` by the largest-remainder method, and ties are broken in the enum order of section 1. Charlie may set other targets when he opens a wave. [rests on: A7 ("roughly the same proportions"); the rounding rule is proposal QW-2]

| Wave | Seats | Experienced traders | Beginners | Creators | Community organizers |
| --- | --- | --- | --- | --- | --- |
| 1 | 15 | 8 | 4 | 2 | 1 |
| 2 | 30 | 15 | 8 | 5 | 2 |
| 3 | 60 | 30 | 15 | 10 | 5 |

### 5.2 The suggested order

- **W26.** The suggested order covers the **invitable** entries: confirmed `waiting` entries whose person could be invited now under section 2.1, that is, a person with no access record or with access `removed` with cause `left` (W41). An entry whose person has a live invitation, is `active` or `paused`, left while paused (cause `left-while-paused`, W42), or is removed for any other cause is left out of the order. Its join still answers exactly like any other join (W14), so a join cannot tell anyone who is a member. The order is: first every invitable entry whose role has `need > 0`, then every other invitable entry. Inside each group, entries are ordered by `confirmedAt`, then by `entryId`. [rests on: 10 Dec Q16 B "The role the cohort still needs comes first, then join time"; the `entryId` tie-break and the invitable filter are engineering]
- **W27.** The order function takes **only** `role`, `confirmedAt`, `entryId` and the per-role `need`. The invitable filter of W26 runs before it, on access states only. Its input type has no other field, so a caller cannot pass anything else. Nothing else can move a person up the waitlist:
  - payment, a plan, Pro interest (K1) or a willingness-to-pay answer;
  - wallet balance, token holdings or trading history;
  - follower counts, referrals, or who the person knows;
  - how often they joined, how fast they clicked, or the region they are in.

  [rests on: K1 ("the alpha waitlist stays access-only"); 9 Dec C2, C5; A28; 6 Dec #18]
- **W28.** The order is a suggestion for a human issuer, and the code enforces it with one **in-order check** at every issuance. An invitation is **in order** only when all of these hold:
  1. its `source` is `waitlist`, or its `source` is `direct` and its wave is wave 1 (W9);
  2. its role has `need > 0` (section 5.1);
  3. for `source: waitlist`, its entry is the **first invitable entry of that role** in the W26 order.

  The check is computed at the moment of issuance, from the store's current state, inside the same serialized store operation that writes `invite-issued`. Each issuance in a batch is its own check, so the order and every `need` already reflect the invitations issued before it. Point 3 compares entries of the same role only: an issuer may pick any role with `need > 0`, but inside that role must take the entry that has waited longest. An invitation that is not in order is an out-of-order admission: `named-issuer` is refused with `out-of-order`, with or without a reason; `owner` is refused with `out-of-order` without a reason and succeeds with one. In every refusal nothing is written. On success the reason is stored in `outOfOrderReason` on the invitation and its `invite-issued` event, and so it is in the access log. A reason never cites a payment, a plan, a promise of promotion or a relationship to a token. Reviewers check out-of-order reasons in the access log. [rests on: 10 Dec Q16 B; A13; 9 Dec C6 (no paid ranking); the per-role comparison and the per-issuance recomputation are engineering]
- **W29.** The order is deterministic. The same entries and needs always give the same order, whatever order the store returns them in. [engineering]

## 6. Abuse limits

All limits use `TokenBucketService` (`packages/api/src/limits.ts:256`). The numbers are engineering defaults, set as named constants in the implementing item and checked in review. They are the same for every person. No plan, role or wave changes them. [rests on: 9 Dec C5 (free features have no plan-dependent limit); engineering]

Every bucket is a `BucketKey` (`packages/api/src/limits.ts:23-27`): a `route` and a `subject` of one of the existing kinds (`:19-21`). No new subject kind is added. A bucket that is not per route uses an explicit internal budget name in `BucketKey.route`, as the field's comment allows, so it can never share a bucket with an account's own `principal` budget.

| Route | `BucketKey.route` | `BucketKey.subject` | Default budget |
| --- | --- | --- | --- |
| Join the waitlist | the join route's method and template | `ip-hash` | 5 per hour |
| Join the waitlist | the join route's method and template | `global` | 500 per hour |
| Send a contact confirmation (join or redeem) | internal name `alpha-access:contact-confirmation` | `principal`, `id` = the `contactKey` (W37), never the contact itself | 3 per hour |
| Redeem an invitation | the redeem route's method and template | `ip-hash` | 10 per hour |
| Redeem an invitation | internal name `alpha-access:redeem-invite` | `principal`, `id` = the invitation's `inviteId`, used only after a hash match (W19), never the code | 5 per hour |
| Redeem an invitation | the redeem route's method and template | `global` | 300 per hour |

- **W30.** A refused request answers `rate-limited` with the retry time from the bucket, and writes no entry, event or confirmation. [engineering]
- **W31.** Five failed contact confirmations on one invitation revoke it with reason `too-many-confirmation-failures`. The issuer may issue a new one. [engineering]
- **W32.** There are no participant referral codes and no "invite a friend". Every invitation comes from a human issuer (W1), so a participant cannot multiply places. [rests on: A10]
- **W33.** Speed alone is never abuse. A fast join, a fast redeem or an early join is never a reason to lapse, reorder, pause or remove anyone. Limits only refuse requests. They never change a person's state. [rests on: A28; 6 Dec #18]
- **W34.** Social and messaging room invitations (`packages/messaging`, `packages/community`) never grant alpha access, and alpha invitations never grant room membership. The two use separate types and stores. [engineering: same word, different meaning]

Sybil joins (one human with many contacts) are not solved by code in a 60-person alpha. Every invitation is issued by a human who sees the draft list, and a person counts once (A6). If the issuer finds two entries for one human, the later ones are `withdrawn` with reason `duplicate-person`. [engineering; DRAFT A27 covers lasting penalties]

## 7. Privacy of waitlist and invitation data

- **W35.** Data kept, and nothing more: contact detail, role, join and confirmation times, invitation times, waves, access events with actor and reason, and the notice version agreed. No wallet address, no Pro interest, no survey answer, no free text from the person, no IP address (only the limiter's `ip-hash` bucket key, which the limiter keeps on its own). [rests on: K1; 6 Dec #4; A31, A32; alpha-metrics ST6]
- **W36.** Nothing about the waitlist is public. There is no public list, count, position, role mix or wave fill. A person sees only their own status line (section 2). Metrics M01 and M02 report counts and medians only, to Charlie and the people he names. [rests on: A33; alpha-metrics M01, M02; QW-6]
- **W37.** The contact detail lives in its own restricted record (`contactRef`). Access events, waitlist entries and invitations hold `personId` and never the contact. Reports and logs never carry it. The redacted logger (`telemetry` row in `docs/privacy-data-map.md`) must never receive it or a code. Where a value derived from the contact is needed before or outside the contact record (the limiter bucket in section 6), it is the `contactKey`: a keyed hash (HMAC-SHA-256) of the normalized contact, with a key held outside the limiter and alpha stores. A plain unkeyed hash is not allowed, because a contact list could reverse it. The limiter store therefore holds the `contactKey`, an `inviteId` or an `ip-hash`, and never the contact or a code. Where the key is held is decided by the implementing item in review, with no new environment variable outside that review. [rests on: A32; engineering]
- **W38.** Before any store holds real data, the implementing item adds one row to `docs/privacy-data-map.md` (for example `alpha-access`, with key `retention.alpha-access.seconds`), and gate 48 is green. Retention follows alpha-metrics ST6, and stays a proposal until Q05 answers. Until then only Charlie and the people he names may read these records. [rests on: A33; 6 Dec #10; alpha-metrics ST6]
- **W39.** Export and deletion go through `PrivacyRequests` (`packages/compliance`). Deletion erases the contact and every record that names it. A tombstone keeps only the `personId`, the role and the fact that the person was once `active`, so `cumulativePeople` never drops (A6). A waiting entry that is deleted is `withdrawn`. [rests on: A20 item 6; A6; engineering]
- **W40.** A person who joins again after leaving is matched by their confirmed contact to the same `personId` **while their contact record still exists**, so they never count twice (A6). The contact record is erased by a deletion request (W39), and also by ST6 retention, 30 days after the person leaves the waitlist or the alpha (`docs/bark/product/alpha-metrics/README.md`, row ST6). After either, nothing the code keeps can match the person, and a returning person gets a new `personId` and would count twice. **That breaks A6, and no owner or legal answer settles it yet: QW-10.** Until Charlie and the legal team (Q05) answer, the code builds QW-10 option (b): the tombstone keeps no value derived from the contact, and every cumulative count that could include such a return carries the label "may count a returning person twice after deletion or retention expiry". The code marks this behaviour as a proposal. It never presents the count as exact. [rests on: A6 (matching while the contact is kept); 6 Dec #10; ST6; the behaviour after erasure is proposal QW-10]

## 8. Acceptance tests for the implementing item

All tests are offline and deterministic:

- an injected clock (integer seconds), an injected random source and in-memory stores;
- no network and no real contact delivery (a recording fake);
- a synthetic, fictitious compliance matrix, marked synthetic as `packages/compliance/src/types.ts:27-31` requires;
- no wallet, no RPC, no signing.

The implementing item writes these tests. Its first test (T-W1) fails on `main` at `4bf83d3e`, because no alpha-access module exists. This spec item's areas are docs only, so it adds no test file (see the PR body).

| ID | Covers | Setup | Pass when |
| --- | --- | --- | --- |
| T-W1 | W7, W19, W20 | Issue one invitation and redeem it. Then: (a) a second redemption in sequence with a new `requestId`; (b) the same `requestId` with another confirmation; (c) an exact replay (same `requestId`, same consumed confirmation). Separately, on a fresh invitation, two concurrent calls with different `requestId`s. | Exactly one `redeemed` event per invitation. (a), (b) and the losing concurrent call answer `not-valid` publicly and `already-used` in the log, and none counts toward W31. (c) returns the first outcome and writes nothing. |
| T-W2 | W7 | Issue, then read every event, log line, error and metric the flow produced. | The plaintext code appears only in the issuing result. The store holds a 64-hex hash. |
| T-W3 | W3, W23 | Clock at `expiresAt − 1`, `expiresAt`, `expiresAt + 1`. No sweep runs. | Redeemable only at `expiresAt − 1`. `expired` at the other two. One `invite-expired` event, even after a sweep and a second read. |
| T-W4 | W3 | `expiresAt` equal to `issuedAt`, at `issuedAt + max + 1`, non-integer, negative. | Each is refused. Nothing is written. |
| T-W5 | W1, A35 | Issue, unpause and restore as `participant`, as `system`, and as an unknown actor. | `not-allowed`, nothing written. |
| T-W6 | W4, W5 | Wave closed. Then the wave open with `seatsHeld = seatTarget`. | `wave-not-open`, then `seats-full`, even for `owner` with a reason. |
| T-W7 | W6, W28 | Issue for a role with `need = 0`, without and with a reason, as `named-issuer` and as `owner`. | Only `owner` with a reason succeeds, and the reason is in the event. |
| T-W8 | W26, W29 | A fixed set of entries across roles and needs, fed in three different store orders. | The same order each time: needed roles first, then `confirmedAt`, then `entryId`. Entries of `active`, `paused`, invited or conduct-removed people are not in it (W26). |
| T-W9 | W27 | The same entries, with extra fields (Pro interest, a WTP arm, a wallet balance, a plan) added by a cast. | The order is unchanged. The type check rejects the extra fields without the cast. |
| T-W10 | W16 | Matrix missing, `deny`, `review-required` and `permit` for the alpha service and adult tier. | Only `permit` redeems. Every other case is `not-eligible-yet` and writes no access change. |
| T-W11 | W16, A21 | Redeem without agreeing to the current notice. Then change the notice version for an `active` person. | No redemption. Then sessions are refused with `notice-not-agreed` and the state stays `active`. |
| T-W12 | W17 | Redeem with the right code but no contact confirmation, then with a wrong confirmation, five times. | Refused each time. After the fifth failure the invitation is `revoked` (W31). |
| T-W13 | W18, W21 | Malformed codes (wrong prefix, padding, whitespace, wrong length), an unknown well-formed code, a revoked code. | `malformed` for the first set. `not-valid` for the unknown and the revoked code, with the same answer shape. |
| T-W14 | W12–W15 | Join twice with one contact, (a) before confirming and (b) after confirming. Join without confirming past the TTL. | One entry each time, unchanged by the second join, with the same answer shape whether or not it existed: in (a) it is still unconfirmed and has no `confirmedAt`; in (b) it keeps its `confirmedAt`. The entry that is never confirmed is `lapsed`, not in the order and not counted. |
| T-W15 | W10 | Join while the waitlist is closed. | `waitlist-closed`. Nothing is written and no confirmation is sent. |
| T-W16 | section 2.1 | Every pair of (state, event) not in the table, including `restored` from `removed` with cause `left`, `restored` from `removed` with cause `left-while-paused`, and `invite-issued` from `removed` with any cause other than `left` (cause `left-while-paused` included). | `invalid-transition`. Nothing is written. |
| T-W17 | W5, W6, W9, W28, A29, section 5.1 | Wave 1 open with the section 5.1 targets (8/4/2/1, `seatTarget` 15) and the synthetic `permit` matrix. Fifteen people, each invited `direct` by `named-issuer` and redeemed: 8 `experienced-trader`, 4 `beginner`, 2 `creator`, 1 `community-organizer`. Then: (1) one `beginner` P leaves; (2) `named-issuer` invites a new person directly as `creator`; (3) `named-issuer` invites a new person Q directly as `beginner`; (4) Q redeems; (5) `owner` invites one more person directly, with an `outOfOrderReason`. | Before (1): `seatsHeld` is 15 = 8 + 4 + 2 + 1; `cumulativePeople` 15. After (1): `seatsHeld` 14 (beginner 4 − 1 = 3); `need(beginner)` = 4 − 3 = 1, every other `need` 0; `cumulativePeople` stays 15 (beginner 4; P was `active` once). (2) `out-of-order`, because `need(creator)` = 2 − 2 = 0; nothing is written. (3) Success: `direct` in wave 1 and `need(beginner)` 1 > 0 make it in order (W28 points 1–2), and W5 holds, because 14 + 1 = 15 ≤ 15. Now `seatsHeld` 15 (beginner 3 active + 1 live invitation) and `need(beginner)` 0; `cumulativePeople` is still 15, because an invitation alone never counts. (4) Q's invitation is no longer live, and Q is `active`: `seatsHeld` stays 15; `cumulativePeople(beginner)` 4 → 5, the other roles unchanged (8, 2, 1), so the sum over the four roles is 16. (5) `seats-full` (15 + 1 > 15), even for `owner` with a reason; nothing is written, and the two counts stay at 15 and 16. |
| T-W18 | W39, W40, QW-10 | (a) A person leaves and the same contact joins again within the retention period, then is invited and redeems. (b) Delete an active person's data, then the same contact joins again and is activated. (c) A person leaves, the clock passes the ST6 contact retention, then the same contact joins again and is activated. | (a) The same `personId`; `cumulativePeople` unchanged. (b) and (c) Contact erased; tombstone kept with no contact-derived value; `cumulativePeople` unchanged by the erasure, then plus one on the new activation, and the count carries the QW-10 label. |
| T-W19 | W35, W37, section 6 | Snapshot every record, log line and limiter bucket key and state after a full join, invite, redeem, leave run. | No wallet address, no free text, no IP address. The contact detail appears only in the contact record. Every limiter key is one of the six rows of section 6, and none holds the contact, its unkeyed hash or a code. |
| T-W20 | W30, W33 | Exceed each budget in section 6. | `rate-limited` with a retry time. No entry, event or confirmation. No person's state changes. |
| T-W21 | W34 | A messaging room invitation id presented as an alpha code, and the other way round. | Refused both ways. |
| T-W22 | section 1 | Replay the event log into a fresh store. Then remove one event from the middle. | The replay gives the same states. The removal fails the hash chain check. |
| T-W23 | W41, W13, section 2, section 2.1 | An `active` person leaves. Then an issuer invites them again and they redeem. Separately, a second person leaves, joins the waitlist again and does not confirm, then confirms. Separately, an issuer tries to invite a person removed for conduct. | After leaving, the shown status is "You left", with no appeal text. The new invitation and the redemption succeed for the same `personId`, and `cumulativePeople` does not change. The second person's status is "Confirm your contact" until they confirm, then "On the waitlist", never "You left" while the entry is `waiting`. The invitation for the conduct-removed person is refused with `invalid-transition` and nothing is written. |
| T-W24 | W6, W26, W28 | Wave 2 open, role `beginner` with `need = 2`, two invitable confirmed `beginner` entries E1 and E2 (E1 confirmed earlier), and one `creator` entry confirmed before both with `need > 0`. (a) `named-issuer` invites E2 while E1 is `waiting`, without and with a reason. (b) `owner` invites E2 without a reason, then with one. (c) On a fresh store, `named-issuer` invites E1, then E2, in one batch, then a third `beginner` entry E3. (d) `named-issuer` invites E1 while the earlier `creator` entry is `waiting`. (e) An `active` person's stray `beginner` entry confirmed before E1; `named-issuer` invites E1. (f) A `direct` invitation in wave 2 by `named-issuer`. | (a) `out-of-order` both times; nothing is written. (b) `out-of-order` without a reason, nothing written; then success, with the reason in `outOfOrderReason`, in the `invite-issued` event and in the access log. (c) E1 and E2 succeed, because the check is recomputed after E1's issuance; E3 is `out-of-order`, because `need` is now 0. (d) Success: each role is compared on its own. (e) Success: the stray entry is not in the order. (f) `out-of-order`; nothing is written. |
| T-W25 | W42, W16, W26, section 2, section 2.1 | Wave 2 open. An `active` `beginner` R is paused by `named-issuer`. R leaves, joins the waitlist again and confirms. R's entry is confirmed before another invitable `beginner` entry E, and `need(beginner)` > 0. Then: (a) read R's shown status and the suggested order; (b) `named-issuer` invites R from the entry, and then directly; (c) `owner` invites R directly, with an `outOfOrderReason`; (d) `owner` `restored` with a reason; (e) `named-issuer` `unpaused` with a reason, then `owner` `unpaused` without one; (f) `owner` `unpaused` with a reason, then `named-issuer` invites R from the same entry, and R redeems. | After the leave: the record is `removed` with cause `left-while-paused`, and `seatsHeld` has dropped by one. (a) "Paused", never "On the waitlist" or "You left"; R's entry is not in the order, and E is the first `beginner` entry. (b) and (c) `invalid-transition`, nothing written. (d) `invalid-transition`, nothing written. (e) `not-allowed`, then `reason-required`; nothing written. (f) The `unpaused` event holds the reason and moves the record to cause `left`; R's entry joins the order at its own `confirmedAt` (first); the invitation is in order and succeeds; the redemption makes R `active` with the same `personId`, and `cumulativePeople` does not change. |

## 9. Open questions for Charlie

None of these is about a price. Pricing is not decided here (9 Dec C2; 10 Dec Money 8). Until Charlie answers, the code builds the recommendation, unless the row names another option for the meantime (QW-7, QW-10), and marks the value as a proposal.

| ID | Question | Options | Recommendation |
| --- | --- | --- | --- |
| QW-1 | What does a wave's number (15, 30, 60) cap? A6 counts cumulative unique people. A29 says leaving frees the place for a new person. | (a) The number caps seats held at one time (live invitations + active + paused). The cumulative count is reported and may pass the number when someone leaves and is replaced. (b) The number caps cumulative people. A leaver's place is not refilled until the next wave. | **(a).** It is the only reading in which A29's "frees the place" does anything. The cumulative count stays honest in the metrics (M01). |
| QW-2 | Per-wave role targets. | (a) The largest-remainder table in section 5.1 (8/4/2/1, 15/8/5/2, 30/15/10/5). (b) Charlie sets each wave's targets by hand when he opens it. | **(a) as the default, with (b) allowed when opening a wave.** It follows A7 without a new decision for every wave. |
| QW-3 | Which contact channel carries waitlist confirmations and invitation codes? | (a) Email only. (b) Telegram only (an existing binding pattern, `packages/auth/src/telegram-binding.ts`). (c) Either, chosen by the person. | **(a) for the alpha.** One channel means one privacy-map row and one notice text, and email needs no third-party account. The legal pack (Q05) covers it either way. |
| QW-4 | How is "adults only" (A8, 10 Dec Q18 A) checked in a devnet alpha? | (a) The person confirms they are an adult in the notice flow, and the legal team confirms that is enough for a devnet alpha. (b) A document check by a provider (a new paid service). (c) As the legal team decides per region. | **(a), and ask the legal team as part of the region question.** (b) is a new paid service and a new data store. |
| QW-5 | Invitation expiry: default and maximum. | (a) Default 7 days, maximum 30. (b) Default 14 days, maximum 30. (c) No maximum. | **(a).** A short life limits a forwarded or leaked code. The issuer can always send a new one. |
| QW-6 | May a person see their waitlist position? | (a) No. Status only: "on the waitlist, no date promised". (b) Yes, a number. (c) A rough band ("early", "later"). | **(a).** A number invites gaming, would reveal the role mix, and changes when a role's need changes, which would look unfair. |
| QW-7 | A23 lists four access states. Is leaving a fifth state, `left`? | (a) Yes, a separate `left` state, never shown as a penalty. (b) No: `removed` with cause `left`, as this spec builds it now. | **(a).** "Removed" reads as a penalty (A30 attaches appeal text to it). Until Charlie answers, the spec keeps A23's four states and uses (b). |
| QW-8 | When an invitation from the waitlist expires unused, where does the person go? | (a) To the back of their role's order, as a new join. (b) Back to their original place, once. (c) Off the list. | **(a).** It is simple, cannot be gamed by letting codes lapse, and the person can still join again. |
| QW-9 | May a person who left be invited again? A6 says "a returning person never counts twice", which assumes a return is possible. A29 says leaving "frees the place only for a new person", which can also be read as "the leaver never comes back". | (a) Yes. A leaver may join the waitlist again or be invited directly. The new invitation follows W1–W9 and takes a seat like any other, and the person keeps their `personId` (W41). (b) No. A leaver never returns to the alpha. Every invitation to them is refused. | **(a).** A6 only makes sense if people can return. A29 is read as "the leaver does not keep the place; it goes to whoever is invited next". Until Charlie answers, the code builds (a) (W41) and marks it as a proposal. |
| QW-10 | A6 says a returning person never counts twice. A deletion request (W39) and ST6 retention (contact erased 30 days after leaving) erase the only thing that matches a returning person. Which gives way? This is a question for Charlie and for the legal team (Q05). | (a) The tombstone keeps a keyed hash (HMAC-SHA-256, key held outside the stores) of the normalized contact, used only to match a returning person, kept as long as the access history (A33, Q05). (b) The tombstone keeps nothing derived from the contact. A returning person after erasure counts again, and every cumulative count that could include that carries the label "may count a returning person twice after deletion or retention expiry". (c) (a) after retention expiry, (b) after an explicit deletion request. | **(c), if the legal team confirms that a keyed hash may be kept after retention expiry.** The keyed hash is still personal data, so the legal team decides. Until Charlie and the legal team answer, the code builds **(b)**, because it keeps no personal data that Q05 has not cleared, and labels the count. No real data is stored before Q05 answers anyway (W38). |

## 10. Where the code goes (proposal only)

This item does not decide it. The code that follows this spec is an auth path, so every item on it is CRITICAL. A proposal for the implementing items, in order:

1. The alpha-access module (entities, events, states, issuance, redemption, expiry, order) inside an existing package, most likely `packages/auth`, with T-W1–T-W16 and T-W21–T-W25. No new workspace package without its own decision. No runtime dependency.
2. Abuse limits on the routes, through `TokenBucketService`, with T-W20.
3. The privacy-map row (W38), export and deletion (W39, W40), with T-W17–T-W19. This item waits for the Q05 answer before any real data is stored.

The routes, their API reference entries and the generated client follow the repo's existing route registry (`packages/api/src/routes.ts`) and are part of step 2.

## 11. What this spec does not do

- It decides no price, plan or payment. Nothing is charged to join, be invited or take part. Bark's fee is 0 bps.
- It sets no metric target (O6). Metrics M01 and M02 are defined in the alpha-metrics spec.
- It opens no wave and no waitlist. It sends no invitation. Only Charlie does those things (A14, A10).
- It adds no code, test, route, store, environment variable, dependency or network call.
- It makes nothing public. The alpha does not start before the legal answers (A47; 8 Dec evening B9).
- It touches no wallet, signing, mainnet read or real funds.
