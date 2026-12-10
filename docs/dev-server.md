# Local read-model contract server

The contract development server is a **synthetic, local-only** UI and
integration-test host for the ten Release 1 and eleven Release 2 GET
views (see [OpenAPI](openapi.json) and [typed client](../packages/api-client/README.md)).
It is not the deployable server, a wallet host, a market data provider, or a
source of qualification evidence. Responses are serialized by the real
`@bark/server` handlers over scoped synthetic ports and local repositories;
the host does not construct wire DTOs or replace them with scenario prose.

## Run

After installing and building the workspace, explicitly choose the **test**
profile for the full synthetic UI sandbox:

```sh
npm ci
npm run build
BARK_FRONTIER_PROFILE=test node scripts/dev-server.mjs --port 4174 --scenario fresh
```

The default bind is `127.0.0.1:4174`. The only permitted host literals
are `127.0.0.1` and `::1` (`--host ::1` for IPv6). Hostnames, wildcard
addresses, external addresses, socket paths and inherited handles are
refused, not resolved or silently rewritten. Port zero selects a local
ephemeral port. Stop with Ctrl+C.

The server selects a fictional principal and in-process ephemeral read/admin
authentication; there is no user credential to copy, configure or log. Incoming
authorization is replaced only for the declared view GETs. No trade scope,
write route, real-wallet binding, signer, provider, external fetcher, API-key
configuration file, outbound connection, user journal or production store
is supplied. Logs do not use the default environment-configured wallet salt.
The actual server/compliance package still reads its non-secret feature/profile
flags; the host never reads environment secrets or sets the deployment profile
in response to a request. In any explicit non-test profile (or standalone
without an explicit test profile), the real restricted read gates still refuse.
All effect capabilities remain blocked even in test.

Use a same-origin local development proxy if requesting from a browser hosted
on another origin; this server does not enable cross-origin credentialed access
or serve the UI itself. The embed contract's test grant requires the exact
synthetic origin `"https://synthetic-partner.invalid"`; exercise it using the
integration transport or local command shown below, not by contacting that host.

## Routes and scenarios

All routes are relative to `http://127.0.0.1:4174/`. The input project is
`synthetic-project`, token identifier `synthetic-mint`, and other-profile
identifier `synthetic-other`. Default mode for R1 is `paper`; R2 is
`demo` except its paper views. No live mode is supplied. The server
validates real route parameters, query scopes, bodies, mode, page limits and
cursors rather than relaxing the public contract.

| Prefix | Route suffixes | Query / header |
| --- | --- | --- |
| `/v1/views/r1/` | `discovery` | `?mode=paper&commitment=finalized` |
| same | `studio/synthetic-project`, `project/synthetic-project`, `quote-review/synthetic-project`, `activity/synthetic-project`, `lifecycle/synthetic-project`, `claims/synthetic-project`, `community/synthetic-project` | `?mode=paper` |
| same | `account`, `support` | `?mode=paper` |
| `/v1/views/r2/` | `marketplace`, `watchlist` | `?mode=demo` |
| same | `terminal/synthetic-project`, `intelligence/synthetic-project`, `community/synthetic-project`, `listing-ops/synthetic-project` | `?mode=demo` |
| same | `profile/synthetic-other` | `?mode=demo` |
| same | `moderation` | `?mode=demo&projectId=synthetic-project` |
| same | `paper/account`, `paper/trade` | `?mode=paper` |
| same | `embed/synthetic-project` | `?mode=demo`, `Origin` = "https://synthetic-partner.invalid" |

Use `--scenario` for the startup default, or send the request header
`X-Bark-Scenario` with exactly one of the six names below. This overrides
only the current request; separate scenario compositions do not mutate each
other. Unknown, empty, combined or repeated values are typed 400s. A changed
header does not bypass route checks. All other method/path combinations are
refused, including every write route.

Every HTTP response includes the provenance envelope as transport metadata:

- `X-Bark-Synthetic: true`
- `X-Bark-Scenario: <selected scenario id>`
- `Cache-Control: no-store`

On rejected scenario selectors the header reports the configured default
for the refusal, not an unvalidated client string. The success JSON retains
its real literal `synthetic: true` and blocked action. For errors the
same metadata is in the headers: the closed OpenAPI error objects
do not permit extra fields. There is no change to the real OpenAPI JSON body
contract. The header envelope is specific to this local host; clients
must not treat it as production or as evidence of authority.

```sh
curl -i -H 'X-Bark-Scenario: stale' \
  'http://127.0.0.1:4174/v1/views/r2/marketplace?mode=demo'
curl -i -H 'X-Bark-Scenario: partial' \
  -H 'Origin: https://synthetic-partner.invalid' \
  'http://127.0.0.1:4174/v1/views/r2/embed/synthetic-project?mode=demo'
```

| Scenario | Source transform / expected behavior |
| --- | --- |
| fresh | One current synthetic observation set at a fixed fixture clock. Unknown and frontier-pending evidence remains unknown/pending; no blanket all-clear. |
| stale | Observation timestamps and candle times move back 86,400 seconds, with the fixture request clock unchanged. R2 applies its existing age policy; R1 intentionally retains `freshness: not-established` while returning the older source time. |
| partial | Remove the declared paths in `PARTIAL_FIELDS` (R1 confirmation, discovery token and community snapshot; R2 identity, holder rank, chart, profile and announcement). These are actual missing fields, not changed response badges, zero counts, or fabricated empty/safe values. |
| empty | Empty collection fixtures, remove the R1 draft/lifecycle and withhold the market listing; a paper account not yet created, no observed community/profile/case/watchlist records. Missing project-specific R1 draft and unlisted embed correctly return 404. Not all missing views are empty. |
| error | Local read ports throw; the actual handlers return sanitized typed errors or unavailable optional panels. Quote/account and other invariant shells remain blocked. |
| compliance-pending | Restricted synthetic publication/promotion ports refuse using the existing typed compliance error. Own moderation retains its separate private read binding; factual and other independent reads are not made unavailable by unrelated policy. Actual ambient non-test gates remain active. |

Conditional watchlist and embed views are explicitly configured on this
**synthetic-only** host to exercise their read contracts. The fixed grant
is not permission for external framing, alerts, promotion, or production
features. Money-related data are stored fictional observations with exact
base-unit strings where applicable; no new quotes, fills, fee
calculations, entitlement or settlement operations are performed.

## Verify

The current host uses a single in-memory synthetic source in
`scripts/dev-server-scenarios.mjs`; the other five scenarios are
deterministic pure transforms of the fresh seed. Scenario construction
checks the seed's literal synthetic flags and fixed observation clock.
It does not require, read or write JSON scenario files. Publishing those
six standalone scenario fixtures and checking their generated file
bytes are deferred to a future prompt with permission to change
`fixtures/scenarios/`.

To verify the host and scenario transformations, run:

```sh
node --test scripts/dev-server.synthetic.test.mjs
```

The tests are run by `npm test` and therefore by `npm run check`.
They dispatch the real request listeners in process without sockets,
assert every scenario against every R1/R2 OpenAPI response schema,
test scenario transformations and isolation, verify the blocked effect
boundary and explicit non-test denial, and guard against outbound IO and
secret-environment reads. The interactive TCP listener above is a
manual local-only development command, not a default test or a
network qualification lane.
