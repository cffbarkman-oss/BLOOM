# Private wallet activity (synthetic read model)

Q14 is unanswered. This is a local data scaffold, not a launch or marketplace
feature release. `BARK_WALLET_TRACKING=0` (also the unset default) disables it.
Only exact `1` opts the synthetic host into the prototype. The flag is not
approval to process real-purpose data, perform live monitoring or publish
tracking associations.

## Records and source scope

The host binds an authenticated user to a private collection. An address is
a canonical base58 encoding of 32 bytes; accepting it asserts neither wallet
control nor a personal identity. Labels are local metadata. The only supported
visibility is `private`; sharing and public follower lists are unavailable.
There is no reverse lookup of trackers, global wallet search, or tracking
count. The same address can be independently tracked by multiple users.

Activity is from explicit, finalized synthetic projection observations, scoped
to a configured localnet or devnet chain. A launch creator, trade participant,
or migration actor must be recorded by the source. An absent attribution is
unknown; a project creator, account owner, fee recipient, pool and signer
are not interchangeable. The read model never interprets amounts or computes
gain, performance, a trust score, migration results, or executable signals.

Each item carries the source event identifier, source/program, commitment,
slot, source observation time and block time. The item is an observation,
not a completeness or ownership claim. Feed-level coverage is partial when
an observed slot window exists, otherwise unknown. Slot gaps are explicitly
unknown, even in an empty feed; attribution coverage is unknown because a
source may omit actors. Gap metadata is bounded and explicitly truncated
when necessary. Unknown activity is not proof of inactivity.

## HTTP contracts

The host must inject a synthetic tracking store and current credential-to-user
binding. Exact `read` scope is required. Track and delete additionally require
the host social-write grant. Neither trade nor admin scope supplies that
grant. Requests never select a user. All dispatched responses use no-store
and no-referrer policies, with bounded route budgets. The standalone read/draft
client only includes the read operations.

| Method/path | Scope and inputs | Result |
| --- | --- | --- |
| `GET /v1/wallet-tracking` | Read; bounded limit and opaque cursor | Own private records |
| `POST /v1/wallet-tracking/track` | Write grant; retry key, address, label and optional private visibility | Current record |
| `GET /v1/wallet-tracking/:trackingId/activity` | Read; owned tracking ID, bounded limit and opaque cursor | Observed activity and coverage |
| `POST /v1/wallet-tracking/:trackingId/delete` | Write grant; owned tracking ID; bodyless | Recorded deletion |

The flag and host binding are separate requirements. Missing configuration
returns 501; missing credential or grant returns 401 or 403. Missing, deleted
and foreign records have the same unavailable response. A deletion retires
its record generation: retries of old adds cannot recreate it. Explicitly
adding again creates a new generation. Private cursors do not grant access or
revive deleted metadata.

## Alerts and boundaries

Only the existing local `@bark/notify` engine is reused. Its new category
`wallet-activity` has no default preference, produces fixed neutral in-app
messages only, and requires both explicit host opt-in and current owned
tracking membership. There is no email, push or webhook intent for this
category, no polling or external dispatch. The notification link leads to
the private list without any embedded wallet address or tracker identity.
Deleted record notices are unavailable even when replayed.

No copy trading, automatic actions, trader sniper features, wallet scoring or
reputation ranking. Q09 intelligence remains a separate AstraSol question.
F14/Q05 policy and Q08 durable replay remain open; the bounded synthetic
store does not claim multi-process or restart guarantees. See
[frontier registry](frontier-todos.md) and [notification backend](notifications.md).
Code written and tests passing are not independent review or release approval.

## Indicative portfolio (S119)

A separate, bounded **reporting-only** model can be injected for synthetic
tests alongside the tracking store. Both current views and candle-close
snapshots say `synthetic: true` and `indicative: true`. Neither a tracked
address nor an observed quantity establishes wallet control, transferable
funds, an accounting balance or a reconciliation result. No quote execution,
cost basis, P&L, transaction creation or authority is supplied.

The host supplies accepted synthetic balance and transfer observations with
explicit address/mint, time, amount and provenance. A transfer reveals a
mint even when its opening amount or coverage is unknown. Missing mint
precision, opening amount or price evidence is never a fabricated zero.
Observed holdings are partial, not a complete inventory; zero is meaningful
only for an explicitly supported observed quantity. No balances are obtained
from wallet activity actor names. The backend does not fetch chain data.

Prices use one explicitly configured quote mint and precision. A price is an
exact rational of quote base units per whole token, with source, observation
time and staleness. Values are non-authoritative display estimates in raw
quote units, truncated down per holding before summing; no conversion between denominations or inference about fiat
value is made. Stale observations retain their provenance but are excluded
from the value subtotal. Missing prices are `"unknown"`. The subtotal
covers priced holdings only, and `excludedCount` reports the number left out;
where none can be valued, the subtotal is unknown. Decimal quantities and
ratios are serialized as strings, not floating-point numbers.

For S70 market candles the host may call `readPortfolioCandleClose` against
the existing read service with an explicit accepted close watermark,
mint/quote precision and interval. Only finalized, unambiguous, exact
observed close ratios for that mint and quote denomination are usable;
an explicit gap, unsupported denomination or unknown precision supplies
an unknown price. A missing source is unavailable rather than a fabricated
close. The candle observation timestamp is the bucket close, not the
individual trade time. Stage all relevant observed prices for a close before
recording its snapshot. History stores immutable snapshots by own tracking
generation on accepted candle closes, not by extrapolation or request time.
Late or absent observations are not silently backfilled.

| Method/path | Scope and inputs | Result |
| --- | --- | --- |
| `GET /v1/wallet-tracking/:trackingId/portfolio` | Exact read scope, host binding, owned tracking generation; no query/body | Current indicative snapshot |
| `GET /v1/wallet-tracking/:trackingId/portfolio/history` | Same private grant; no query/body | Bounded indicative snapshot list |

Responses are private, no-store and no-referrer, and do not accept another
subject or raw wallet address as a selector. An unconfigured reporting
backend is unavailable. An owned tracked address may have no observed
holdings or no snapshots; this does not mean a complete empty wallet.
Deleting a tracking generation revokes its portfolio reads. Privacy export
uses the S74 subject-scoped adapter for actual portfolio history, retaining
the synthetic and indicative labels on each row. Tombstone precedes purge
and fences replay; private associations are not inferred from public wallet
addresses. This process-local adapter does not claim access to other
wallet-tracking records or downstream export copies.

Q05/Q14 real-purpose privacy and processing are not approved; non-test
profiles remain fail-closed. Q09 source, precision, coverage, watermark and
freshness qualification and Q08 durable/restart behavior remain outstanding.
No production or independent review qualification is implied.
