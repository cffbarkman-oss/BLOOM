# Cross-entity search

`@bark/search` provides a local in-memory search backend for synthetic
token, project, profile, post and room read models. It is separate from
legacy token lookup and marketplace search. It does not modify listing
admission, moderation, membership, evidence or execution state.

## Data and visibility

The host must compose the index with trusted current source views and an
explicit discovery grant. Presence in a projection, ownership, a matching
address, membership or a credential alone is not a discovery grant. Only
the admitted synthetic read model becomes a search document. Document
identity includes the entity kind; address lookup is case-sensitive.

Hidden, removed, private and unknown-visibility documents are excluded,
including for their owners. Current viewer permission is evaluated before
any result scoring, identity collision detection, totals or suggestions.
This also suppresses bilateral blocks and revoked access. No permission
is embedded in a cursor. Search does not expand the visibility of an
existing direct read. A stale index may omit a newly visible observation,
but must not return text from a no-longer-visible one.

There is no rank signal for activity volume, follower count, score,
paid placement, safety, holder count or perceived endorsement. Unknown
source time, origin and identity evidence stay unknown. The ranking is a
local deterministic reference configuration, not approved Q09 policy.

## Matching and ranking

Unicode text is NFKC-normalized and folded without a locale, then split
into Unicode letter/number words (retaining combining marks). Body text
that folding makes longer is indexed up to the last whole word that fits
in 4,096 folded units. Every query word must match a term or its prefix.
Names and tickers additionally use
a conservative confusable skeleton: common Greek/Cyrillic look-alikes,
compatibility forms and default-ignorable characters. The full-fold
exceptions come from the local Unicode 15.1 database; base Unicode
normalization and character properties come from the Node runtime.
This is a reference subset, not complete UTS #39 coverage, verification,
or an impersonation verdict. Post text is not a name. Address lookup uses
the original exact, case-sensitive address string, outside the normalized
word/skeleton postings.

### Profile handles

A profile result has a `handle`. No other kind of result has one. The
community service gives each handle to one profile only. Anybody can copy it
into a display name or a bio. So the handle is the only exact name of a profile:

- `alice`, `@alice` and `@Alice` all ask for the handle `alice`. The whole
  handle must match. Its words, a part of it or a look-alike never do.
- Text match is 3 only for the owner. Copies in display names, bios and posts
  get 2 at most. The owner therefore comes before every profile that copies it.
- When two visible profiles claim one handle, a row is out of date. Then
  neither is an exact match until the next refresh.
- Tokens, projects and rooms keep their own exact names. Among exact names the
  later components decide. A profile has no source time, so a token with one
  stays ahead.
- A handle that equals the name of a visible verified project gets the
  `similar name` label, like a display name.

Visibility is checked first, as for every result. A viewer who may not see
the profile gets the same answer as if the handle had no owner. A profile row
from another host may lack a handle. It claims none, and its display name
stays its exact name. A handle made only of underscores has no word, so a
query for it is refused as empty.

### Rank order

`search-rank-v1` sorts lexicographically, without learned weights:

| Component | Precedence |
| --- | --- |
| Verified identity match | A currently visible verified project matching the complete name/ticker or skeleton first |
| Exact address | Exact original address first |
| Text match | 3 = exact name/ticker, or the exact handle of a profile; 2 = all words exact; 1 = prefix or skeleton match; 0 = address only |
| Recency | Observed whole Unix seconds, newest first; unknown last |
| Bark launched | Observed true, then observed false, then unknown |
| ID | Stable kind-qualified ID ascending |

The verified identity override is the stated prompt guard. Other visible
names/tickers/handles matching that verified name or ticker get only the label
`similar name`; the token explicitly associated with the same verified
project and same address is not a competing name. An absent or hidden
verified project cannot change another result's label. The label is not
an accusation and does not grant permission or affect admission. A
negative `verifiedMatch` means no such match in this query, not evidence
that the identity is unverified. Suggestions are deduplicated visible
titles/tickers from the ranked results, at most ten.

## API

The dedicated `GET /v1/search` route requires a verified read credential,
a bound principal and explicit synthetic service configuration. Supply
`q` and optionally `limit` (1–200, default 50) and `cursor`.
There is no request body. The response contains a synthetic marker,
ranking version, visible matches with explainable rank components, the
total visible match count and visible-only suggestions. Only profiles have
the optional `handle`. The optional
next-page cursor is scoped to the query and viewer. It is a position, not a
snapshot or grant; the same visibility and ranking rules apply at each read.

A missing configuration yields a 501 denial. Invalid authentication and
insufficient grants are denied. Shared route budgets and no-store
responses apply; no query text is included in operational route labels.
Use only the supplied synthetic fixtures. Real-purpose search query
processing, logs, private discovery, retention and identity policy remain
open under Q04/Q05; Q08 storage and Q09 ranking/evidence are not qualified.
See the [frontier registry](frontier-todos.md).

## Host composition and refresh

Construct a `SearchIndex` and a `SearchSources(index, ports)` over the same
current synthetic projection and social services. The source adapter needs:

- A detached finalized projection and project metadata bound to the exact
  project, chain and token. Origin evidence binds the project; verification
  evidence binds the project and its exact current name and ticker. Neither
  ticker equality nor a launch record establishes verified identity.
- The normal community profile/post reads and messaging room, membership
  and eligibility reads with trusted identities. Search does not index
  wallet associations, evidence pointers, raw journals, DMs or messages.
- Both a current search-specific discovery permission and a per-viewer
  publication/visibility decision. A missing or nonaffirmative permission,
  unavailable source, or failed current read denies the result.

After accepting an event, call the corresponding `projectionEvent`,
`socialEvent`, `moderationEvent` or `messagingEvent` adapter. These refresh
the affected subjects from the current read model, rather than indexing
untrusted or superseded event text. A new snapshot or policy may also be
refreshed by subject via the explicit refresh methods. Current read checks
compare the indexed document to the current narrowed view, so a missed
invalidation can suppress a stale result until the host refreshes it.
Relation and room eligibility changes are checked on each read. Room
titles require an explicit synthetic discovery grant plus active
membership and current eligibility; invites do not suffice. A held project
cannot be disclosed by its token row. A held/private profile does not
become discoverable through its posts or rooms.

Bind the route using `ServerOptions.search = { synthetic: true, backend:
index, bind }`, where the trusted `bind` resolves a credential to its
current principal and returns `sources.audience(identity)` or null.
The handler rebinds after request ingestion. No host ports are supplied
by HTTP callers. Direct use of the core index likewise requires a trusted
current audience predicate; it must enforce all viewer-specific rules.

This is a single-process derived index, not a durable checkpoint or a
cross-service transaction. No automatic journal subscription, historical
erasure, external corpus admission, qualification of source identity, or
production latency guarantee is implied. The historical journal-backed
social read implementation may be more expensive than the index itself.

## Help-centre search (S122)

The separately configured synthetic help service shares this index's tokenizer,
postings and deterministic rank order through its dedicated search composition.
Before indexing, select the current published revision in the requested locale.
Editing or withdrawal cannot leave searchable prior copy.
Neither editorial history nor draft seed files contribute terms, totals or
suggestions. This is not a new project or community post source in `/v1/search`.
The content endpoint, role boundary and independent review are described in
[help content](help-content.md); non-test publication remains refused.
