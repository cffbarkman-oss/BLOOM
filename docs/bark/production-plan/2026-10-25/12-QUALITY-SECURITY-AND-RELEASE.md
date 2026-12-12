# Production quality, security and release evidence

Quality is enforced by reproducible evidence, not confidence in generated code. Preserve all [domain contracts](baseline/DOMAIN-CONTRACTS.md), [cross-product edge cases](baseline/CROSS-PRODUCT-EDGE-CASES.md), [qualification suites](baseline/QUALIFICATION-REGISTER.json) and exact inherited policy inputs. All existing 100 acceptance rows and 16 suites remain NOT RUN until the corresponding evidence exists. Static planning validation below cannot pass them.

## Required test layers

- Domain/property tests: integer money conservation, deposits/withdrawals excluded from investment returns, transfers versus profit, fees/accruals/cashback, competition capital and standings, immutable correction lineage, idempotency and permission intersection. No user can create wealth through retries, top-ups, resets, chain aliases or partial fills.
- Contract tests: shared intelligence/provider schemas; unknown/stale/conflicting data; source family independence; bridge refunds/partial delivery; wallet root/recovery/revoke; plan changes and permissions; chain-specific program/ABI versions. Mock passes cannot establish a provider's actual behavior.
- Browser and native end-to-end: all approved journeys, authentication/recovery, source inspection, trading preview/outcome, publication/audiences, moderation/appeal, payment/entitlement changes, export/delete; desktop keyboard and mobile native interactions.
- Visual/accessibility/performance: original visual system and all states, reduced motion, screen readers, high contrast, zoom, long translated text, realistic device/GPU/network, chart streaming and input latency under load. Snapshots and screen recordings are evidence, not aesthetic approval by themselves.
- Security/adversarial: tenant isolation, account linking/session theft, signing-policy bypass, prompt injection from tweets/token metadata/tools, malicious SDK outputs, transaction tampering, replay, nonce/blockhash races, approval phishing, supply-chain compromise and admin privilege escalation.
- Reliability: worker crash before/after submission, duplicate callbacks, provider failover, RPC split-brain, reorg, retry storms, websocket loss, saturated database, out-of-order events, restore and secret rotation. Uncertain transactions remain reconciled before replacement orders.
- Finance/market: causal paper replay and out-of-sample intelligence calibration, price impact, manipulated low-liquidity assets, stale oracle, margin/funding/liquidation, collateral depeg, venue insolvency/withdrawal suspension. No “safe collateral” guarantee.

## Review independence and change control

Every task pins requirements and code SHA. The implementer supplies tests/output; independent reviewer checks assumptions and the actual diff; CI checks the same candidate revision. Critical money/custody/auth permissions require a distinct security review and realistic integration evidence. Resolve review findings, then rerun affected checks; no endless broad reruns without new reasons. External security reviewers are assurance specialists, not an unplanned substitute engineering team. Budget/engage them before release deadlines.

Generate a dependency SBOM, lockfile, license/attribution inventory, secrets scan, dependency vulnerability scan and build provenance. Inspect install scripts and scope credentials to environments. Never expose signing keys or production secrets to model prompts, logs, analytics or general engineering tools. Signing broker accepts decoded deterministic intent under approved user authority; a conversational “yes” does not bypass a standing permission policy.

## Production admission record

For each chain/action/asset/market/provider: exact identities and version; approved scope and geography; test scenario counts and severity; latency distributions; failure denominator and confidence; source freshness/coverage; economic and recovery outcomes; independent reviewer; known residual limitations; operating owner; expiry/requalification triggers; rollback/exit path. Report settlement separately from acknowledgement. Error budget and oncall thresholds are approved per service after realistic qualification; targets are never retroactively changed to make a failing test pass.

Never auto-promote a new network because it is EVM-compatible. Robinhood's official docs now list mainnet 4663 and archive/WebSocket provider endpoints; Arc lists mainnet 5042 with USDC gas at 18 decimals; Ink lists 57073; HyperEVM 999 uses HYPE and has distinct HyperCore interactions. These facts establish available public network documentation, not Bark's exchange depth, history, collateral, delegated signing or bridge qualification. Sources: [Robinhood](https://docs.robinhood.com/chain/connecting/), [Arc](https://docs.arc.io/arc/references/connect-to-arc), [Ink](https://docs.inkonchain.com/general/network-information), [HyperEVM](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm). Existing historical uncertainty is superseded only for those documented network facts.

## Release and incident gates

Separate private synthetic/demo release, invited read/paper tester release, controlled financial qualification and public production release. Public launch needs accepted scope, no unresolved critical security/accounting defects, actual provider rights/eligibility and money permissions, tested restore/reconciliation, funded obligations, named responsible incident coverage and owner release approval. This is compatible with simultaneous intended worldwide launch with regional service variation; it is not permission to bypass regional restrictions.

Deploy reproducible artifacts with provenance, environment-separated credentials and migrations. Prefer canary/private validation and backward-compatible changes; monitor financial error states continuously. Pausing new orders must not strand existing positions or disable user-controlled exit. Emergency response can restrict new exposure while preserving reconciliation, withdrawals and protective actions where feasible. Record incident timeline, user impact, corrective entries, communications and restoration evidence. Automated systems detect/contain; a named responsible person remains necessary for escalations and external obligations.

## Qualification now versus later

Now: specifications, public-source/code study, schema/rights questions, benchmark design, cost models, dependency planning and synthetic fixture design. After implementation authorization: isolated local tests and deterministic builds within the approved budget. After paid/provider authorization: sandbox/load/history acquisition. Before money: independent security and limited funded tests with explicit loss limits. Before public release: final customer/region eligibility, signed provider terms, price obligations and operational rehearsals. No step is treated as completed by agreeing to the overall plan.
