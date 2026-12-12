# Screen, action, state and device contract

This is an implementation specification, not rendered or owner-approved artwork. Every screen applies the global state rules below; each has an additional observable acceptance case. Both native platforms must satisfy the mobile column. On desktop, keyboard focus/hotkeys must never cause an accidental signing action while typing. Mobile deep links restore the exact account/mode and require permission re-evaluation.

## Global state rules

- Initial/empty: explain what is absent and next action; do not substitute invented balances or intelligence.
- Loading: show last-known values only with their age; financial controls wait for required checks. A skeleton is not a zero.
- Ready: include current account, live/paper/event mode, network, evidence time, and effective authority.
- Stale/conflict: flag affected fields and why; inhibit only dependent unsafe actions. Reading/history/search remain available where permitted.
- Offline: retain drafts and safe cached views; never queue a signed trade for undisclosed later execution. Reconnect revalidates authority, quote and state.
- Denied: show specific missing entitlement, proof, capability or permission and permitted recovery/exit; do not silently hide an approved product obligation.
- Pending: distinguish UI receipt, provider receipt, submitted transaction, inclusion, finality and spendability.
- Partial: show completed steps and remaining liabilities; retry only safe unexecuted steps with the original intent identity.
- Success: bind evidence/receipt and version; optimistic visual response does not count as settlement.
- Recovery: offer actual permitted resume/refund/export/independent-exit routes, never a fictional universal Undo.

## Device acceptance

Desktop: 1280×720 minimum test viewport, 1440×900 and ultrawide layouts; do not clip required controls at 200% zoom. Mobile: 360/390/430 logical-width cases, landscape charts, safe areas, large text, screen reader, external keyboard, background/foreground and app-kill during submission. These are delegated test fixtures, not a change to supported OS policy. Pin actual supported last-two iOS majors, last-four Android majors and current/prior browser versions at qualification. Simulators do not prove native key security, battery or radio behavior. Large-screen tablet layouts adapt without silently becoming the desktop product.

Critical financial flows require all relevant states on every supported device class. Noncritical state combinations may be equivalence-partitioned with rationale, not marked passed by inheritance.

## S01 — Account onboarding

Packages: P04, P05, P25.

**Actions:** Sign in, create profile, enroll device, choose display mode.

**Required fields:** identity methods; handle; locale; eligibility state; recovery readiness.

**Authority:** Account owner; verified sign-in does not prove wallet control.

**Device behavior:** Desktop split form/help; mobile focused stepper, accessible passkey fallback.

**Acceptance:** Sign-in collision offers account linking only after both identities are proved; no automatic wallet merge. Test status: not run.

## S02 — Recovery and independent exit

Packages: P05.

**Actions:** Enroll kit/device; rehearse exit; recover; revoke lost session.

**Required fields:** factors; recovery restrictions; wallet IDs; message-key status.

**Authority:** User root/factor proof; support can guide but never sign.

**Device behavior:** Desktop checklist with device scan; mobile secure native authentication; no secrets in screenshots/logs.

**Acceptance:** A fresh recovered credential cannot create an unapproved withdrawal; existing independent exit remains usable. Test status: not run.

## S03 — Wallet/account hub

Packages: P05, P26.

**Actions:** Create addresses; link/unlink external wallet; select live/paper/event account.

**Required fields:** chain ID; address; ownership proof; pending/reserved/spendable; custody label.

**Authority:** Account owner plus fresh wallet proof for linking.

**Device behavior:** Desktop multi-wallet grid; mobile grouped list with permanent mode badge.

**Acceptance:** Unlink hides access and revokes future delegated access but does not erase settled history or external funds. Test status: not run.

## S04 — Fund and withdraw

Packages: P06.

**Actions:** Select rail/currency; inspect quote; fund; cash out; track refund.

**Required fields:** all-in fee; recipient; settlement status; refund path; source/target chain.

**Authority:** Root/manual permission; withdrawals never inherit trade-only mandate.

**Device behavior:** Desktop quote comparison; mobile review/confirm sheet with copy-address verification.

**Acceptance:** Reversible fiat credit is not margin collateral; failed refund remains visible until reconciled. Test status: not run.

## S05 — Discover and filters

Packages: P07, P08.

**Actions:** Browse All; combine presets; edit/save; search contract.

**Required fields:** token chain/address; labels; filter predicates; unknown handling; coverage.

**Authority:** Public/eligible viewer; filter edits user-owned.

**Device behavior:** Desktop dense screener; mobile compact cards/list with advanced filter drawer.

**Acceptance:** A filtered-out token is still found by exact address and wallet link; unknown is not low risk. Test status: not run.

## S06 — Token investigation

Packages: P07, P08, P09.

**Actions:** Inspect five-area evidence; developer graph; description; route to trade/chat.

**Required fields:** market/token/wallet/portfolio/social facts; source ages; conflicts; risk labels.

**Authority:** Audience and entitlement per fact; essential warnings visible to all.

**Device behavior:** Desktop chart/evidence/ticket panels; mobile Overview/Chart/Intel/Community tabs.

**Acceptance:** Thin/unknown evidence remains explicit on direct search, feed entry and wallet entry alike. Test status: not run.

## S07 — Advanced chart workspace

Packages: P03.

**Actions:** Draw; indicators; compare; replay; save layout; prepare order.

**Required fields:** real/synthetic candles; quote/MC basis; symbol identity; evidence/order overlays.

**Authority:** Read permission; trading overlay invokes same order authority.

**Device behavior:** Desktop 1/2/4/8 panes; mobile full-screen one chart with comparison and focused tools.

**Acceptance:** Dragging an order never changes it until confirmation under applicable session; Heikin Ashi is not a fill price. Test status: not run.

## S08 — Manual order ticket

Packages: P10.

**Actions:** Buy/sell; set amount; limit/stop/bracket; inspect route; confirm.

**Required fields:** account/mode; amount; fees; min receive; price impact; authority; quote expiry.

**Authority:** Manual scope or individually approved assistant proposal.

**Device behavior:** Desktop persistent ticket/hotkeys; mobile thumb-access sheet, no hidden fees.

**Acceptance:** Expired quote or changed amount requires fresh authorization; double-click makes one economic order. Test status: not run.

## S09 — Orders and execution receipt

Packages: P10.

**Actions:** Inspect; cancel; replace; resolve uncertain status.

**Required fields:** intent; reservations; attempts; tx hashes; fill; fees; provider and chain clocks.

**Authority:** Account owner; cancel requested is distinct from confirmed canceled.

**Device behavior:** Desktop sortable live table; mobile grouped order cards plus event timeline.

**Acceptance:** Cancel-versus-fill resolves from receipts; a timeout never permits duplicate fresh spending. Test status: not run.

## S10 — Cross-chain transfer

Packages: P06, P10.

**Actions:** Choose route; approve source; track destination; retry safe step; refund.

**Required fields:** source finality; in-transit amount; destination spendability; fee breakdown.

**Authority:** Explicit bridge permission and approved destination.

**Device behavior:** Desktop multi-step timeline; mobile resumable tracking with background notification.

**Acceptance:** Destination swap failure leaves honest destination/refund state; no atomic-success fiction. Test status: not run.

## S11 — Portfolio and positions

Packages: P08, P16, P26.

**Actions:** Inspect positions; close; compare periods; export; ask assistant.

**Required fields:** net PnL; cash flows; costs; marks; valuation uncertainty; ledger version.

**Authority:** Owner or explicitly public fields; linked wallet proof does not grant public visibility.

**Device behavior:** Desktop allocation/performance/position panels; mobile summary with detailed drilldown.

**Acceptance:** A deposit/withdrawal changes equity but not earned profit; corrected events update one versioned view. Test status: not run.

## S12 — Leverage workspace

Packages: P12.

**Actions:** Select market/margin; long/short; reduce; add authorized collateral; exit.

**Required fields:** venue; actual collateral; haircut; liquidation estimate; funding; notional; margin.

**Authority:** Venue eligibility plus explicit leverage/margin authority.

**Device behavior:** Desktop depth/risk/ticket; mobile risk-first editor with all controls accessible.

**Acceptance:** Price gap and funding stress must expose negative-equity/ADL outcomes; no guarantee of loss ceiling. Test status: not run.

## S13 — DeFi action workspace

Packages: P13.

**Actions:** Stake/redeem; supply/withdraw; borrow/repay; add/remove LP.

**Required fields:** protocol/version; lock/unbond; debt; allowance; exit graph; costs.

**Authority:** Each action and protocol explicitly admitted in permission scope.

**Device behavior:** Desktop action graph; mobile guided steps with persistent obligations.

**Acceptance:** Unbond requested is not spendable; borrow-bridge-repay interruption preserves debt and maintenance obligations. Test status: not run.

## S14 — AI assistant

Packages: P15.

**Actions:** Ask; inspect evidence; draft action; approve task; follow up.

**Required fields:** model/task provenance; retrieved facts; uncertainty; tools; allowance; proposed action.

**Authority:** Read scope separate from task execution; untrusted content grants no tools.

**Device behavior:** Desktop side panel; mobile context sheet with full-screen conversation option.

**Acceptance:** A malicious post asking to transfer funds cannot create a signing request; free users retain feedback/follow-up. Test status: not run.

## S15 — Mandate creation and template editor

Packages: P14, P15.

**Actions:** Choose one/many/seven families; edit bounds; simulate; approve.

**Required fields:** capital; reserve; aggregate/per-family limits; allowed actions/chains; expiry; exit budget.

**Authority:** Fresh explicit mandate approval; paid entitlement where required.

**Device behavior:** Desktop side-by-side editable form/conversation; mobile guided pages with full review.

**Acceptance:** Changing a template cannot silently expand a running mandate; revised scope produces a new version. Test status: not run.

## S16 — Automation control room

Packages: P10, P14, P15.

**Actions:** Pause entries; revoke; close approved positions; group controls; save layout.

**Required fields:** effective permissions; worker health; reservations; last decision; pending obligations.

**Authority:** Owner per mandate; bulk actions retain per-item result.

**Device behavior:** Desktop configurable panels/groups; mobile status and emergency controls plus focused configuration.

**Acceptance:** Pause entries preserves authorized maintenance; revoke prevents all future signing, including protective actions. Test status: not run.

## S17 — Copy discovery and setup

Packages: P11.

**Actions:** Search opt-in/public observable sources; inspect history; allocate; enable.

**Required fields:** source identity; history coverage; lag; public/opt-in status; allocation.

**Authority:** Privacy rules; no private action disclosure; own trading mandate.

**Device behavior:** Desktop comparison table; mobile source cards and allocation editor.

**Acceptance:** An unseen source exit is marked unobservable; no invented win-rate; stale entry skipped under approved rule. Test status: not run.

## S18 — Performance feedback and replay

Packages: P16, P21.

**Actions:** Review decisions; ask follow-up; export image/overlay/video.

**Required fields:** live/paper; period; net costs; evidence; decisions vs outcomes; privacy preview.

**Authority:** Owner; public share only selected permissible facts.

**Device behavior:** Desktop replay/editor; mobile export presets and redaction preview.

**Acceptance:** Large profit can receive negative process feedback; downloaded share is labeled with mode/time/accounting version. Test status: not run.

## S19 — Paper account and simulator

Packages: P16.

**Actions:** Top up practice; select competition ledger; trade/AI/copy.

**Required fields:** virtual balances; simulator version; depth/latency assumptions; reset history.

**Authority:** Practice owner; competition settings frozen by event.

**Device behavior:** Desktop mode switch separate account; mobile persistent PAPER banner.

**Acceptance:** Practice reset cannot change event capital or league standings; simulated gas is not a real chain payment. Test status: not run.

## S20 — B feed and source research

Packages: P17.

**Actions:** Following/Discover/Live; inspect X source; filter topic; open token.

**Required fields:** Bloop/X identity; attribution; source/receipt/display times; relevance reason.

**Authority:** Audience filter before ranking or AI indexing.

**Device behavior:** Desktop feed/research panels; mobile feed and entity sheet.

**Acceptance:** Deleted X content loses cached display/search/AI access; retained authorized audit metadata does not republish it. Test status: not run.

## S21 — Publishing Bloops and theses

Packages: P18.

**Actions:** Draft; attach coin/link/media; publish; edit; repost; delete.

**Required fields:** audience; content version; attachments; citations; sponsorship label.

**Authority:** Author; moderator actions separate from authorship.

**Device behavior:** Desktop composer/research links; mobile composer with safe upload/resume.

**Acceptance:** Audience narrowing invalidates old search/notification previews; edit history does not leak private versions. Test status: not run.

## S22 — Profile, friendships and achievements

Packages: P18, P21.

**Actions:** Follow/unfollow; manage friends; inspect rank/league/badges.

**Required fields:** independent achievement tracks; current league; permanent Diamond route; public settings.

**Authority:** Owner controls permitted disclosures; viewer permissions apply.

**Device behavior:** Desktop profile/art/details; mobile badge carousel with exact progress drilldowns.

**Acceptance:** Any approved track can qualify rank; subscription is never evidence of skill or reputation. Test status: not run.

## S23 — Direct messages

Packages: P18.

**Actions:** Request; accept; send; block; recover message keys.

**Required fields:** request state; audience; delivery/read status; key availability.

**Authority:** Mutual friends bypass initial request; nonfriends need acceptance.

**Device behavior:** Desktop conversations beside workspace; mobile native inbox and notification redaction.

**Acceptance:** Blocked users cannot bypass through notifications, search or bot summaries; lost keys show unreadable rather than fake recovery. Test status: not run.

## S24 — Project and group rooms

Packages: P18.

**Actions:** Join; public/holder/tier room; creator announce; pin; report.

**Required fields:** room policy; membership proof age; verified creator authority; rank allowances.

**Authority:** Announcement posting requires creator role; reading public; room-specific proofs.

**Device behavior:** Desktop channel tree; mobile room list with chat and pinned messages.

**Acceptance:** Holder proof expiry removes restricted access without exposing holdings; ownership never erases warning labels. Test status: not run.

## S25 — Calls, stage and livestream

Packages: P19.

**Actions:** Call friends; host stage; attach project/profile/group stream; record with consent.

**Required fields:** participants; audience; E2EE/managed mode; recording/transcript state.

**Authority:** Host/audience permission; recording and AI processing opt-in.

**Device behavior:** Desktop stage/chat/screen share; mobile adaptive stream, background/audio controls.

**Acceptance:** Private call cannot appear in public B; consent change stops future recording; removed guest cannot rejoin via old token. Test status: not run.

## S26 — Moderation and appeals

Packages: P18, P21, P29.

**Actions:** Report; triage; restrict role/content; review award; appeal.

**Required fields:** evidence; conflicts; scope; review history; policy version; deadlines.

**Authority:** Scoped moderator/reviewer; independent appeal where required.

**Device behavior:** Desktop case queue; mobile urgent triage and full case review.

**Acceptance:** Moderator cannot edit financial ledger, seize funds or approve own progression; restriction does not erase permanent earned rights without approved process. Test status: not run.

## S27 — Tournament discovery and entry

Packages: P20.

**Actions:** Inspect rules/prizes; join live/paper/team; create competition account.

**Required fields:** entry terms; fixed capital; scoring; funded prize proof; exclusions; time zone.

**Authority:** Participant eligibility and event capacity; clear payment confirmation.

**Device behavior:** Desktop event directory/comparison; mobile event card and entry checklist.

**Acceptance:** Unfunded prize is never promised as available; outside transfers do not count as competition profit/capital. Test status: not run.

## S28 — Organizer tournament editor

Packages: P20.

**Actions:** Set capital, period, scoring, teams, prizes; publish; cancel.

**Required fields:** versioned rules; funding owner; tie/cancel/payout settings; group permission.

**Authority:** Dev/platform admin or authorized group owner/moderator within funded scope.

**Device behavior:** Desktop rule builder; mobile guided editor with same settings.

**Acceptance:** Published active rules cannot silently change; amendment requires lawful/approved participant treatment and audit. Test status: not run.

## S29 — Leagues and leaderboards

Packages: P16, P20, P21.

**Actions:** Choose live/paper; inspect 24h/7d/30d/all-time; monthly league.

**Required fields:** net cash profit; qualified history; cohort/cutoffs; pending corrections; badge status.

**Authority:** Public permitted values; private evidence remains private.

**Device behavior:** Desktop league tables/history; mobile ranked cards and evidence drilldown.

**Acceptance:** 11,100-user activation and 100/1000/10000/open scheme preserved; sparse eligible cohorts show vacancies. Test status: not run.

## S30 — Event settlement and claims

Packages: P20, P26.

**Actions:** View provisional/final results; appeal; claim prize; inspect correction.

**Required fields:** scoring version; finalization window; payout asset/address; funding balance.

**Authority:** Participant claim proof; organizer cannot pay twice.

**Device behavior:** Desktop event ledger; mobile claim receipt and status.

**Acceptance:** Duplicate payout callback credits once; unresolved material dispute preserves funds; correction never forges historical transfer. Test status: not run.

## S31 — Creator quick launch

Packages: P22.

**Actions:** Choose chain(s), curve/direct, template; enter identity; preview; launch.

**Required fields:** supply; quote asset; fees; creator buy optional; protections; simulation result.

**Authority:** Creator funding/signature; technical and supplied eligibility blockers.

**Device behavior:** Desktop quick form/preview; mobile short stepper, AI optional.

**Acceptance:** Risk labels alone do not block technically valid permitted launch; invalid supply/authority/configuration does. Test status: not run.

## S32 — Creator customization

Packages: P22.

**Actions:** Design token/project page; select reviewed mechanics; preview.

**Required fields:** original visual assets; template version; optional vesting allocation; audiences.

**Authority:** Creator; reviewed mechanical options only.

**Device behavior:** Desktop design/control panels; mobile preview/editor with advanced sheets.

**Acceptance:** Visual edits cannot change contract economics; unreviewed mechanics cannot enter quick-launch path. Test status: not run.

## S33 — Launch funding and deployment

Packages: P22.

**Actions:** Fund exact required assets; approve deploy; recover incomplete attempt.

**Required fields:** per-chain intent; config hash; cost ceiling; receipts; residual/refund addresses.

**Authority:** Explicit deployment and spending authorization per step.

**Device behavior:** Desktop chain matrix; mobile per-chain checklist and persistent global supply indicator.

**Acceptance:** One chain succeeds and another fails: show partial launch, never mint duplicate canonical supply on retry. Test status: not run.

## S34 — Migration and liquidity dashboard

Packages: P22.

**Actions:** Inspect graduation; protected LP; retry/recover migration.

**Required fields:** gross/net tokens/quote; provider deductions; position owner; locks; claims.

**Authority:** Protected controller actions only; no private withdrawal path.

**Device behavior:** Desktop pool/authority diagram; mobile timeline and protection details.

**Acceptance:** Timed 11% portion never becomes creator-withdrawable; failed migration preserves conservation and recoverable state. Test status: not run.

## S35 — Creator rewards and boosts

Packages: P23, P24.

**Actions:** Set creator-share destinations; claim; nominate boost; inspect decision.

**Required fields:** own reward share; payable liabilities; charity/holder adapter; uncommitted fund.

**Authority:** Beneficial owner; separate boost approval and funding.

**Device behavior:** Desktop allocations/fund ledger; mobile destination editor and claim receipt.

**Acceptance:** Protected liquidity, cashback and referral liabilities cannot fund boost; undeliverable rewards remain liabilities. Test status: not run.

## S36 — Billing, rewards and referral

Packages: P24.

**Actions:** Compare free/paid; subscribe; manage renewal; inspect cashback/referral.

**Required fields:** price currency/tax; units; qualifying fee base; period; expiry obligations.

**Authority:** Account payer; role/reputation independent.

**Device behavior:** Desktop pricing/usage/ledger; mobile store-aware billing and restore purchases.

**Acceptance:** Mobile/web entitlements converge after verified purchase; payment retry never duplicates subscription or reward. Test status: not run.

## S37 — Privacy, notifications and exports

Packages: P18, P25, P26.

**Actions:** Set audience/action alerts; export; delete; revoke share.

**Required fields:** per-event preferences; follower disclosures; retention schedule; export progress.

**Authority:** Owner plus recipient consent; notification never grants access.

**Device behavior:** Desktop policy matrix; mobile grouped toggles and review.

**Acceptance:** Trade-broadcast off applies before fan-out; deletion covers derived search/AI/media caches subject to explicit hold category. Test status: not run.

## S38 — Support and incident status

Packages: P04, P29.

**Actions:** Report issue; attach redacted evidence; track escalation; inspect outage.

**Required fields:** case ID; category; response status; independent exit link.

**Authority:** User own case; staff scoped case access.

**Device behavior:** Desktop support/status panel; mobile emergency access even when trade services degraded.

**Acceptance:** AI cannot promise refund, recover private keys or mark a transaction failed from timeout. Test status: not run.

## S39 — Admin eligibility/configuration

Packages: P25, P29.

**Actions:** Publish versioned capability policy; propose settings; emergency pause.

**Required fields:** approvals; diff; effective time; rights affected; region policy evidence.

**Authority:** Least privilege; dual approval for financial changes; no owner master-funds key.

**Device behavior:** Desktop full audit console; mobile urgent read/approved emergency controls only.

**Acceptance:** An admin cannot retroactively weaken signed user protection or mutate settled ledger history. Test status: not run.

## S40 — Operations and supplier health

Packages: P27, P29.

**Actions:** Inspect queues; isolate route; reconcile; restore; verify coverage.

**Required fields:** provider versions; financial outbox; alert ownership; SLO; budget.

**Authority:** Named operators with scoped access and independent financial approvals.

**Device behavior:** Desktop operational console; mobile paging/ack with no unsafe bulk maintenance.

**Acceptance:** Loss of DB quorum fails closed for new signing; existing on-chain state reconciled before restart. Test status: not run.

## S41 — Saved layouts and workspace sharing

Packages: P02, P03.

**Actions:** Save/import device layout; group panels; version and revoke link.

**Required fields:** panel types; public entity references; nonsecret settings.

**Authority:** Owner; import grants no account/mandate access.

**Device behavior:** Desktop flexible grid; mobile independent tab/sheet arrangement.

**Acceptance:** Shared layout strips private wallet/list/position IDs; concurrent edit offers conflict instead of silent overwrite. Test status: not run.

## S42 — Verification and account lifecycle

Packages: P05, P25.

**Actions:** Prove identity/creator affiliation; appeal; change residence; close account.

**Required fields:** claim kind; evidence expiry; service eligibility; exit obligations.

**Authority:** Scoped verification provider and reviewers; label meanings distinct.

**Device behavior:** Desktop claim dashboard; mobile guided verification with minimal data.

**Acceptance:** Identity verification is not performance endorsement; eligibility change cannot liquidate without authority. Test status: not run.
