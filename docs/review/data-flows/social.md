# Social, messaging, moderation and discovery data flow

Snapshot: wave 3 through prompt 76 (`2727583`). The composed backend is a
private synthetic reference, not an approved public network or a real-world
identity/holder verification service.

```mermaid
flowchart LR
  subgraph client["Untrusted content / requests"]
    U["Profile, post, message, report, consent"]
  end
  subgraph host["Host trust boundary"]
    I["Bound principal, roles, grant & clock"]
    E["Fresh holder/subscription evidence ports"]
    P["Content and budget configuration"]
  end
  subgraph service["Local synthetic service boundary"]
    H["Social / moderation / creator adapters"]
    S["SocialService"]
    CR["Creator content / announcement scheduler"]
    CS["Draft / media / submission maps + community records"]
    M["MessagingService"]
    A["Moderation and consent services"]
    J["Domain, moderation, consent, workspace journals"]
    MJ["Message and moderation journals"]
    V["Current policy / visibility projection"]
    D["Audience-bound search / notification projections"]
  end
  U --> H
  I --> H
  P --> S
  P --> M
  E --> M
  H --> S
  H --> CR --> CS
  CS --> V
  H --> M
  H --> A
  S --> J
  A --> J
  S -->|"current relation"| M
  M --> MJ
  J --> V
  MJ --> V
  V --> U
  V --> D --> U
```

| Boundary | Inputs / checks | Stores / output | Evidence |
| --- | --- | --- | --- |
| Client → scoped adapter | Profile, relationships, posts, room/DM messages, consent and reports. Current bound identity and required grants; accepted record mutations have locally scoped receipt replay. | Sanitized domain input or denial, read projection/ack. | [Social HTTP](../../../packages/server/src/routes/social/http.ts), [moderation HTTP](../../../packages/server/src/routes/moderation/http.ts), [social HTTP tests](../../../packages/server/test/social-http.synthetic.test.ts), [moderation HTTP tests](../../../packages/server/test/moderation-http.synthetic.test.ts). |
| Content → social state | Profile/relationship and post revisions, self-declared wallet association, conservative presentation/link/media policy; declarations do not prove identity. | Domain memory/file journal; visibility, block, expiry or moderation filtered views. | [Social backend](../../../packages/community/src/social-backend.ts), [social service](../../../packages/community/src/social.ts), [privacy tests](../../../packages/community/test/social-privacy.synthetic.test.ts), [sanitization tests](../../../packages/community/test/sanitize.test.ts). |
| Message input → participant / room decision | Live social friendship/block, configured request/account/room windows, required fresh host-bound holder/subscription evidence for gated rooms. | Separate conversation and moderation journals, current membership/content projections and explicit denials. | [Messaging backend](../../../packages/messaging/src/backend.ts), [gate evaluator](../../../packages/messaging/src/gates.ts), [gate tests](../../../packages/messaging/test/gates.synthetic.test.ts), [backend file reopen / eligibility tests](../../../packages/messaging/test/backend.synthetic.test.ts), [messaging HTTP tests](../../../packages/server/test/messaging-http.synthetic.test.ts). |
| Report/consent → moderation and visibility | Actor roles, target ownership, reviewer assignment, case/appeal state; consent specific to post revision/purpose, not permission to publish. | Separate moderation, consent and optional workspace audit history (hash-chain record), resulting hide or restriction projection. | [Moderation workspace](../../../packages/community/src/moderation-workspace.ts), [social consent](../../../packages/community/src/social-consent.ts), [composition tests](../../../packages/community/test/moderation-composition.synthetic.test.ts), [consent tests](../../../packages/community/test/social-consent.synthetic.test.ts), [workspace tests](../../../packages/community/test/moderation-workspace.synthetic.test.ts). |
| Creator input → content record | Owner-bound metadata, local media description, announcement schedule and local moderation authority. | Immutable versions, issuance/retry records, metadata-only media store; local announcements. No launch effect port. | [Creator content](../../../packages/community/src/creator-content.ts), [announcement scheduler](../../../packages/community/src/announcement-scheduler.ts), [HTTP tests](../../../packages/server/test/creator-content-http.synthetic.test.ts). |
| Domain observation → search / notifications | Host-injected source scopes, current visibility and recipient binding; visibility sidecar can further restrict managed search. | Audience-bound derived index / inbox, recipient preferences and local outbox; read views, no implicit external delivery. | [Search](../../../packages/search/src/search.ts), [notification engine](../../../packages/notify/src/engine.ts), [search privacy replay tests](../../../packages/search/test/privacy-replay.synthetic.test.ts), [search HTTP tests](../../../packages/server/test/search-http.synthetic.test.ts), [notification HTTP tests](../../../packages/server/test/notify-http.synthetic.test.ts), [delivery port tests](../../../packages/notify/test/delivery.synthetic.test.ts). |

The legacy project chat and announcement flow is also repository-backed:
[posting](../../../packages/community/src/posting.ts) and
[queries](../../../packages/community/src/queries.ts) consume project roles,
sanitized content, moderation and preferences; see
[posting tests](../../../packages/community/test/posting.test.ts) and
[query tests](../../../packages/community/test/queries.test.ts).
These are local policy reference paths, distinct from the composed profile
and messaging stores.

## Review limits

The [social privacy verdict](../../handoff/wave3-54-verify-social-privacy.md)
leaves Q04 identity/link/media admission and abuse policy and Q05 discovery,
retention and deletion unresolved. Local hide/expiry/withdrawal does not
erase append-only source records. The privacy-job visibility sidecar covers
managed projections only; it does not qualify raw history or all replicas.
Role assignment, evidence-port trust, publication and distributed
moderation/abuse controls remain host/frontier qualification work. See
[social threat review](../../social-threats.md),
[privacy map](../../privacy-data-map.md),
[moderation handoff](../../handoff/wave3-66-moderation-workflow.md) and
[creator handoff](../../handoff/wave3-67-creator-project-content.md).
