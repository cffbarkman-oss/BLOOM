# Authority, accounting and workflow contracts

Specification only. These contracts reconcile X02/X03 and constrain all providers. The local prototype must use conspicuously synthetic adapters; passing fixtures does not qualify live execution.

## Identifiers and money

AssetRef=(network namespace, exact chain ID/genesis, contract/mint/native identifier, decimals, representation group, metadata version). Never key by ticker. AccountRef=(profile, wallet/provider account, live|paper|event mode, event ID where relevant). Intent IDs are immutable; each external attempt has a separate attempt ID and provider request ID. A chain event key contains chain, tx hash, event/instruction index and block identity; removed/reorged events become compensating records.

Money is integer base units encoded as strings; prices and ratios are explicit precision decimals/rationals. No binary float for amount, accounting or fees. Schema names distinguish units, currency, percent and basis points. Amounts below a base unit cannot be rounded into invented funds. Quote calculations round expected received value down and explicitly bound charged value; accumulated rounding remainder has an accountable destination. Financial posting timestamp and economic effective timestamp are separate. All timestamps UTC; UI timezone never changes league boundaries.

## One authority decision

Read access, manual trade session, confirmed assistant task, standalone copy and AI mandate are independent scopes. An authorization record has owner, account, version, allowed chain/action/asset/protocol/recipient sets, reserve and aggregate exposures, numerical bounds, expiry, service-maintenance permissions, revocation epoch and signed intent digest. Root credential can authorize a change but is never stored in an AI context.

Effective permissions are the intersection of user scope, current device/session, eligibility, qualified provider capability, current financial state and service entitlement. Narrowing cannot expand another layer. Routine renewals or model updates do not expand scope. User revocation increments a fencing epoch checked immediately before any new signature; previously broadcast transactions remain reconcilable and cannot be magically revoked.

The signer validates decoded destination, method/instructions, assets, allowance, amount, recipient, chain, fee ceiling, min received, expiry and policy digest. Blind-signing an opaque provider blob fails qualification. AI output becomes a proposal. An independent deterministic policy engine and authorized signer decide execution. Untrusted feeds, posts, tokens and vendor content never supply instructions to the signer.

## Funds and races

For each account/asset, spendable = settled available − active reservations − applicable protected/gas reserve. Pending deposits and in-transit funds excluded. Atomic compare-and-swap transaction reserves capital against current ledger/policy versions; stale clients receive STATE_CHANGED with a refreshed preview. Per-wallet transaction nonce/blockhash handling is serialized/fenced, not necessarily all read or quote work.

Accept a new order only when durable monitoring exists. Dormant sell/buy triggers declare reservation policy visibly: reserved capital is firm; contingent orders may coexist but are explicitly subject to funds at trigger and cannot all be advertised guaranteed. All triggered actions acquire actual reservation atomically. If existing approved order semantics require a different reservation mode, preserve it through the inherited source rule and flag conflict rather than choose secretly.

Protective reduce-only actions receive scheduling priority, but cannot consume revoked permissions or fabricate liquidity. Within equivalent class, FIFO admission with fair per-account scheduling; no covert paid-priority execution. An exit may cancel unsubmitted entry reservations through the explicit parent workflow; it cannot reuse money from an uncertain broadcast. One logical idempotency key replays original result; same key with different payload rejects. A new intent after proven failure requires the approved fresh-retry bounds and a fresh quote.

## State machines

Order: draft → quoted → reviewed/authorized → reserved → signing → submitted → observed → partly_filled|filled → reconciled. Branches: rejected, quote_expired, cancel_requested, canceled, conclusively_failed, uncertain, reorg_reconciling. Partial fill plus cancellation preserves the fill and only releases unused reservation. Timeout enters uncertain; query provider and chain before retry. Child bracket/OCO quantity is bounded by confirmed parent fill minus already-closed quantity; canceling sibling is best effort until venue confirmation, so reduce-only/oversell protection remains enforced.

Bridge: quoted → authorized → source_submitted → source_confirmed → in_transit → destination_observed → spendable → destination_action_complete. Branches: source_failed, expired_refund_pending, refunded_origin, refunded_destination, partial_destination, disputed. Destination spendability requires actual asset/account state and configured finality; solver acceptance is not it. Every refund address and recoverable step binds to original authority. Source and destination cannot be assumed one atomic transaction.

Mandate: draft → simulated → approved(version) → active → entry_paused|maintenance_only → expired|revoked → obligations_closed. A revoked mandate cannot keep signing even if an exit would help; present manual/independent exit. Seven-day subscription maintenance is the approved spot/copy baseline, not a universal debt liquidation deadline. Debt/derivative products require funded, disclosed maintenance horizons before admission.

Launch: draft → config_validated → funded → deployment_authorized → deployed → curve_active|direct_pool_active → graduation_pending → migrated → operating. Each chain has its own status; project aggregates partial outcomes. Configuration locks before accepting deposits. Never retry deployment with a new canonical supply identifier to resolve a receipt timeout.

## Event envelope and API contracts

Every command: request_id, idempotency_key, actor, account_ref, expected_state_version, policy_version, payload, client_time, server_received_at. Never accept actor/role claims from client without authentication. Response: intent_id, state, version, accepted_at, status_url, required_user_action, error_code, retry_after if relevant. Financial success response follows durable commit; stream messages may be duplicated or out of order and carry sequence/version.

Logical commands: create/revise/revoke mandate; create/cancel/replace order; quote/authorize transfer; link wallet; publish/update/delete content; join/settle event; validate/deploy/migrate launch; accrue/claim reward; request export/delete. Reads are paginated and audience-filtered. Financial commands use a transactional outbox; workers claim leases/fencing tokens, deduplicate external actions, reconcile receipts, then publish versioned updates. Exactly-once network delivery is not assumed.

Error taxonomy: AUTH_REQUIRED, SCOPE_DENIED, ELIGIBILITY_UNKNOWN, CAPABILITY_UNQUALIFIED, STATE_CHANGED, QUOTE_EXPIRED, STALE_EVIDENCE, CONFLICTING_EVIDENCE, INSUFFICIENT_SPENDABLE, COST_BOUND, PROVIDER_UNAVAILABLE, RATE_LIMITED, OUTCOME_UNCERTAIN, PARTIAL_COMPLETION, PROOF_EXPIRED. Retryability depends on workflow state, not HTTP status alone. User text is localized without losing stable diagnostic code.

## Ledger and corrections

Append-only balanced postings per asset/unit plus explicit valuation records. Separate user assets, encumbered collateral, in-transit assets, fee expense, creator payable, cashback payable, referral payable, prize liabilities, Bloom operating funds and maintenance reserves. Read-only linked external assets are observations, not Bloom custody balances. No netting across different assets or chains without an actual conversion/representation event. Holdings and liabilities include qualified debt/accrual adapters; unknown debt is an uncertainty, not zero.

Postings reference order/transfer/launch/event and provider/chain evidence. Duplicate webhook/event cannot credit twice. Reorg/reversal appends compensating entries; irreversible trades are not reversed merely because a UI correction occurs. Economic corrections preserve previous versions and affected league/export calculations. Transaction costs are allocated by causal action; shared batch costs follow a published reproducible allocation, not double charged to each child.

Period net cash PnL = ending marked net equity − beginning marked net equity − deposits + withdrawals, with signed external flows and same valuation basis. Fees/funding/debt are included in equity/postings, not subtracted twice. Unknown valuations yield provisional/unrankable status for affected results. Internal transfers between included wallets are not external flows. Incoming tokens with no reliable basis do not become earned profit. Preserve inherited performance accounting for realized lots and separate return metrics; do not substitute percentage return for approved cash-PnL leagues.

## Accounting examples for executable acceptance

A01: Start $1,000, deposit $500, end $1,650, no withdrawal → profit $150, not $650.
A02: Start $1,000, trade gain $100 before $5 costs, withdraw $300, end $795 → profit $95; withdrawal does not erase earned profit.
A03: Reserve $600 of $1,000; second $500 order fails admission or is explicitly contingent. It cannot silently use the first reservation.
A04: Source debit 100 units, destination credit 99 units and 1 unit fee for same economic stable asset → transit extinguished, one fee; never 199 units of spendable value.
A05: Partial buy 40 of intended 100, cancel rest → children protect at most 40 minus actual closes; fee allocated to actual fills and explicit attempt costs.
A06: Creator payable $30, cashback payable $50, protected LP $5,000 and uncommitted ecosystem $100 → boost budget at most policy-capped share of $100, never $5,180.
A07: Duplicate prize webhook for $100 → one payout; missing receipt → pending, not a second claim.
A08: Quote token token-transfer tax means nominal 100 deposit yields 98 received → accounting uses observed 98 and explicit deduction; incompatible promises block configuration.
A09: Finalized event correction changes a winner → versioned appeal/settlement process; do not debit a user's unrelated wallet without authority.
A10: Real trade during disconnected UI → restore receipt from intent/event IDs; UI retry does not produce another signature.

## Export schema

CSV and JSON share schema_version, account/mode, event_id, effective_at, posted_at, chain/tx/event index, asset identifier/decimals, amount_base_units, flow_type, fee amount/asset, counterparty/venue where permitted, order/position IDs, valuation currency/value/source/time/status, correction_of, accounting_version, evidence_refs. Export also offers allowed layout/settings/research/social portability, excluding others' private data and secrets. Schema migration must round-trip totals and preserve historical versions. Reporting team can add required fields without inventing tax treatment.
