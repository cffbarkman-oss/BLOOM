# A03/A05 bounded evidence and testing evaluation

25 October 2026. Read-only baseline: `01bb17c35157db3ecf5f5447fc977f98572bd710`. This evaluation adds tests and local evidence; the coordinator owns changes to the synthetic kernel. It does not broaden product policy, select artwork or qualify production acceptance.

## Findings and results

| Probe | Observed result | Boundary |
|---|---|---|
| Seeded reservation histories | 300 traces across three synthetic modes, 12 unique reservations each; exact conservation, JSON restoration, immutable inputs and replay identity hold | One in-memory journal, not a production ledger or concurrent backend |
| Adversarial authority and values | Changed same-ID payloads, foreign-mode journals, oversized costs, noncanonical amount strings and corrupted records reject | Local trust contract, not authenticated account isolation |
| Calendar validity | Baseline accepted `2027-02-30T12:01:00.000Z`, normalized by JavaScript to March 2 | Reported to coordinator; fixed in `2a3d2971c72cf22922ef842b16213330fae2df49`; regression now rejects nonexistent dates, 24:00 and non-UTC fresh-action time; accepts valid leap day. Existing after-expiry replay remains intentional |
| Provenance negative controls | The actual verifier rejects six isolated mutations: fixture value, approval ID, supersession context, current contract, falsely passed acceptance and archive bytes | Byte/value regression, not automatic interpretation of approval semantics |
| Browser security controls | Page CSP blocks injected inline script and fetch before server dispatch; unknown saved layout markup is ignored; observed app requests stay on loopback | No backend, wallet, credentials, dependency vulnerability scan or production penetration test |
| Visual regression feasibility | Six desktop/mobile direction combinations repeat exact screenshot bytes after priming; all six detect a deliberate opacity change and restore original pixels | Same Chromium build/session. Full-page capture itself changes desktop content height from 2687 to 2695px; priming and stable heights are explicit. No cross-browser, historical-pixel or first-paint parity claim |
| Existing art preservation | All six owner-review previews are byte-identical to reviewed `01bb17c` | No artwork redone or selected |
| Synthetic performance | 30 measured batches after five warmups; each batch performs 100 reserve/receipt operations plus JSON resume | Descriptive milliseconds in `KERNEL-EVIDENCE.json`; shared cloud host, no accepted production budget, device claim, framework ranking or scalability conclusion |

Machine-readable evidence and exact commands are in [the evaluation directory](../../../../phase-a/evaluation/a03-a05/). `LOCAL-CI-EVIDENCE.json` records command working directories, exits, elapsed milliseconds, stdout and hashes. `KERNEL-EVIDENCE.json`, `PROVENANCE-EVIDENCE.json` and `BROWSER-EVIDENCE.json` retain the corresponding bounded measurements. Node 24.19.0 and Chromium 154.0.8037.57 are observed; effective model/effort/Fast, token use and provider cost are not observable here. No new spending, model change or provider installation occurred.

## Reproduction and local CI

From the repository root, after the existing reviewed TypeScript dependency is available:

```sh
node phase-a/evaluation/a03-a05/run-local.mjs
```

The runner performs a strict build, full handoff verification, source verification, all existing 11 tests (including the separate-process interruption/resume exercise), seeded/adversarial probes, provenance negative controls and bounded browser checks. It starts only a temporary loopback server/browser/profile and removes them. It does not run archived research samples or enable hosted CI. `BARK_TYPESCRIPT_COMPILER` may name an existing pinned compiler; `BARK_SOURCE_ROOT` supports read-only candidate evaluation from an isolated worktree. Reports are written in the evaluation directory, not to the owner-review previews.

The recorded run evaluates the coordinator's fixed kernel, identified by source SHA and commit in its evidence. Running these new regression tests against the original `01bb17c` kernel intentionally exposes the invalid-calendar defect. The coordinator's integration and independent review establish the final accepted candidate, not this implementer's report alone.

## Rework, remaining gates and next ready tasks

One baseline correctness gap was found and sent to the coordinator. Two harness issues were corrected during evaluation: the inherited resume test requires `phase-a/` as working directory; and first full-page capture has an 8px desktop layout side effect, so the regression explicitly primes captures and records the limitation. No conflicting file ownership or changes to the reviewed art occurred.

The local checks are sufficient for this synthetic testing slice. Production security, concurrency, accessibility, native devices, realistic load and cross-browser baselines remain separate unrun qualification work. All 100 production acceptance rows and 16 qualification suites remain unrun; no local success changes those statuses. Further design-dependent implementation waits for owner visual selection. No Phase B–F, recurring automation, deployment or release is activated.
