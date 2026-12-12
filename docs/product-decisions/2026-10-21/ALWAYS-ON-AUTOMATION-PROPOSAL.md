# Always-on automation — operating model and reliability proposal

23 October 2026. Owner approved Option 2: resilient shared cloud execution. No provisioning, implementation, paid tests or spending.

## Confirmed direction

[Copy allocation](COPY-ALLOCATION-AND-EXECUTION-PROPOSAL.md) Option 2 is approved, with Option 3 dynamic management available to paid clients under explicit mandates. [Free and paid agents](FREE-PAID-AGENT-CAPABILITIES-PROPOSAL.md) distinguish authorized fixed actions from discretionary management. User-controlled wallets and enforceable permissions remain requirements. Shared cloud execution was recommended in [prior research](AUTOMATION-NETWORKS-SOCIAL-RESEARCH-2026-10-23.md); no vendor has been selected or provisioned. All eight network targets remain, with explicit unresolved capability gaps rather than unsupported guarantees.

## Options

1. Device-dependent automation. The user's desktop/mobile device monitors and initiates most automation while online. Greater dependence on device connectivity, power and background execution; inconsistent with the desired unattended experience. It would narrow the always-on ambition.
2. Shared, resilient cloud automation. Cloud services monitor fixed orders, copy signals and scheduled/event-driven AI work independently of device uptime. Each user's balances, instructions, permissions and records remain separately enforced. Recommended default for free and paid users within approved entitlements.
3. Dedicated execution environments. Separate private execution deployments for individual users, potentially with specialist infrastructure configurations. More isolation/configuration opportunities, but more provisioning, patching, recovery and support work. No assumed latency or return advantage. Potential later offering; not necessary as the default launch model.

## Approved Option 2 direction

### Offline devices and plan boundaries

Once the service acknowledges an instruction as active and its funding/permissions are valid, closing the application, logging out of the UI or changing devices does not by itself stop it. Display that behavior explicitly and distinguish UI logout from explicit automation revocation. An unsent instruction on an offline device is not active.

Free users' approved fixed orders and core copy instructions use the same essential execution and reliability protections as paid users. Exhausting chatbot inference allowance does not stop deterministic authorized monitoring. Paid AI management performs ongoing discretionary research, selection and reallocation only within the approved mandate. Exact operating quotas, subscriptions and expiry/downgrade behavior remain separate; paid expiry cannot silently liquidate holdings or remove independent authorized protections.

### Separate orders from AI reasoning

Numeric triggers, order ladders and already-configured copy rules run through conventional event-driven execution without an LLM on every tick. AI interprets requests, researches and proposes decisions where discretion is needed. A separate permission layer validates actions before signing. Model failure does not automatically stop otherwise healthy fixed-order execution; a missing necessary model or evidence blocks the dependent discretionary action. Any fallback must meet the task's validation and plan eligibility without silently changing a mandate.

### User control and wallet permissions

Require explicit, bounded permission for unattended signing, including the relevant actions, capital, assets/networks, duration and withdrawal/transfer restrictions. Never infer this authority from wallet connection, payment or research requests. Chain/wallet capability must be validated separately. Unsupported background signing is shown as unavailable/approval-required, not presented as operating unattended. Preserve the user-control recovery direction and do not silently adopt service custody.

Normal UI includes new-entry pause, clear full-stop/revocation controls, order status and alerts. Plan a separately accessible recovery/revocation route for supported wallets that does not rely solely on the primary Bloom interface; prove it in failure testing. Do not claim this is already implemented across networks. Revocation can affect future authority but cannot undo a completed trade or guarantee cancellation of an already-submitted transaction.

### Interruption behavior

| Event | Proposed response |
| --- | --- |
| User device offline | Acknowledged funded/authorized cloud tasks continue; status and records synchronize when the user reconnects. |
| AI provider unavailable | Healthy fixed orders/copy rules continue; discretionary AI actions wait or use an already-qualified permitted fallback. |
| Required price/source data stale or inconsistent | Block dependent new entries. Execute existing authorized protections only when their own required data, permissions and routes are valid; otherwise report impaired protection. |
| Worker/service failure | A validated standby takes over after checking durable state and excluding competing execution. Reconcile submitted transactions and fund reservations before retrying. |
| Blockchain/venue unavailable | Mark affected automation degraded and report that fills/protective exits may be unavailable. Do not promise server redundancy fixes a chain halt. |
| Funds/gas insufficient or permission expired/revoked | Stop affected submissions, explain what is missing, and request action. Do not draw from other allocations or expand permissions automatically. |
| User requests cancellation while disconnected | Show request pending until acknowledged/verified; never display cancelled just because the local button was pressed. |

Restarts must reconcile real balances, pending transactions, partial fills, permissions and cancellations before resuming. Do not replay a backlog of stale copy trades or execute an expired signal to catch up. A standing limit order can resume only if still active and within its approved terms, current checks and expiry. Repeated submission must not cause a duplicate economic action; identical-looking separately authorized orders still need distinct identities. Cross-chain workflows preserve their intermediate state and in-flight funds rather than blindly restarting.

### Speed, observability and service operation

Use shared market/source observation where possible, user-isolated state and permissions, durable execution records, controlled failover and independently enforced signing. Select placement and qualified provider redundancy by measured network needs; do not promise that a private server or a particular region is faster. No one-server-per-user or always-running model-per-user assumption.

Show active, paused, degraded, awaiting authorization, submitted, confirmed, failed and unknown/pending-verification states in plain language. Include last successful monitoring update and per-network/service health; a green web page alone does not prove an order is monitored. Alert on material interruption, restored service, failed/partial executions, expiring permissions and funding needs with configurable notification detail. Avoid leaking private orders through public social alerts.

Bloom owns monitoring, incident response, recovery and communication for its service. Operational staffing/on-call coverage and cost must be planned before public release; human 24-hour incident response is not claimed merely because software runs continuously.

## Required acceptance evidence and open decisions

Before release, validate phone/browser closure, worker failure, loss of storage/provider access, contradictory/stale data, model outage, delayed transaction receipts, duplicate events, partial fills, chain interruption, revocation races, expired permissions, funds contention and cross-chain recovery. Measure trigger-to-submission latency separately from confirmation, data freshness, missed/duplicate execution, recovery time, fill quality and cost under realistic load. Define numerical targets and monitoring before acceptance; no uptime or latency SLA is invented here.

Vendor, regions, redundancy topology, capacity, source/order limits, paid-plan lifecycle, staffed incident coverage and budget remain open. Preserve the ambition for useful unrestricted order creation; load/cost evidence must inform any proposed practical constraints for owner decision. No AstraSol infrastructure, credentials, funds or capacity are allocated. Broad model research remains deferred to its approved sequence; these execution tests are a separate requirement, not evidence that the broad model experiment has run.

## Evidence checked 23 October 2026

- [Amazon Builders' Library: safe retries](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) explains how request identifiers and reconciliation address duplicate side effects after ambiguous responses. This supports the recovery design principle, not a claim that Bloom execution is validated.
- [Privy wallet policies and controls](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls) documents configurable authorization and policy enforcement. Its available custody configurations vary; provider capability is not proof of a selected user-controlled Bloom setup or universal chain support.

## Recommended next major decision

Define the unified automation control center across desktop and mobile: visibility into all instructions, permissions and budgets; intervention/alerts; and how the interface remains fast and understandable. Choose the product experience together, leaving vendor procurement and spending for a concrete costed proposal.


## Approval and next decision

The owner says “Choose Option 2 and discuss automation controls”. Approve shared resilient cloud operation with the proposed permission, interruption and recovery behavior. Vendor selection, numerical targets, costs and implementation remain open. [Automation control center](AUTOMATION-CONTROL-CENTER-PROPOSAL.md) is the next pending decision.


## Control center approved with customization; execution quality pending — 23 October 2026

The owner approved [control-center Option 2 plus configurable panels, saved layouts and custom control groups](AUTOMATION-CONTROL-CENTER-PROPOSAL.md), superseding pending control-center wording. Preserve advanced device parity and clear intervention semantics. [Execution quality priorities](EXECUTION-QUALITY-PRIORITIES-PROPOSAL.md) are pending, with adaptive execution inside explicit limits recommended. No implementation or spending.


## Mandate limits approved; subscription transition pending — 23 October 2026

The owner approved [mandate limits Option 2 with one/several/all eligible strategy selection](AI-MANDATE-LIMITS-AND-OVERRIDES-PROPOSAL.md). [Subscription-change options](SUBSCRIPTION-CHANGES-AND-RUNNING-AUTOMATION-PROPOSAL.md) are pending, with a planned transition to limited maintenance recommended. This is not an approval of indefinite free AI management, a grace period, billing changes or implementation. Numerical commercial settings remain open.
