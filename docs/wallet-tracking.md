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
