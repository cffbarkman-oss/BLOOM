# Creator project content (synthetic backend)

Wave 3, prompt 67 implements a private, nonfinancial content workspace in
`@bark/community` for Studio (R1-02), project metadata (R1-03) and scheduled
announcements (R1-09). The stable project id is supplied by an explicitly
configured host project catalogue. This workspace neither creates a chain
project nor replaces `@bark/project`'s launch configuration or the launchpad
read/consent ports. No configuration, economic or transaction fields are
accepted, stored or inferred by this service.

## Local contract

- The host enables the service explicitly with `synthetic: true`, an
  injected Unix-seconds clock, a trusted current project-owner resolver,
  and an existing-ticker catalogue. Only the owning principal can read
  and write each project's private records. There is no staff/admin or
  trade-scope bypass. Credential rotation need not change the principal.
  Private content does not transfer on a changed host binding.
- `CreatorContent` saves append-only metadata snapshots (name, ticker,
  description, label/URL links, media record references). An expected
  revision of 0 requests the first version. Each subsequent save needs
  the current version. A structurally accepted private draft may have
  validation issues; issue fields/codes and optional array indices are
  local observations, not an assertion of safety. No competing project
  identifiers are returned with a collision. A missing catalogue is
  unavailable, not a successful uniqueness check. An absent report issue
  is not identity, conduct or link verification.
- Draft text and link records are inert strings. No HTML generation,
  parsing for public display, link fetching, previews, redirection,
  uploading or actual media content. Clients must not render an invalid
  draft as markup or make its link strings clickable. The repository's
  local planning limits and prohibited-word configuration are subject
  to TODO(Q04); there is no approved prohibited content or external
  identity/impersonation policy. The default list in
  [creator-content.synthetic.json](../config/creator-content.synthetic.json)
  contains only a synthetic test word. The policy check compares normalized
  whole letter/number tokens, not a comprehensive classifier. Local ticker
  checks require ASCII letters/digits for new drafts and compare a limited
  compatibility/lookalike skeleton against the host catalogue; incomplete
  or unsupported catalogue/script coverage is unavailable. These are
  not comprehensive Unicode identity rules or ticker reservations.
- `MediaStore` and the reference in-memory store keep descriptors only:
  an opaque record id, SHA-256 hex digest, MIME type and byte size.
  The reported digest/type/size are not evidence of matching bytes,
  media safety, hosting, processing consent or an accessible resource.
  No URL, storage key, bytes, path, upload service or retrieval port.
- Submit accepts just the latest validated draft version. It revalidates
  against current local inputs and records a `LaunchRequest` referencing
  the immutable draft revision, with the sole status
  `frontier-pending (F6/F8/F9)`. This is a content request record, not
  authority, consent, a launch configuration, an attempted effect, or
  a receipt. F6 transaction qualification, F8 migration and F9 signing
  remain unimplemented here. F1/F3/Q01/Q03 curve, supply, allocations
  and fees are excluded entirely.

## Announcements

`AnnouncementScheduler` shares the same `CreatorContent` ownership
boundary and, when configured, the prompt-66 `ModerationWorkspace`.
Each (project id, announcement id) has a deterministic, separate,
namespaced moderation post target id. The host's trusted moderation
`ownerOf` / `canReport` resolvers may integrate that id with the current
owner and already-authorized report intake; a client cannot assert those
bindings. It is **not** an existing public community feed post id.
Normal report, reviewer independence, reasons, reversals and appeals
remain the moderation workspace's responsibility. The existing SocialBackend
resolver for public social targets is unchanged: its moderation HTTP service
cannot inspect or report a private creator announcement as a social post.
Its profile-level restriction still applies when the workspace is shared;
announcement-target decisions require an explicitly trusted scoped target
resolver (as in the synthetic domain tests). No new private staff intake
or cross-service target discovery is introduced.

Private revisions store the text, local recording time and a nullable
`publishAt` (Unix seconds). The flat structural sanitizer rejects
raw HTML delimiters, unsafe controls and unapproved structured links;
the conservative policy holds URL-like text. Saving an edit appends
history, changes the schedule only for the next local publication, and
requires the current version. Null time is an unscheduled draft.
A synthetic clock regression denies further reads/writes until restored.
Private history can be inspected by the owner while held.

| Status | Local meaning |
| --- | --- |
| `draft` | Latest revision has no scheduled time |
| `scheduled` | Latest revision has a future time and current structural admission |
| `due` | Latest revision's time has arrived and current structural admission allows |
| `held` | Scheduled or previously marked revision lacks current admission |
| `published-local` | A local publication marker exists and current admission allows |

Admission is distinct from scheduling: `allow` means structural admission
only; `hold` means the conservative policy holds the text; `deny`
means prompt-66 active hide, removal-from-listing or profile posting
restriction; `unavailable` means no usable moderation workspace/check.
A neutral label alone is not a verified violation. No automatic policy
classification or new moderation decision is introduced here.
Moderation checks are reevaluated on reads and before publication;
existing actions and overturns remain scoped. A newly applied hold
does not erase a recorded historical marker.

The host invokes the explicit `publish` operation for a due version
with the current version and retry key. No timers, workers, network
callbacks, automatic publication, public listing, public feed or
external channel exist. Publication records only the selected version
and local time. A locally published announcement is immutable; a later
communication takes a new announcement id, while earlier edits remain
in the original history. Exact successful retries return the current
private view without adding a marker or restoring visibility after
moderation. Draft/edit operations do not publish, even if the selected
time has already passed.

## HTTP

Seven owner-scoped routes under `/v1/creator/projects/:projectId` are
disabled by default. Enable them with the synthetic service pair and a
trusted current stable-principal credential binding. All require exact
ordinary read scope; POST additionally requires an explicit creator
write grant. No caller owner, role, chain or mode fields are accepted.
No-store/no-referrer responses, shared rate limits and process ceiling,
bounded JSON, closed request fields, no query fields, idempotency key
required on POST and forbidden on GET. A credential and binding are
rechecked following body read. The transport returns only allowlisted
content DTOs, with errors redacted. The standalone generated client
exposes the read routes, not the mutations.

| Method | Relative path | Result |
| --- | --- | --- |
| GET | `/content` | Owned metadata history, media descriptors, pending launch requests |
| POST | `/drafts` | Recorded metadata revision and its validation report |
| POST | `/media` | Recorded media descriptor |
| POST | `/submit` | Pending content request only |
| GET | `/announcements/:announcementId` | Owned announcement history/current local state |
| POST | `/announcements/:announcementId/revisions` | Appended revision/current local state |
| POST | `/announcements/:announcementId/publish` | Due, admitted local marker/current private state |

The [OpenAPI](openapi.json) and [route inventory](routes.md) are generated
from the actual route and wire contracts. [Moderation](moderation-workspace.md)
and [community](community.md) describe separately scoped existing services.

## Limits and remaining decisions

The local planning bounds are 64 projects, 32 metadata revisions and
32 media descriptors per project (8 links/media references per version);
512 announcements with up to 32 revisions each. Structural length caps
limit private input size; the validation report applies tighter planning
limits (64 UTF-16 units for name/label, 12 for ticker, 4,000 for
description; announcement text at most 4,000 units). These are prototype
resource and validation limits, not production Q04 policy.

Local bounded in-memory state is single-writer only: process restart
loses content/retry records. There is no durable outbox, cross-process
concurrency guarantee, real-data deletion/retention policy or transfer
of ownership. Exact retry recording is scoped to the respective local
content or announcement service. Q04 must approve content words,
ticker resemblance, identity, links, media and creator conduct;
Q05/F14 must approve real-data purpose, privacy and any public
communications; Q06 moderation staffing and Q08 durable storage/replay
and ownership transfer remain open. The F6/F8/F9 pending request cannot
progress. Synthetic fixture/tests do not establish independent review,
policy approval or production readiness.
