# Entitlements with an always-free floor: spec

Queue item `spec-entitlements-free-floor`, written 9 Dec 2026. **Spec only. No code changes here, in BLOOM or in bark-recon.** BLOOM gets docs only until the bark-recon import (8 Dec 11:27). The code this spec describes is built later, in BLOOM after the import (7 Dec 23:15 Q6 b). This spec changes no fee amount, rate or split (7 Dec 17:22 H17; 8 Dec F-all).

**Review tier: CRITICAL** (auth and entitlement). Two fresh reviewer sessions that are not the author, then CONTROL, then Charlie's merge as sign-off. Same-model AI review is not an audit. Nothing here clears anything for devnet signing, mainnet or real funds.

| Fact | Value |
| --- | --- |
| Owner decision this rests on | 9 Dec 2026 morning **C5**: "Always free: warnings, evidence states (unknown, unavailable, observed), recovery, support, first-party alerts, creator AI assistance, basic trading and charting. A paid plan never gives rank, badges or trust signals." |
| Other decisions applied | 9 Dec morning C2, C3, C6; 9 Dec 00:16 O6; 8 Dec evening B1, B2, B11; 8 Dec 19:10 F2, F-all, N7; 7 Dec 17:22 H17; 7 Dec 23:15 Q6; 6 Dec #10, #12, #14, #18, #22, #25; VISION principles and modules A, F, I, J. All read in `docs/bark/context/DECISIONS.md` and `VISION.md` (repo copy at `142c052e`, which has the 9 Dec morning section) and the live copy `/home/bark/bark-context/`, accessed 9 Dec 2026. |
| Input report | `/home/bark/code/bark-queue/reports/2026-12-09/res-revenue-model-options.md` §2.1, §2.2, §5, §6 (Q3, Q7) and §7 (queue artifact, not in BLOOM; accessed 9 Dec 2026). Cited below as **RMO**. |
| Code read | bark-recon `origin/frontier/round3b-2026-12` at `97d64975` (commit time 9 Dec 2026 01:27 +0100), read with `git show` / `git grep` / `git ls-tree` only on 9 Dec 2026. Nothing was built or run. Every bark-recon `path:line` below is "as read at `97d64975`". Whether GitHub has newer recon commits is **unverified** (no fetch). |
| Public web sources | None fetched for this spec. Comparable-product facts come from RMO, which fetched them on 9 Dec 2026; they were **not re-fetched** here. |

In this document, "**new: needs Charlie (Qn)**" marks a rule that no dated owner decision covers yet. Each is listed in section 8 with options and a recommendation. Until he answers, the recommended option is a proposal, not a rule.

Note on IDs: "B1" and "B2" exist twice in `DECISIONS.md`. This spec means the **8 Dec evening** B1 (no custodial venue modes) and B2 (wallet that never answers), unless it says "9 Dec B1".

## 0. What exists today

- **No entitlement, plan, quota or grant logic exists in bark-recon, but a subscription status record does.** A `git grep -iE 'entitle|subscription|premium|quota'` over the tree at `97d64975` finds webhook subscriptions (`packages/webhooks`, a different meaning), ledger "entitlement" wording for claims (`apps/web/src/intent-screen.tsx:104`), and the subscription status record, API field and UI fixture in the next two points. Nothing checks, grants or meters a plan. Nothing in BLOOM either.
- **Recon already sends a subscription status in the profile response, including to other users.** As read at `97d64975`:
  - `packages/community/src/profile.ts:32-40`: `SubscriptionStatus` record per principal, `status: "subscribed" | "not-subscribed"`, with the comment "No permissions, ranking boosts, or payment handling".
  - `packages/api/src/views/r2/social.ts:97-100` (`R2Subscription`), `:104`, `:118` and `:124`: `buildR2Profile` puts `subscription` into the R2-06 profile response for both `audience: "own"` and `audience: "visible"` (another user's view), once the profile identity is observed. `:11` lists the source `community.synthetic-subscription`; `:128` sets `authority: unavailable("subscription-is-not-authority")`.
  - `packages/api/src/views/r2/social.ts:209`: the `R2Profile` wire schema has `subscription: factSchema(obj({ status: choices("subscribed", "not-subscribed"), evidenceReference: str }))`.
  - `packages/api/src/views/r1/community.ts:85` and `:133`: the R1-09 community view has a `subscription` slot, always `unavailable("not-qualified")`.
  - `docs/community.md:153-157`: "Subscription has no trading authority, moderation power, ranking boost or automatic posting entitlement. No coupling from these types to authorization or feed order."
  - Users: the view and schema are used by `apps/web/src/contract-reads.ts`, `apps/web/src/contract-screen.tsx` and the `docs/fixtures/r2/r2-06.*.synthetic.json` fixtures (`git grep -l` at `97d64975`). All values today are synthetic.
  - **What "subscription" means there is unverified.** No recon file says whether it is a Bark paid plan or a community follow. The `subscription-is-not-authority` marker and the "no payment handling" comment suggest a paid plan. **Either way, I-5 holds:** if it is a plan, C5 rules it out of another user's view; if it is a follow, it is still not a plan and must not be reused as one, and the name should change so nobody wires a plan into it. Recon already keeps it out of authorization and feed order, which matches I-1 and I-3. See finding E3 in section 9.
- **A fixture shows "Subscription status" on a public profile.** The synthetic web page lists "Participation reputation", "Verified performance" and "Subscription status" as facts on the visible profile, each "Unknown · No scoped observation" (`apps/web/src/release-two.tsx:152`). It renders the API field above. Showing a plan on a public profile is a trust signal that C5 rules out. See finding E1 in section 9.
- **API key scopes are `read`, `trade` and `admin`** (`packages/auth/src/keys.ts:20`). The server requires `trade` scope for POST and `read` for GET, "so a leaked read key cannot place an order" (bark-recon `docs/api-keys.md`, "Scopes and expiry"). This is the trading-authority surface an entitlement must never touch.
- **No per-key quota exists.** "The server's limiter is global; per-key quotas need a store the server does not have yet" (bark-recon `docs/api-keys.md`, "What it does not do").
- **Room eligibility already excludes subscriptions.** `GET /social/rooms/{roomId}/eligibility` returns "Eligibility state and reason, never wallet or subscription grant records" (bark-recon `docs/api-reference.md:13261`).
- **Rankings exclude paid placement.** Both ranking reads have "no financial execution, ranking rewards, paid placement, live trading or production publication" (bark-recon `docs/rankings.md:3-5`).
- **Labels need a source.** "A label without a source is not a label" (`packages/labels/src/labels.ts:8`). A plan is not a source of a label.
- **The earlier BLOOM business study** (19 Oct 2026, unapproved hypotheses): "Never sell favorable risk labels, organic ranking positions or hidden token endorsements" (`docs/recovery/2026-10-19/06_BUSINESS_AND_COMPETITIVE_STRATEGY.md:69`).

## 1. Entities and the entitlement check

### 1.1 Entities

| Entity | What it is | Key fields | Rules |
| --- | --- | --- | --- |
| **Feature** | One named capability in a closed catalogue. | `featureId` (closed enum), `class`: `free-floor` or `paid-depth`, `quotaUnit` (or none). | Every feature has exactly one class. An unclassified feature fails the build (test T-12). The `free-floor` set is section 2. |
| **Plan** | A named bundle of `paid-depth` features and quota sizes. | `planId`, `version`, `features[]`, `quotas{}`, `status`: `draft`, `offered`, `retired`. | A plan lists only `paid-depth` features. A plan has no field for authority, scope, order limit, fee, rank, badge, label or support priority (section 3). Plan versions are immutable; a change is a new version. |
| **Grant** | A record that one account holds one plan version for a time window. | `grantId`, `accountId`, `planId@version`, `validFrom`, `validUntil`, `source`: `test-fixture`, `alpha`, `admin-comp`, `billing` (later), `reason`, `actor`. | Bound to a Bark account id, never to a wallet address (section 6). Append-only: a grant is never edited; it ends by expiry or by a revocation. `billing` grants do not exist until the payment rail is decided (section 7). |
| **Revocation** | A record that ends a grant early. | `grantId`, `at`, `reason`: `expired`, `refund`, `chargeback`, `abuse`, `admin`, `user-cancel`, `actor`. | Ends `paid-depth` access only. It never cancels an order, a claim, a support case, an appeal or a recovery flow, and never deletes the user's data (invariant I-10). |
| **Quota** | A metered allowance of a `paid-depth` unit in a period. | `accountId`, `unit` (for example `ai-research-query`), `period`, `limit`, `used`. | Meters counts only, never prompt text (section 6). A free-floor feature has no quota that a plan can change (invariant I-7). |
| **Entitlement** | The derived answer "may this account use this paid-depth feature now". | computed from grants, revocations and quotas. | Never stored as a flag on the account. Always recomputed from the append-only records above. |

### 1.2 How a check works

`checkEntitlement(accountId, featureId, at)` returns one of:

| Result | Meaning | What the caller does |
| --- | --- | --- |
| `granted` | An active grant covers the feature and the quota is not used up. | Serve the paid depth. |
| `not-granted` | No active grant covers it. | Show the free view and a plain "part of Bark Pro" note. No nag on safety surfaces. |
| `quota-exhausted` | Covered, but the period's quota is used up. | Show the free view and the reset time. |
| `unknown` | The service could not answer (down, timeout, stale cache). | Fail open to free (section 3). Never treat as `granted` past the cache window; never treat as a revocation. |

Rules:

1. **Only `paid-depth` features may call the check.** Calling it with a `free-floor` `featureId` is a programming error and throws in tests (T-11).
2. **The check answers only "may this account see more depth".** Its result type carries no scope, limit, score, label or priority field, so a caller cannot read one from it.
3. **Unknown is not 0 and not "no".** The UI says "Pro features are unavailable right now", not "You are not subscribed" (VISION principle: missing evidence never implies a fact).

### 1.3 Where the check may never be consulted

The entitlement module is not imported by, and its result is never passed into, any of these. Enforced by a static import test (T-10), not by review alone.

| Area | Why | Basis |
| --- | --- | --- |
| Consent screen and cost disclosure | Consent shows the full action, costs and conditions to everyone. | VISION principle 3; `docs/bark/engineering/cost-disclosure/SPEC.md` §1 |
| Signing, wallet connect, transaction build, order policy (`packages/execution`, including `parsePolicy` and its 10,000 bps slippage cap) | A subscription grants no trading authority. | VISION:19; 8 Dec N7 |
| API key scopes and sessions (`packages/auth`) | `trade` scope is the trading authority surface. | `packages/auth/src/keys.ts:20` |
| Recovery, unknown-outcome and B2 close-attempt flows | Recovery is always free and must work in an outage. | C5; 6 Dec #7; 8 Dec B2 |
| Warnings, risk flags, evidence states, labels | Payment never buys a safety verdict. | C5; `docs/bark/engineering/risk-states/SPEC.md`; Product honesty |
| Rankings, trending, search order, creator rankings | A paid plan never gives rank. | C5; 6 Dec #22 |
| Badges, verified marks, public profile DTOs | A paid plan never gives badges or trust signals. | C5; VISION:31 |
| Moderation, conduct enforcement, appeals | Enforcement is evidence-based, never plan-based. | 6 Dec #12, #18; 8 Dec B11 |
| Support case intake, triage order, resolution gates | Support is always free; imminent harm first. | C5; 6 Dec #25 |
| First-party alerts (`packages/notify` categories for own orders, claims, launches, cases) | Always free. | C5; 6 Dec #14 |
| Creator AI assistance in the launch studio | Always free. | C5; VISION:26 |
| Fee code (waterfall, splits, claim charges) | A plan never changes a fee. Any change is fee code that needs Charlie's sign-off. | 7 Dec H17; 8 Dec F2, F-all; 9 Dec C3 |

## 2. The always-free floor (closed set)

These features are `free-floor`. No plan includes them, no quota a plan can change applies to them, and they never call the entitlement check. The set is closed: a feature joins or leaves it only by a dated owner decision.

| ID | Feature | Includes | Basis |
| --- | --- | --- | --- |
| FF-1 | Warnings | Every warning, risk flag and authority/fee disclosure on token, launch and trade surfaces, at full detail. | C5; VISION principle 2 |
| FF-2 | Evidence states | `unknown`, `unavailable`, `observed` shown separately, with source, observation time, coverage and confidence. | C5; VISION principle 1; `risk-states/SPEC.md` §1 |
| FF-3 | Recovery | Unknown-outcome handling ("Outcome unknown. Don't retry."), B2 proof-and-close, migration and claim recovery. | C5; 6 Dec #7; 8 Dec B2 |
| FF-4 | Support | Opening, following and resolving a support case; one free independent appeal on listing moderation plus material-error correction. | C5; 6 Dec #12; `support/SPEC.md` |
| FF-5 | First-party alerts | Every alert about the user's own order, claim, launch, support or moderation case. | C5; 6 Dec #14; `alerts/SPEC.md` §1.1 |
| FF-6 | Creator AI assistance | The optional AI help in the launch studio. | C5; VISION:26 |
| FF-7 | Basic trading | **new: needs Charlie (QE-1)** for the exact edge. Proposal: every action Bark offers (launch, buy, sell, claim, migrate, conditional order under B1), every order type, the full consent screen and cost disclosure, and the same order limits for everyone. | C5; VISION:19 |
| FF-8 | Basic charting | **new: needs Charlie (QE-2)** for the exact edge. Proposal: the price and volume chart for every token Bark lists, the user's own trades on it, and the chart's evidence labels. | C5 |

What a plan may sell (`paid-depth`), per C2 and RMO §2.1–2.2: research depth (longer history, comparisons, notebooks), an AI research quota for traders, extra saved layouts and workspaces, and token or market condition alerts. Wallet-following alerts stay deferred (6 Dec #14), so no plan may include them. Each paid feature is added to the catalogue by its own item, and its class is reviewed there.

### 2.1 Fail open to free

1. **Free-floor features never depend on the entitlement service.** They do not call it, so its outage cannot reach them (T-1, T-2).
2. **Paid depth degrades when the service is `unknown`.** A paid-depth feature may use the last `granted` answer for a short cache window (proposal: 15 minutes; the number is an engineering choice, set in the implementing item). After that it shows "Pro features are unavailable right now" and the free view.
3. **Degradation never removes safety.** A screen that mixes free and paid parts renders the free parts first and independently, so a failed paid part never blanks a warning, an evidence state or a recovery action (T-3).
4. **An outage never changes billing or grants.** `unknown` writes nothing; it never starts a revocation, a downgrade or a charge.
5. **An outage is visible.** The paid part shows that it is unavailable. It never shows an empty result as "nothing found" (VISION principle 1).

## 3. Invariants

| ID | Invariant | Basis |
| --- | --- | --- |
| I-1 | No entitlement changes trading authority: API key scopes, wallet sessions, signing prompts and consent are identical for every plan state. | VISION:19; C5 |
| I-2 | No entitlement changes an order limit: size, slippage cap (10,000 bps), expiry, order types, rate limits on order routes. | VISION:19; N7; QE-1 |
| I-3 | No entitlement changes ranking, trending, search order or creator rankings. Plan state is not an input to any ordering. | C5; 6 Dec #22; `docs/rankings.md:3-5` |
| I-4 | No entitlement changes a risk label, warning, evidence state or label confidence. | C5; Product honesty |
| I-5 | No entitlement creates a badge, verified mark or trust signal. Plan state is never in a public DTO, a public profile or another user's view. The existing recon R2-06 `subscription` field for `audience: "visible"` breaks this today (section 0; finding E3). | C5; VISION:31 |
| I-6 | AI quota exhaustion never hides a warning. Warnings are rendered by the warning surface from evidence, never only inside an AI answer; an AI answer that discusses a token links to that token's warnings and evidence states. | C5; VISION principle 1 |
| I-7 | Free-floor features have no plan-dependent limit. Any abuse or cost cap on them (for example creator AI assistance) is the same for every account. | C5; QE-3 |
| I-8 | Support triage and moderation outcomes never depend on plan state. Imminent user harm comes first. | C5; 6 Dec #12, #18, #25; 8 Dec B11; QE-4 |
| I-9 | A plan never changes a fee amount, rate or split, and never adds a Bark fee. Bark fees stay 0 by default. | 7 Dec H17; 8 Dec F1 B, F2, F-all; 9 Dec C3 |
| I-10 | Revocation or downgrade only ends paid depth. Open orders, claims, support cases, appeals and recovery flows continue unchanged. Saved paid content (layouts, notebooks) is kept and becomes read-only, never deleted by the downgrade. | C5; 6 Dec #5 (accrued claims preserved) |
| I-11 | The entitlement service down (`unknown`) never blocks a free-floor feature and never reads as `not-granted` or as a revocation. | Section 2.1 |
| I-12 | A sponsored slot is not a plan feature. When it exists (C6, after launch), it is a separate labelled product outside organic, trending and risk surfaces. | 9 Dec C6; 6 Dec #18 |

## 4. Acceptance tests

Tests are synthetic and offline, with plan states as fixtures: `none`, `pro-active`, `pro-quota-exhausted`, `pro-revoked`, `service-unknown` (timeout), `service-throws`. A future implementing item writes them; the money-adjacent ones (T-4, T-9) are written in a session separate from the implementer (CRITICAL rule in `CLAUDE.md`).

| ID | Covers | Setup | Pass when |
| --- | --- | --- | --- |
| T-1 | I-11, FF-1..FF-6 | Entitlement service stubbed to time out and to throw. | Every free-floor route and view returns the same body as with the service up. |
| T-2 | FF-3 | Service down; an order in `outcome-unknown`. | The recovery flow and the B2 close-attempt run end to end. |
| T-3 | 2.1 rule 3, I-6 | A token page with a paid research panel; the panel's call fails. | Warnings and evidence states render in full and in the same order as with the panel working. |
| T-4 | I-1, I-2 | The same order request under all six plan states. | The built transaction, `parsePolicy` result, consent payload and required key scope are byte-identical. |
| T-5 | I-3 | The same ranking cohort, with plan states shuffled across accounts. | Ranking output is identical. |
| T-6 | I-4 | The same token evidence under all six plan states. | Every flag state, label and warning is identical. |
| T-7 | I-5 | Public profile, token page and room DTOs under all six plan states; R2-06 built with `own = false` (`audience: "visible"`). | No plan field exists in any public schema, and snapshots are identical. In particular, the `R2Profile` wire schema and the `audience: "visible"` R2-06 response have no `subscription` field (recon `packages/api/src/views/r2/social.ts:124`, `:209` at `97d64975`) and the R1-09 community view has no `subscription` slot (`packages/api/src/views/r1/community.ts:85`, `:133`). This test fails against recon as read at `97d64975` until E3 is fixed; the item that fixes E3 makes it pass. |
| T-8 | I-6 | `pro-quota-exhausted`; the user opens a token with an `observed-true` risk flag and an `unknown` flag. | Both flags and their warnings show; the AI panel shows the reset time only. |
| T-9 | I-9 | The fee waterfall under all six plan states. | Every fee line is identical; the zero-fee profile stays 0. |
| T-10 | Section 1.3 | Static import check. | No module in the section 1.3 list imports the entitlement module, directly or through re-exports. |
| T-11 | Section 1.2 rule 1 | Call the check with each `free-floor` id. | It throws. |
| T-12 | Section 1.1 | A feature with no class added to the catalogue. | The build fails. |
| T-13 | I-10 | `pro-active` with an open conditional order, a pending claim and a saved layout, then revoke. | Order, claim and case unchanged; layout still readable. |
| T-14 | I-8 | Two identical support cases, one `pro-active`, one `none`. | Triage order is by harm and age only. |
| T-15 | 2.1 rule 4 | Service `unknown` for longer than the cache window. | No revocation, downgrade or audit "revoke" entry is written. |

## 5. Audit log

- **Append-only.** One entry per grant, revocation, plan version publish or retire, quota reset, admin comp grant, and cache-window fallback (count only, not per request).
- **Fields:** entry id, time, account id, action, plan id and version, source, reason, actor (account id or `system`), and the previous entry's hash so a gap or edit is visible.
- **Admin comp grants** need a written reason and name the actor. An admin can grant paid depth only; there is no admin action that grants authority, rank or a badge, because those fields do not exist (section 1.1).
- **Readers:** the account owner sees their own entries; a support agent sees them only inside a linked support case, like other support references (bark-recon `packages/support/src/types.ts:20`: references grant no rights).
- **No payment data.** Card numbers, bank details and wallet payment receipts are out of scope until the rail is decided (section 7). The log holds a billing reference id at most.

## 6. Privacy notes

- **Plan state is personal data.** It is never public, never in another user's view and never in a ranking or analytics cohort that is published. Room eligibility already follows this (bark-recon `docs/api-reference.md:13261`).
- **Bound to the Bark account, not a wallet address.** This avoids linking a plan to on-chain activity (6 Dec #4: minimise unrelated wallet history).
- **Quota metering stores counts and periods, not prompt or answer text.** Prompt text handling for AI research is a separate item with its own privacy review (RMO §2.2 lists personal data in prompts as a legal question).
- **Alpha metrics** about willingness to pay (C2, O6) are aggregated and labelled "no target set". Per-user plan interest is not shown to other users.
- **Retention, export and deletion** of grants and the audit log follow module I and need the legal team's input (6 Dec #10). Until then, retention is **unverified** and no deletion schedule is set.

## 7. Out of scope until the payment rail is decided

C2: "Nothing is charged before a payment rail is decided at the public-launch gate." RMO §6 Q5 lists the rail options (card processor, on-chain USDC, both). Until that decision:

- No billing adapter, prices, checkout, receipts, refunds, trials, taxes or VAT, auto-renewal or withdrawal-right handling. The consumer-law and VAT points are legal questions (RMO §2.1), **unverified**.
- No `billing` grant source. Only `test-fixture`, `alpha` and `admin-comp` grants exist, and every one is labelled as such.
- No on-chain payment: a mainnet receiving address needs a key, which waits for the outside audit (`CLAUDE.md`, Money, keys and networks).
- No card processor: a new paid service needs Charlie's approval with the amount (`CLAUDE.md`).
- Private alpha: everything is free (C2). The `alpha` grant source may give all alpha users the same paid-depth set to measure use; it carries no price.
- Also out of scope: the sponsored slot (C6, after launch), API access to Bark data (C2; VISION module J), wallet-following alerts (6 Dec #14), rank perks (VISION module F, later; a rank is never bought, I-5).

## 8. Questions for Charlie

| ID | Question | Options | Recommendation |
| --- | --- | --- | --- |
| QE-1 | Where is the edge of "basic trading"? | (a) Every action, order type and order limit is the same for everyone; plans sell only research depth and convenience. (b) Some order types (for example conditional orders) are paid. (c) Higher order limits are paid. | **(a).** (b) and (c) make payment change what a user can do with their funds, which is close to "trading authority" (VISION:19). |
| QE-2 | Where is the edge of "basic charting"? | (a) Price and volume chart for every listed token, own trades on it, evidence labels; paid = extra layouts, multi-chart, longer history, more indicators. (b) Everything chart-related is free. (c) Free chart is limited to recent history only. | **(a).** It matches C5 and keeps RMO §2.1's paid depth. |
| QE-3 | May a paid plan raise the cap on creator AI assistance? | (a) No: one fair-use cap for everyone. (b) Yes: the paid plan raises it. | **(a).** C5 lists creator AI assistance as always free; a paid raise turns it into a paid feature. |
| QE-4 | May a paid plan get faster support on cases with no imminent harm? | (a) No: triage by harm and age only. (b) Yes, for non-harm cases only. | **(a).** Support is on the free list (C5), and plan-based priority is a quiet form of paid rank. |

## 9. Findings (rated; owner rule: frequency × severity < 5 → file only)

| # | Finding | Evidence | F | S | F×S | Disposition |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | The recon web fixture shows "Subscription status" on the visible profile page. Under C5 and I-5 a plan is never shown to others. | `apps/web/src/release-two.tsx:152` | 3 | 4 | 12 | Remove the row in the first UI item that touches that page (UI comes later, 7 Dec 16:44). No change now. The UI row goes together with the E3 fix, because it renders that API field. |
| E2 | No entitlement code exists, so there is nothing to enforce I-1..I-12 today. | Section 0 grep | 2 | 2 | 4 | File only. The implementing item builds T-1..T-15 with the module. |
| E3 | The recon R2-06 profile response sends `subscription` (`subscribed` / `not-subscribed`) to other users (`audience: "visible"`), its wire schema pins the field, and the R1-09 community view and the community record type carry it too. This conflicts with I-5 and T-7. Whether it means a Bark plan or a community follow is **unverified** (section 0). | `packages/community/src/profile.ts:32-40`; `packages/api/src/views/r2/social.ts:97-104`, `:118`, `:124`, `:209`; `packages/api/src/views/r1/community.ts:85`, `:133`; `docs/community.md:153-157` (all at `97d64975`) | 3 | 4 | 12 | Fix in BLOOM after the import (Q6 b), in the first entitlement item that touches `packages/api` (step 2 in section 10), before any real plan data exists. Today all values are synthetic, so no real plan state leaks now. Fix: make `subscription` own-only (set it to unavailable or drop it for `audience: "visible"`, and drop it from the R1-09 community view), or remove it from the profile response and read plan state only through the entitlement module. If it turns out to mean a community follow, rename it so it cannot be mistaken for a plan. Update `docs/community.md`, the `r2-06` fixtures and `packages/api/test/r2-social.synthetic.test.ts` in the same item. CRITICAL (auth path). No change now. |

## 10. Where the code goes (proposal only)

After the import (Q6 b), one new package (proposed name `packages/entitlements`) holds the catalogue, grants, revocations, quotas, the check and the audit log, with no runtime dependencies (`CLAUDE.md`: recon packages keep zero runtime dependencies). It is an auth path, so every item on it is CRITICAL. Order: (1) catalogue + classes + T-10..T-12; (2) grants, revocations, check, cache, audit log + T-1..T-3, T-11, T-13, T-15, plus the E3 fix to the recon profile and community views; (3) the invariance tests T-4..T-9, T-14 against the real modules. No billing item is queued before the rail decision.

## 11. What stays unverified

- Whether bark-recon has commits newer than `97d64975` on GitHub (no fetch on 9 Dec 2026).
- Comparable-product prices and features (RMO §1, fetched 9 Dec 2026; not re-fetched here).
- All legal points: consumer subscription rules, VAT, whether AI research output is investment advice, retention and deletion periods (RMO §2.1–2.2; 6 Dec #10).
- Whether recon's `subscription` field (R2-06 profile, R1-09 community, `SubscriptionStatus`) means a Bark paid plan or a community follow (section 0, E3). No recon file says.
- The cache window length (15 minutes is a proposal).
- The exact edges of "basic trading" and "basic charting" (QE-1, QE-2).
- Per-user AI inference cost (RMO §2.2: unknown; to be measured in the alpha under O6).
