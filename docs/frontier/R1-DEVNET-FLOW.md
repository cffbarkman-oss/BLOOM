# Release-one devnet buy evidence

The fixture run covers R1-01 through R1-10 in a disconnected simulation. A03b supports one synthetic transfer schedule. A curve buy requires its own bound quote, wallet admission, provider binding and receipt reconciliation. As of A19b the runner reports zero faucet SOL. No buy was attempted.

| Before a later run | Evidence the reviewer needs |
| --- | --- |
| A03b / F3 | A reviewed buy-specific fee sheet and immutable quote. Bind project, buyer, route revision, recipient, assets, per-source maximums, per-leg minimums, all charges, retry budget and expiry to the same operation. Qualify atomic single-use consumption and recovery across restart. |
| A08b / F6 | An admitted devnet program and deployed version, licensed IDL and account-layout comparison, plus independently verified signed plan-to-instruction parity. The devnet IDL diff alone leaves G7 open. |
| A11 / F9 | Qualified devnet wallet binding for the same payer, full reviewed terms, cluster, expiry and dispatch plan. Independently review handoff, rejection before exposure and ambiguous exposure. |
| F4 and F14 | Approved scope, wording and eligibility for the intended run, durable operation identity, exposure fence, actual debit, per-leg delivery, finality and reconciliation. Record unknown status on ambiguity and inspect the same operation without resubmission. |
| Funding and environment | Runner confirmation of faucet-only SOL covering the bounded debit, gas and reserve. Validate the devnet genesis on the configured devnet RPC. Pass the out-of-repo devnet keypair by path only to the reviewed host. |
| Reviews | G9 disclosure and accessibility review by a different reviewer. G10 precedes public use. Qualification and public authorization remain separate decisions. |

Later evidence should trace discovery and project identity through corrected review, explicit one-use consent, signer handoff, receipt and any open obligation. Record the observed cluster, source, times, commitment, permitted references and reconciliation disposition. Keep any secret or signed material outside logs and artifacts. A missing result stays unknown. The existing read-only devnet smoke verifies genesis and the client refusal only.

For fixture reproduction, build the workspace and run `npm run test:browser -w @bark/web`. Only the isolated test host injects F3 consumption. The ordinary loopback preview supports inspection of the same terms with GET-only transport. The two example amounts share one simulated operation and budget. The store supplies its own backing and demonstrates reservation mechanics only. All reviewed example records carry synthetic and test-profile labels. They supply no G7 or G8 evidence.

The capped-wallet devnet end-to-end rehearsal script is [`scripts/frontier/devnet-e2e-rehearsal.mjs`](../../scripts/frontier/devnet-e2e-rehearsal.mjs). It is a dry run by default and sends nothing.

**The script is a fail-closed scaffold. It is not a runnable rehearsal** (T3 record t258-5, 12 Dec 2026, OD-3). What it holds today is the read-only preflight (D0 to D4), the guards a send must pass, and the evidence records. It has no signing code and no send call, and it refuses `--send` every time. Steps L3 and D5 to D11 are described only: each ends as blocked, except that D8 is recorded `unsupported` when the plan has no devnet-scaled target. The runnable rehearsal waits for two reviewed items that do not exist yet: a devnet transaction signer ([spec](../bark/backend/DEVNET-E2E-REHEARSAL.md) section 6, B1) and a message builder for the launch venue (B5). Until both have merged, do not record the devnet rehearsal as implemented.

**The test item `devnet-02b-tests` must merge before any pull request sets `APPROVED_PLAN_SHA256` in the script** (t258-5, OD-2). Those tests are written in a session separate from the implementer, as 8 Dec R6 to R11 require for money checks. Setting that constant is the recorded go-ahead for a devnet send. It needs its own reviewed pull request and Charlie's sign-off before the first `--send`.
