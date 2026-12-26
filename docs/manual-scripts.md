# Manual scripts register

This register lists every script under `scripts/` that no gate, no workflow and no `package.json` script runs or imports. These scripts are manual tools, devnet or localnet probes, or checks that could become gates. The register exists so that a reader can tell a manual tool from a forgotten check (research-07 CI gate inventory, finding 7).

This is documentation only. It does not change, add, skip or weaken any gate. The **class** column is this register's proposal and not an owner decision. Promoting a gate candidate to a gate needs its own queue item and review.

## How the list was built

The list was rebuilt from the trunk (`frontier/round3b-2026-12`) on 9 Dec 2026. It was not copied from the research report's count.

1. **Population.** Every `.mjs` file under `scripts/`: 204 files (183 at the top level and 21 in `scripts/frontier/`). The two `.json` data files there are not scripts.
2. **Entry points.**
   - Every script named in the `GATES` list (`scripts/check-all.mjs:16-97`).
   - Every script named in a `package.json` script (`package.json:15-35`).
   - Every script named in a `run:` step of `.github/workflows/ci.yml` and `.github/workflows/ci-optional.yml`.
3. **Edges.** From each reached script, the walk follows:
   - static and dynamic relative imports;
   - `scripts/<name>.mjs` path literals;
   - quoted `./<name>.mjs` literals (used by `fork`, `spawn` and `new URL`).

   A script also counts as reached when a package test under `packages/*/test/` or `apps/*/test/` names its path. The `unit tests` and `system tests` gates run those tests through `npm test` and `npm run test:system` (`package.json:19`, `:22`).
4. **Run-time paths.** Some package tests build the script path from pieces, which the literal walk cannot see. Step 6's per-name search found six such scripts. They are run by the `unit tests` gate and are **not listed**; see "Reached only through a run-time path" below.
5. **Manual review of weak edges.** The walk reached three scripts only through a literal. Each was checked by hand:
   - `scripts/cli-snapshot.synthetic.mjs` is preloaded by the `cli` gate (`scripts/cli-check.mjs:35`). It counts as reached.
   - `scripts/frontier/store-worker.synthetic.mjs` is forked by `scripts/frontier/store-durability.synthetic.test.mjs:19`, which `npm test` runs. It counts as reached.
   - `scripts/validator-send.mjs` is named in printed instructions of the `validator` gate (`scripts/validator.mjs:49`, `:53`, `:79`), which does not run it. But `scripts/verify-chain.mjs:91` runs it (`run("node", ["scripts/validator-send.mjs", ...])`), and `npm run verify:chain` (`package.json:30`) runs `verify-chain.mjs`. So a `package.json` script reaches it and it is **not listed** (see "Out of scope but worth knowing").
6. **Per-row evidence.** For each candidate script, `git grep -n -F <basename>` ran over the whole tree, excluding the script itself. Every hit outside `docs/` was read by hand; the evidence column names where else the name appears. For the 25 listed scripts, no hit runs or imports the script from a gate, a workflow, `package.json`, or code that a gate runs. Most hits are prose in `docs/`, finding locations in the audit registers (`docs/audit/findings.json`, `docs/audit/R3-FINDINGS.json`), code comments, or file names that only contain the script's name.
7. **Result.** 179 scripts are reached and 25 are not. The 25 are listed below.

**Text inventories are not references.** Some gates read every file under `scripts/` as text, but they never execute it:
- The privacy data map digests each script (`scripts/privacy-data-map.mjs:129`) into `docs/privacy-data-map.md`.
- The review attack surface lists each script (`scripts/review-surface.mjs:271`) in `docs/review/attack-surface.md`.
- The secret, licence and forbidden-source scans read every file.

In the table, "inventories" means these two generated documents.

**Out of scope but worth knowing.** Three scripts are reached only through a `package.json` script that no gate or workflow calls:
- `scripts/verify-chain.mjs` (`npm run verify:chain`, `package.json:30`)
- `scripts/validator-send.mjs`, run by `scripts/verify-chain.mjs:91`. It builds, signs and sends a launch to a local validator and refuses any `--url` that is not a literal loopback address (`scripts/validator-send.mjs:12`, `:31`, `:67`).
- `scripts/gate-timings.mjs` (`npm run timings`, `package.json:32`)

By the item's definition ("no `package.json` script references it"), they are not listed.

**Reached only through a run-time path.** Six scripts are run by the `unit tests` gate (`npm test` runs `packages/eval/dist/test/*.test.js`, `package.json:19`), with the network mocked and a temporary label file. The test builds each path from pieces, so a literal search for `scripts/<name>.mjs` misses them. They are not listed in the register, but in normal manual use they read public data and write the tracked `labels.jsonl`:

| Path | Run by | Manual use |
| --- | --- | --- |
| `scripts/label-capture.mjs` | `packages/eval/test/capture-provider.test.ts:45`, `:67` (fetch mocked) | public read (DexScreener); appends to `labels.jsonl` |
| `scripts/label-decay.mjs` | `packages/eval/test/capture-provider.test.ts:45`, `:67` (fetch mocked) | public read (DexScreener); rewrites `labels.jsonl` |
| `scripts/sample-launchlab.mjs` | `packages/eval/test/sampler-provider.test.ts:81`, `:97`, `:113` | public read (mainnet-beta RPC); appends to `labels.jsonl` |
| `scripts/sample-launchpads.mjs` | `packages/eval/test/sampler-provider.test.ts:81`, `:101` | public read (mainnet-beta RPC); appends to `labels.jsonl` |
| `scripts/sample-pools.mjs` | `packages/eval/test/sampler-provider.test.ts:81`, `:105` | public read (GeckoTerminal, DexScreener); appends only with `--write` |
| `scripts/sample-pump-launches.mjs` | `packages/eval/test/sampler-provider.test.ts:81`, `:109` | public read (mainnet-beta RPC); appends to `labels.jsonl` |

**Limits of the method.** This is a static walk plus a per-name search. A script path built at run time from pieces is found only if the script's name still appears as text somewhere. The walk also does not prove that a listed script is unused, only that no gate, workflow or `package.json` script reaches it.

## Observed runs

Five offline scripts were run on this worktree after `npm run build` (Node 22, 9 Dec 2026). No other script was run: every network, devnet or localnet row below was read from source only and is **unverified** as to current behaviour.

| Command | Result |
| --- | --- |
| `node scripts/launchpad-harness.mjs` | exit 1: scenario `community-announcement` fails with "Owner decision Q05 pending" when `BARK_FRONTIER_PROFILE` is unset |
| `BARK_FRONTIER_PROFILE=test node scripts/launchpad-harness.mjs` | exit 0 |
| `node scripts/frontier/f2-parity.synthetic.mjs` | exit 1: "Frontier profile unset; set BARK_FRONTIER_PROFILE explicitly" |
| `BARK_FRONTIER_PROFILE=test node scripts/frontier/f2-parity.synthetic.mjs` | exit 0 |
| `BARK_FRONTIER_PROFILE=test node scripts/frontier/f15-calibration.synthetic.mjs` | exit 0 |
| `node scripts/benchmark-dryrun.mjs` | exit 0, about 0.2 s, every line labelled synthetic |
| `BARK_FRONTIER_PROFILE=test node scripts/frontier/launchlab-observed.mjs` | exit 0 (offline review of committed recorded fixtures) |

The documented harness commands in `docs/frontier/anti-snipe-mev.md:479-480` do not set the profile. This is the kind of drift a script outside the gate graph collects without anyone noticing.

## Register

Classes:
- **manual tool**: run by a person for research, demos or evidence; needs inputs or network that CI does not have.
- **devnet-only**: refuses to run unless the profile and cluster are devnet.
- **localnet-only**: talks only to a loopback validator.
- **gate candidate**: offline and deterministic enough that a gate could run it.

Network use:
- **none**
- **devnet**: public devnet RPC
- **localnet**: loopback validator
- **public read**: unauthenticated public HTTP API or public mainnet-beta RPC, read only

| Path | What it does | Class | Network use | Evidence that no gate references it |
| --- | --- | --- | --- | --- |
| `scripts/audit-sample.mjs` | Writes a blind 30-record audit sheet and a separate answer key from `labels.jsonl` (`scripts/audit-sample.mjs:3`, `:27-28`). With the default `--out docs/audit` (`scripts/audit-sample.mjs:20`, `:25-28`) it overwrites the tracked `docs/audit/labels-audit-sheet.jsonl` and `docs/audit/labels-audit-key.jsonl`; run it with `--out <scratch dir>`. | manual tool | none | Not reached. Name appears only in the inventories, `docs/audit/2026-12-FIX-REVIEW.md:90` and `docs/audit/parts/03-surface.md:256`. |
| `scripts/backfill-demo.mjs` | Drives the backfill loop twice against a fake provider, keeping state in `/tmp` (`scripts/backfill-demo.mjs:3-6`, `:16`). | manual tool | none | Not reached. Docs only: `docs/recon/stream-benchmark.md:104`, `docs/handoff/wave2-20-audit-durability-replay.md:132`, the inventories, audit notes. |
| `scripts/benchmark-dryrun.mjs` | Synthetic end-to-end run of the benchmark path (generated store and labels, real join, audit, split and thresholds) (`scripts/benchmark-dryrun.mjs:3-10`). | gate candidate | none | Not reached. Docs only: `docs/benchmark-dryrun.md:7`, `docs/handoff/wave2-22-audit-analytics-chronology.md:219`, the inventories. Observed exit 0 (above). |
| `scripts/fetcher-demo.mjs` | Fetcher module for `scripts/serve.mjs --fetcher`; emits three synthetic transactions once (`scripts/fetcher-demo.mjs:2-7`). Not runnable on its own. | manual tool | none | Not reached. Docs only: `docs/serve.md:37`, `docs/runbooks/indexer.md:19`, the inventories. |
| `scripts/frontier/devnet-meteora.mjs` | Read-only Meteora IDL qualification probe against devnet (`scripts/frontier/devnet-meteora.mjs:1`, `:12-13`). | devnet-only | devnet | Not reached. Docs only: `docs/handoff/astra-A08-f6-meteora-plans.md:29`, `:39`, `docs/handoff/astra-A12-f7-liquidity-controller.md:13`, the inventories. |
| `scripts/frontier/devnet-wallet.mjs` | Devnet wallet qualification rehearsal; the RPC sees only genesis and validity reads, and the wallet is synthetic (`scripts/frontier/devnet-wallet.mjs:1-2`, `:11`, `:13`). | devnet-only | devnet | Not reached. Docs only: `docs/handoff/astra-A11-f9-wallet-signing.md:24`, the inventories. |
| `scripts/frontier/f15-calibration.synthetic.mjs` | Offline curve calibration over the generated parity corpus (`scripts/frontier/f15-calibration.synthetic.mjs:1-2`, `:9-12`). | gate candidate | none | Not reached. Docs only: `docs/handoff/astra-A17b-f15-slices-synthetic.md:48`, `docs/audit/R3-REVIEW-G11-frontier.md:166`, `docs/audit/R3-FINDINGS.json:1005`. Observed exit 0 with `BARK_FRONTIER_PROFILE=test`. |
| `scripts/frontier/f2-parity.synthetic.mjs` | Offline synthetic parity report over the recorded corpus lane; sets exit 1 on any non-pass (`scripts/frontier/f2-parity.synthetic.mjs:7-11`). | gate candidate | none | Not reached. Docs only: `docs/frontier/F1-POLICY-COMPARISON.md:47`, `docs/packages/frontier-curve/README.md:27`, `docs/audit/R3-REVIEW-G7a.md:67`, `docs/audit/R3-FINDINGS.json:384`. Observed exit 0 with `BARK_FRONTIER_PROFILE=test`, exit 1 without. |
| `scripts/frontier/launchlab-observed.mjs` | Offline review of the recorded LaunchLab fixtures by default; `--capture` re-reads the finalized locators from devnet (`scripts/frontier/launchlab-observed.mjs:1`, `:23`, `:115`). | gate candidate (offline mode); `--capture` is devnet-only | none by default; devnet with `--capture` | Not reached. No code runs it; outside `docs/` the name appears only inside a file name (a handoff link in `scripts/frontier-gates.mjs:56`). Docs: `docs/frontier/F6-LAUNCHLAB-OBSERVED.md:37`, `:45`, `docs/handoff/astra-A31-f6-launchlab-observed-roles.md:28`, the privacy inventory. Observed exit 0 offline with `BARK_FRONTIER_PROFILE=test`. |
| `scripts/frontier/localnet-wallet.mjs` | Starts a private loopback `solana-test-validator`, funds a freshly generated test key in genesis, and runs exact signed simulations; no send (`scripts/frontier/localnet-wallet.mjs:1-2`, `:16-17`, `:27-28`, `:82-92`). | localnet-only | localnet | Not reached. Docs only: the inventories. `package.json` `test:localnet` (`package.json:34`) does not name it. |
| `scripts/frontier/meteora-probe.mjs` | Read-only devnet probe of the Meteora program IDLs; writes a dated recorded fixture into `packages/frontier-solana/test/fixtures/recorded/devnet/` (`scripts/frontier/meteora-probe.mjs:1`, `:15`, `:81`, `:91-97`). Running it changes tracked fixture files. | devnet-only | devnet | Not reached. No code runs it; outside `docs/` the name appears only inside a file name (the recorded fixture `meteora-probe.2026-12-05.json`, read by `scripts/frontier/meteora-diff.test.mjs:6`). Docs: `docs/frontier/F6-METEORA-IDL-DIFF.md:30`, `docs/handoff/astra-A08b-f6-meteora-idl-diff-report.md:27`, `:40`, `docs/audit/R3-FINDINGS.json:332`, the privacy inventory. |
| `scripts/frontier/r1-devnet-smoke.mjs` | Read-only smoke: checks the devnet genesis, then the API client's consent refusal against a fixture host; never opens a wallet (`scripts/frontier/r1-devnet-smoke.mjs:1`, `:9`, `:13`, `:21`). | devnet-only | devnet | Reached only by `scripts/frontier/r2-devnet-smoke.mjs:2`, which is itself unreached. Docs only: `docs/handoff/astra-A19-f12-r1-screens.md:33`, `:43`, `docs/env.md:109`, the attack-surface inventory. |
| `scripts/frontier/r2-devnet-smoke.mjs` | Runs the r1 devnet guard, then synthetic marketplace reads against a loopback fixture server (`scripts/frontier/r2-devnet-smoke.mjs:1-2`, `:8`, `:12-15`). | devnet-only | devnet (genesis read) plus loopback fixture | Not reached. Docs only: `docs/handoff/astra-A20b-f12-r2-appeal-pending.md:46`, `docs/handoff/astra-A20-f12-r2-screens.md:32`, the attack-surface inventory. |
| `scripts/frontier/raydium-parity.mjs` | Read-only per-signature capture for Raydium LaunchLab or CPMM on devnet; prints a replayable projection (`scripts/frontier/raydium-parity.mjs:1`, `:10-12`, `:42-43`). | devnet-only | devnet | Not reached. Docs only: `docs/handoff/astra-A09b-f6-raydium-partial.md:37`, `docs/audit/R3-REVIEW-G7a.md:12`, the attack-surface inventory. |
| `scripts/frontier/sdk-quotes.synthetic.mjs` | Offline fixture generator; needs the two pinned SDK archives and `bn.js` in a supplied directory, and runs only the named MIT arithmetic (`scripts/frontier/sdk-quotes.synthetic.mjs:1-2`, `:14-23`). | manual tool | none | Not reached. Docs only: `docs/audit/R3-REVIEW-G7a.md:13`, the inventories. Needs archives that CI does not hold. |
| `scripts/launchpad-harness.mjs` | Local synthetic launchpad scenario runner; config may be swapped for another synthetic file (`scripts/launchpad-harness.mjs:2`, `:9-10`). | gate candidate | none | Not reached. No code runs it; outside `docs/` the name appears only inside a file name (a link to `docs/launchpad-harness.md` in `packages/harness/README.md:38`). Docs: `docs/frontier/anti-snipe-mev.md:479-480`, `docs/audit/R3-REVIEW-G4.md:135`, `docs/audit/R3-REVIEW-G5.md:118`. Observed exit 1 with the profile unset, exit 0 with `BARK_FRONTIER_PROFILE=test`. |
| `scripts/matrix-offline.mjs` | Recomputes the per-cohort detector matrix from a signal cache in `/tmp`; never fetches (`scripts/matrix-offline.mjs:3-9`, `:73`). | manual tool | none | Not reached. Outside `docs/`, only a code comment names it (`packages/eval/src/holdout.ts:6`). Docs: the recon instructions that run it (`docs/recon/reproduce.md:33-34`, `docs/recon/resume-checkpoint.md:59`), audit finding locations (`docs/audit/findings.json:1393-1394`, `docs/audit/2026-12-AUDIT.md:1084`), the inventories. Its default cache is the `/tmp` file that `score-signals.mjs` writes (`scripts/matrix-offline.mjs:25`, `scripts/score-signals.mjs:28`); `docs/recon/reproduce.md:33-34` passes the committed `docs/evidence/signals-cache.jsonl` instead. |
| `scripts/score-authorities.mjs` | Scores a mint and freeze authority detector, up to 100 labelled mints per `getMultipleAccounts` and one `getAccountInfo` for each mint a batch does not clearly answer (`scripts/score-authorities.mjs:3-8`, `:18`, `:22`). | manual tool | public read (mainnet-beta RPC) | Not reached. Docs only: the inventories, `docs/audit/parts/03-surface.md:256`. |
| `scripts/score-combined.mjs` | Scores concentration, owner count and their union in one account scan (`scripts/score-combined.mjs:3-7`, `:15`, `:24`). | manual tool | public read (mainnet-beta RPC) | Not reached. Docs only: `docs/recon/stratified-scoring.md:140`, the inventories. |
| `scripts/score-holders.mjs` | Scores a top-ten holder concentration detector from both token programs (`scripts/score-holders.mjs:3-8`, `:16`, `:27`). | manual tool | public read (mainnet-beta RPC) | Not reached. Docs only: the inventories, audit read lists. |
| `scripts/score-labels.mjs` | Scores the always-rug baseline detector on `labels.jsonl`, per source and pooled (`scripts/score-labels.mjs:3-7`, `:19`). | manual tool | none | Not reached. Docs only: `docs/recon/stratified-scoring.md:34`, the inventories. |
| `scripts/score-owner-count.mjs` | Scores a distinct-owner-count detector, two RPC calls per mint (`scripts/score-owner-count.mjs:3-7`, `:15`, `:25`). | manual tool | public read (mainnet-beta RPC) | Not reached. Docs only: the inventories, audit read lists. |
| `scripts/score-queue.mjs` | Writes the unscored-mint queue from `docs/evidence/matrix-172.json` to a `/tmp` file (`scripts/score-queue.mjs:3`, `:12-13`, `:19`). | manual tool | none | Not reached. Docs only: `docs/recon/reproduce.md:64`, `:68`, `docs/recon/resume-checkpoint.md:58`, `docs/recon/final-report.md:99`, the inventories. |
| `scripts/score-signals.mjs` | Scores holder signals over the current labels, resumably, caching each result to a JSONL file (`scripts/score-signals.mjs:3-8`, `:19`, `:34`, `:82`). | manual tool | public read (mainnet-beta RPC) | Not reached. Docs only: `docs/recon/resume-checkpoint.md:58`, audit finding locations (`docs/audit/findings.json:1395-1396`), the privacy inventory. |
| `scripts/verify-meteora-idls.mjs` | Optional offline provenance check of the two pinned Meteora SDK tarballs supplied in a directory; installs and runs nothing (`scripts/verify-meteora-idls.mjs:3-5`, `:14-21`). | manual tool | none | Not reached. Imported only by two listed, unreached scripts (`scripts/frontier/meteora-probe.mjs:12`, `scripts/frontier/sdk-quotes.synthetic.mjs:10`). Docs: `docs/recorded-corpus.md:167`, `docs/audit/R3-REVIEW-G7a.md:101`, `docs/handoff/VERIFY-24-29.md:70`, the inventories. Needs tarballs that CI does not hold. |

Totals (25 rows):
- By class: manual tool 13, devnet-only 6, localnet-only 1, gate candidate 5. `launchlab-observed.mjs` is counted as a gate candidate; its `--capture` mode is devnet-only.
- By network use (default mode): none 13, devnet 6, localnet 1, public read 5. With `launchlab-observed.mjs --capture`, 7 scripts can reach devnet.

## Notes for owners and reviewers

- **Mainnet public reads.** Eight scripts under `scripts/` read public mainnet-beta data when a person runs them:
  - listed in the register: `score-authorities`, `score-combined`, `score-holders`, `score-owner-count`, `score-signals`;
  - not listed, because the `unit tests` gate runs them with the network mocked (see "Reached only through a run-time path"): `sample-launchlab`, `sample-launchpads`, `sample-pump-launches`.

  They are read-only, which 6 Dec #4 allows. None of them checks the `BARK_MAINNET_READ` opt-in from 7 Dec Q8: `git grep -l BARK_MAINNET_READ -- scripts` names none of them. Q8 is worded for the CLI. Whether it should also cover these research scripts is not decided here. Nothing was changed.
- **Scripts that write tracked files.** These scripts change files that git tracks when a person runs them with their defaults or with the flag named below. Six are the run-time scripts above, which the tests point at a temporary file; `audit-sample`, `matrix-offline` and `frontier/meteora-probe` are listed in the register. Any script that takes an output path, such as `score-queue --out` or `score-signals --cache`, also writes a tracked file if a person points it at one.
  - `label-capture`, `sample-launchlab`, `sample-launchpads` and `sample-pump-launches` append to `labels.jsonl` by default.
  - `sample-pools` appends to `labels.jsonl` only with `--write`.
  - `label-decay` rewrites `labels.jsonl`.
  - `audit-sample` overwrites `docs/audit/labels-audit-sheet.jsonl` and `docs/audit/labels-audit-key.jsonl` with its default `--out docs/audit` (`scripts/audit-sample.mjs:20`, `:25-28`). A person fills that sheet in place (`docs/recon/label-audit-protocol.md:18`, `docs/recon/resume-checkpoint.md:60`), so a default run wipes any verdicts entered there, and verdicts that were never committed leave no diff to review. Run it with `--out <scratch dir>`.
  - `matrix-offline` writes only with `--json <path>`; `docs/recon/resume-checkpoint.md:59` points it at the tracked `docs/evidence/matrix-172.json`.
  - `frontier/meteora-probe` writes a fixture under `packages/frontier-solana/`.

  Run them in a scratch clone, or review the diff before any commit.
- **Signing.** Only one listed script signs: `frontier/localnet-wallet`, which signs simulations only and has no send method. (`validator-send`, which signs and sends to loopback only, is not listed because `npm run verify:chain` runs it.)

  No listed script sends to devnet or mainnet (source reading only; **unverified** by execution).
- **Gate candidates.** These five could become gates in a later item:
  - `benchmark-dryrun`
  - `launchpad-harness`
  - `frontier/f2-parity.synthetic`
  - `frontier/f15-calibration.synthetic`
  - `frontier/launchlab-observed` (offline mode)

  Each would need its profile set explicitly (`BARK_FRONTIER_PROFILE=test`), a timing check, and its own review. This register adds none of them to `GATES`.

Same-model review only; not an audit; nothing here is cleared for real funds.
