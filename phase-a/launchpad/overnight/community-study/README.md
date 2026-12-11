# Fictional public project room and creator announcements

A bounded local community study: public reading/discussion, creator-only announcements, correction history, fictional private reports, scoped content restriction and uninvolved appeal. It deliberately excludes wider B-feed, holder/tier rooms, DMs, media/links, live publication, notifications, financial actions and real account authentication.

Reuse was recorded before implementation in REUSE-RECORD.json. The study uses the admitted single-writer journal, strict core record checks, loopback server/CDP patterns and Obsidian & Champagne palette. No package, service, SDK, provider or real credentials are introduced.

```sh
node --test phase-a/launchpad/overnight/community-study/model.test.mjs
node phase-a/launchpad/overnight/community-study/server.mjs --directory /absolute/path/to/local-fictional-journal
node phase-a/launchpad/overnight/community-study/browser-check.mjs
```

The CLI uses one explicit synthetic journal directory and auto-stops after30minutes. Restart with the same directory to recover accepted local records. Unknown/torn/corrupt journal state follows the admitted journal's fail-closed behavior; it is not replaced. The browser runner uses temporary directories and closes its browser/server/profile.

## Actor and authority boundary

The visible actor selector is a **fictional study control**, not sign-in, proof, authentication, a real moderator appointment or a provider of security between actual users. Anyone operating this local study can choose its fixture actors. No real evidence or personal data belongs here. The request token and literal-loopback/origin checks bound the harness; they are not a production identity system.

Every action still checks the selected fixture actor, current role epoch and project scope in the server/reducer. Public participants have zero holdings, no paid plan and no rank requirement. Announcements require both current verified control fixture and announcement role. Account recovery does not establish control. A conflicting claim pauses announcement creation/correction while public discussion remains available. Moderator/reviewer powers do not arise from creator role, rank, payment or holdings.

The facilitator can change only the two explicit control/announcement-role scenario flags, fencing older role snapshots. This is not real permission administration. No user-facing financial field or warning-label mutation exists.

## Evidence projections and moderation

`publicView()` whitelists message/current-public-reason/revision metadata and independent warning labels. It never serializes reports, reporter IDs, private moderator/review notes, private appeal reasons or restricted original bodies/history. A report action returns that public projection, not the recorded report body. `/api/moderation` separately requires a scoped fixture moderator/reviewer; there is no raw journal export route. Thus evidence exclusion occurs before the server response, not merely through CSS.

Restriction records retain a declared public reason and separately private note/linkage. Public-safe moderation history records restriction/review public reasons without private case evidence. A restricted author can correct text without lifting the restriction. An affected author may appeal; an independent reviewer must differ from the original decision-maker and appellant. Reviewing an old restriction cannot erase a newer active decision. No moderation deadline, payout, seizure, financial verdict or legal/operating commitment is invented.

The private DOM clears immediately on actor/load change. A delayed authorized private response cannot repopulate a later public view. Current public role context must load before new actions. Mutation requests use durable identities; a lost response retains the same request for explicit retry instead of issuing another post/report. These are local prototype checks, not production concurrency/identity/privacy assurance.

## Evidence and limits

Thirteen model/journal tests and10 browser groups cover safe text, current/stale actors, recovery/conflict scope, moderator scope, uninvolved appeal, public/private JSON and DOM separation, duplicate requests, lost-response retry, keyboard/AX, restart and responsive rendering. Three [screenshots](previews/index.html) were visually inspected; PNG scans found zero green pixels. All content is synthetic and no positive financial indicator is needed.

The accepted journal's local-harness limits remain harness bounds. Real retention/deletion schedules, abuse-rate enforcement, staffing, encryption, authentication, independent live security, native devices,16locales and participant gates remain unqualified. No actual report, message, appointment, support contact, public deployment or financial stage occurred.

The private appeal workspace includes the current restricted text and recorded revision history, escaped as text, so an uninvolved reviewer can inspect what restoring the message would publish. This content remains absent from ordinary public projections while restricted.
