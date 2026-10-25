# Acceptance and coverage

All checks below are planned and unexecuted. Fixture success can pass Checkpoint 1 only. It cannot pass a real-provider, alpha or public-launch requirement. Record version, inputs, expected/actual outcome, platform, evidence and reviewer for each result.

## Checkpoint 1 acceptance

| ID | Required demonstration | Pass condition |
| --- | --- | --- |
| C01 | Reproducible local setup | Documented approved dependencies; second clean start restores persisted state; no real credentials or mainnet actions |
| C02 | Desktop and native mobile journey | All six core workflows complete on web and proposed mobile targets; gaps explicitly block checkpoint completion |
| C03 | Token discovery versus direct access | Filters affect discovery but direct search/wallet access still shows excluded assets with unchanged evidence labels |
| C04 | Evidence honesty | Current, stale, unknown and conflicting fixtures stay distinguishable in all five intelligence panels and assistant output |
| C05 | Ledger correctness | Exact fixed-point results on golden cases below; no unexplained balance or cash-flow discrepancy |
| C06 | Practice versus assessed competition | Refill is a capital flow; resets cannot rewrite an assessed history; mode and attribution retained; no invented rank award |
| C07 | Mandate enforcement | Action outside asset/strategy/wallet/budget scope rejected; expired/revoked mandate rejected; pause/cancel/close distinct |
| C08 | Idempotent funding/recovery | Duplicate event or retry cannot double debit, credit, create a launch or refund; pending/partial outcomes reconcile |
| C09 | Funding limits | Expired quotes and excessive spend/minimum violations cannot proceed outside valid renewed authority |
| C10 | Protected balances | User recovery balances, LP principal and earned entitlements cannot fund Bloom operations or another user's claims |
| C11 | Social privacy | Nonfriend messages require request acceptance; private/holder/rank/announcement rooms enforce fixture policy; no unauthorized notification broadcast |
| C12 | Cross-device state | Reload/reconnect preserves account, ledger, posts, mandate version and pending operation; stale edits detected |
| C13 | Accessibility and usability | Keyboard/focus, screen-reader labels, contrast and touch targets reviewed; no clipped material fees/permissions; task failures recorded |
| C14 | Failure and observability | Disconnected clients and simulated worker/provider failure yield recoverable persistent state, useful logs without secrets and honest status |
| C15 | Mode isolation | Every synthetic source/action/result visibly labelled; test action cannot reach real signer/provider even through an agent tool request |
| C16 | Performance evidence | Measure useful-content latency on declared devices/data volume. Existing provisional p95 cached-content target is 1 second; preserve source/processing/device breakdown and failures |

Proposed checkpoint timing criteria do not establish live quote, bridge, X or inference latency. Fix benchmark hardware, dataset size, network simulation and measurement method before testing; do not tune the acceptance definition after seeing results. Independent security review remains additional to developer checks.

## Golden accounting examples

- Start with 1,000 quote units. Buy two tokens at 100 each with fee 2: cash 798, total cost basis 202. Sell one at 120 with fee 1: cash 917, realized profit 18, remaining basis 101. Deposit 500: cash 1,417. Mark the remaining token at 120: equity 1,537, cumulative net profit 37, including unrealized 19. The deposit is not profit.
- A 100% whole-portfolio gain followed by a 50% loss returns to starting equity before costs. Never display the sum as a 50% portfolio gain.
- Replay a confirmed fill or refund twice: balances and action count change once.
- A bridge pending receipt contributes no spendable destination reserve. Wrong asset/network, below-minimum or partial receipt never becomes a completed intended launch.
- A creator's unpaid fee claim and core LP capital cannot be used as a recovery subsidy.
- Arc native and ERC-20 views describe the same holding; fixture normalization cannot double-count their balance.

## Full capability inventory

The machine-readable register contains eight networks times seven core capabilities: research, wallet, manual trading, AI trading, paper trading, automatic conditional orders and funding/recovery. All 56 are required and currently unverified; Checkpoint 1 represents them only through fixtures and shared contracts. The five intelligence areas are additionally tracked per network (40 required cells), with highest public-launch depth on Solana/Robinhood. Native asset/venue applicability must be named during qualification, not inferred from a network badge.

Launchpad acceptance contains eight networks times two liquidity paths (16 cells), each with zero-team and reviewed vested-team variant tracking (32 cells). Follow the preserved provider specification/technical packs and their acceptance scenarios. Advanced mobile parity applies to every required delivered feature, not only the first six screens.

## Cross-cutting obligations beyond the core cells

| Area | Delivery obligation and gate |
| --- | --- |
| Identity and wallet | Actual account/profile, automatic Bloom wallet, external-wallet verification, assisted recovery, export/exit and separate permission grants; provider/security gate |
| Intelligence | Provenance and relevant history, inspectable labels, comparative evaluation and ongoing improvements; exact rights/coverage/benchmark gate |
| Automation | Always-on manual conditional orders, AI and copy workflows; paid advanced allocation, scoped strategies, global controls and subscription-transition rules; execution/cost gate |
| Community | Bloops/theses, relevant attributed X, follows/friends/DMs, project rooms, groups/ranks, customization, moderation and voice/video; privacy/source/provider gate |
| Media | Approved connected calls/rooms/stages/broadcasts, screen sharing and consent-based replay; platform behavior, audience and provider-cost acceptance |
| Progression | Separate community/live/paper tracks with any one sufficient; subscription separate; recover exact approved numbers and anti-farming rules |
| Competitions | Paper/live leaderboards and configurable platform/group tournaments; dedicated accounts, funding/eligibility, prizes and event attribution; launch scope retained |
| Leagues | Net-cash-PnL scoring, founding qualification, monthly seasons, 100/1,000/10,000/open structure and approved activation threshold, promotion/relegation and permanent Diamond rules; exact implementation evidence |
| Advanced DeFi and leverage | Broad action categories within permissions; external execution/financing and optional exchange experience where qualified; region/venue/collateral/security gates |
| Creator platform | Quick launch, customization, global supply, both paths, protected liquidity/migration, distributions and qualified boosting; 16-path acceptance and authority audit |
| Operations | Incident recovery, privacy/deletion, back-up restore, abuse controls, observable costs and support ownership; staffed/approved before trials |

No feature with timing unresolved in earlier sources is silently pushed after public release. Reconcile its exact milestone before assigning completion. Broad model experiments, real-money validation and public release have separate gates. A provider marked unsupported remains a delivery gap that needs evidence or an explicit owner scope/timing decision.
