# Devnet end-to-end rehearsal (capped wallet): specification

> **Status: spec only; nothing was run; devnet only; same-model review is not an audit.**
> Queue item `devnet-01-e2e-rehearsal-spec`, written 8 Dec 2026. No command below was executed on localnet or devnet. No wallet, key, keypair file, `.env` file or airdrop was touched or read. Nothing here clears anything for mainnet or real funds. Those still need the outside security audit and Charlie's approval (7 Dec 2026 16:44 #2).

| Fact | Value |
| --- | --- |
| Source read | bark-recon `origin/frontier/round3b-2026-12` at `f4209ac08667b644118b28e6a66bfbc9eb9bb023`. Read from the local clone on netcup with `git show`, `git ls-tree` and `git grep` only: not fetched, not checked out, not built, not run. |
| Existing assets reused | **19** (section 2) |
| Future script | `scripts/frontier/devnet-e2e-rehearsal.mjs`. Dry run by default. A real devnet send needs the explicit `--send` flag. Implemented by the held item `devnet-02-e2e-rehearsal-script`. |
| Fee configuration | 0% Bark fees, as configuration only (owner decision 7 Dec 2026 23:15, queue question Q13 (a)). No fee code changes. |
| Wallet | Capped devnet test wallet: start at 5 SOL, cap at 10 SOL, no auto top-up (6 Dec #3). Keypair referenced only through `BARK_DEVNET_KEYPAIR`. |

Paths in this document are bark-recon paths. After the bark-recon → BLOOM import they move under the import layout chosen in [IMPORT-PLAN.md](../recon-import/IMPORT-PLAN.md).

**Two numbering schemes.** "Queue Q13" means Charlie's 7 Dec 23:15 queue answer: 0% fees for this rehearsal. "Recon Q13" means bark-recon register question `Q13`, the UI question checked by `r1-devnet-smoke.mjs`. They are unrelated.

## 1. What matters most

1. **No devnet send path exists today.** Every devnet asset in bark-recon is read-only, or it is blocked before signing:
   - `r1-devnet-smoke.mjs`, `devnet-meteora.mjs` and `program-drift.mjs` only read.
   - `devnet-wallet.mjs` asserts that Q05 blocks signing (0 signs, 0 simulations, 0 dispatches).
   - The only devnet signer, `loadDevnetSigner` in `packages/frontier-gates/src/keys.ts`, can sign **off-chain messages only**. Its own comment says the domain prefix "prevents this operation from signing a transaction".
   - Every effectful frontier path calls `requireDecision`, which always throws ("G6 is open").

   The localnet steps (L1–L2) and the read-only devnet steps (D0–D4) can run on today's code. The devnet launch, buy, sell, migration, claim and recovery steps (D5–D11) need new code that signs and sends transactions. That is money, wallet and on-chain work: CRITICAL review tier, Fable 5.2, and Charlie's named sign-off.
2. **Zero fees make the claim step empty.** With 0% Bark fees (queue Q13 (a)) nothing accrues to a creator claim. The claim step can only rehearse the zero-amount path (section 3, D10).
3. **Config A graduation cannot happen on a capped wallet.** The 25k net quote target cannot be reached with at most 10 devnet SOL. Migration needs either a devnet-scaled curve that is disclosed as scaled, or the step is recorded as `unsupported` (never as a pass).
4. **Recording recon answers would break the existing smoke.** `r1-devnet-smoke.mjs` calls `requireAssumption` for recon Q13 and Q05. Once the decisions-01 follow-up records either question as answered, those calls throw and the smoke stops working (see [QUESTION-ANSWER-MAP.md](../recon-import/QUESTION-ANSWER-MAP.md), point 2).

## 2. Inventory of existing assets

Network column: **none** = offline; **localnet** = private loopback validator; **devnet (read)** = public devnet RPC, read methods only.

| # | Asset | What it does | Network | Owner decision or frontier fence it checks | Evidence it writes |
| --- | --- | --- | --- | --- | --- |
| 1 | `packages/frontier-localnet` (`harness.localnet.ts`, `selection.ts`) | Starts a loopback validator with a private temporary ledger, pins genesis from the ledger's own genesis file, provides `mint`, `token` and an in-memory `signer`. | localnet | `BARK_LOCALNET` must equal `1`. Profiles other than `test` throw `OwnerDecisionPending`. Missing validator gives `ToolchainUnavailable`. G7 infrastructure review open. | Session `evidence` object (genesis, validator build, profile, synthetic label), returned to callers. |
| 2 | `npm run test:localnet` | Runs, in order: `frontier-localnet/test/self.localnet.mjs`, `programs/bark-liquidity-controller/test.localnet.sh`, `frontier-migration/test/handoff.localnet.mjs`, `frontier-liquidity/test/deploy-dry-run.localnet.mjs localnet`, `frontier-localnet/test/signing.localnet.mjs` (node test), `frontier-settlement/test/settlement.localnet.mjs`. | localnet | `BARK_LOCALNET=1`, profile `test` (CI runs it in `ci-optional.yml`). | Stdout JSON lines from each driver; see rows 3–6 and 8. |
| 3 | `packages/frontier-localnet/test/self.localnet.mjs` | Free localnet airdrop of 1 SOL to an in-memory signer, reset, checks that the new genesis differs and the old session is dead. | localnet | Exits `2` with `blocked: toolchain` if no validator. | One stdout JSON line: session evidence plus `fundedGenesis` and `resetVerified:true`. |
| 4 | `programs/bark-liquidity-controller/test.localnet.sh` (A12b) | Builds the controller from repository C sources and runs the controller corpus. | localnet | Needs a C compiler, Solana CLI and platform-tools LLVM (`SBF_LLVM_BIN`). | Stdout only. |
| 5 | `packages/frontier-migration/test/handoff.localnet.mjs` | F8/F7 migration handoff on loopback: program, state, vault, successor, worker. | localnet | Test profile. | Full trace to a `0600` temp file `…/fixtures/localnet/f7-f8.localnet.json`. The `--record` option also writes the in-repo fixture (`docs/frontier/F7-AUDIT-PACKET.md`). |
| 6 | `packages/frontier-liquidity/test/deploy-dry-run.localnet.mjs` | Installs the controller at genesis and attests the sealed program before any admission. | localnet | Test profile. | Stdout JSON: evidence, program, programData, slot, deployed SHA-256. |
| 7 | `packages/frontier-settlement/test/settlement.localnet.mjs` | Fixture-funded Option 3 settlement mechanics on a fresh genesis. | localnet | `BARK_LOCALNET=1`; the localnet fee destination is deny-by-default outside localnet. | Stdout JSON receipt; contract labelled `synthetic:true, profile:"test", mode:"simulation"`. |
| 8 | `packages/frontier-localnet/test/signing.localnet.mjs`, `wallet.localnet.mjs` | F9 interactive authorisation: denial consumes the attempt, edited or swapped bytes fail before signing, the approved message lands once, balances reconcile, blockhash expiry. Includes "devnet genesis refused before wallet handoff". | localnet | Test profile. | Node test diagnostic JSON: evidence, counts, amount. |
| 9 | `scripts/frontier/localnet-wallet.mjs` | Own loopback validator; exact signed **simulations** of legacy and v0 transfers. It has no send method. **Not** part of `test:localnet`. | localnet | Profile must be `test`; `requireCluster(…, "localnet", genesisPin)`. | Stdout lines only. |
| 10 | `scripts/frontier/r1-devnet-smoke.mjs` | Verifies the devnet genesis on `https://api.devnet.solana.com`, then checks that the buy consent endpoint returns `501 frontier-pending`. Opens no wallet and accepts no RPC override. | devnet (read) | `requireDecision("Q13")` (line 9) unless `NODE_ENV` is not `production`, profile is `devnet` and `BARK_FRONTIER_F12=devnet`. `requireAssumption` for `ASSUME-Q13-NIGHT-ORCHARD-DARK` and `ASSUME-Q05-DENY-EFFECTFUL`. `requireCluster(…, "devnet")`. | One stdout line: "Devnet genesis verified. Buy unavailable pending F3 consent and F4 reconciliation." |
| 11 | `scripts/frontier/r2-devnet-smoke.mjs` | Imports row 10, then reads the synthetic marketplace catalogue from a loopback fixture server. | devnet (read) + loopback | Same as row 10. | Stdout line. Reads are synthetic. |
| 12 | `scripts/frontier/devnet-wallet.mjs` | Devnet genesis and `isBlockhashValid` reads; runs the F9 `rehearse` gate on a synthetic fixture and asserts that Q05 blocks it. | devnet (read) | Profile `devnet`; `requireCluster`; asserts `OwnerDecisionPending /Q05/` and 0 signs, 0 simulations, 0 dispatches. | Stdout line: "Q05 blocked the wallet rehearsal before signing." |
| 13 | `scripts/frontier/devnet-meteora.mjs` | Fetches the published Meteora DBC (`dbcij3…`, IDL 0.2.2) and DAMM v2 (`cpamdp…`, IDL 0.2.5) IDLs with `anchor idl fetch` and compares their sorted-JSON SHA-256 with the SDK pins. | devnet (read) | Profile `devnet` plus `BARK_FRONTIER_F06=devnet`; `requireCluster`; `requireAssumption("ASSUME-Q01-CANDIDATE-PATHS")`. G7 open. | Stdout JSON per program (`idlMatches`). Exit 1 with `UnqualifiedDeployment` on a mismatch. |
| 14 | `scripts/program-drift.mjs` (runbook `docs/runbooks/program-drift.md`) | Report-only observation of pinned program deployments (loader, programdata, IDL). No transaction methods, wallets or keys. | none by default; devnet (read) with `BARK_DRIFT_ENABLED=1` | Mainnet reads need `BARK_MAINNET_READ=1` **and** `BARK_DRIFT_MAINNET_READ=1`; neither is set here. | JSON report on stdout. |
| 15 | `scripts/devnet-programs.mjs` | Candidate program and IDL facts (DBC, DAMM v2 discriminators). Its header says it is "not a runtime allowlist". | none | None. | None. |
| 16 | `packages/frontier-e2e` (`docs/frontier/E2E-SYNTHETIC.md`) | Synthetic curve → F3 → F4 → F5/F8 → claim composition, in-memory authorities, seven restart cuts. | none | Test profile; all evidence `synthetic`, zero G7/G8 evidence. | In-process history frames, labelled synthetic. |
| 17 | `packages/frontier-gates` (`cluster.ts`, `keys.ts`, `profile.ts`, `flags.ts`, `decisions.ts`) | The shared fences. `requireCluster` refuses the mainnet genesis and accepts devnet only by the hash `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. `loadDevnetSigner` requires profile `devnet` and an absolute path equal to `BARK_DEVNET_KEYPAIR`, outside the repository, a regular file with one link, opened `O_NOFOLLOW`, public key not in `docs/frontier/denied-public-keys.json`. `BARK_FRONTIER_PROFILE` accepts only `test`, `localnet` and `devnet`. | none | `requireDecision` always throws. `requireAssumption` admits an assumption only while its question is `unanswered`. | None. |
| 18 | `docs/frontier/R1-DEVNET-FLOW.md`, `docs/frontier/LOCALNET.md` | R1: what a later devnet buy needs (bound quote, admitted program, wallet binding, reconciliation; "a missing result stays unknown"; no secret or signed material in logs). LOCALNET: runbook, Agave 2.3.13 works and 4.x needs io_uring; A12b devnet deployment rent **estimate** 52,067,760 lamports plus buffer rent and fees. | none | G7, G8, G9, G10 open. | None. |
| 19 | `docs/frontier/STOP-TAXONOMY.md` | Stop classes: process, test-contract, boundary, toolchain, evidence, decision, timeout. | none | None. | None. Used for the stop classes in section 5. |

## 3. Rehearsal sequence

### 3.1 Conventions for every step

- **Run id.** `RUN=devnet-e2e-<UTC yyyymmddThhmmZ>`, fixed at the start of the run.
- **Evidence root.** `EVID=$HOME/bark-evidence/devnet-e2e/$RUN`, an absolute path **outside every repository**. Files are created with mode `0600` and the exclusive-create `wx` flag. An existing file is never overwritten. Raw evidence is never committed. A redacted summary may be committed later (owner decision OD9).
- **Labels.** Every evidence file name ends in `.localnet.json` or `.devnet.json`. Every record carries:
  - `cluster`, `genesis`, `profile`;
  - `label: "devnet rehearsal: not production, not qualification evidence"` (localnet: `"localnet rehearsal: synthetic"`);
  - `synthetic` (true for fixture-funded values);
  - `observedAt` (UTC), `slot`, `commitment`;
  - `rpc` (endpoint root, never a URL with a key);
  - `sourceCommit` (repository SHA of the script);
  - `runId`;
  - `planSha256`, `planApproved` and `planWarnings` (the plan's Money 15 A warnings from section 4.2, the same text the run prints; an empty list when the plan has none).
- **Never record:** key bytes, keypair paths, seed phrases, environment dumps, or signed transaction bytes that were not sent (R1-DEVNET-FLOW: "Keep any secret or signed material outside logs and artifacts"). Landed transaction signatures are public and are recorded.
- **Unknown stays unknown.** A missing or unreadable result is recorded as `unknown` or `unavailable`, never as success or zero.
- **No step retries a send.** A failed or ambiguous send goes to the stop path. It never goes to a retry loop.
- **Order.** Steps run in order. A stop at any step ends the run; later steps are not attempted. They are recorded as `not-run`.
- **Network.** Every devnet read and send goes only to `https://api.devnet.solana.com` with `redirect: "error"` (the endpoint the existing scripts hard-code). Environment overrides of the RPC URL are refused.

The commands below assume a built workspace (`npm ci && npm run build` from the bark-recon root, or its post-import equivalent). Nothing in this document was run.

### 3.2 Phase L: localnet

#### L1. Localnet suite

- **Command:** `BARK_FRONTIER_PROFILE=test BARK_LOCALNET=1 BARK_VALIDATOR_BIN=<absolute path to solana-test-validator 2.3.x> npm run test:localnet 2>&1 | tee "$EVID/L1-test-localnet.localnet.log"`
- **Preconditions:**
  - Workspace built.
  - Agave 2.3.x validator, C compiler, Solana CLI and platform-tools LLVM present.
  - `BARK_DEVNET_KEYPAIR` **unset** (localnet uses in-memory signers only).
  - `BARK_MAINNET_READ` unset.
- **Expected result:**
  - Exit `0`.
  - The self test prints `resetVerified:true`.
  - The controller corpus passes.
  - The handoff, deploy dry run and settlement drivers print their JSON.
  - The F9 signing tests all pass, including "devnet genesis refused before wallet handoff".
- **Evidence:** `$EVID/L1-test-localnet.localnet.json`. The future script extracts every stdout JSON line into an array and adds the run conventions. Keep the raw `.log` beside it.
- **Stop condition:**
  - Any non-zero exit.
  - Exit `2` / `blocked: toolchain` (stop class: toolchain).
  - A genesis mismatch.
  - Any JSON line without the test profile or the synthetic label.

#### L2. Localnet exact-signed simulation

- **Command:** `BARK_FRONTIER_PROFILE=test node scripts/frontier/localnet-wallet.mjs <absolute path to solana-test-validator> 2>&1 | tee "$EVID/L2-localnet-wallet.localnet.log"`
- **Preconditions:** L1 passed. Ports 20781–20860 are free on loopback.
- **Expected result:** for both `legacy` and `0`, "Pinned localnet … exact signed simulation and recipient check passed. Dispatch intent consumed in fixture." Exit `0`.
- **Evidence:** `$EVID/L2-localnet-wallet.localnet.json` (versions checked, fee per message, `dispatches`, recipient still empty).
- **Stop condition:**
  - Non-zero exit.
  - "Local validator did not start" (toolchain).
  - A recipient account that is non-empty after simulation (would mean a send happened).

#### L3. Dress rehearsal of the devnet steps on localnet

- **Command:** `BARK_FRONTIER_PROFILE=localnet BARK_LOCALNET=1 node scripts/frontier/devnet-e2e-rehearsal.mjs --target localnet --run-id "$RUN" --evidence-dir "$EVID" --plan <plan.json> --send`
- **Preconditions:**
  - L1 and L2 passed.
  - The future script exists and has passed its CRITICAL review.
  - On localnet, `--send` is allowed against the script's own private loopback validator only. Funding comes from the localnet faucet. The capped devnet wallet is not involved.
- **Expected result:**
  - Steps D5–D11 complete against localnet with the same plan file.
  - Every send reconciles.
  - The recovery drill reaches the expected verdicts (D11).
  - Exit `0`.
- **Evidence:** `$EVID/L3-<step>.localnet.json` per step, plus `$EVID/L3-summary.localnet.json`.
- **Stop condition:**
  - Any hard stop from section 5.
  - A localnet result that differs from the plan.
  - A step the script reports as `unsupported` on localnet that the plan marks as required.

**Gate to Phase D:** L1, L2 and L3 pass in the same run, and Charlie has approved the plan file (OD1).

### 3.3 Phase D: devnet

All Phase D commands use `BARK_FRONTIER_PROFILE=devnet`. **D0–D4 are read-only.** **D5–D11 send transactions** and need `--send` and `BARK_DEVNET_KEYPAIR`. Without `--send` the future script performs a dry run of the same step: it builds the unsigned message, runs `simulateTransaction` with `sigVerify:false`, and writes a `dry-run` record.

#### D0. Preflight (wallet rules, section 4)

- **Command:** `BARK_FRONTIER_PROFILE=devnet BARK_DEVNET_KEYPAIR=<absolute path outside every repository> node scripts/frontier/devnet-e2e-rehearsal.mjs --target devnet --preflight --run-id "$RUN" --evidence-dir "$EVID" --plan <plan.json>`
- **Preconditions:**
  - Phase L gate met.
  - The plan file is approved (OD1).
  - The pinned full wallet address is present in the script (OD10).
  - `BARK_MAINNET_READ` is unset or `0`.
- **Expected result:**
  - Checks W1–W6 all pass.
  - The script prints the public address, the balance in lamports, the plan total, the floor and the program allowlist.
  - No signature is produced.
  - Exit `0`.
- **Evidence:** `$EVID/D0-preflight.devnet.json` (genesis, address, balance, slot, plan digest, the plan's Money 15 A warnings as `planWarnings`, allowlist with program data slot and hash per program). A D0 that blocks or stops keeps the warnings in its record too.
- **Stop condition:** any of W1–W6 fails, or any hard stop S1–S12.

#### D1. Existing R1 devnet smoke

- **Command:** `BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F12=devnet node scripts/frontier/r1-devnet-smoke.mjs`
- **Preconditions:**
  - D0 passed.
  - No other `BARK_FRONTIER_F*` variable is set to a value other than `devnet` or `off` (`flags.ts` throws on that).
  - Recon Q13 and Q05 are still `unanswered` in `docs/frontier/decisions.json` (see section 1, point 4).
- **Expected result:** "Devnet genesis verified. Buy unavailable pending F3 consent and F4 reconciliation." Exit `0`.
- **Evidence:** `$EVID/D1-r1-smoke.devnet.json` (stdout line, exit code, observedAt).
- **Stop condition:**
  - `ClusterNotAllowed` (S1).
  - `OwnerDecisionPending` or "Assumption unavailable": stop class decision. Record it. Do not edit the register to get past it.

#### D2. Existing devnet wallet fence

- **Command:** `BARK_FRONTIER_PROFILE=devnet node scripts/frontier/devnet-wallet.mjs`
- **Preconditions:** D1 passed.
- **Expected result:** "Devnet genesis verified. Q05 blocked the wallet rehearsal before signing." with counts 0/0/0. Exit `0`.
- **Evidence:** `$EVID/D2-wallet-fence.devnet.json`.
- **Stop condition:**
  - Any non-zero exit.
  - Any count other than 0/0/0. A non-zero count would mean the fence leaked: stop class boundary, and notify Charlie.

#### D3. Venue IDL check

- **Command:** `BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F06=devnet node scripts/frontier/devnet-meteora.mjs`
- **Preconditions:** D2 passed. The `anchor` CLI is installed. Only needed if the plan uses the Meteora DBC → DAMM v2 path (OD3).
- **Expected result:** `idlMatches:true` for both pinned programs, then "Published IDLs match." Exit `0`. This is **not** executable parity; G7 stays open.
- **Evidence:** `$EVID/D3-venue-idl.devnet.json` (both stdout JSON rows).
- **Stop condition:** exit `1` / `UnqualifiedDeployment`. This is a detected program change (S3, 6 Dec #4): pause this integration.

#### D4. Program drift snapshot

- **Command:** `BARK_DRIFT_ENABLED=1 BARK_DRIFT_DEVNET_RPC_URL=https://api.devnet.solana.com/ node scripts/program-drift.mjs > "$EVID/D4-program-drift.devnet.json"`
- **Preconditions:**
  - D3 passed, or was skipped by plan.
  - `BARK_MAINNET_READ` and `BARK_DRIFT_MAINNET_READ` unset.
- **Expected result:** every program in the plan's allowlist is reported with the programdata slot and hash recorded in D0. No row reports drift.
- **Evidence:** `$EVID/D4-program-drift.devnet.json`.
- **Stop condition:**
  - Any drift, or any allowlisted program reported as unavailable (S3).
  - A report that includes mainnet rows (S9).

#### D5. Launch

- **Command:** `… devnet-e2e-rehearsal.mjs --target devnet --step launch --run-id "$RUN" --evidence-dir "$EVID" --plan <plan.json> --send` (same environment as D0)
- **Preconditions:**
  - D0–D4 passed in this run.
  - The wallet checks are re-run immediately before the send (W1–W6).
  - The fee configuration is 0% Bark fees.
  - The venue (OD3) and the devnet-scaled curve (OD4) are approved.
- **Expected result:**
  - One transaction creates the test mint and its curve pool.
  - The signer set is exactly {approved address, the fresh mint keypair generated for this step}.
  - It lands at `finalized`.
  - The debit is no more than the plan's launch budget.
  - The mint and pool accounts are read back with the expected owners.
- **Evidence:** `$EVID/D5-launch.devnet.json` (signature, slot, finalized status, program IDs invoked, pre/post lamports, mint, pool, plan budget vs actual debit, `fee config: 0% Bark`).
- **Stop condition:** S1–S12. In particular: an unknown program in the message (S2), an unexpected signer (S4), an ambiguous outcome (S5, go to D11 procedure), spend above budget (S6).

#### D6. Buy

- **Command:** `… --step buy --send`
- **Preconditions:**
  - D5 finalized and reconciled.
  - A bound quote with: amount in, minimum out, expiry (`lastValidBlockHeight`), all charges (Bark 0%; venue and network costs shown separately), recipient = approved address.
  - The quote is shown and confirmed by the operator once (one-use consent).
- **Expected result:**
  - Lands at `finalized`.
  - Tokens received ≥ minimum out.
  - SOL debit ≤ the quoted maximum.
  - The Bark fee leg equals 0.
- **Evidence:** `$EVID/D6-buy.devnet.json` (quote digest, consent time, signature, debits and credits per account, fee legs by payee).
- **Stop condition:**
  - S1–S12.
  - Received < minimum out.
  - Any non-zero Bark fee leg (stop class evidence: the 0% configuration was not applied).

#### D7. Sell

- **Command:** `… --step sell --send`
- **Preconditions:** D6 reconciled. Sell no more than the tokens bought in D6. Bound quote and one-use consent as in D6.
- **Expected result:** lands at `finalized`. SOL received ≥ minimum out. Token balance decreases by exactly the sold amount. The Bark fee leg equals 0.
- **Evidence:** `$EVID/D7-sell.devnet.json`.
- **Stop condition:** as D6.

#### D8. Migration (where supported)

- **Command:** `… --step migrate --send`
- **Preconditions:**
  - OD4 approved a devnet-scaled graduation target. Without it, the step records `unsupported` and the run continues to D9.
  - Buys up to the scaled target are inside the plan's budget.
- **Expected result:**
  - The curve reaches its scaled target.
  - The migration instruction runs on the admitted venue program.
  - The successor pool exists with the expected owner.
  - LP protection is recorded as observed or `unknown`; it is never assumed.
- **Evidence:** `$EVID/D8-migrate.devnet.json`, marked `devnet-scaled: not Config A`, or `{status:"unsupported", reason}`.
- **Stop condition:**
  - S1–S12.
  - The successor is not found at `finalized`.
  - Any deposit amount differs from the plan's prediction (stop class evidence).

#### D9. Receipt and reconciliation

- **Command:** `… --step receipt` (read-only; no `--send` needed)
- **Preconditions:** D5–D8 (or D8 `unsupported`) recorded.
- **Expected result:**
  - Every signature from this run is fetched at `finalized` and decoded.
  - The invoked programs match the allowlist.
  - The per-account deltas replay from the D0 opening balance to the current closing balance with no gap.
  - The cumulative spend is no more than the plan total.
- **Evidence:** `$EVID/D9-receipt.devnet.json` (one row per operation: signature, slot, finality, deltas, disposition `matched` / `unmatched` / `unknown`).
- **Stop condition:** any `unmatched` or `unknown` disposition (stop class evidence). Do not continue to D10.

#### D10. Claim (zero-amount drill under 0% fees)

- **Command:** `… --step claim --send`
- **Preconditions:** D9 all `matched`.
- **Expected result:**
  - The script reads the creator or beneficiary claim balance.
  - With 0% Bark fees it is 0.
  - The script records "nothing to claim" and **sends nothing**.
  - If a venue-side creator or LP claim is non-zero, it is claimed only if the plan lists it, and it reconciles.
  - An accrued claim too small to pay is preserved, not dropped (6 Dec #5).
- **Evidence:** `$EVID/D10-claim.devnet.json` (claim source, observed amount, action `none` or signature).
- **Stop condition:**
  - S1–S12.
  - A claim amount that is negative, unreadable or shown as 0 when unknown (stop class evidence; see `Z35` in [ZERO-FEE-CONFIG-INVENTORY.md](ZERO-FEE-CONFIG-INVENTORY.md)).

#### D11. "Outcome unknown" recovery drill

- **Command:** `… --step recovery-drill --send`
- **Preconditions:** D9 all `matched`. The drill amount is a small buy inside the plan's recovery budget.
- **Drill A, signed but not broadcast.**
  - The script signs a buy and deliberately discards it without sending. The bytes are wiped and never written.
  - It then runs the recovery procedure as if the response were lost.
- **Drill B, response lost.**
  - The script broadcasts a buy and deliberately does not wait for the response.
  - It then runs the same procedure.
- **Recovery procedure (6 Dec #7: "Outcome unknown. Don't retry."):**
  1. Show "Outcome unknown. Don't retry." Block any resend.
  2. Wait until the finalized block height is greater than the transaction's `lastValidBlockHeight` (it can no longer land).
  3. Query `getSignatureStatuses` with `searchTransactionHistory:true` at `finalized`, and compare the payer and recipient balances with the pre-drill snapshot (did it already execute?).
  4. Only when **both** steps 2 and 3 are proven, choose the verdict: `not-executed` (no signature and no balance change) or `executed` (signature finalized; reconcile it as in D9).
  5. Show the remaining quantity and cost, and require fresh consent before any new attempt. The drill does not make a new attempt.
- **Expected result:** Drill A ends `not-executed`. Drill B ends `executed` and reconciles. Neither drill resends.
- **Evidence:** `$EVID/D11-recovery-A.devnet.json` and `$EVID/D11-recovery-B.devnet.json` (blockhash expiry height, observed height, status query result, balance snapshots, verdict, the "Don't retry" display text). Drill A records no signature bytes beyond the signature identifier.
- **Stop condition:**
  - A verdict reached on expiry alone (S5).
  - Status and balances disagree (stop class evidence).
  - Any resend.
  - Drill B not found after expiry while balances changed (stop and notify Charlie).

#### D12. Close-out

- **Command:** `… --step closeout` (read-only)
- **Preconditions:** D11 finished or the run stopped earlier. Close-out runs after a stop too.
- **Expected result:** the final balance, the cumulative spend against the plan and the floor check are recorded, and every step has a status (`passed`, `skipped`, `unsupported`, `blocked`, `stopped` or `not-run`; `unknown` when an earlier record cannot be read or belongs to another run). The script prints the summary path.
  - The summary is `passed`, exit `0`, only when every step is `passed`, `skipped` or `unsupported` and the balance check below holds.
  - A run that ended in a stop, a block or an error keeps that outcome and its exit code.
  - Otherwise a run where no step ran is `not-run`, and a run with any step short of a passing record is `incomplete`. Both exit `2`.
- **Evidence:** `$EVID/summary.devnet.json`. This is the file handed to the evidence reviewer (OD9). Its `planWarnings` lists every Money 15 A warning of the plan, so the reviewer sees them without the console output.
- **Stop condition:** close-out always runs once a run has started (a hard stop before that writes nothing; see section 5). Since #173 it can also stop the run. A summary that would pass goes through the balance check (`closeOutCheck` in the script):
  - A closing balance below the plan floor stops with S7. Otherwise a cumulative spend above the plan total stops with S6. Both exit `3`, and the summary is `stopped` with the stop and its reason. When both checks break, it names S7 and gives both reasons.
  - Otherwise, if either check is `unknown` because a balance was not observed, the summary is `incomplete`, exit `2`. Missing evidence is never a pass.
  - If it cannot read the closing balance, it records `unknown`, never 0.
  - An unwritable summary is never a pass (S10). If the run reached the close-out with no earlier stop, block or error, it then exits `3`. Any other run keeps its exit code.

## 4. Wallet rules

### 4.1 Before anything is sent (checked in D0 and again before every send)

| Check | Rule |
| --- | --- |
| W1 cluster | `getGenesisHash` from `https://api.devnet.solana.com` equals the devnet hash `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, through `requireCluster(…, "devnet")`. The mainnet hash `5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d` and the testnet hash are refused. |
| W2 address | The public key from `loadDevnetSigner(process.env.BARK_DEVNET_KEYPAIR)` (which derives it with `solana-keygen pubkey`) equals the **full** approved address pinned in the script (OD10). A prefix/suffix match such as `FFJ3...pv` is not enough. The address is not in `denied-public-keys.json`. |
| W3 balance cap | Balance ≤ 10 SOL (10,000,000,000 lamports). A higher balance means someone added more than the cap: stop and ask Charlie. |
| W4 room for the plan | Balance − plan total ≥ floor (OD1). |
| W5 no airdrop | The script contains no `requestAirdrop` call and no faucet URL. Its tests assert this on the source. No step tops up the wallet. |
| W6 no mainnet | `BARK_MAINNET_READ` must be unset or `0`. The script refuses to start if it is `1`, because mainnet reads have no role here. Any RPC URL other than the fixed devnet root is refused, including `BARK_RPC_URL` and `BARK_DEVNET_RPC` overrides. |

### 4.2 During the run

- Before each send, the script computes the worst-case debit: amount + network fee + priority fee + rent of the accounts created. It then re-reads the balance. If balance − worst-case debit < floor, it stops (S7) without sending.
- It tracks the cumulative debit per step and for the run. A step that would exceed its budget, or the run total, stops (S6).
- Owner decision Money 15 A (11 Dec 2026) caps the priority fee plus tip per transaction. The plan check refuses a transaction above 0.01 SOL (10,000,000 lamports) with S6. Exactly 0.01 SOL is allowed. Above 0.001 SOL (1,000,000 lamports), the offline plan and each run print one warning per transaction. A run also records the same warnings as `planWarnings` in every record, D0 and the summary included, so the evidence reviewer (OD9) sees them; the list is empty when the plan has none. The plan has no tip field, so its `priorityFeeLamports` is the whole sum. These limits cap network and tip costs that the payer bears, and they are not Bark fees. The script holds its own copy of both values (`MAX_PRIORITY_PLUS_TIP_LAMPORTS` and `WARN_PRIORITY_PLUS_TIP_LAMPORTS` in `packages/execution/src/policy.ts`), and every Money 15 A amount in its printed texts comes from that copy. A synthetic test reads `policy.ts` and fails when either copy drifts.
- It never signs a message whose signer set differs from the expected one (S4).

### 4.3 Keypair

- The keypair stays outside every repository. It is referenced only by the environment variable `BARK_DEVNET_KEYPAIR`, which holds an absolute path, never key bytes (`packages/frontier-gates/src/keys.ts:30`, `docs/env.md`).
- `keys.ts` checks only that the path is outside **its own** repository. The future script also refuses a path inside any Git worktree on the host (for example under `~/code/`). That matters after the import, when the repository root changes.
- The script never prints, logs or records the path, the file contents or any environment dump. Evidence carries the public address only.
- A new transaction signer is needed (section 6, B1). It must keep the `keys.ts` properties: same path rule, `O_NOFOLLOW`, single link, minimal child environment, devnet profile only.

### 4.4 Mainnet

Mainnet is refused at four layers:

- **Profile.** `BARK_FRONTIER_PROFILE` has no mainnet value.
- **Genesis.** `requireCluster` rejects the mainnet hash.
- **Endpoint.** Only the fixed devnet root is accepted.
- **Environment.** The script refuses to start when `BARK_MAINNET_READ=1`.

Mainnet stays out of scope until the outside audit and Charlie's approval.

## 5. Hard stop conditions

On a hard stop during a run the script: sends nothing further; does not retry; writes `$EVID/STOP-<step>.devnet.json` with the class and the facts; runs D12 close-out; exits `3`. Charlie is notified with the summary path. The stop classes follow `docs/frontier/STOP-TAXONOMY.md`.

A run starts only after the script has accepted the environment, the plan, the evidence directory and the run id. A hard stop found before that writes nothing: no STOP record, no close-out and no summary. The script prints the STOP line and exits `3`, and nothing was sent. These early stops are the environment refusals (W6: S1, S9), every plan-check refusal (for example a plan without a floor, with a non-zero Bark fee or above the Money 15 A ceiling), an evidence directory inside a repository (S10) and a run id whose summary already exists (S10). The plan is checked the same way in the offline plan, which never writes a file.

| # | Condition | Detected by | Class |
| --- | --- | --- | --- |
| S1 | Wrong cluster: genesis is not devnet, or the RPC host differs from the fixed devnet root | W1, W6, `requireCluster` | boundary |
| S2 | Unknown program ID: any instruction or CPI program in a message or a landed transaction that is not in the plan's allowlist. The allowlist is the System, Token, Token-2022, Associated Token and Compute Budget programs, plus the admitted venue programs (OD3), each with the programdata slot and hash from D0. `devnet-programs.mjs` is not an allowlist. | Message check before signing; D9 decode after landing | boundary |
| S3 | Detected program change (6 Dec #4): programdata slot, executable hash or IDL hash differs from D0 at any later point, or D3/D4 report a mismatch. The integration is paused until reviewed. | D3, D4, re-read before each send | evidence |
| S4 | Unexpected signer: the message's required signers differ from {approved address} plus the keypairs the step itself generated | Message check before signing | boundary |
| S5 | Outcome unknown without proof that it cannot still land **and** did not already execute (6 Dec #7). Expiry alone is not proof. | D11 procedure, applied to any ambiguous send in any step | evidence |
| S6 | Spend above the plan: a step's actual or worst-case debit exceeds its budget, the run total exceeds the plan total, or a planned transaction's priority fee plus tip is above 0.01 SOL (owner decision Money 15 A) | Section 4.2; the plan check | process |
| S7 | Balance would fall below the floor, or is above 10 SOL | W3, W4, section 4.2 | process |
| S8 | Any airdrop or replenish attempt | W5 | boundary |
| S9 | Any mainnet endpoint, mainnet genesis or `BARK_MAINNET_READ=1` | W1, W6 | boundary |
| S10 | Evidence cannot be written (path exists, inside a repository, disk error). No unrecorded step runs. | Evidence writer | process |
| S11 | A non-zero Bark fee leg, or a fee configuration other than the approved 0% | D5–D8 checks | evidence |
| S12 | Required owner decision, flag or assumption missing (`OwnerDecisionPending`, "Assumption unavailable") | Gate calls | decision |

A missing tool (validator, `anchor`, `solana-keygen`) is a **toolchain** block. The script exits `2` before any send and records the block. It is not a hard stop of a running devnet sequence.

## 6. Blockers

| # | Blocker | Why | Who unblocks |
| --- | --- | --- | --- |
| B1 | **No transaction signer or send path for devnet.** `loadDevnetSigner` signs off-chain messages only. The F9 `rehearse` gate is blocked by Q05 on devnet. Launch, buy, sell, migration and claim paths sit behind `requireDecision`, which always throws (G6 open). | D5–D11 cannot run on today's code. | devnet-02 must add the send path: CRITICAL tier, Fable 5.2, two fresh reviewers, separate test-only money checks, CONTROL, Charlie's named sign-off. If it touches a sealed path, it also needs an entry in `docs/audit/protected-changes.md` (7 Dec 23:15 Q3/Q4). |
| B2 | Fee configuration | **Decided:** 0% Bark fees as configuration only (queue Q13 (a), 7 Dec 23:15). **Still open:** the frontier fee sheet behind F3 uses `ASSUME-Q03-SYNTHETIC-FEE-SHEET` for non-zero rates, and `ASSUME-Q03-ZERO-FEE-PLANNING` covers F1 planning only. [ZERO-FEE-CONFIG-INVENTORY.md](ZERO-FEE-CONFIG-INVENTORY.md) lists two paths that reject 0% (Z03, Z37) and two that need a small fix (Z12, Z35). devnet-02 must confirm that its path avoids those, **without changing fee code**. | Charlie (no fee code change; any money-path change needs his sign-off). |
| B3 | Commit class in bark-recon | bark-recon's commit-scope gate accepts non-lane commits only with subjects `fix(review-…): `, `review(…): ` or `ci: ` (`scripts/check-commit-scope.mjs:80-88`). A new script is none of these. Disguising it as a review fix would misdescribe it. | Charlie: run after the import (B4) under the post-import commit rule (IMPORT-PLAN R2), or grant a scoped exception. |
| B4 | Where it runs | 7 Dec 23:15 Q6 (b): devnet-02 stays held until the bark-recon → BLOOM import. | Already decided: BLOOM, after the import. |
| B5 | Venue admission | The DBC and DAMM v2 devnet deployments are unqualified (G7 open; an IDL hash match is not executable parity). 6 Dec #6 holds the Meteora DBC **code copy** for legal (non-commercial licence). Whether calling the deployed program without copying code is cleared has not been recorded. | Charlie with the legal team (OD3). |
| B6 | Graduation target | Config A (25k net quote) cannot be reached with ≤ 10 devnet SOL. | Charlie (OD4). |
| B7 | Claim under 0% | Nothing accrues to a Bark creator claim at 0%. | Charlie (OD5). |
| B8 | Full approved address | The context pack shows only `FFJ3...pv`. W2 needs the full address pinned in reviewed source. | Charlie (OD10). |
| B9 | Register coupling | D1 needs recon Q13 and Q05 to stay `unanswered`. The decisions-01 follow-up would record them. The `frontier gates` check also requires all questions unanswered (GATE-INVENTORY point 5). | Sequencing decision (OD11). |
| B10 | Evidence review | Nobody is named to review devnet evidence. | Charlie (OD9). |
| B11 | Toolchain on the runner | Needs Agave 2.3.x (4.x needs io_uring), C compiler, platform-tools LLVM, Solana CLI, `solana-keygen`, and `anchor` (D3 only). | T3 / runner setup (no owner decision). |

## 7. The future script: contract for `devnet-02-e2e-rehearsal-script`

Path: `scripts/frontier/devnet-e2e-rehearsal.mjs` (under the post-import prefix once imported).

- **Default is a dry run.**
  - No signing and no send.
  - Read-only RPC calls plus `simulateTransaction` with `sigVerify:false`.
  - Every record says `mode: "dry-run"`.
- **A real send needs all of:**
  - `--send`;
  - `--target devnet`;
  - `BARK_FRONTIER_PROFILE=devnet`;
  - `BARK_DEVNET_KEYPAIR` set;
  - a plan file whose digest matches the one Charlie approved;
  - D0 passed in the same run id.
- **Options:**
  - `--target localnet|devnet`;
  - `--step <preflight|launch|buy|sell|migrate|receipt|claim|recovery-drill|closeout|all>`;
  - `--plan <file>` (per-step budgets, run total, floor, program allowlist with hashes, venue, scaled target);
  - `--run-id`;
  - `--evidence-dir <absolute path outside every repository>`.
- **Refusals (each tested offline):**
  - mainnet genesis or endpoint;
  - `BARK_MAINNET_READ=1`;
  - RPC override variables;
  - any `requestAirdrop`;
  - an evidence directory inside a Git worktree;
  - a keypair path inside a Git worktree;
  - a plan without a floor;
  - a planned transaction with a priority fee plus tip above 0.01 SOL (owner decision Money 15 A of 11 Dec 2026).
- **Exit codes:** `0` all requested steps passed or were recorded `unsupported` by plan; `2` blocked (toolchain or decision) before any send; `3` hard stop; `1` unexpected error. Once a run has started, close-out runs on `2`, `3` and `1`; a hard stop before that writes nothing (section 5).
- **Sends are never retried.**
- **Tests:** offline synthetic tests for every refusal and every stop condition S1–S12. The tests use a fake RPC and never touch devnet. Independently written money checks (test-only) for the debit, budget and floor arithmetic, as CRITICAL review requires.

## 8. Owner decisions needed

| # | Decision | Recommended default |
| --- | --- | --- |
| OD1 | **Spend plan and floor** for one devnet run | Run total ≤ 1.5 SOL; no single transaction above 0.5 SOL; floor 2.0 SOL. From the 5 SOL start this allows about two full runs before the floor, with no top-up. Charlie approves the plan file by digest. |
| OD2 | **Fee configuration** on devnet | Confirm the 7 Dec 23:15 queue Q13 (a) answer: 0% Bark fees, configuration only, no fee code change. Venue and network costs are recorded as third-party costs, set to the venue's lowest allowed value, and disclosed. The provisional 0.68% stays under review and is not used. |
| OD3 | **Launch venue** for the rehearsal | Meteora DBC → DAMM v2 devnet deployments (the recon candidate path `ASSUME-Q01-CANDIDATE-PATHS`), invoked as deployed, with no program code copied. Only after the legal team confirms that invoking them is within 6 Dec #6. Until then, D5–D8 record `blocked (decision)`. |
| OD4 | **Migration** on a capped wallet | Allow a devnet-scaled graduation target (quote target ≤ 0.5 SOL), labelled `devnet-scaled: not Config A` in every record. Without approval, D8 records `unsupported`. |
| OD5 | **Claim step** under 0% fees | Run the zero-amount claim drill only (read, record "nothing to claim", send nothing). Defer a non-zero claim rehearsal until the revenue model is decided. |
| OD6 | **Where it runs** | BLOOM after the import (already implied by 7 Dec 23:15 Q6 (b)). No new script in bark-recon. |
| OD7 | **Commit class** for the new script | Use the post-import BLOOM commit rule (IMPORT-PLAN R2). Do not commit it in bark-recon under a `fix(review-…)` subject. |
| OD8 | **Implementation tier** for devnet-02 | CRITICAL: Fable 5.2 implements; two fresh reviewers (Fable 5.2, plus Opus 5.5 as the second session); separate test-only money checks; CONTROL; Charlie's named sign-off before the first `--send` on devnet. |
| OD9 | **Who reviews the evidence** | Charlie as named reviewer, plus one fresh Fable 5.2 session that did not author the script. Raw evidence stays outside the repository. A redacted `summary.devnet.json` is committed through a docs PR, labelled devnet rehearsal and not production or qualification evidence. |
| OD10 | **Approved wallet address** | Charlie supplies the full public address in the devnet-02 prompt. It is pinned as a constant in reviewed source and checked by W2. It is public, so pinning it is safe. |
| OD11 | **Register sequencing** (recon Q13/Q05 vs D1) | Treat D1 as optional. devnet-02 performs its own genesis, flag and consent-endpoint checks and does not depend on `requireAssumption` for recon Q13/Q05, so recording those answers later does not break the rehearsal. |

---

Same-model AI work only. This document is not an independent audit, and nothing in it clears any path for mainnet or real funds.
