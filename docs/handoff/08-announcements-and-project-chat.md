# 08 — Announcements and project chat

**Result: DONE — code written and tests passing (state 2 of 4).**
No independent review or production readiness is claimed. The new
`@bark/community` package is an offline backend: no UI, network, real-time
transport, external client, payments, wallets, financial or trading effects.

Reference baseline supplied in the prompt: `23e37ada`, 1,071 passing tests.
Actual starting checkout: `56fcdcb`, prompts 00–07 committed by the runner,
41 workspaces. Existing branch `build/recon-goal-loop-2026-12` unchanged.
The runner owns staging, commits and push; none attempted.

## Steps completed in order

1. **Scaffold and repository:** copied the MIT `@bark/launch` package/TS
   configuration pattern, added build/clean/test/typecheck wiring and
   workspace lockfile entry. Inspected existing packages before coding.
   Composed the generic MIT `@bark/project` repositories into a create-only
   ordered journal (interface, in-memory, local file, common contract suite).
   Tested conflicts, append order, defensive snapshots, byte-prefix retention,
   file reopen and malformed tail rejection. Wired auth/API/stream references
   for later contracts. Regenerated the package index on each test addition.
2. **Types:** separate announcement and chat discriminants, scoped trusted
   identities using existing auth key IDs/scopes, source/claim/evidence labels,
   closed moderation grounds, actor/role/target/time, append-only action,
   reversal and appeal records, explicit projected active/reversed and
   pending/decided states. Original text is retained privately.
3. **Sanitization:** flat plain-text/strong/emphasis/code/link data nodes,
   no HTML or executable embed. Reject angle brackets and unsafe controls;
   no entity decoding or autolinking. Exact ASCII HTTPS hostname allowlist,
   no credentials, ports, confusable or punycode authorities, wildcard or
   encoded host. Hostile-input and canonicalization tests; normalization
   cannot silently turn an originally non-ASCII authority into an allowed one.
4. **Moderation:** frozen permission matrix, actual stored project check and
   explicit role grant. Local creator/project moderator chat-only, Bark
   moderator chat and announcements, reviewer appeal-only. Participant
   restriction is project-chat-only. Reasons and closed grounds mandatory;
   multiple simultaneous actions independently reversible. Withdrawal by
   original actor holding matching role or Bark moderator, not during a
   pending appeal. Affected principal may appeal once; reviewer must be
   explicitly assigned, hold an independent role, and differ from original
   actor and appellant by stable principal ID even after key rotation.
   Overturn is atomic with reversal; uphold retains the active action.
   Default assignment denies; reviewer roster and escalation remain TODO(Q06).
5. **Attribution:** local X post ID and claimed handle as data, no X API or
   embed. Origin is distinct from the posting principal; creator statement
   stays creator-statement, other statements user-statement. No endorsement
   implied and no automatic verification, even for caller-supplied claimed
   evidence. Unknown state is explicit.
6. **Policy and posting:** strict repository config, marked PREFERRED and
   not final: 1,000/4,000 UTF-16 chat/announcement limits, two markup links,
   empty allowlist, five posts per minute and 120-second duplicate window,
   each per principal/project/kind. Exact replay key bound to principal
   and project across kinds; changed inputs conflict. Rate and duplicate
   history includes suppressed posts; retry is not a new post. Restrictions
   block new chat only. `ContentPolicy` decisions carry reasons; holds and
   denials do not post. Default holds structurally admissible URL-like text
   or links, otherwise structural admission only with explicit Q04 content
   safety/identity-not-evaluated reason. No content safety verdict.
7. **Profile and preferences:** three separate evidence-state types for
   reputation, verified performance and subscription; no authority,
   ranking, safety or financial inference. Private per-viewer mute/block
   store (memory and local file, shared contract) separate from journal.
   No public preference data or effect on another user's reads/permissions.
8. **Pull queries and feed:** distinct announcements/chat, own moderation
   and appeals, Bark-moderator-only audit and assigned-reviewer case
   queries; project-filtered visibility and private preferences applied
   before pagination. Reused MIT API cursor pagination. Reused the relevant
   stream envelope id/source/payload fields, with community kinds and local
   sequence/time, no fabricated chain coordinates. Currently visible
   typed posts only; content-free project refresh events on post moderation
   and reversal/overturn. No hidden originals, audit reasons, appeal text,
   case identities or mute/block events in public feed. No transport.
9. **Tests/docs:** seeded fast-check property test (100 runs) compares
   independent active-action model to replay under overlapping restrictions,
   hide/remove, reversal and upheld/overturned appeals, then serializes
   and replays the log. Real local file reopen validates visibility,
   idempotency, appeal and original retention. `docs/community.md` documents
   role/action matrix, contract, preferred defaults, audit/privacy, limits
   and TODOs. Final focused regressions reject sparse host lists, markup-only
   whitespace, inconsistent stored markup and unsubstantiated attribution.
   Replay validates post structure against original text; no historic
   permission proof or trusted-storage guarantee claimed. Input moderation
   records explicitly project fields; an undeployed escalation port remains
   intentional. All changes verified again.

## Verification record

Baseline build, all tests, system tests, offline e2e and typecheck passed
before coding. Ran `npm run build && npm test` after each numbered step and
did not advance until successful. Counts below are registered node:test
tests, including prior TODOs; TODOs are not passing assertions.

| Gate | Build | Registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS | 1,313 | 1,284 | 0 | 29 |
| Step 1 | PASS | 1,315 | 1,286 | 0 | 29 |
| Step 2 | PASS | 1,315 | 1,286 | 0 | 29 |
| Step 3 (including normalization regression) | PASS | 1,320 | 1,291 | 0 | 29 |
| Step 4 | PASS | 1,326 | 1,297 | 0 | 29 |
| Step 5 | PASS | 1,329 | 1,300 | 0 | 29 |
| Step 6 | PASS | 1,335 | 1,306 | 0 | 29 |
| Step 7 | PASS | 1,338 | 1,309 | 0 | 29 |
| Step 8 | PASS | 1,341 | 1,312 | 0 | 29 |
| Step 9 | PASS | 1,344 | 1,315 | 0 | 29 |
| Final (focused regressions) | PASS | 1,346 | 1,317 | 0 | 29 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 41 package projects | PASS, 42 package projects |
| `npm test` | 1,313 registered / 1,284 pass / 29 TODO | 1,346 registered / 1,317 pass / 29 TODO |
| `npm run test:system` | 21/21 pass | 21/21 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 41 referenced projects | PASS, 42 referenced projects |

All five final verification commands exited zero. Added 33 passing tests;
no existing tests modified, skipped or removed; no failures or cancellations.
`npm install --ignore-scripts` after scaffold and final `npm install` succeeded,
with zero vulnerabilities reported by npm. `node scripts/index.mjs --check`
and `git diff --check` passed. No live e2e, provider calls, or chain execution.

## Licence and reuse choices

The bounded pre-code search took less than ten minutes and inspected the
local workspace packages, their sources/manifests and root MIT licence.
Existing local implementations were preferred:

- MIT `@bark/launch` package/compiler manifest pattern; no launch math.
- MIT `@bark/project` generic append-only in-memory and file repositories
  directly composed, not rewritten. Existing project ID contract reused.
- MIT `@bark/auth` ApiKey ID and Scope types used in trusted binding; no
  auth internals, key material, bearer tokens, storage, or issuance added.
- MIT `@bark/api` `Page`, `paginate`, `clampLimit` directly reused.
- MIT `@bark/stream` event envelope is chain-specific; reused common
  id/source/payload fields and documented local adaptation rather than
  pretending community events possess signatures or slots.
- Checked MIT `@bark/tokenpage` HTML escaping and `@bark/embed` origin
  allowlisting. They are rendering/embed-specific rather than a
  community-safe typed markup parser. No existing community policy,
  sanitizer or reviewer implementation found locally. Node URL, crypto,
  util, filesystem builtins and a small typed grammar suffice; no
  third-party sanitizer copied or installed.
- Existing TypeScript (Apache-2.0) and fast-check (MIT) dev tooling reused.

No new external runtime dependency, third-party source or provider SDK.
The new package has only existing MIT workspace runtime edges to project
and API, type references to auth/stream and existing dev tooling. Root
MIT notice retained (Copyright 2026 Bark). No GPL, noncommercial,
proprietary, leaked or restricted source copied.

## Open TODOs / conservative choices

| Question | Remaining work |
| --- | --- |
| Q02 | Real principal/session binding and explicit role/project chat-grant management. Trusted local identity uses existing auth credential id/scopes and stable host-supplied principal id, never a user DTO. No key or wallet operations. |
| Q04 | Impersonation, link-safety, anti-scam rules, evidence producer and adjudication workflow. `ContentPolicy` is injected, default does structural gating only; holds URL-like text/link content, no automatic verification or safety label. Empty allowlist because no accepted product hosts found. Closed grounds are reports/decisions, not scam verdicts. `AttributionEvidence` is typed only; observed attribution unsupported by current posting/replay. |
| Q06 | Independent reviewer roster, appointment and conflicts beyond local roles, escalation criteria/routing. `ReviewerAssignment` defaults to denial; `AppealEscalation` interface only, never called. No assumed identities. |
| Q08 | Durable DB/hosting, concurrency, retention, recovery and storage/grant access. File repositories local single-writer, direct append trusted only; no production durability/access-control claim. No HTTP wiring requested. |
| Unassigned (preferred defaults) | No configured product moderation matrix or exact chat limits found. Conservative local roles, grounds and numbers described as PREFERRED, not settled. Subscription/performance observation providers and ranking not implemented. |

No authoritative money-critical logic, transaction building, signing,
wallets, external calls, payments, or financial actions requested or exposed.
No new frontier effect operation needed. Missing evidence is never inferred
to be zero, safe or false; unknown/unavailable states explicit. No secrets,
real private keys, seed phrases or mainnet transactions. Fixture source
files have `.synthetic.` in filename and explicit `synthetic: true` markers;
disposable test storage uses synthetic file names.

## Files changed

- New `packages/community/{package.json,tsconfig.json}`.
- New `packages/community/src/{index,repository,types,sanitize,moderation,attribution,policy,posting,profile,preferences,queries}.ts`.
- New `packages/community/test/{repository,sanitize,moderation,attribution,posting,profile,queries,replay}.test.ts`.
- New `packages/community/test/fixtures/{community,journal}.synthetic.ts`.
- New `config/community.json`, `docs/community.md`, this handoff.
- Root workspace wiring `package.json`, `tsconfig.json`, `package-lock.json`.
- Generated index/counts `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (including pass/TODO counts).

No existing package source, tests, auth internals, UI, wallets, payments
or external clients touched.

## STOP notes and runner handoff

No STOP condition. Every numbered build/test gate passed without a
command failing; final verification passed. Undecided rules and
escalation are interface/TODOs with conservative local behavior, not
invented production policies. No missing dependency or forbidden
capability needed. The working tree is ready for the unattended runner
to commit. This task reaches state 2 only (tests passing).
