# Synthetic ranking read API (S120)

Both surfaces are default-off test-only previews. They are read-only, with
no financial execution, ranking rewards, paid placement, live trading or
production publication. A configured local synthetic host supplies the
sources and binds the authenticated credential to a current principal.
Neither API accepts account, project, score, identity or evidence selectors.
The deployment must be the test profile (an explicit non-test profile
wins, even under node:test). Q05 real publication remains denied.

| Method and route | Input | Successful response |
| --- | --- | --- |
| `GET /v1/paper/leaderboard` | Required period=day, week, or all-time | PaperLeaderboardDto: synthetic: true, simulated: true, paper mode and reference-naive model, explicit window and minimum activity, pseudonym/rank/count rows. |
| `GET /v1/creators/rankings` | No query | CreatorRankingsDto: synthetic: true, observed: true, cohort observation window, rank/project-count/holder-growth/public moderation-status rows, or explicit unavailable. |

Each row repeats its lane labels. Observed: true with synthetic: true
means an observation in the fixture model, **not actual public-chain
verification**. Paper results are simulated only, not live or verified
performance. All responses with ranking data carry the respective lane
labels; ordinary typed HTTP errors carry no ranking data. Standard error
status and redaction apply. Both reads require the exact read key scope
and a current host-bound ranking:principal, with private no-store and
no-referrer headers and 60 requests per 60 seconds. Missing configuration
returns 501 not_implemented, not an observed empty cohort. A non-test
profile denies configured publication (501 compliance-pending). No
request body, retry key, extra query or mutation route is permitted.
See [OpenAPI](openapi.json) and [route inventory](routes.md).

## Paper activity, privacy and anti-gaming

See [paper domain contract](paper.md#synthetic-activity-leaderboard-wave-4--120).
The standings count distinct recorded completed simulation requests, only
from eligible opted-in local accounts. They cannot establish trading skill,
profitability, calibration, verified identity, or reward eligibility. An
empty row list contains no eligible visible rows in the synthetic inventory;
it is not a participant census. The original unassigned public competition
rules endpoint remains unchanged. Visibility is a trusted host-only control
and there are no private moderation identifiers in the wire DTO.

## Creator public observation ranking

The host supplies a complete snapshot of its explicitly public launched
project cohort through endsAtMs, including restricted public projects;
not the private draft store, a selection of favorable projects, account
metadata, or a claim to complete coverage of a chain. Each project must
have a canonical chain/token identity, a separate host-issued public
creator identity, launch evidence, two complete holder-owner counts from
the same source and method, and observed public moderation status at the
end boundary. Unknown, truncated, private, duplicate, contradictory or
malformed observations make the whole cohort unavailable (status:
"unavailable", null window, no rows). No missing value is read as zero.

The primary metric is observed public launched projects in the declared
cohort as of the end; the secondary metric is the sum of each project's
change in distinct nonzero token-owner count between its supplied baseline
(the later of cohort start and launch) and the end. This is *not* the
number of distinct humans or unique owners across projects, and negative
changes are retained. Equal metric pairs share rank, with public identity
as deterministic display order. A creator with any observed active public
restriction is excluded, rather than counting only favorable projects.
Absence of an active restriction is not an endorsement or safety verdict.
Rows include no fee, revenue, wallet/account ID, valuation, private review
facts or raw evidence reference. The window is a snapshot, not a claim of
status after that time; a new source read is required for subsequent data.

Current holder projections with only the largest token accounts cannot
prove complete holder-owner counts. Real creator visibility, attribution,
launch and holder provenance, approved moderation publication and ranking
policy remain unavailable. No provider acquisition is added. Q05, Q09,
Q08, and independent review remain prerequisites to any real read model.
