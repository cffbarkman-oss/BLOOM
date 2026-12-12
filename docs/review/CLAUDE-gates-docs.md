# Claude review: gates-docs

- **Slice:** `gates-docs`
- **Scope:** `scripts`, `.github`, `config`, `data`, `docs` (claims against code; README, state of the project, audit records)
- **Model and effort:** `sonnet` / `high`
- **Head:** `74c3c9a5`
- **Date:** 2026-12-07
- Same-model review (Claude), fresh session; not an independent or human audit.

## Summary

- The offline gates I ran individually pass at this head. I did not run `npm run check` (it writes into `dist/`) or `selftest.mjs` (it edits files in place).
- `validator-send.mjs` will sign and submit a transaction to any URL, including mainnet-beta.
- The secret scan misses the standard Solana keypair file format.
- The commit-scope gate rejects ordinary merge commits, so CI's `gates` job would fail on pull requests and on the planned merge, and every later gate would be skipped.
- The owner-decision register predates the 5–7 December decisions, and its gate refuses any answer.
- Eight sampling and scoring scripts read mainnet without the documented read permission.

| Critical | High | Medium | Low | Info |
| --- | --- | --- | --- | --- |
| 0 | 3 | 2 | 3 | 1 |

## Findings

### CLAUDE-gates-docs-001

**Fix status:** fixed in bark-recon #21 (same code as CLAUDE-execution-002).

**Severity:** high

**Location:** `scripts/validator-send.mjs:17-18`, `scripts/validator-send.mjs:31-32`, `scripts/validator-send.mjs:67-73`, `scripts/verify-chain.mjs:56`

**What is wrong:** The script takes `--url` and `--payer` from the command line, loads the payer secret key, signs a launch transaction and calls `sendTransaction` with `skipPreflight: true`. It never checks that the endpoint is loopback or what cluster it serves.

**Evidence:** Line 17 accepts any URL. Line 31 reads the key file. Line 67 submits. Devnet scripts such as `scripts/frontier/meteora-probe.mjs` call `requireCluster` with the genesis hash; this one has no equivalent, and the `txbuilder` signer it uses has no owner-decision fence. `verify-chain.mjs` forwards its own `--url` to it. Its airdrop step would stop a mainnet run there, but running `validator-send.mjs` directly skips that step.

**Impact:** One wrong `--url` with a funded keypair file creates a real mint on mainnet and spends real SOL. Mainnet execution is meant to be impossible.

**Suggested fix:** Before reading the key, require a literal loopback endpoint and check the genesis hash is not mainnet-beta or any public cluster. Apply the same guard in `verify-chain.mjs`. If devnet use is wanted, make it a separate path with the capped test wallet.

**Related seeds:** none

**Test:** `review-tests/gates-docs/CLAUDE-gates-docs-001.review.test.mjs` (with `offline-rpc-stub.mjs`, which replaces `fetch`, so nothing reaches the network; the key is random, unfunded and deleted).

```
node --test review-tests/gates-docs/CLAUDE-gates-docs-001.review.test.mjs
error: 'signed transaction was submitted to a mainnet endpoint; RPC calls: getLatestBlockhash, sendTransaction'
```

### CLAUDE-gates-docs-002

**Fix status:** partly fixed in bark-recon #39 (64-element byte arrays on one or many lines, hex keys assigned to key-like names, allowlist kinds for both, and `.gitignore` keypair patterns); 32-element byte arrays and credentials in URL query strings are still not detected, open (proposed in bark-recon #44).

**Severity:** high

**Location:** `scripts/secret-scan.mjs:11-16`, `scripts/secret-scan.mjs:40-62`, `.gitignore:1-8`

**What is wrong:** The scanner only looks for base58 runs, PEM headers, a few API-key prefixes, seed-word runs and `.env` files. A Solana CLI keypair (a JSON array of 64 bytes) and a hex private key both produce no finding.

**Evidence:** `detectSecret` (in `packages/support`) recognises byte arrays and hex, but the scanner only passes it substrings that already matched its own shapes, so those branches are never reached. `scripts/skip-record.mjs:37` has its own byte-array pattern, so the format is known in this repository. On synthetic values, `scanText` returned 0 findings for a one-line byte array, a multi-line byte array, a `PRIVATE_KEY` assignment of a hex value and an RPC URL with an `api-key` query parameter. `.gitignore` has no keypair patterns.

**Impact:** A committed keypair or provider key passes the gate that exists to stop it. I searched the tracked tree for 64-element byte arrays and UUID-style `api-key` parameters and found none; that search does not cover history or other formats.

**Suggested fix:** Add file-level detection for 32- and 64-element byte arrays (including multi-line), hex values in key-like assignments and credentials in URL query strings, with digest-scoped allowlist entries for test vectors. Ignore common keypair filenames in `.gitignore`.

**Related seeds:** none

**Test:** `review-tests/gates-docs/CLAUDE-gates-docs-002.review.test.mjs`

```
node --test review-tests/gates-docs/CLAUDE-gates-docs-002.review.test.mjs
error: 'solana-keygen JSON array produced 0 findings'
error: 'hex private key assignment produced 0 findings'
```

### CLAUDE-gates-docs-003

**Fix status:** partly fixed in bark-recon #17 (merge, review and ci commits are classified), #46 (self rows and the S85 lookup follow merge commits) and #69 (`check-all` runs every gate after a failure); the trunk-to-main pull request #10 still fails protected-regions with "cannot identify S85 protected-region migration" (CI at `fadd50bd`, 10 Dec 2026), open.

**Severity:** high

**Location:** `scripts/check-commit-scope.mjs:76-92`, `scripts/check-commit-scope.mjs:191`, `scripts/check-commit-scope.mjs:380-381`, `.github/workflows/ci.yml:27`, `.github/workflows/ci.yml:124-127`, `scripts/check-all.mjs:27`, `scripts/check-all.mjs:164`, `scripts/register-self-row.mjs:34-43`

**What is wrong:** Every commit after the round-2 boundary must have a runner-style subject and `Prompt:` trailer. A GitHub merge commit has neither. On `pull_request`, `github.sha` is a synthetic merge commit. On a push to main after a merge, the merge commit is in the checked range. Hand-written or review-fix commits are rejected the same way.

**Evidence:** `classify` returns null, and line 191 reports "invalid round3 subject/Prompt classification". `check-all.mjs` returns at the first failing gate. Commit scope is the 11th, so the secret scan, forbidden-source check, licence check, protected regions, audit status and the rest never run in the `gates` job.

A second problem, found by reading the code and **not executed**: `resolveSelfRow` walks first-parent history. At a merge commit whose first parent lacks a `self` row and whose second parent has it, line 43 throws "self row has no unambiguous introducing change". That would break the protected-region gate after this branch is merged with a merge commit.

**Impact:** The planned review-then-merge of this branch would show red CI for a reason unrelated to code quality, and most safety gates would give no result. A squash merge is likely to break the self-referencing approvals too (not tested). I could not check whether hosted CI has run on this history.

**Suggested fix:** Check the pull request's head commit, or skip merge commits that introduce no change of their own. Define how non-runner commits are classified. Make `self` provenance follow the parent that introduced the row. Rehearse a PR and a merge in a temporary repository, and consider letting `check-all` report all independent gates.

**Related seeds:** R3-RECON-001 (same gate; its fix is not the cause of this)

**Test:** `review-tests/gates-docs/CLAUDE-gates-docs-003.review.test.mjs` (in-memory commit record, no git writes).

```
node --test review-tests/gates-docs/CLAUDE-gates-docs-003.review.test.mjs
'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: invalid round3 subject/Prompt classification'
```

### CLAUDE-gates-docs-004

**Severity:** medium

**Location:** `scripts/sample-pump-launches.mjs:17`, `scripts/sample-launchlab.mjs:17`, `scripts/sample-launchpads.mjs:16`, `scripts/score-signals.mjs:19`, `scripts/score-holders.mjs:16`, `scripts/score-combined.mjs:15`, `scripts/score-authorities.mjs:15`, `scripts/score-owner-count.mjs:15`, `README.md:165`, `docs/env.md:20`

**What is wrong:** These scripts hard-code mainnet-beta and read no environment variable, so `BARK_MAINNET_READ` cannot stop them. The README tells users to point the CLI at mainnet. `docs/env.md` says there is to be no live mainnet use unless that permission is set.

**Evidence:** None of the eight scripts references `process.env`, `slot` or `finalized`. Outside this slice, `packages/cli/src/main.ts:254` and `packages/pumpfun/src/watch.ts:50` also default to mainnet.

**Impact:** The "reads only, under `BARK_MAINNET_READ=1`" rule holds only for capture and drift. These are reads, with no signing. Owner decision 4 allows public read-only data but asks for slot, finality and observation date to be kept; these scripts do not keep the first two. `docs/env.md` still calls N6 open.

**Suggested fix:** Put one shared guard in front of every mainnet endpoint, record slot, commitment and time with each sample, and update the README and `docs/env.md` to match decision 4.

**Related seeds:** R3-RECON-003, R3-RECON-005 (fixed for capture and drift only)

**Test:** not required (medium).

### CLAUDE-gates-docs-005

**Severity:** medium

**Location:** `scripts/frontier-gates.mjs:14-15`, `scripts/frontier-gates.mjs:32`, `docs/frontier/decisions.json:3`, `docs/state-of-the-project.md:25`, `docs/state-of-the-project.md:47-50`

**What is wrong:** The gate throws unless all of Q01–Q17 and N1–N9 are `unanswered` with a null source and date. The documents say the same. Owner decisions dated 5–7 December answer many of them.

**Evidence:** The generated footer on line 32 says N8 and N9 were approved on 2026-12-05, while the register it validates must mark both `unanswered`. `state-of-the-project.md` says Q01 remains undecided.

**Impact:** Runtime fences stay closed, so this fails in the safe direction. But the repository states the wrong decision status, and an answer cannot be recorded without changing the gate. Requirements the answers impose (for example decision 5 on rounding and decision 7 on unknown outcomes) have no tracked state. The code may simply predate the 6 December answers.

**Suggested fix:** Allow an `answered` state with source and date, import the dated decisions, and keep fence release as a separate, explicit step so recording an answer enables nothing.

**Related seeds:** none

**Test:** not required (medium).

### CLAUDE-gates-docs-006

**Severity:** low

**Location:** `scripts/verify-chain.mjs:60-64`, `scripts/verify-chain.mjs:72-77`, `docs/evidence/write-path-latest.json`, `docs/write-path.md:79`

**What is wrong:** `field()` calls `output.split()` with no separator (the intended newline is missing). The result is the whole output as one element, so no labelled line is ever found.

**Evidence:** The committed evidence has `mint`, `poolAta`, `signature` and `mintOwner` all null and `confirmed: false`, with `ok: true`. Its own `output` text contains all those values and "status: confirmed ok". `docs/write-path.md` says the file records the mint, pool account, signature and four assertions.

**Impact:** The machine-readable write-path evidence is empty and contradicts itself.

**Suggested fix:** Split on newlines, fail the run if any expected field is missing, and regenerate the evidence on localnet.

**Related seeds:** AUD-114

**Test:** not required (low).

### CLAUDE-gates-docs-007

**Severity:** low

**Location:** `scripts/secret-scan.mjs:112-115`, `scripts/base-ref.mjs:11`, `scripts/security-scan-io.mjs:63-66`, `.github/workflows/ci.yml:125-127`

**What is wrong:** History scanning covers `origin/main..HEAD`. On a push to main those are the same commit. CI passes the previous revision only to the commit-scope gate (`BARK_COMMIT_SCOPE_BASE`), which the scanner ignores.

**Evidence:** `resolveBaseRef` reads only `BARK_BASE_REF`, which the workflow does not set.

**Impact:** A secret added and then removed within pushed commits is not found by the push run. A pull-request run would still cover it, once CLAUDE-gates-docs-003 is fixed.

**Suggested fix:** Pass the event's base revision to the scanner as well.

**Related seeds:** none

**Test:** not required (low).

### CLAUDE-gates-docs-008

**Severity:** low

**Location:** `README.md:190`, `README.md:197`, `README.md:299-312`

**What is wrong:** The example imports `quoteBuy` but calls `quoteBuyWithBudget`, which is not imported. The "Layout" section lists four packages in a workspace of about 70.

**Evidence:** Direct reading of the two sections.

**Impact:** The headline example does not compile, and the layout hides most of the code, including the frontier packages.

**Suggested fix:** Fix the import, link to the package index for layout, and consider type-checking README examples.

**Related seeds:** none

**Test:** not required (low).

### CLAUDE-gates-docs-009

**Severity:** info

**Location:** `scripts/validator.mjs:75-81`, `scripts/r3-audit-status.mjs:35-38`, `.github/workflows/ci.yml:20`

**What is wrong:** Some assurances are weaker than "gate passed" suggests:

- The `validator` gate sets exit code 0 whether or not a toolchain exists. It is a notice, not a check.
- `r3-audit-status` accepts a closure if `commit` looks like 40 hex characters; it does not check that the commit exists.
- Protected-region approvals can be added in the same commit as the change (`self`), and the commit class is declared by its author. These record changes; they do not authorise them.
- GitHub Actions are pinned by tag, not commit SHA.

**Evidence:** Reading of the listed code.

**Impact:** Green gates should not be read as independent review or authorisation. Owner merge remains the real control.

**Suggested fix:** Label the notice as such, verify closure commits, and pin actions by SHA.

**Related seeds:** R3-RECON-001

**Test:** not required (info).

## Seed status

"Appears fixed" means the code and its synthetic tests support it; it is not a closure verdict by a human. The scope and recon selftests I ran passed (declared TODOs aside).

| Id | Status | Evidence |
| --- | --- | --- |
| R3-RECON-001 | appears fixed | Exceptions need authorisation from outside the candidate tree; `check-commit-scope.synthetic.test.mjs` 26/26. See 003 for a separate defect in the same gate. |
| R3-RECON-002 | appears fixed | The boundary check scans recon sources including helpers; the helper re-export case is rejected; 10/10. |
| R3-RECON-003 | appears fixed | `capture-tx` `endpointFor` requires the exact public root and `BARK_MAINNET_READ`; tests pass. |
| R3-RECON-004 | appears fixed | Same exact-root check rejects non-root paths. |
| R3-RECON-005 | appears fixed | `program-drift` requires both permissions for mainnet; tests pass. |
| R3-RECON-006 | appears fixed | Corpus filenames are `.recorded.json`, enforced by the reader and writer, with `captureProfile` checked; 12/12. |
| R3-G11-002 | undetermined | Only the `e2e.mjs` part is in this slice; keeper evidence rules were not assessed. |
| R3-G11-003 | still open | `scripts/e2e.mjs:114` checks only that `honeypot` is truthy, so `true` and `"unattributed"` both pass. |
| R3-G5-001 | still open | `scripts/frontier-ledger-kit.synthetic.mjs` still asserts 12 `vector-needed` results. |
| R3-G7a-004 | undetermined | The F2 script now reads a recorded inventory, but every row is `missing-bound-state-and-intent` and no corpus is committed. |
| R3-G2-002, G3-002, G3-004, G4-001..004, G5-002..005, G7a-001..003, G7b-002, G7b-004, G7b-006, G8-001..004, G9-002, G11-004, G11-008, G11-009 | undetermined | They cite files here only as docs or kit scripts; the substance is in code slices. The register records them open (G9-002 reopened). |
| AUD-044 (E2E residual) | still open | Same evidence as R3-G11-003. |
| AUD-114 | still open | `scripts/verify-chain.mjs:69` and `:81` persist the raw endpoint and full child output. |
| AUD-126 | still open | `scripts/serve.mjs:95` prints the dev key. |

Other AUD items marked partial or frontier concern package code and were not assessed here.

## Coverage

**Gates run at head, all exit 0:** frontier-boundary, frontier gates, recon-decisions, recon-fence-sites, compliance-sites, commit scope, protected regions, secret scan, forbidden sources, claims, index, counts, frontier TODOs, test TODOs, handoff index, frontier status, audit status, R3 audit status, project docs, verification index, URLs, unverified, dependencies, licences, reporter pin, findings refs, map.

**Read fully or substantially:**

- Owner decision files, `README.md` (key sections), `docs/state-of-the-project.md`, `docs/audit/R3-OPEN.md`, `OPEN.md`, `R3-REVIEW-RECON.md`, `docs/env.md`.
- `package.json`, `.gitignore`, both workflows, the `config/` JSON files (allowlists in part).
- Scripts: `check-all`, `base-ref`, `register-self-row`, `skip-record`, `check-protected`, `check-commit-scope`, `check-frontier-boundary`, `frontier-source-policy`, `frontier-gates`, `recon-decisions`, `recon-fence-sites`, `compliance-sites`, `secret-scan`, `security-scan-io`, `forbidden-source-check`, `capture-tx`, `check-recorded-fixtures`, `program-drift`, `ci-optional`, `ci-workflow-schema`, `devnet-programs`, `validator`, `validator-send`, `verify-chain`, `serve`, `serve-args`, `seed`, `dev-server`, `e2e`, `fetcher-rpc`, `record-rpc`, `discover-tx`, `audit-status`, `r3-audit-status`, `audit-regressions`, `findings-refs-check`, `blockers-check`, `plan-check`, `ledger-refs-check`, `matrix-check`, `ranks-check`, `astrasol-modelcards`, `test-todos`, `test-reporter-pinned`, `counts`, `selftest`, `verify-index`, `licence-check`, `dependency-check`, `lockfile-check`, `unverified`, `perf-budgets`, `sample-pump-launches`, `score-signals`, `label-observation`, `label-capture`.
- `scripts/frontier/`: `r1-devnet-smoke`, `r2-devnet-smoke`, `devnet-wallet`, `devnet-meteora`, `localnet-wallet`, `meteora-probe`, `f2-parity`.

**Read in part:** `claims`, `map-check`, `migrations-check`, `flaky`, `gate-timings`, `synthetic-check`, `dev-server-r1`, `dev-server-r2`, `score-holders`, `recorded-corpus`, `eval-holdout`.

**Not read:** `index`, `project-docs`, `handoff-index`, `frontier-status`, `frontier-todos`, `review-surface`, `privacy-data-map`, `sql-lint`, `sbom`, `supply-chain-inventory`, `gate-mutations*`, `bench-api`, `slo`, `ops-status-metrics`, the OpenAPI, client and doc generators, the remaining sampling, scoring and watch scripts (the endpoint lines only were searched), the remaining `scripts/frontier/` files, most script tests, `data/` beyond split sizes, and most of `docs/` (research, recon, handoffs, frontier designs, API reference). The claims-against-code check is therefore a sample of the headline documents, not exhaustive.
