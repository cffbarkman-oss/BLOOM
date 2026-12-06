# A34 · F8 migration into sealed F7 custody

Date: 2026-12-06

Disposition: pass-with-limitations — the single-intent synthetic localnet scenario exercises controller custody and coordinator recovery. Native venue evidence, durable relay recovery and independent review remain open.
Gate: G7 (localnet only, independent G7b re-review pending)
Assumptions-invoked: ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING

| Previous limitation | A34 handling |
| --- | --- |
| A12b exercised the controller on its own. | The A23c harness loads the repo-built ELF. F8 consumes verified SPL custody snapshots before and after the handoff. |
| A13b restarted workers on a shared in-memory journal. | Each interruption discards the worker isolate and journal. The relay pins a single envelope. A new worker receives a fresh finalized bank observation and the public intent. |
| S94 requested runtime and durable native evidence. | The retained localnet trace covers one protected artificial position. The native and multi-party obligations remain open. |

## Scenario and evidence

The local validator faucet funds rent and transaction fees. After the loader authority is removed, the scenario creates a synthetic SPL position mint, issues 100 units and revokes mint authority. Admission takes the full position into a newly created PDA-owned vault in one transaction. Two synthetic genesis mints fund the simulated sale and reserve transfer. Before settlement F8 returns `ineligible`. The A02c exact-rational fixture under zero fees produces the completing exact-output trade. A paired SPL transfer settles its amounts. F8 fences one handoff that moves the LP position and credits both synthetic deposit accounts atomically.

Fresh workers exit at prepare, reserve, sign, simulation, send, receipt, close, completion and graduate. The relay also drops the dispatch acknowledgement. Each restart reads local signature status and finalized accounts, verifies the exact ELF and custody, checks the former position is empty and reconciles the sale and both reserve balances. After dispatch, the finalized occurrence, slot and actual fee bind the rebuilt synthetic receipt. Completion uses a synthetic projection. The relay retains the original envelope in RAM through the worker restarts. No signed message or signing material enters the trace.

The four committed denial cases check the program error and compare the affected account bytes with the pre-attempt snapshot. The fixture self-funds the sale and issues its own LP units. It exercises mechanics only. The profile is test, cluster is localnet and synthetic is true. The bonding-curve stage is labelled simulated-curve. There are no property seeds for the new directed scenario. The existing F7 property harness retains its own seeds. All actor addresses and the local genesis are fresh per run.

blocked: In-tree full signatures require scoped per-line approval in `config/secret-scan-allowlist.json`, outside the A34 write scope. The secret scanner flagged the public base58 locators. The external localnet artifact retains each original signature, and the committed summary binds its decoded bytes by SHA-256. A Sol prompt can review and admit the complete capture.
blocked: Native F6/F7 evidence requires qualified venue deployments, attributable deposits, LP issuance, fee rights and native custody history. This scenario uses bundled SPL and the repo-built controller. Devnet transaction evidence requiring SOL is unavailable.
blocked: Durable relay and outbox recovery requires a reviewed persistent reservation, transaction-lifetime and delivery protocol plus process-loss and concurrency evidence. The single pinned intent covers worker loss within one live localnet relay.
blocked: G7b requires a different reviewer to replay the localnet trace. Funded use also requires external F7 review of the exact deployment and authority graph.
decision-needed: N4 Which controller authority and production principal restriction does the owner approve?

The signature-bearing capture for this run is `/tmp/bark-a34-evidence-D6qyhz/fixtures/localnet/f7-f8.localnet.json`. Its genesis is `8dt88JdbcLSuW1Lk785VTPqdfi7uJjnRw4Ah7CQEfBUf`. Intake committed at slot 4, settlement at 5, handoff at 40 and the four denials at 75–78. All ten signature digests matched their original 64-byte values. A fresh capture can be produced with `BARK_LOCALNET=1 node packages/frontier-migration/test/handoff.localnet.mjs --record` after building.

## Files and verification

The migration package holds the opt-in driver, isolated coordinator worker and retained evidence under `test/fixtures/localnet/`. The A23c harness permits a guarded transaction read for the finalized fee, occurrence and time. The root localnet command, workspace development dependencies and lockfile, F7 audit packet, protected-change rows, assumption generator and generated registers accompany the scenario.

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace | 3980 / 3846 / 134 / 0 | 3980 / 3846 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

The opt-in suite now runs three localnet drivers, up from two, alongside the existing host property harness. The new standalone localnet scenario runs through `BARK_LOCALNET=1 npm run test:localnet`. Existing test assertions are unchanged. The runner owns the commit and post-commit verification.

The full Node 22 pre-commit chain exited 0 with 19/19 end-to-end steps and all 65 aggregate gates passing. The cached Agave 2.3.13 opt-in suite also exited 0. The host harness checked 10,000 sequences and 240,000 prefixes. The new driver checked nine interruption points, one finalized handoff and four committed refusals.
