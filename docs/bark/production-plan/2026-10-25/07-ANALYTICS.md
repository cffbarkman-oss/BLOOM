# Product analytics and privacy architecture

Recommendation: qualify PostHog Cloud for product events, cohorts, funnels and controlled experiments; retain a minimal first-party event contract and export path. Use PostgreSQL for transactional truth, not as a homemade substitute for a mature analytics product. Start with explicit events; no blanket session replay or autocapture of financial screens. This is a planning selection, not a vendor contract or data transfer.

## Options

| Option | Benefits | Costs and weaknesses | Recommendation |
|---|---|---|---|
| PostHog Cloud | Integrated analytics, flags, experiments and optional replay; web/mobile SDKs; usage limits | Event/profile/replay costs and export/deletion responsibilities; hosted processing agreement needed | Preferred qualification candidate; isolate from security-critical configuration |
| First-party events in PostgreSQL + SQL dashboards | Direct control, inexpensive at small bounded scale, owned schema | Funnels/identity/session/versioning/deletion/experiments become Bark engineering work; analytics load can harm app | Minimal authoritative ingestion/export ledger, not complete analytics replacement |
| Self-hosted analytics/warehouse | Maximum deployment control and custom aggregation | Operations, upgrades, scaling, backups and incident burden on AI-only team | Defer until data/control economics justify it |
| Basic privacy-focused site analytics | Small footprint for acquisition and page metrics | Does not cover all requested feature/AI/business funnels | Optional marketing-only alternative, not duplicate app analytics |

[PostHog pricing](https://posthog.com/pricing) lists 1M monthly analytics events and 5K replay recordings free, with paid per-product usage. The current first paid analytics rate shown on its [official site](https://posthog.com/) is $0.00005/event; identified-person/profile charges and other products must be included in an actual quote. Free or capped collection can drop excess events, so quota exhaustion must be visible in reporting. Do not use analytics feature flags as the source of wallet permission or financial kill-switch truth.

## Event contract and data minimization

Event v1 fields: event_id, schema_version, occurred_at, received_at, pseudonymous actor/session, environment, demo|practice|event_paper|live mode, device class, app/build version, consent state/version, coarse approved region, feature, action, result, duration bucket, error category, experiment assignment and policy version where relevant. Server validates allowlisted properties and deduplicates event_id. Never accept user authority from analytics identity.

Disallowed default payloads: wallet address, trade size, balance, PnL, token contract, raw search query, post/DM content, voice/video, prompt/response body, transaction payload, secrets, full IP and exact location. If a later analysis genuinely needs sensitive financial detail, use a purpose-specific controlled aggregate dataset with separate approval and access controls. Pseudonymous IDs can remain personal data; do not call them anonymous.

Allowed starter events: onboarding_started/completed; recovery_rehearsal_result; search_used (result count bucket, not query); evidence_opened (area/status); filter_applied (preset category); chart_tool_used; workspace_saved; order_previewed/authorized/outcome (coarse result only); paper_session_completed; assistant_task_result (category, latency, usefulness, no content); ruff_published (format only); group_joined; call_quality_summary; tournament_joined/settled (mode/status only); subscription_state_changed; export_or_deletion_result; support_resolution. Financial billing/reconciliation separately uses exact controlled ledger data, not analytics events.

Client acknowledgement is not economic trade success. Ingest authoritative outcome events from the reconciler. Never count a double-click/retry as two filled trades. Cohorts explicitly distinguish live and paper, new and established users, novice/advanced self-selected experience, device and permitted service eligibility.

## Dashboards and analysis

Acquisition: campaign → registration → useful first investigation, excluding bots and consent-missing records rather than filling them with invented precision. Engagement: DAU/WAU/MAU, feature reuse, 7/30-day retained useful activity and cohorts. Research: evidence inspection, saved research, filter/chart use, abandonment and missing data. AI: task acceptance, unsupported claim/error rates, latency/cost and follow-up usefulness. Financial operations: qualified route failures, uncertain backlog, reconciliation lag and provider cost, in a restricted operations dashboard. Business: realized net revenue, cashback/referral liabilities, media/data/AI cost by plan and cohort, refunds and subscription retention.

Measure whether research leads to better-informed actions and fewer mistakes, not only more trades or longer sessions. Correlation does not establish causation. Pre-register experiments, protect user money/permissions, randomize stable account assignments, check sample-ratio mismatch, choose primary/guardrail metrics and stop on harm. Do not experiment with undisclosed fees, weakening warnings or manipulating compulsive behavior. AI-discovered patterns require analyst/owner interpretation before product claims.

## Retention and controls

Apply inherited approved privacy/retention policy first. Proposed analytics-specific defaults, where not already specified: identifiable raw product events 90 days, minimized aggregates 13 months, opted-in redacted replay 7 days. Final retention must match approved privacy inputs and supplier capabilities. These defaults do not reduce required financial/security audit retention. Disable replay on recovery, secrets, trading tickets, private messages, portfolio figures and assistant conversations; default network body capture off. [PostHog documents client-side masking and separate network scrubbing controls](https://posthog.com/docs/session-replay/privacy); test them on actual SDK/platform versions.

Consent withdrawal stops applicable collection and creates deletion/export work across ingestion, vendor, derived stores and backups under approved policy. Reports disclose deletion effects and sampling. Separate access for product analysts, financial operators and support; no universal user-history dashboard. Independently test property allowlists, impersonation resistance, deletion propagation, low-volume cohort suppression and demo exclusion before live analytics.
