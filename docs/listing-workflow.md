# Listing operations (R2-10, synthetic)

The listing workflow is an optional local operations backend, not a different
admission policy or a trading permission. It records requests for an exact
project and canonical asset (chain and case-sensitive address), stable requester,
and opaque evidence references. The host binds asset identity and origin to the
project; submitted evidence IDs are not launch-origin attestations.

## Policy and lifecycle

The existing `AdmissionPolicy` / `barkOnlyAdmission` default remains unchanged.
Only explicitly observed Bark launch origin is admitted. An observed external
asset receives `rejected: policy-pending (Q07)`. Unknown or unavailable origin
never admits; the underlying policy's pending observation remains distinct from
a refusal of established external origin. Review cannot set the decision,
substitute origin, or override policy. A listing state says nothing about asset
quality, endorsement, eligibility or ability to trade.

| Current request | Operation | Next state |
| --- | --- | --- |
| Absent | Submit unique request | `submitted` |
| `submitted` | Start review | `in-review` |
| `in-review` | Record configured admission decision | `admitted` or `rejected` |
| `admitted` | Remove with closed reason | `removed` |
| `rejected`, `removed` | Requester appeals | `appealed` |
| `appealed` | Assigned independent review | Previous `rejected` or `removed` state |

No implicit relisting: an appeal reviewer may uphold or request reconsideration,
but cannot alter admission, removal or publish an asset by doing so. Broader
admission, reopening, repeated appeal, grounds and final disposition policy
remain Q07 decisions. The reviewer must be assigned by the host and be a
separate stable principal from requester, original decision/review actor and
remover; the host must also exclude any separate affected owner and conflicting
roles. New credentials for one principal do not establish independence. The
host's actual role staffing, escalation and identity proof remain unresolved.

Removal records one of `owner-request`, `listing-policy`, `source-unavailable`,
`administrative`, a time and the private actor. The public notice is a narrow
projection of project/asset, reason and time, with an explicit synthetic marker;
it does not contain request IDs, requester or reviewer identity, raw evidence
references, appeal rationale or other private history. An explicit current host
publication grant is required for the notice route. History remains retained in
local storage; actual publication and retention remain subject to Q05/Q07.

## Host composition

Use a dedicated `@bark/project.Repository<ListingRequest>` for the new workflow
with the injected synthetic asset lookup, existing listing lookup and independent
review assignment. Retain the same repository across local reopens. The legacy
listing service and its existing records stay unchanged; a legacy listed or
delisted asset is not silently migrated into this workflow. Bind the **same**
workflow instance to the listing HTTP adapter, market read model and cross-entity
search ports. Combined server configuration rejects a mismatched workflow. In each composition the host supplies current canonical identity,
not an HTTP-selected project/asset authority. For managed assets, the workflow
is the listing authority: legacy admin review/delist must not bypass it, including
through another project identity for the same asset. Existing unmanaged legacy
catalog behavior is preserved. No change to trade, quote preview, private
watchlist or project-history authority is implied.

On each discovery/search read, eligibility is intersected with current listing
state. Cached market indexes and missed cross-entity refresh events cannot keep
removed assets visible or alter rank, counts or suggestions. Project/token rows
for a removed asset are excluded before ranking; direct retained project detail
remains distinct from public listing. Host visibility/eligibility checks continue
to apply independently. No public rollout or cross-store transactionality claim.

## HTTP

The optional listing adapter has no default host binding. Existing read/trade
key scopes do not imply the exact required `admin` scope. A current trusted
host binding selects the stable principal and a single role (requester, listing
reviewer or independent reviewer); host write permission is a separate grant.
A requester can submit/appeal and view their own request; reviewer operations
are restricted to the listing-reviewer role; appeal decisions require independently
assigned review. No actor, role, policy or origin is accepted from request JSON.
POSTs require a single `Idempotency-Key`, strict request fields, and return a
narrow mutation receipt. Pending/uncertain outcomes fail closed rather than
repeating the mutation. Revalidate current binding independently of retry keys.

| Method | Path | Inputs / purpose |
| --- | --- | --- |
| GET | `/v1/listing/queue` | Restricted reviewer queue |
| GET | `/v1/listing/requests/:requestId` | Authorized request detail |
| POST | `/v1/listing/requests` | Project, asset and evidence references |
| POST | `/v1/listing/requests/:requestId/review` | Start review |
| POST | `/v1/listing/requests/:requestId/decide` | Evaluate existing policy |
| POST | `/v1/listing/requests/:requestId/remove` | Closed removal reason |
| POST | `/v1/listing/requests/:requestId/appeal` | Requester evidence references |
| POST | `/v1/listing/requests/:requestId/appeal-decision` | Independent outcome |
| GET | `/v1/listing/projects/:projectId/removal-notice` | Narrow public notice; explicit publication grant |

See [OpenAPI](openapi.json) and [routes](routes.md) for closed schemas and rate
limits. Dispatched responses are no-store and no-referrer. No public request queue or raw
journal export is provided. A scope or mutation acknowledgement is not approval
for real-data processing.

## Unresolved boundaries

TODO(Q07): listing fees are an unimplemented interface only; no listing charge,
escrow, payment, priced placement or money effect. No rule beyond the default
admission policy is selected. F14/Q05 actual identity, moderation and appeal
policy, audience, wording and retention; Q08 durable production stores, atomic
retry records, process coordination and authorized composition; Q09 qualified
project/asset and origin sources; F13 independent review remain open. See the
[frontier TODO registry](frontier-todos.md) for fail-closed synthetic boundaries.
Tests passing establish local behavior only, not independent review or readiness.
