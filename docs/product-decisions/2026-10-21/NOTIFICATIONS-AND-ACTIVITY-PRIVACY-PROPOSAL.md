# Notifications and activity privacy — owner decision proposal

23 October 2026. Owner approved Option 2: audience-controlled profile broadcasts, recipient delivery settings and separate public-wallet alerts. No implementation, messaging, billing change or spending.

## Approved foundation

[Subscription transition Option 2](SUBSCRIPTION-CHANGES-AND-RUNNING-AUTOMATION-PROPOSAL.md) is approved. The owner requested configurable follow, buy, sell, Bloop and thesis notifications. Existing social direction includes mutual-follow friendships, unrestricted friend DM initiation subject to block/mute controls, and requests for non-friends. [Broad public-wallet discovery](COPY-SOURCES-AND-PRIVACY-PROPOSAL.md) is approved even without provider opt-in; it does not authorize disclosure of private profile-wallet associations. Social broadcast defaults are the choice here, not whether public wallets remain discoverable. Preserve Bloop naming, clearly attributed imported X content, profile progression and distinct live/paper activity.

## Options

1. Public activity by default with opt-outs. Eligible profile-linked trades and follow actions are broadcast by default; recipients filter alerts. Maximizes immediate social visibility but exposes users who have not deliberately selected an audience. Private account security/intent remains private under any option.
2. Audience controls for profile activity, recipient controls for delivery, and separate public-wallet watch alerts. Public posting supports discovery; trade/follow-action broadcasts are opt-in. Public address research stays available. Recommended for useful transparency with explicit personal disclosure choices.
3. Private social activity by default. Posting and profile activity initially use a restricted audience; public sharing and discovery require explicit expansion. Stronger initial privacy but adds friction to building Bloom's public social network. Does not remove the already-approved public-wallet directory.

## Approved Option 2 defaults

| Activity | Proposed audience/broadcast default | Proposed recipient delivery default |
| --- | --- | --- |
| Bloop or thesis deliberately published publicly | Public, with audience plainly visible in composer and changeable for supported restricted posts | Appears in eligible feeds; per-profile notification subscriptions are separate; external push off until selected |
| Profile-linked buy/sell activity | Broadcast off; user may select public, followers or friends and optional supported delay | Per-profile buy and sell alerts separately selectable; no mass subscription merely by following |
| A profile follows another profile | Broadcast off; following-list visibility separate, friends-only initially with public/private choices | Follow-action broadcasts off; followed person can receive a private new-follower notification |
| DMs, friend requests and private group activity | Intended recipients/group members only | In-app notices; device delivery under user settings, with limited preview detail |
| Livestream starts/project announcements/tournament notices | Match actual content audience and relevant subscriptions | Category-based opt-in or digest; private stream/group existence is not leaked |
| User's own automation/security/funding/permission alerts | Account owner and explicitly authorized account operators only, if such roles are supported | Material issues retained in an in-app attention inbox; recommend push for urgent issues but respect OS/user delivery choices |
| Independently observed public-wallet transactions | Address-level public evidence, without inferred private identity attribution | Explicit address-watch subscription; no profile broadcast permission required for public-chain observations |

Final following-list/count presentation, delay choices, reminder intervals and channel details remain to design. Public counts must not expose identities from restricted lists through secondary surfaces. A selected public composer audience is visible before posting; no silent expansion of a previous restricted audience.

## Controls and distinctions

### Profile disclosure versus public evidence

A profile owner controls whether Bloom proactively broadcasts their profile-linked trade/follow activity and to which audience. A recipient controls which eligible categories to receive, immediately, as a digest or muted. Delivery requires both the content audience and the recipient's preferences; receipt does not enlarge audience.

Public-wallet monitoring remains a separate research path. A trader can disable profile broadcasts while a watcher still sees the public address transact. Label such alerts as wallet observations, not evidence of provider consent or an instruction to copy. Never use private login/account wallet links, scheduled orders, unpublished intent, private chats or unsupported identity inference to attach a person to that address. Turning off broadcasts cannot erase public-chain records or guarantee previously public links are forgotten.

Followers' copy allocations and private watchlists remain private by default under the approved discovery direction. A broadcast toggle does not cancel an approved copy instruction. A revoked private source feed and continued public evidence have different availability; follow the source and automation policies rather than imply complete secrecy or perpetual private access.

### Public performance and competitions

Public leagues and opted-in copy-provider records retain their disclosed accounting scope. Selective notification preferences must not remove losses or exits from a complete performance record, change league scoring or reset history. Private operational records remain available to the user. Required public competition/provider disclosures must be shown when joining; unrelated private accounts remain outside scope.

### Accurate, timely and bounded alerts

Generate alerts from verified event classification: executed trade versus transfer, pending versus confirmed, live versus paper. Do not announce a failed trade as completed or interpret every balance change as a buy/sell. Show event time, detection time and relevant confirmation state; correct material reorg/classification errors visibly. Aggregate partial fills and avoid duplicate alerts without hiding the complete underlying record. Fast delivery remains a target, not an unmeasured universal latency guarantee.

Never publish pending private orders or unsigned intent through social alerts. Imported X material remains visibly sourced and subject to the approved relevance and data-rights rules. Native Bloop and external post notifications must not confuse authorship or imply an account joined Bloom.

Users can independently configure buys, sells, new follows, Bloops, theses, thesis updates/retractions, streams, project notices and competitions. Mute/snooze/digest controls apply per category, source and group where appropriate. Following someone does not automatically enable every push category. Default push previews omit balances, position sizes, private group contents and other sensitive details; users may deliberately enable richer previews.

### Private operations and communications

Keep material automation failures, impaired protections, permission expiry, funding problems, account-security events and subscription transitions in a persistent attention view. Users can control external notification channels and quiet hours; Bloom does not bypass device notification permissions. Explain missed delivery and avoid claiming all alerts were read or that alerts guarantee timely protection. Routine successful fills can use a digest.

Preserve mutual-follow friendship and DM-request rules. Friendship does not automatically grant access to trading positions or copy permissions. Block/mute/report controls and request limits must prevent notification spam; muted private content cannot reappear through public mentions or activity summaries. Mentions from unknown accounts can go to a filtered request inbox rather than immediate push. Exact anti-abuse thresholds remain open; do not reopen the prior long governance chain.

### Cross-device and plan consistency

Basic privacy, block/mute/report, account alerts and intervention visibility are not paid perks. Both devices can inspect and change these preferences; channel-specific device settings remain distinct from account audience choices. The assistant may explain/configure preferences with explicit authority but cannot silently enable public broadcasting. Privacy changes take effect on future eligible delivery and accessible surfaces; do not promise to recall notifications already delivered externally.

## Open choices and validation

Exact settings layout, notification providers/channels, display of follow counts, quiet-hour behavior, rate limits, retention/correction mechanics, numerical delivery targets and commercial costs remain open. Validate audience checks across feed/search/profile/notifications, private identity leakage, stale permissions, blocked users, duplicate/reorg events, private stream discovery, live/paper labels and missed delivery. No subscriptions, contacts, messages or infrastructure were created by this proposal.

## Recommended next major decision

B feed ranking and personalization: Following versus Discover views, blending native Bloops with relevant attributed X content, user controls, and how to avoid ranking solely for hype or trading volume. Preserve already-approved fast relevance filtering and broad intelligence/social ambition rather than reopening their scope.


## Owner approval and next decision

The owner says “Choose Option 2 and discuss B’s feed”. Approve the notification/privacy defaults and rules; implementation details and numerical settings remain open. [B feed ranking and personalization](B-FEED-RANKING-AND-PERSONALIZATION-PROPOSAL.md) is the next pending decision. No implementation or spending.
