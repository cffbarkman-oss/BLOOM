# Compliance plumbing (Q05 unresolved)

`@bark/compliance` is an offline, domain-only policy interface and a
synthetic test evaluator. It is a deliberately narrow first step toward
[F14](frontier/compliance.md), especially §§4–5a, not the complete gate
described there. It implements policy input and fail-closed decision
shapes without choosing legal content, approving any service or enabling
public or financial activity. **No country list, age threshold,
identity-assurance standard, legal terms, promotion copy or retention
period is defined.**

The current disposition follows the frontier design's preferred option:
private synthetic work only until counsel and the owner approve the
actual scope. A fixture's apparent approval is fictional. Real
eligibility, publication and other effectful use remain disabled in this
package. This package does not retrofit enforcement into existing
market, social or launchpad endpoints.

## Eligibility matrix

The versioned matrix schema separates a policy revision and its approval
metadata from eligibility rows. The wire shape is JSON-compatible; the
loader consumes the parsed value, not a provider feed or raw JSON text.

| Field | Contract |
| --- | --- |
| Schema version, matrix ID | Identify the format and the immutable matrix. |
| `synthetic` | Explicit synthetic provenance; never a real approval indicator. |
| Generation | Canonical positive decimal string on the wire, exact bigint in the domain. |
| Effective and expiry times | Canonical decimal epoch-second strings on the wire, exact bigint UTC seconds in the domain, valid in the half-open interval from effective time to expiry. |
| Source document and approval | Document hash and matching counsel approval document hash; owner approval reference. These are structural metadata, not a cryptographically authenticated or legally sufficient approval. |
| Service, country, age tier, verification level | Exact opaque synthetic labels supplied by a row; no inferred categories or default legal values. |
| Row disposition | Explicit permit, deny or review-required, not a score or a fallback wildcard. |

The loader rejects absent/malformed approvals, unsupported formats,
malformed dates, unknown fields and ambiguous duplicate exact scopes.
It creates an immutable loaded domain value; changing a caller's raw
input must not alter that loaded policy. This is a parsed-object boundary,
not a JSON text parser: duplicate member detection in raw JSON and
authenticated canonical document loading belong to the future activation
path. Hash and role-label checks in this loader do not establish the
identity or authority of a real reviewer.

### Evaluation

Call `evaluate` with a loaded matrix, context and explicitly supplied time.
Missing or unapproved matrices yield `deny` / `matrix-unapproved`;
unchecked input cannot grant access. The context and policy must remain
synthetic. Unknown or invalid input, unavailable time, a not-yet-effective
or expired matrix, or a missing exact scope never permits. Country, age
tier, service and verification level are independently matched; even
four individually observed labels do not establish permission for their
unlisted combination. An explicit deny or an unresolved review row
also denies. An explicit exact synthetic permit can return a synthetic
allow decision only during the matrix validity interval. There is no
implicit "allow unless denied" path.

An allow here means only that a synthetic test context matched a
synthetic predicate, not that a person, promotion, transaction, token
or jurisdiction is eligible under law. No API/UI/effect path should
consume a synthetic result as authorization. The current four axes do
not capture the full set of selectors, parties, proof dependencies,
release, channel, environment and action bindings proposed in F14 §4.
The evaluator does not activate a policy, consult a revocation service,
attest identity, assert screening coverage, retain a durable generation
fence or certify the supplied clock.

The fixture under `packages/compliance/test/` with a
`.synthetic.json` filename is intentionally fictitious and is not legal
advice. Compiled `node:test` checks exercise denial by default, approval
shape and provenance, explicit matching and nonmatching scopes,
disposition and the interval boundaries. A positive synthetic control
keeps an implementation that always denies from passing as a working
synthetic evaluator. The full F14 case matrix, independent differential
oracle, model, route, publication and provider qualification suites in
§5a remain unimplemented.

## Terms, promotions, retention and ports

`TermsVersion`, `PromotionRule` and `RetentionRule` are domain contracts
for future approved data, not generated terms, approved promotion
templates or operational deletion schedules. Ports are seams for future
qualified adapters, not connected services. No identity provider,
screening client, vault, database, network call, real personal data,
legal copy, or transaction machinery is introduced.

An unresolved retention duration or missing approved basis cannot be
treated as a zero period, unlimited retention, consent to collect or a
deletion instruction. Retention review remains review-required until the
approved schedule, purpose, basis, trigger and hold/deletion policy can
be qualified. No deletion job or collection permission is supplied.
Eligibility expiration and record disposal are distinct; existing
obligations, historical receipts and independent reconciliation must
survive eligibility denial. A retention decision cannot change a
financial entitlement.

## Existing read-only flags and related boundaries

The existing support case entry and projected flag
`compliance-review-required` use the compliance package's shared
type. The import is type-only: serialized flag spelling, replay,
case status/resolution rules, links and financial behavior are
unchanged. As before, the flag is a request for review and not legal
clearance, a screen finding, a funds hold, settlement authority or a
case resolution. No other wave-1 package defines this exact flag;
similar operational states were not converted into legal decisions.

See [support trail](handoff/09-support-trail.md) and
[marketplace](handoff/11-token-marketplace.md) for the existing
contracts. A listing decision is discovery, not public legal
permission; a holder/tier predicate, evidence observation, moderation
decision, account or credential is not a legal verification level.
See [social privacy](handoff/wave3-54-verify-social-privacy.md) for
the existing unresolved discovery, retention, deletion and promotional
publication boundaries. These and the protected financial paths retain
their prior behavior; no synthetic predicate weakens them.

## Open decisions and deferred work

- TODO(Q05): Counsel and the owner must supply the actual service
  perimeter, jurisdictions, age/category and verification requirements,
  applicability definitions, immutable approvals and current policy
  activation/revocation process. No value is inferred from a wallet,
  API key, location signal, cluster or subscription.
- TODO(Q05): Approve actual terms, notices, required warnings/copy,
  version bindings, promotion channels, audience/locale requirements
  and disclosure/acknowledgement process.
- TODO(Q05): Approve collection purposes and lawful bases, data-class
  retention triggers and durations, access/appeals/correction,
  legal holds and disposal, including caches/backups/restore. Do not
  substitute append-only storage or an arbitrary default lifetime for
  a decision.
- TODO(Q05): Resolve handling of refused, unavailable, restricted and
  disputed scopes, with independently approved history, reconciliation,
  privacy and recovery workflows. Never allow a review flag or an
  acknowledgement to serve as separate money-path authority.
- The F14 implementation boundary remains fail-closed with
  `TODO(frontier: F14)` markers and TODO tests, registered in
  [frontier-todos.md](frontier-todos.md). Trusted approval activation,
  real context/evidence binding, revocation and clock/generation
  fencing, public publication enforcement and integration with the
  independently qualified effect gates are intentionally deferred.
  Q02 identity, Q06 review responsibility, Q08 durable storage,
  Q09 evidence provenance and F13 independent review also remain open.

No legal content is decided in this prompt. Successful synthetic tests
are a software check only, not independent security review, production
readiness, provider qualification or release approval.

## S102 direct recon composition

The [generated hook inventory](compliance-hook-sites.md) lists the direct
domain calls and OpenAPI effect/publication routes with a mapped guard.
The shared `reconCompliance` predicate and throwing `requireReconCompliance`
adapter evaluate absent policy authority via the Sol 60 evaluator. A
non-test restricted call returns a typed `compliance-pending` denial or
throws the shared frontier-pending error subtype. HTTP refusal is a 501
with that exact error code, not proof of ineligibility under law.

An explicit `BARK_FRONTIER_PROFILE=test` or an unprofiled Node test worker
allows the existing offline synthetic mechanics only. Every explicit
other profile, including unknown values, and an unprofiled ordinary
process deny restricted operations. These are trusted process settings,
not request fields. The test verdict is labelled synthetic and confers
no release, provider qualification or actual policy permission.

Listing transitions, public notices, catalogue discovery, community/social
publication and audience views, scheduled publication, gated-room
content, launch/social notices and conditional embed previews, and privacy
request execution and disclosure are restricted.
With no approved classification for audience-facing copy, withholding it
is safer than inferring that it is nonpromotional. Mixed cross-entity
search filters restricted documents before ranks and counts; only
explicit external public research rows with current source visibility
continue. Owner-only history and status, withdrawal and private control
metadata, and ordinary factual research retain existing grants. The
privacy worker checks prior to jobs/replay, adapter calls and export
bundle publication. This does not implement legal retention policy.

Q05 and independent G10 review remain open. The static gate checks
the route-to-hook mapping and inventory, not all runtime control-flow
possibilities, real identity, legal approval, or production readiness.
