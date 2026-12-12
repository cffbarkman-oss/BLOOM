# B social workspace — broad first milestone and relevant imported posts

## Current naming and notification direction — 23 October 2026

Native posts are now **Bloops** (singular **Bloop**), replacing the earlier name Blooms wherever it denotes a social post below. Bloom remains the product name and B the social workspace; imported X content remains identifiable as X content. Add recipient-configurable notifications for followed profiles following someone, buying, selling, posting a Bloop or posting a thesis. The owner subsequently approved [notification/privacy Option 2](NOTIFICATIONS-AND-ACTIVITY-PRIVACY-PROPOSAL.md): audience-controlled profile broadcasts, recipient delivery settings and distinct public-wallet alerts. This supersedes the earlier pending recommendation.


Owner decision recorded 21 October 2026, following RANKS-BLOOMS-X.md. This is a local product record and public-documentation feasibility note. No implementation, paid evaluation, API inference, account creation or cross-chat message has occurred.

## Confirmed direction and scope interpretation

The owner selected Option 3, broad social platform in the first working milestone, using the proposed boundaries. Interpret the selection as including the connected social foundation plus user-created groups, rank channels, voice/video, progression and advanced feed personalization in the milestone target. Retain privacy, attribution, evidence, source-access, moderation and permission boundaries; do not carry over Option 2's deferral of those very features. Exact functional limits and acceptance criteria still need a build brief. This is a larger milestone target, not permission to implement or a promise of completion timing.

Use B as the working name for the social workspace. The owner previously left B, Y and XYZ open; the latest use of B establishes the current working reference, not an explicit final branding lock.

B's feed combines native Blooms and imported X posts. Imported posts must remain identifiable as X content. Every imported post must be assessed for relevance before inclusion: it must connect meaningfully to Bloom, trading, crypto, DeFi or surrounding developments potentially relevant to trading inside Bloom. The owner did not impose that same topical restriction on all native personal Blooms.

The owner proposed Jev, Grok, X-tracker or another cheaper AI model in different combinations to retrieve/filter/check posts. These are candidates, not approved vendors or established capabilities. No particular product is conclusively identified by X-tracker.

Earlier decisions remain: independent achievement tracks with any one sufficient for rank advancement; subscription separate; correct identification of paper/live and AI/manual outcomes; mutual following establishes friendship; nonfriend DM requests; inspectable evidence and AstraSol separation.

## Verified public documentation and technical interpretation

- TypeSafe's System One API answers typed questions about supplied state, with choices/scores/probabilities. This supports investigating Jev for relevance classification; the documented endpoint does not establish an ability to fetch current X posts. https://docs.typesafe.ai/api/system-one
- TypeSafe's model documentation lists text input for Jev. A text-only relevance pass cannot be assumed to understand an image/video-only post; extracted text or an appropriate separately evaluated media route would be needed. https://docs.typesafe.ai/models
- X Filtered Stream supplies posts matching configured rules and is a candidate acquisition route. Actual permissions, costs, coverage and reliability still require verification. https://docs.x.com/x-api/posts/filtered-stream/introduction
- Grok X Search provides keyword/semantic/user search and thread fetching. It is a candidate search/research route, not a guarantee of complete continuous monitoring. https://docs.x.ai/developers/tools/x-search

A cheaper classifier could replace some analysis work, but still needs an authorized current-data source. Grok is optional if an approved alternative supplies adequate data and another model handles required analysis. Actual end-to-end cost and quality are unmeasured. Relevance classification is not verification that a post's claims are true, authentic or useful for a particular trade.

## Recommended pipeline — pending approval

1. Acquire candidate posts through an authorized source and agreed ownership/interface boundary; do not duplicate AstraSol-owned intelligence engines.
2. Apply inexpensive source filters, deduplication and spam checks.
3. Assess every remaining imported post for a meaningful topic/entity/event connection using a validated classifier; Jev is a candidate, not selected.
4. Resolve ambiguous context with source/thread retrieval and an appropriate stronger or media-capable model only where justified. Withhold unresolved relevance from the imported feed rather than claiming certainty.
5. Display qualified posts with attribution, timestamps, source links, and a brief relevant-topic explanation where useful. Keep source text distinct from generated analysis and native Blooms.
6. Rank for the user's chosen feed using interests/follows without allowing personalization or payment to bypass the relevance gate. Credibility, manipulation indicators and factual corroboration remain separate evidence fields.

Relevant context can include protocols, tokens, wallets, security incidents, infrastructure, policy and broader events with a defensible connection to Bloom's markets. Do not import every post by an otherwise relevant author or require the literal word crypto in every relevant post. Relevant criticism and negative information must not be excluded merely for unfavorable sentiment.

## Evaluation and unresolved decisions

Before wiring a live source, use a bounded separately approved feasibility check on representative text, threads, memes, screenshots, multilingual and ambiguous examples. Measure wrongly admitted irrelevant posts, missed relevant posts, retrieval coverage/delay, media handling, duplicates and complete cost including acquisition. Preserve the deferred broad model-routing experiment; this note does not start or expand its paid run.

Open: provider/access rights, data retention/display controls, media handling, classifier thresholds and quality targets, moderation scope, personalization rules, native/imported feed controls, tier entitlements, usage limits, rank scoring, voice/video capacity and implementation sequence. Source acquisition, relevance and factual verification must not be conflated.

## Owner approval and freshness requirement

The owner approved the layered approach for B and added a core requirement: relevant X information must arrive in B as soon as possible, with an automatic process and low operating costs. This confirms the proposed retrieval/filter/classification/escalation/display approach; provider and model selection remain open. The earlier pending-approval heading is historical and superseded by this approval.

Interpret instant as a low-delay product objective, not a promise of zero latency or complete X coverage. Source publication-to-availability delay, acquisition delay, internal classification/queueing and device delivery all contribute. Actual performance and full costs must be measured before promises are made.

Recommended implementation principles, still subject to engineering validation:
- Prefer an approved continuous stream or event delivery where suitable; compare access, source delay and cost against other retrieval routes.
- Apply the required relevance gate to every imported post before display. Publish posts promptly once they pass; do not wait for optional summaries or deep research.
- Keep ambiguity in a separate bounded queue for context retrieval or stronger analysis. Unresolved posts do not bypass the relevance gate, and slow cases do not delay unrelated qualifying posts.
- Deduplicate, batch only where it does not undermine the agreed delay target, reuse shared classification results for unchanged content and the same policy version, and personalize ranking separately. Account for source edits/deletions and relevant context changes.
- Add richer explanation or factual corroboration after relevance approval when useful, clearly marking incomplete analysis; relevance never certifies truth.
- Measure publication-to-display and source-availability-to-display separately, median and tail delays, coverage/missed relevant posts, wrongly admitted posts, and complete cost per delivered relevant post. Retain event timestamps and source-outage status.
- On outages or budget/capacity exhaustion, expose delayed/partial coverage rather than showing stale content as live or silently admitting unchecked posts. Exact overload policy, service targets and spending ceilings remain open.

This does not authorize deployment, infrastructure purchases, provider inference, automation execution or changes to the deferred broad experiment. A narrowly scoped, separately authorized feasibility check should establish source availability, latency, relevance quality and economics when this integration is prepared. AstraSol ownership and resource separation remain unchanged.

## Subsequent owner approval — low-delay delivery principles

The owner agreed with and approved the proposed automatic low-delay delivery approach, including lightweight relevance gating, reuse of results, separate handling of ambiguous posts, later enrichment, end-to-end measurement and honest interruption states. Exact numeric latency targets, overload policies, provider/model choice and budgets remain open and require validation. The owner requested moving next to accounts, profiles and wallets; no implementation was authorized.

## Owner addition — group tournaments and message pins, 22 October 2026

Confirm tournaments within groups and tournament creation access for group owners and moderators. Confirm message pinning for these roles, with Telegram-style interaction as inspiration. These additions extend Bloom's group product direction. Their delivery placement is being decided in [tournament launch scope and prizes](TOURNAMENT-LAUNCH-SCOPE-AND-PRIZES-PROPOSAL.md); no timing is silently selected here. Group event administration is scoped to the relevant group and does not confer wallet control or an automatic claim on Bloom-funded prizes.

## Subsequent launch-scope approval — 22 October 2026

The owner selects Option 3 in the linked tournament proposal: the expanded platform/group ecosystem, including leagues, seasons, multi-stage events, cross-group administration and richer sponsor/organizer tools, belongs at public launch. Earlier pending timing statements are superseded for public launch; precise private-alpha sequencing and prize-funding details remain open.

## Livestreaming addition — 22 October 2026

Confirm [livestreaming](LIVESTREAMING-DIRECTION.md) linked to token/projects, creator profiles with B-feed discovery, groups and friends-only audiences. This complements voice/video rooms. Exact milestone and provider are not selected. Private stream visibility and playback must follow the intended audience; no implicit public redistribution through B.


## Feed structure and personalization proposal — 23 October 2026

[Feed options](B-FEED-RANKING-AND-PERSONALIZATION-PROPOSAL.md) now compare chronology-first, Following/Discover/Live (recommended Option 2) and Discover-first defaults. Selection is pending. Preserve advanced personalization and the approved fast relevance-gated imported-content pipeline; this proposal does not impose X topic restrictions on all native Bloops.


## B feed approved; publishing pending — 23 October 2026

[B feed Option 2](B-FEED-RANKING-AND-PERSONALIZATION-PROPOSAL.md) is approved, superseding pending feed-choice wording. [Publishing options](BLOOP-AND-THESIS-PUBLISHING-PROPOSAL.md) are pending; connected Bloops and structured theses are recommended. Preserve native personal/artistic content and distinct X attribution. No implementation or spending.


## Publishing approved; community hubs pending — 23 October 2026

[Publishing Option 2](BLOOP-AND-THESIS-PUBLISHING-PROPOSAL.md) is approved, superseding pending publishing wording. [Project/coin community hubs](PROJECT-COIN-COMMUNITY-HUBS-PROPOSAL.md) is pending, with a shared public hub and verified official project area recommended. Preserve public, announcement, holder and rank-channel ambition, independent groups and existing live-media decisions. No implementation or spending.


## Project communities approved; live communication decision pending — 23 October 2026

[Community-hub Option 2](PROJECT-COIN-COMMUNITY-HUBS-PROPOSAL.md) is approved. [Live communication options](LIVE-COMMUNICATION-EXPERIENCE-PROPOSAL.md) are pending: connected calls/rooms, stages and broadcasts with screen sharing and optional consent-based replay are recommended for public launch. This timing and detailed package are not yet approved. Existing live-media intent remains; providers, costs and numerical limits stay open. No implementation, recording or spending.
