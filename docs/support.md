# Support cases and audit history

`@bark/support` is a local, offline domain and persistence package for trading,
launch, claims, moderation and account issues. It is not a support UI, ticket
service, payment service, identity provider or trading authority. It does not
call the chain or any external service.

## Case records

One stable case ID has one ordered history. An `opened` entry establishes the
category, subject ID, summary, explicit financial-impact classification and
initial references. Every entry has a case ID, unique entry ID within that
case, actor ID, role and UTC timestamp. Roles and actor IDs are host-supplied
facts, not a resolved identity, role grant or permission check (TODO(Q02),
TODO(Q06)). Only a trusted backend may supply these records; there is no
untrusted-client endpoint in this package.

Subsequent entries record notes, explicit support-agent responses, changes to
financial-impact classification, new references, reconciliation observations,
status changes, corrections, compensations, payment instruction snapshots,
a compliance-review-required flag, or an intended notification. There are no
update/delete operations. `open`, `in-progress`, `waiting-on-user`, and
`resolved` are projected by replay; reopening does not erase the earlier
resolution. Notes and responses remain in the history rather than being
duplicated into the case projection.

References are opaque IDs tagged with the record kind. Receipts, quotes,
consents, reconciliations, claims, moderation actions, appeals, projects,
accounts and evidence are linked, never copied. Existing project, quote,
ledger and community types supply their ID contracts. Lifecycle's
reconciliation record has no stable ID field yet: the host must bind the
local opaque `ReconciliationId` to its source (TODO(Q08)). An ID is not proof
that a reference exists, is visible to the actor, or is authentic.

## Resolution, evidence and corrections

A resolution entry requires a nonempty list of linked evidence citations,
each explicitly `observed`, `unavailable` or `unknown`. A citation is a
recorded observation, not verification. Unavailable and unknown evidence
remain so, even after a non-money-related case is resolved.

A case with unknown financial impact cannot resolve. A money-related case
(or a case recording payments or compensation) needs at least one linked
reconciliation. **Every** linked reconciliation, even in a case labelled
non-money-related, must have an observed `matched` verdict. Missing,
unknown, unavailable, unresolved and mismatched observations block
resolution. The package records the latest supplied verdict for each
reference, retaining every prior observation in history. A matched observation is no longer enough
to resolve a money-related case: closure is `unresolved: frontier-pending
(F10/F15)` even after relabeling or importing an approved/executed snapshot.
The prior linked-evidence gates remain in force. A journal containing a
previously resolved money-related case is refused on opening; no migration
or rewriting of historical bytes is attempted. It never
computes a verdict, compares amounts, checks funds, or infers that an
unlinked obligation is reconciled. A later unresolved reconciliation must
be recorded after reopening; it is not silently ignored. This guard
is restricted to explicit local references and trusted supplied facts.

A `Correction` is a separate record describing a correction of Bark's
record or restoration of what Bark mishandled. It references the target
and cites evidence; no external record or asset is changed by this module.
A `Compensation` describes a separate payment with its own approval and
links an independently recorded payment instruction ID. Neither represents
a guarantee of profit. An intended notification records recipient and
template IDs only. There is no notification delivery.

Cases that need legal/compliance review can receive the
`compliance-review-required` flag only. No criteria, reviewer decision or
clearance are inferred (TODO(Q05)). No recovery identity vendor or recovery
workflow is chosen (TODO(Q02)); account recovery cannot delete earned
claims or receipts through the support journal. A case, conversation,
receipt link or correction grants no trading authority or consent.

## Payment data only

`PaymentInstruction` is a discriminated union of proposed, approved and
executed **record snapshots**. An instruction contains an opaque recipient
reference, an asset and supplied bigint base units, the proposer ID and
time. Approved records also have an approval actor/time/reference;
executed records additionally have execution actor/time/receipt ID. Each
record is appended to the timeline; it is never a request to pay or proof
that approval took place. Compensation cannot borrow approval from a
correction or case resolution.

`approvePayment` and `executePayment` both throw
`FrontierPendingError` (legacy export: `NotImplementedError`) with item F15 and message `TODO(frontier: F15)` unconditionally. The three role
separation rules (proposer cannot approve, approver cannot execute, and
all three actors must be distinct) are explicit TODO tests, not passing
enforcement. Future money-critical authorization requires independent
implementation/review. This package holds no keys, constructs no
transactions and signs or sends nothing.

## Credential intake and logs

Support never asks for private keys, seed phrases or passwords. Do not
submit them, including in identifier fields. `detectSecret(text)` is a
conservative lexical shape detector for multilingual word runs, base58
and hexadecimal key-length shapes, byte-array literals, PEM headers,
common credential prefixes and labelled credential assignments.
It does not decode, validate or derive a key. A positive
match causes rejection. The public case append and replay paths check
all nested strings and property names before validation or writing,
reject credential-labelled properties, suspicious byte-array shapes and
non-plain data, and surface
a fixed error with no matching text, original input or cause.

A match does not prove a credential exists: ordinary prose and public
reference-shaped strings or ordinary byte arrays may be rejected. Equally, no match means only
"not detected", never safe. Arbitrary passwords and other credential
forms cannot be comprehensively recognized from shape. Input collection
must still forbid secrets; do not lower the gate or route rejected text
to another store. `redactForLog(text)` returns a fixed redaction marker
for detected text and omits all other untrusted support text as well.
Do not log raw bodies, rejected input, or error causes. Opening a
malformed legacy file fails with a generic error, not the original
parser message. No existing legacy content is rewritten or retained
by support merely to redact it.

## Response targets (SLA)

`SupportPolicy` is configurable, published target data. The exported
`PREFERRED_SUPPORT_POLICY` gives each category a 24-hour elapsed-time
first-response target. All five values are **PREFERRED placeholders,
not guarantees**, and tooling, staffing and escalation remain unknown
(TODO(Q06)). A caller can supply a complete policy with different positive
integer millisecond values; missing or invalid values are not defaults.
Computed deadlines must remain in the supported four-digit-year UTC
timestamp domain.

`responseSla(history, policy, clock)` uses the injected UTC clock and
the first explicit `response-recorded` entry attributed to a support
agent. An automatic acknowledgment, a note, waiting status, resolution
or reopening does not count as a response or reset the clock. At the
deadline a pending target is not yet breached; after the deadline without
a response it is breached. A recorded response at or before the deadline
meets the target; a late response remains a breach. No business calendar,
pausing, staffing promises, notifications or automated escalations are
implemented. Evaluation is a pure snapshot against the supplied policy;
historical policy versioning and scheduling remain future work.

## Local repositories

`inMemoryCaseRepository(clock)` and `fileCaseRepository(path, clock)`
compose MIT `@bark/project` repositories. Call
`append(entry, expectedVersion)` with 0 for creation and the current
history length thereafter. Both implementations validate and replay
before appending; optimistic conflicts fail without a write. Returned
case and history snapshots cannot mutate stored entries. File storage
appends one immutable revision per entry, preserves bigint base units,
and validates the entire history on reopening. Prior bytes are never
rewritten. It is single-writer local storage, not a production database,
access-control layer, tamper-proof journal or retention solution.
Production persistence, reference binding and security review remain
TODO(Q08). A supplied actor role, reference, verdict, payment snapshot,
or SLA data is not independently verified.

Tests use synthetic records and times only. Passing tests demonstrate the
local contracts; independent review and production readiness are separate,
unreached stages.


## Synthetic routing, reports, metadata and case export (wave 3)

The opt-in `SupportWorkspace` is a local composition over a host-owned
`CaseRepository`. The new routing taxonomy is **wallet, fees, claims,
account, abuse**; it is explicitly selected by a trusted local admin,
not derived from the older case category or interpreted as a financial
assessment. The rules in [support.synthetic.json](../config/support.synthetic.json)
are illustrative config (TODO(Q06)), not staff assignments or service
guarantees. A normalized exact language tag wins over a category default;
no rule means assignment unavailable. Assignment and reassignment use an
independent compare-and-set version starting at zero, current queue
membership and immutable event history (including prior queue, actor and
UTC time). The admin queue read includes configured queues and unmatched
routed cases; cases never routed appear in the SLA unrouted cohort. No
timer, escalation, notification or external dispatch.

The SLA report is elapsed-time reporting only. A host-supplied config
sets an opening lookback window and positive category-specific response
and resolution targets (TODO(Q06)). Each report takes one UTC clock
snapshot, includes cases opened within the inclusive window, and groups
them by their explicitly recorded routing category. It uses the first
explicit support response and the most recent resolution **only if the
case is currently resolved**. Reopening, notes and waiting do not reset
the opening clock. Unresolved cases remain pending at the deadline and
breached after it; no completed duration is invented. Mean elapsed
milliseconds are rounded down over observed durations only; no observations
means null. Unrouted cases have unavailable targets. The report does
not establish service levels, staff availability or money settlement.

Attachment intake accepts a bounded UTF-8 plain text or JSON string
or a canonical base64 PNG, JPEG or PDF body (32 KiB decoded maximum).
Text is checked using the existing secret detector; JSON is additionally
checked as plain structured data. Binary signature checks are structural
only, not malware scanning, verified MIME or credential screening.
Only generated SHA-256, byte size, MIME type and the synthetic marker
are retained. No filenames, URLs, bytes or input excerpts are stored
or returned; an invalid or rejected item leaves metadata and revision
unchanged. No content can be retrieved. Duplicate hashes within a case
conflict, as do stale attachment versions. Each attachment collection is
bounded to 20 items. Metadata and assignment history are process-local;
the pre-existing case journal is still independently durable in its file
form. Sidecar writes bind the immutable opening identity; a later case-id
replacement is refused rather than reusing old metadata. Production attachment storage, deletion, persistence and replay
qualification remain open (Q05/Q08).

Case export returns JSON-serializable, explicit allowlisted data for
the opening requester or a separately granted host admin. Both audiences
receive the same redaction: case id, legacy category, status, impact,
timestamps, entry types/roles/times, attachment metadata and retention
report only. No raw text (even when the detector misses), actor or
subject ids, evidence references, receipts, instruction data, amounts
or notification targets. No filename or download URL is accepted or
returned. Money-history exports have the literal unresolved frontier
status; imported records cannot constitute an approval or closure.
The retention policy has a nullable elapsed millisecond review window
from the last case entry. Null means unavailable; a due review is not
permission to delete. Actual deletion always throws F14/Q05. No real
retention/disclosure, holds, erasure or legal conclusions are enabled.

The default-off synthetic HTTP routes use the existing read credential
plus a trusted host principal or admin binding; writes additionally
require the host write grant and explicit expected revision. See
[route inventory](routes.md) and [OpenAPI](openapi.json). Metadata and
route writes are local only. There is no raw case mutation, payment
approval or execution route. The admin/report routes expose no real
support data. Q02 identity, Q05 real-data handling and retention,
Q06 owners/staffing/reserves, Q08 durable storage, F10/F15 settlement and
payment approval remain unresolved. All existing payment stubs stay
unchanged and unconditional.
