# Environment and credentials

`.env.example` lists the application environment variables currently read by the checkout. It
contains only empty placeholders. `.env` and other `.env.*` files are ignored (except the example).
The scripts do not implicitly load a dotenv file; supply environment values explicitly at runtime.
Use localnet/devnet for development and leave values unset for offline verification. An RPC URL
may itself contain a credential; never track actual values or put them in logs or examples.

## Application environment

| Variable | Reader | Unset behaviour |
| --- | --- | --- |
| `SOLANA_RPC_URL` | `packages/cli/src/legacy-args.ts` (`parseArgs`), `packages/cli/src/main.ts` (RPC client construction) | `--rpc` overrides it. With neither, commands that need RPC read the public devnet root (owner Q8, 7 Dec 2026), and `watch` subscribes on the websocket of the same endpoint. Without `BARK_MAINNET_READ=1` any other endpoint is refused (exit 2, before any request) unless it is a loopback (localnet) host or a reserved `.invalid` name. |
| `BARK_RPC_URL` | `scripts/fetcher-rpc.mjs`, `RpcEventSource` in `@bark/projection`, `scripts/record-rpc.mjs`, `scripts/capture-tx.mjs`, `scripts/discover-tx.mjs`, `scripts/program-drift.mjs` | The legacy fetcher import throws if it or `BARK_ADDRESS` is missing or empty. The projection adapter refuses a missing/blank/invalid URL at construction; there is no fallback. Constructing or reading its snapshot does not start I/O. Both capture tools require an explicit official public HTTPS cluster root; custom hosts and paths are refused. The drift monitor accepts this explicit devnet URL only when its own devnet URL is unset. |
| `BARK_CAPTURE_ENABLED` | `scripts/capture-tx.mjs`, `scripts/discover-tx.mjs` | Unset/empty/anything other than exact `1`: no capture RPC requests. Even when enabled, a cluster, pinned public HTTPS root and either a public signature (capture) or pinned devnet candidate program and limit (discovery) are required. |
| `BARK_CAPTURE_PROGRAM` | `scripts/ci-optional.mjs` | Dispatch-only public devnet program address for capture. Missing or invalid input refuses before capture. |
| `BARK_CAPTURE_SIGNATURE` | `scripts/ci-optional.mjs` | Dispatch-only public devnet transaction signature. Missing or invalid input refuses before capture. Never supply signing material. |
| `BARK_DRIFT_ENABLED` | `scripts/program-drift.mjs` | Unset or anything other than exact `1`: no drift RPC requests. Even when enabled, an explicit permitted cluster URL is required. |
| `BARK_DRIFT_DEVNET_RPC_URL` | `scripts/program-drift.mjs` | Falls back only to explicit BARK_RPC_URL when unset; only the official public HTTPS devnet root is accepted. |
| `BARK_MAINNET_READ` | `scripts/capture-tx.mjs`, `scripts/program-drift.mjs`, `packages/cli/src/main.ts` (`readableEndpoint`), and the mainnet research scripts `scripts/sample-pump-launches.mjs`, `scripts/sample-launchlab.mjs`, `scripts/sample-launchpads.mjs`, `scripts/score-signals.mjs`, `scripts/score-holders.mjs`, `scripts/score-combined.mjs`, `scripts/score-authorities.mjs`, `scripts/score-owner-count.mjs` | The explicit mainnet-read opt-in (owner Q8, 7 Dec 2026): unset or anything other than exact `1` denies mainnet reads, so the tools stay on devnet. Exact `1` permits public read-only data only (owner 6 Dec #4); it never permits signing, sending or real funds. Capture and drift still require their separate tool opt-ins and pinned endpoints. Without it the CLI uses only the public devnet root (its default), a loopback host or a reserved `.invalid` name; a URL does not prove any other provider's cluster, so every other endpoint is refused (exit 2) before any request. The research scripts read only mainnet-beta: without it they exit 2 before any file or network read (owner Q21, 10 Dec 2026). |
| `BARK_DRIFT_MAINNET_READ` | `scripts/program-drift.mjs` | Unset or anything other than exact `1`: no mainnet-beta drift reads. Exact `1` also requires the independent runner permission. |
| `BARK_DRIFT_MAINNET_RPC_URL` | `scripts/program-drift.mjs` | No implicit mainnet endpoint; mainnet entries also require both read permissions and the official public HTTPS mainnet-beta root. |
| `BARK_ADDRESS` | `scripts/fetcher-rpc.mjs`, `scripts/record-rpc.mjs` | Required public observation address, not a private key. The projection adapter itself takes this address as an explicit constructor option. |
| `BARK_RPC_ALLOW_MAINNET` | `RpcEventSource` | Unset/empty/`0`: only local loopback and the official HTTPS devnet host are accepted. `1` additionally permits explicitly configured non-default HTTPS read hosts, including mainnet; relay domains remain denied. The manual recorder stays localnet/devnet only. |
| `BARK_RPC_ALLOW_CONFIRMED` | `RpcEventSource` | Unset/empty/`0`: finalized only. `1` permits an explicitly requested `commitment: "confirmed"`; finalized is still the default. |
| `E2E_RPC_URL` | `scripts/e2e.mjs` (explicit `--live` branch) | The existing live mode defaults to a public RPC when unset. The default offline e2e run does not read this variable or call the network. |
| `BARK_FRONTIER_PROFILE` | `packages/frontier-gates/src/profile.ts`, `@bark/compliance` recon hooks (`packages/compliance/src/recon.ts`); also checked directly by guards in other packages and scripts (full list in the [attack surface](review/attack-surface.md)) | Selects the frontier profile: exact `test`, `localnet` or `devnet`; any other value, including mainnet, is rejected. Unset refuses (owner D8, 8 Dec 2026): it is never read as `test`, and every frontier module that loads the profile fails closed at import. The one exception is the offline Node test worker that runs the synthetic suites, which stands in for an explicit `test`; an explicit value always wins. In an unprofiled process the recon hooks deny Q05-restricted effects and disclosures. Use exact `test` for the dedicated offline synthetic seed/CLI harness only, never for real data. |
| `BARK_ENV` | `scripts/seed.mjs`, `@bark/telemetry` product analytics | The offline synthetic seed refuses writes and product analytics refuses ingestion in production; an unset value is not a production safety designation. |
| `BARK_SYNTHETIC_CHECK` | `scripts/synthetic-check.mjs` | Exact `1` explicitly opts into public GET probes against a known loopback synthetic/localnet service. Unset or any other value refuses without network or metrics. |
| `BARK_SYNTHETIC_BASE_URL` | `scripts/synthetic-check.mjs` | Only read with explicit probe opt-in; defaults to HTTP on literal loopback address `127.0.0.1`, port `8080`. Literal loopback HTTP(S) origin only, no credentials, path, query or redirects. Invalid values refuse; no remote target is inferred. |
| `BARK_METRICS_ENABLED` | `@bark/server` | Unset/empty/anything other than exact `1`: scrape disabled. Even when enabled, explicit admin key scope is required. |
| `BARK_WALLET_TRACKING` | `@bark/wallet-tracking` | Unset or exact `0`: off. Exact `1` opts in to the synthetic prototype only (Q14). Other values fail validation. No live source or real-purpose tracking is enabled. |
| `BARK_PRODUCT_ANALYTICS_WALLET_SALT` | `@bark/telemetry` product analytics | Wallet-bearing synthetic events are rejected unless a private 32–1024 character salt without surrounding whitespace is configured; read on every ingestion. No real-data collection. |
| `BARK_LOG_WALLET_SALT` | `@bark/telemetry` | Without a private deployment salt of at least 32 trimmed characters, designated wallet association is redacted rather than hashed. |
| `BARK_DATA_DIR` | `scripts/seed.mjs`, CLI `read-cmd.ts` | Seed refuses a missing or empty target. Supply an explicit dedicated synthetic directory under an existing parent; only recognized synthetic data may be replaced. |
| `BARK_DEVNET_KEYPAIR` | `packages/frontier-gates/src/keys.ts` | Credential path: the absolute path (never the key bytes) to the capped devnet test keypair, kept outside the repository. Read only in the `devnet` profile; the file must resolve outside the repository and its public key must equal the pinned approved devnet address. Unset: devnet scripts that need a signer refuse to send; tests use stand-ins. Mainnet keys are never accepted. |
| `BARK_DEVNET_RPC` | `scripts/frontier/devnet-e2e-rehearsal.mjs` | Refusal check only; the value is never used as an endpoint, printed or recorded. Purpose: the capped-wallet devnet rehearsal reads this name (and `BARK_RPC_URL`) to refuse an RPC override. Unset: the rehearsal uses its one fixed endpoint, the official public devnet root. Set to any value, even an empty one: every mode of the script, the offline plan included, stops (S1) before any network request or key access. It has no `.env.example` placeholder because it must stay unset. |

The two projection RPC flags are scoped to the new projection adapter, not the older RPC
consumers. They do not authorize capture or drift mainnet reads. Only the exact value `1` opts in; other nonempty values except
`0` fail validation. See [projection RPC ingestion](projection.md#opt-in-rpc-ingestion)
for the host policy, per-source rate/retry/deadline config and localnet/devnet
usage. Do not expose URL paths/query strings or record private provider detail.

The separate [public transaction capture tool](recorded-fixtures.md) allows
explicitly opted-in public reads only with pinned cluster roots. Mainnet-beta
reads additionally require the canonical runner permission `BARK_MAINNET_READ=1`;
round-3 live observations remain devnet-only. The tool does not accept authentication,
and never signs or sends transactions. The [devnet discovery corpus](recorded-corpus.md) uses
the same opt-in, adds bounded paginated program-address reads, and never
uses an authenticated endpoint or a fallback URL.

The `bark-recon` CLI and the eight mainnet research scripts listed under `BARK_MAINNET_READ` use the
same permission. With it, the scripts ask every read for `finalized` commitment and keep the slot,
the commitment and the read time of what they read (owner 6 Dec #4): in the label's `chainRead`
field for the LaunchLab, launchpad and pump.fun launch samplers, in each cached observation for
`score-signals`, and in the run output for the other score scripts.

The [program drift monitor](runbooks/program-drift.md) has its own explicit opt-in, public cluster roots and report-only output. Offline checks use synthetic accounts and never run its live CLI.

The blank `E2E_RPC_URL` placeholder is not a usable URL. Do not run live mode for offline verification.

## Host, CI and test environment

These are supplied by the host/test runner, not application credential configuration.

| Variable | Reader | Purpose / unset behaviour |
| --- | --- | --- |
| `USER` | `packages/cli/src/main.ts` (label record creation) | Verifier provenance; defaults to `unknown`. |
| `UPDATE_GOLDEN` | `packages/cli/test/page-contract.test.ts`, `packages/cli/test/page-html-golden.test.ts` | Only `1` opts into rewriting golden files; otherwise tests compare with existing fixtures. Leave unset for normal verification. |
| `BARK_REFRESH_API_DOC_EXAMPLES` | `packages/integration/test/fixtures/api-docs-contract.synthetic.ts` (OpenAPI contract test) | Exact `1` refreshes the labelled, offline synthetic API example catalog. Unset: compare existing catalog without writes. |
| `GITHUB_ACTIONS` | `scripts/unverified.mjs`, `scripts/check-commit-scope.mjs` | Enables CI reporting if set. In the commit scope gate, set means CI: the item areas file is required. |
| `GITHUB_RUN_ID` | Workflow run ID set by GitHub Actions, used by `scripts/gate-shards.mjs` to bind shard results to one workflow run | unset: local run (null runId); required in GitHub Actions |
| `GITHUB_SHA` | Commit SHA set by GitHub Actions, used by `scripts/gate-shards.mjs` to bind shard results to one commit | unset: local run (null sha); required in GitHub Actions |
| `GITHUB_STEP_SUMMARY` | `scripts/unverified.mjs`, `scripts/validator.mjs` | Optional CI summary path. |
| `CI` | `scripts/check-all.mjs` | Set to `true` by GitHub Actions on every job. Read only while `BARK_GATE_JOBS` is unset: exact `true` lets `npm run check` run up to 2 gates at once; unset or any other value keeps 1. It never changes which gates run or what any gate accepts. |
| `BARK_GATE_JOBS` | `scripts/check-all.mjs` | How many gates `npm run check` may run at once: a whole number from 1 to 16, which wins over the `CI` default. Unset: 2 when `CI` is exactly `true`, else 1. Any other value, empty included, exits 2 before any gate runs; there is no fallback. A gate outside `POOL_SAFE_GATES` always runs alone, and output, summary, `failed:` line and exit code match a 1-job run apart from timings. |
| `BARK_TEST_CONCURRENCY` | `scripts/test-concurrency.mjs`, `scripts/with-tmpdir.mjs` | Optional unit-test worker count for `npm test` and `npm run test:system`. An integer from 1 to 8 is used as `--test-concurrency`. Unset, empty or non-integer: 4. Integers below 1 clamp to 1; integers above 8 clamp to 8. GitHub CI leaves this unset, so those jobs stay at 4. |
| `BARK_TEST_SHARD` | `scripts/test-shards.mjs`, `scripts/with-tmpdir.mjs` | `<index>/<total>`, for example `2/4`: `npm test` runs only that part of its test files. Every file is in exactly one part. `scripts/gate-shards.mjs` sets it for the `unit tests` gate of a CI shard; nothing else should. Unset: every file. Any other value, or a command that is not `node --test` with files, exits 2 before a test runs. The wrapper removes it for the tests themselves. |
| `PATH` | `scripts/verify-chain.mjs`, `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment) | Inherited host search path; the legacy verification script prepends its validator binary path. The hygiene suite passes only the host search path plus isolated Git/temp settings, not ambient provider or execution flags. |
| `BARK_BASE_REF` | `scripts/base-ref.mjs`, `scripts/check-commit-scope.mjs` | Explicit Git comparison ref; default `origin/main`. |
| `GIT_ALLOW_PROTOCOL` | `scripts/gen-api-changelog.mjs` (Git child override) | Forced empty for local comparison; no transport protocols allowed. |
| `GIT_NO_LAZY_FETCH` | `scripts/gen-api-changelog.mjs` (Git child override) | Forced to `1`; missing local objects fail instead of fetching. |
| `GIT_OPTIONAL_LOCKS` | `scripts/gen-api-changelog.mjs` (Git child override) | Forced to `0`; the comparison is read-only. |
| `BARK_COMMIT_SCOPE_BASE` | `scripts/check-commit-scope.mjs`, CI workflow | Explicit review range base supplied by CI: the pull request's base SHA, the push's before SHA, or `origin/main` on a manual dispatch, which has neither; local fallback is the base ref. |
| `BARK_SECRET_SCAN_EVENT` | `scripts/security-scan-io.mjs`, CI workflow | The event name, set by CI. Exact `push` makes the secret scan read the pushed commits from `BARK_SECRET_SCAN_BEFORE` (see the [secret-scan runbook](runbooks/secret-scan.md)); unset or any other value keeps the base-ref range. |
| `BARK_SECRET_SCAN_BEFORE` | `scripts/security-scan-io.mjs`, CI workflow | The push's before SHA, set by CI on a push and empty otherwise; read only when `BARK_SECRET_SCAN_EVENT` is `push`. Missing, all zeros, not in the clone or not an ancestor of `HEAD`: the branch from its merge base with the base ref, or from the root; no range fails closed. |
| `BARK_COMMIT_SCOPE_AUTHORIZATION_FILE` | `scripts/check-commit-scope.mjs` | Runner-controlled absolute path outside the candidate worktree to an independent exception authorization manifest. Unset grants no new exceptions. |
| `BARK_COMMIT_SCOPE_AREAS_FILE` | `scripts/check-commit-scope.mjs` | Absolute path outside the candidate worktree to the queue runner's item areas TSV (`id`, `areas`). Unset: in CI the file `commit-scope-areas.tsv` of the remote-tracking ref `refs/remotes/origin/queue-areas` (the queue runner publishes its areas there), and a missing or unreadable ref or file fails; outside CI, item areas are not checked and one notice line says so. |
| `BARK_PERF_RUN` | `scripts/perf-budgets.mjs`, CI workflow | Exact `1` runs the offline synthetic read benchmark; unset or any other value only checks the recorded budgets. Breaches are advisory unless enforcement is opted in. CI sets it from `BARK_CI_TRUNK`: `1` on trunk runs, `0` on other pull requests (owner pick Q3, 9 Dec 2026; see [CI](ci.md)). |
| `BARK_PERF_ENFORCE` | `scripts/perf-budgets.mjs` | Exact `1` runs the benchmark and fails on measured breaches; unset or any other value never fails on timing or RSS alone. Malformed evidence and execution errors always fail. |
| `BARK_SOAK` | `packages/runner/test/ingest-soak.synthetic.test.ts` | Exact `1` selects the offline million-event ingest/replay workload. Otherwise the test runs the 10,000-event smoke workload. |
| `BARK_SOAK_ENFORCE` | `packages/runner/test/ingest-soak.synthetic.test.ts` | Exact `1` makes measured soak resource-budget breaches fail the test. Otherwise breaches are advisory; correctness failures always fail. |
| `BARK_GATE_MUTATIONS` | `scripts/gate-mutations.mjs` | Exact `1` opts in to all offline repository gate negative controls. Unset or another value refuses the full run; the small default unit-test subset is always exercised. |
| `BARK_FLAKY` | `scripts/flaky.mjs` | Exact `1` opts in to repeated offline unit-suite runs with shuffled file scheduling. Unset or any other value refuses before running tests. Other live and extended-run options must be unset. |
| `GITHUB_EVENT_PATH` | `scripts/openapi.mjs` | Optional host event metadata for the compatibility comparison. |
| `GITHUB_EVENT_NAME` | `scripts/counts.mjs`, `scripts/index.mjs` | GitHub Actions event name (`push`, `schedule`, `workflow_dispatch`, `pull_request`). With `--check` on a `push` or `schedule` run of `main`, stale package-derived registers emit a non-failing notice instead of a non-zero exit; unset or any other value keeps strict hard-fail behavior. |
| `GITHUB_REF` | `scripts/counts.mjs`, `scripts/index.mjs` | GitHub Actions ref (e.g. `refs/heads/main`). Used together with `GITHUB_EVENT_NAME` (`push` or `schedule`) to detect the CI runs of `main` that get the non-failing registers-drift notice; unset or any other ref keeps strict hard-fail behavior. |
| `GIT_DIR` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment only) | Points the disposable checkout preflight at the source Git metadata for read-only status; the ordinary preflight uses the target worktree context. |
| `GIT_INDEX_FILE` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment only) | Points that check's Git commands at a temporary index constructed from `HEAD`. The developer's own index, including anything staged in it, is neither read nor written. |
| `GIT_CONFIG_COUNT` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment only) | Number of Git configuration overrides passed to that check's preflight. They go in as `GIT_CONFIG_KEY_n` and `GIT_CONFIG_VALUE_n` pairs and turn off hooks, the filesystem monitor and split indexes. Other configured repository commands, such as clean filters that compare tracked file contents, are not disabled by these overrides. |
| `GIT_WORK_TREE` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment only) | Points that check at the external materialized HEAD, not the source checkout. |
| `GIT_INDEX_FILE` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment only) | Points the disposable-index Git operations and preflight subprocess at a private, refreshed copy of the Git index, so the source index is never written; unset for offline application harnesses. |
| `TMPDIR` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment) | Set to a fresh external scratch directory for each offline harness; every child must leave it empty. The runner should always use an OS temp directory outside every worktree. |
| `TMP` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment) | Same isolated external scratch directory as `TMPDIR`, for platform fallback. |
| `TEMP` | `packages/eval/test/tree-hygiene.synthetic.test.ts` (child process environment) | Same isolated external scratch directory as `TMPDIR`, for platform fallback. |
| `GIT_OPTIONAL_LOCKS` | `scripts/handoff-index.mjs` (child process environment) | Set to 0 for the read-only Git history command. |
| `NODE_TEST_CONTEXT` | `scripts/audit-regressions.synthetic.test.mjs`, `scripts/flaky.mjs` | Removed from isolated fixture subprocesses. The repeat runner refuses an inherited test context to avoid recursive test execution. |
| `NODE_OPTIONS` | `scripts/flaky.mjs` | Must be unset or empty for the repeat runner so inherited options cannot change the suite or load code into its workers. |
| `TZ` | `scripts/cli-check.mjs` (snapshot child process environment) | Fixed to UTC in synthetic snapshot mode. |
| `NODE_COMPILE_CACHE` | `scripts/cli-check.mjs` (CLI case child process environment) | Outside snapshot mode, set to a `node-compile-cache` directory inside the run's fixture directory so later CLI cases reuse compiled modules. Holds compiled code only; Bark code never reads it. |
| `BARK_FRONTIER_F01` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F02` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F03` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F04` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F05` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F06` | `packages/frontier-gates/src/flags.ts`, `packages/frontier-solana/src/index.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F06_RAYDIUM` | `packages/frontier-solana/src/index.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F07` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F08` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F09` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F10` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F11` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F12` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F13` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F14` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F15` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F16` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_FRONTIER_F17` | `packages/frontier-gates/src/flags.ts` | Frontier item flag: must equal the active frontier profile name (`test`, `localnet` or `devnet`) to enable that item. Unset or `off`: the item stays disabled (fail closed); any other value is rejected. |
| `BARK_LONG_DURABILITY` | `scripts/frontier/store-durability.synthetic.test.mjs` | Exact `1` runs 16 child writers and 20,000 scripted operations. Unset runs four writers and 200 operations. |
| `BARK_LONG_PROPERTIES` | `packages/frontier-curve/test/engine.synthetic.test.ts` | Exact `1` runs 10,000 synthetic F1 samples per candidate. Unset runs 1,000. |
| `BARK_LOCALNET` | `packages/frontier-localnet/src/harness.localnet.ts` | Exact `1` enables the loopback integration in the test profile. Unset keeps the launcher and signer factory disabled. A12b’s standalone shell command opts in explicitly. |
| `BARK_VALIDATOR_BIN` | `packages/frontier-localnet/src/selection.ts` | The only local validator executable to probe when set: an absolute or relative path, or a bare name looked up on PATH. If it is missing, cannot run or fails to start, the run stops with that reason and never falls back to the cache or PATH. When unset, selection probes the versioned cache (newest first), then PATH. |
| `NODE_ENV` | `scripts/frontier/r1-devnet-smoke.mjs`, `apps/web/src/release-two-fixture.ts`, `apps/web/src/preview.ts` | Read by the frontier devnet smoke script: `production` is refused (a recorded decision is required). Unset: treated as non-production; the script still accepts only the devnet profile. |
| `BARK_CI_TRUNK` | CI workflow (`.github/workflows/ci.yml` step conditions and `BARK_PERF_RUN`) | Set by the workflow itself, not by the host: `1` on a trunk run (a push, a manual dispatch, or a pull request whose head branch is `frontier/round3b-2026-12`), otherwise `0`. On `0` only `build (22)` and `gates (22)` do work. No script reads it; outside CI it has no effect. |

## Key-gated integrations

Provider adapters currently accept credentials through explicit constructor options, not direct
`process.env` reads. No code reads a provider key variable (no `HELIUS_API_KEY` either), so none is
invented in the example. A deployment
must inject credentials explicitly; an absent or empty key must not be replaced by a fake key or
an empty/healthy result.

| Integration | Code that accepts credentials | Missing-key behaviour |
| --- | --- | --- |
| Helius | `packages/venues/src/helius.ts` (`HeliusVenue`, `apiKey`); caller injects the environment credential. [Read endpoint configuration](venues/helius.md). | Constructor throws `VenueAuthRequiredError`. |
| Birdeye | `packages/venues/src/birdeye.ts` (`BirdeyeVenue`, `apiKey`) | Key-gated request throws `VenueAuthRequiredError`. |
| Fomo | `packages/venues/src/fomo.ts` (`FomoVenue`, `apiKey`) | Key-gated request throws `VenueAuthRequiredError`. |
| Pump.fun | `packages/venues/src/pumpfun.ts` (`PumpFunVenue`, `apiKey`) | Key-gated request throws `VenueAuthRequiredError`. Reference venue only (Q01 undecided). |
| Bark HTTP API | `packages/server/src/server.ts` (`ServerOptions.keys`, injected key store) | Protected routes refuse absent/invalid credentials with HTTP 401 and the typed `unauthorized` envelope. |

These existing guards are covered by provider and server tests. No keys are needed to run the offline
suite. The example contains no signing or wallet credentials: `BARK_DEVNET_KEYPAIR` is an empty
placeholder for a path outside the repository, never key bytes. Do not add any private keys or
seed phrases to the repository.
