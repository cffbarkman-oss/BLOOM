# Claude review: programs slice

| Field | Value |
| --- | --- |
| Slice | `programs` |
| Scope | `programs/`, `packages/frontier-localnet`, `packages/frontier-liquidity`, `packages/frontier-solana`, `packages/frontier-e2e` |
| Model and effort | `fable` / `xhigh` |
| Head | `74c3c9a5` (branch `frontier/round3b-2026-12`) |
| Date | 2026-12-07 |
| Review type | Same-model review (Claude), fresh session; not an independent or human audit |

Review only. No source file was changed. The only files added are this report and `review-tests/programs/`.

## Summary

The slice is three small C programs for a local test validator, the harness that runs them, an off-chain verifier, read-only Raydium decoders and a synthetic end-to-end test. Nothing in it can reach mainnet or devnet: the only endpoint is `http://127.0.0.1:<port>`, every call is checked against a genesis hash taken from the local ledger file, and no private key is stored or read. The 32 in-scope offline tests pass, and all three program builds reproduce their pinned ELF hashes.

The main problem is in the paired settlement fixture (`programs/bark-settlement` plus the `BARK_SETTLEMENT_FIXTURE` controller build). Any account can permanently strand the fee lot so that sealed creator claims can never be paid (001). The same fixture lets one beneficiary block every later beneficiary (002). This code was committed after the last GPT cross-review, so it had no review of any kind before this one (012).

Outside the programs: the "loopback" validator actually listens on all interfaces for RPC, PubSub and the faucet (004), the off-chain principal verifier can be voided forever by a one-unit token transfer (003), and no default or CI gate runs the programs or that verifier (005).

No funds are at risk at this head, because everything here is synthetic and localnet-only. Severities describe the defect in the reviewed design, which is the base for the planned devnet step.

| Severity | Count |
| --- | ---: |
| critical | 0 |
| high | 1 |
| medium | 4 |
| low | 6 |
| info | 1 |

Limits of this review: the SBF programs were not executed on a validator here. The validator scripts that load them create build directories under `programs/*/dist/`, which the review rules do not allow. Findings 001 and 002 rest on the source and on a host model that links the unmodified program sources and reproduces the recorded validator trace code for code (see Test under 001).

## Findings

### CLAUDE-programs-001: Any account can strand the fee lot in the paired settlement fixture

**Fix status:** fixed in bark-recon #20.

**Severity:** high (logic flaw in a synthetic localnet fixture; no funds at risk at this head)

**Location:**
- `programs/bark-liquidity-controller/controller.localnet.c:39` (opcode 1, `claim_fees`, still compiled in the paired build)
- `programs/bark-liquidity-controller/controller.localnet.c:43` (`s->remaining -= qty`)
- `programs/bark-liquidity-controller/controller.localnet.c:56` and `:60` (opcode 3 requires `qty <= s->remaining`)
- `programs/bark-settlement/settlement.localnet.c:40` (deposit needs the intake PDA signature, which only opcode 3 produces)

**What is wrong:** The paired controller build adds opcode 3 (collect into intake, then forward the same units to the settlement vault by CPI). It keeps opcode 1, which needs no signature, spends the same `remaining` allowance and leaves the units in the intake account. Nothing can move units out of intake except opcode 3, and opcode 3 only forwards units it has just collected against `remaining`. Once opcode 1 has consumed the allowance, the units in intake are stuck and the vault can never be funded.

**Evidence:** Opcode 1 is outside the `#ifdef BARK_SETTLEMENT_FIXTURE` block, so both ELFs contain it. It checks only the stored fee and intake accounts and `qty <= s->remaining`; there is no signer check (the existing localnet test sends it with the state account unsigned: `packages/frontier-liquidity/test/controller.localnet.mjs:104`, helper default `stateSigner=false` at `:43`). The settlement program has "no administrative debit or reseal instruction" (`docs/frontier/onchain-settlement.md:864`), and both programs are immutable, so there is no recovery path. Host-model run with a 10-unit lot and one sealed 6-unit claim: outsider `claim_fees(10)` returns 0, every later deposit returns 11, the claim returns 12, intake holds 10 and the vault 0. With two sealed claims (6 then 4), a single stranded unit leaves the second claim permanently short (returns 12 with 3 units in the vault).

**Impact:** A permissionless, one-instruction, irreversible denial of fee settlement for a project. Earned creator and beneficiary claims become unpayable, which is the opposite of owner decision 5 (accrued claims are preserved). The off-chain port would notice (`liabilities !== vaultUnits + paid` in `packages/frontier-settlement/src/destination.localnet.ts:29`) but cannot repair it. Today this is reachable only on a local validator; finding 004 means a network peer could do it during a fixture run.

**Suggested fix:** In the paired build, remove opcode 1 or make it unreachable, so that the allowance can only be spent by the collect-and-forward path. Alternatively add a sweep that forwards the existing intake balance to the sealed vault and credits `available` for units that were debited from `remaining`. Add a negative test on the validator for opcode 1 against the paired ELF, and extend the host property harness to the paired build.

**Related seeds:** R3-G8-003 (F10 executable settlement; the register still describes it as absent), R3-G7b-001 (controller authority boundary coverage).

**Test:** `review-tests/programs/CLAUDE-programs-001.review.test.mjs` (uses `review-tests/programs/host-model/`). The programs are C with no built JavaScript output, so the test compiles the unmodified sources with the host `cc` and supplies doubles for the three syscalls, instead of importing from `packages/*/dist`. Its first test checks the model against `docs/frontier/F10-SETTLEMENT.localnet.json` (all ten stage results and the final bank) and passes.

```
$ node --test review-tests/programs/CLAUDE-programs-001.review.test.mjs
ok 1 - host model reproduces the recorded F10 localnet trace (sanity)
not ok 2 - an unsigned opcode-1 call cannot make the sealed creator claim unpayable
    creator received 0 of 6 units; outsider claim_fees returned 0, later deposits returned 11/11, claim returned 12, intake holds 10 units with no instruction able to move them
not ok 3 - one stranded unit cannot leave a later sealed claim short
    second beneficiary received 0 of 4 units (claim returned 12); vault holds 3, intake holds 1, allowance left 0
# pass 1
# fail 2
```

### CLAUDE-programs-002: One beneficiary can block every later claim in the settlement chain

**Fix status:** fixed in bark-recon #20.

**Severity:** medium

**Location:**
- `programs/bark-settlement/settlement.localnet.c:48` (claim must match the cursor and the destination must be `plain`)
- `programs/bark-liquidity-controller/token.localnet.h:38` (`plain`: no delegate, no close authority, not native, committed owner)
- `programs/bark-settlement/settlement.localnet.c:29` (seal is once only)

**What is wrong:** Claims are a strictly ordered hash chain. Claim `k` is payable only if its committed destination token account is still "plain" and still owned by the committed owner. Whoever controls the destination at the head of the chain can change it with one SPL instruction (approve a delegate, set a close authority, change the owner, or close the account). That claim then returns 10, and because the cursor cannot advance, every later claim returns 10 as well. There is no skip, reseal or administrative instruction.

**Evidence:** Host-model run with two sealed 3-unit claims and 6 units deposited. Control: both pay. With a delegate set on the first destination: the head claim returns 10, the in-order second claim returns 10, an attempt to pay the second claim at cursor 0 returns 11, and the vault still holds all 6 units. The existing validator test seals exactly one claim with a zero next link (`packages/frontier-settlement/test/settlement.localnet.mjs:110`), so the chain advance has never run with two claims on a validator.

**Impact:** A careless or hostile beneficiary early in the chain can hold later beneficiaries' funded claims hostage. The block lasts until that beneficiary restores the account, so it is weaker than 001, but it is still a way for one party to stop others' earned claims (decision 5). The same check also refuses any destination that already has a delegate, which is common for wallet token accounts.

**Suggested fix:** Decide the claim model before devnet. Options: make claims independent (a Merkle set with a per-claim paid marker), or keep the chain but add a way to route a blocked claim to a per-beneficiary escrow so the cursor can advance. Relax the destination check to what the transfer needs (correct mint and committed owner) and test a chain of at least two claims on the validator.

**Related seeds:** R3-G8-003.

**Test:** `review-tests/programs/CLAUDE-programs-002.review.test.mjs` (host model, same limits as 001).

```
$ node --test review-tests/programs/CLAUDE-programs-002.review.test.mjs
ok 1 - two funded claims pay in order (control)
not ok 2 - a change to the first destination account cannot block the second beneficiary
    second beneficiary received 0 of 3 funded units: head claim returned 10, in-order second claim returned 10, skipping attempt returned 11; vault still holds 6
```

### CLAUDE-programs-003: A one-unit token transfer permanently voids the principal witness

**Fix status:** fixed in bark-recon #20.

**Severity:** medium (fail-closed; a liveness defect, not an unsafe acceptance)

**Location:** `packages/frontier-liquidity/src/controller.synthetic.ts:94` to `:96`; compare `programs/bark-liquidity-controller/controller.localnet.c:50` (`qty < s->floor`)

**What is wrong:** `verifyPrefixes` requires exact equality for three balances: position vault `=== principal`, fee reserve `=== initialFeeBalance - claimed`, intake `=== claimed`. SPL transfers into existing accounts are permissionless, and the controller is built to tolerate them (replacement needs `balance >= floor`, claims are capped by the stored allowance). No instruction can remove a surplus: replacement moves the whole balance to the successor, and the reserve and intake only ever lose claimed units. So one base unit sent to any of the three accounts makes the verifier throw for every later prefix of that binding.

**Evidence:** With a valid two-prefix history, adding one unit to the fee reserve, the intake or the position vault makes `verifyPrefixes` throw "Incomplete synthetic principal evidence". The host model confirms the controller keeps working in that state (claim returns 0, replacement returns 0, successor holds 101). The authority graph lists this actor ("external token holders … credit accounts with unsolicited matching tokens", `docs/frontier/F7-AUTHORITY-GRAPH.localnet.json`), but only the program handles it. The fee mint is a public asset, so anyone can do this; the position mint needs LP units.

**Impact:** The F7 protection witness that F4 and F8 are designed to wait for can be withheld forever by anyone, at the cost of one base unit. In a real launch that would stall migration. Whether exact equality is intended is a design question; the consequence is real either way.

**Suggested fix:** Treat surplus as surplus. Require position `>= principal`, and verify fee conservation as reserve plus intake against the bound amounts with any excess reported as quarantined units in the witness. Keep refusing any shortfall. Add offline tests for both directions (see 005).

**Related seeds:** R3-G7b-002, R3-G7b-005.

**Test:** `review-tests/programs/CLAUDE-programs-003.review.test.mjs` (imports the verifier from `packages/frontier-liquidity/dist`).

```
$ node --test review-tests/programs/CLAUDE-programs-003.review.test.mjs
ok 1 - exact fixture history verifies (control)
ok 2 - a one-unit principal shortfall is refused
ok 3 - the controller keeps operating with unsolicited surplus (host model)
not ok 4 - an unsolicited one-unit credit does not void the principal witness
    principal still >= floor and claims still within the allowance, but the witness was withheld for: fee reserve +1, intake +1, position vault +1
```

### CLAUDE-programs-004: The "loopback" validator serves RPC, PubSub and the faucet on all interfaces

**Fix status:** fixed in bark-recon #20.

**Severity:** medium (the only finding with exposure on the real host today)

**Location:** `packages/frontier-localnet/src/harness.localnet.ts:112`; claims at `packages/frontier-localnet/README.md:5` and `docs/frontier/LOCALNET.md:19`

**What is wrong:** The harness passes `--bind-address 127.0.0.1` and the documentation calls the session loopback. With the cached Agave 2.3.13 `solana-test-validator`, that flag binds gossip and TPU to loopback, but JSON-RPC (`port`), PubSub (`port + 1`) and the faucet (`port + 4`) listen on `0.0.0.0`. The binary has no RPC bind option (`--help` lists only `--bind-address`). The harness never checks what was actually bound.

**Evidence:** Observed with `ss -ltn` on this host (which has a public `eth0` and `tailscale0`) while `packages/frontier-localnet/test/self.localnet.mjs` ran, where `P` is the session's RPC port:

```
LISTEN 0.0.0.0:P        (JSON-RPC)
LISTEN 0.0.0.0:P+1      (PubSub)
LISTEN 0.0.0.0:P+4      (faucet)
LISTEN 127.0.0.1:P+3    (gossip)
```

The review test below shows the same three listeners with real port numbers. Whether a host or provider firewall filters these ports could not be determined from this account.

**Impact:** For the life of each session, any peer that can reach the host can use the full unauthenticated RPC (the method allowlist only limits the harness's own client), take synthetic SOL from the faucet, send transactions and deploy programs into the session. That can corrupt or deny the synthetic evidence runs and exposes an unauthenticated validator service on a public server. No real funds or keys are involved. It also means the session-wide program provenance gap in R3-G7b-003 is open to the network, not only to local processes. The earlier GPT review accepted the flag as proof of loopback binding ("binds loopback", `docs/audit/R3-REVIEW-G7b.md:44`).

**Suggested fix:** Run the validator in a private network namespace (or container) with only loopback, or add a host firewall rule for the port range. In either case have the harness inspect the listening sockets after start and stop the session if any is not loopback. Correct the README and runbook until then.

**Related seeds:** R3-G7b-003, R3-G7b-006.

**Test:** `review-tests/programs/CLAUDE-programs-004.review.test.mjs`. Opt-in like every validator test; without `BARK_LOCALNET=1` it is skipped. It loads no fixture program, so it writes nothing inside the repository.

```
$ BARK_LOCALNET=1 node --test review-tests/programs/CLAUDE-programs-004.review.test.mjs
not ok 1 - a localnet session listens on loopback only
    listeners reachable beyond loopback: 0.0.0.0:40301, 0.0.0.0:40300, 0.0.0.0:40304
# pass 0
# fail 1
```

### CLAUDE-programs-005: No default or CI gate runs the programs, their property harness or the prefix verifier

**Severity:** medium

**Location:**
- `package.json:34` (`test:localnet`, opt-in, operator-run)
- `programs/bark-liquidity-controller/test.localnet.sh:5` (the only place the host property harness is compiled)
- `programs/bark-liquidity-controller/properties.synthetic.c:6` and `:60`
- `packages/frontier-liquidity/test/controller.localnet.mjs:91` (the only caller of `verifyPrefixes` in this slice)
- `packages/frontier-settlement/test/settlement.localnet.mjs:110`

**What is wrong:** Everything that exercises the on-chain code is opt-in and run by hand.
- `npm test` and `npm run check` never compile or run a program, the host property harness, the ELF pins or `verifyPrefixes`. The offline liquidity tests cover only `timerBuckets`, `verifySealedProgram` and the import guard.
- The dispatch-only `localnet` CI lane (`scripts/ci-optional.mjs`, outside this slice) only asks the validator for `getHealth`, and its workflow has no step that installs a validator.
- The host property harness includes the controller without `BARK_SETTLEMENT_FIXTURE`, so the paired controller ELF (`eee8221c…`) has no property coverage at all. Its domain is small (principal up to 10,000, allowance under 33, quantities under 12) and its PDA double ignores the bump.
- The settlement program has one happy-path scenario with one claim. There is no test of opcode 1 against the paired build, of a two-claim chain, or of a changed destination. Findings 001 and 002 sit exactly in those gaps.

**Evidence:** `verifyPrefixes` is called only from `controller.localnet.mjs` and `packages/frontier-migration/test/handoff.localnet.mjs`, both opt-in validator scripts. No file under `scripts/` or `.github/` references `properties.synthetic.c`, `test.localnet.sh` or `elf.localnet.sha256`; the programs appear only in the change-control list (`scripts/check-protected.mjs:37`).

**Impact:** A regression in the programs, the pins or the verifier would pass every gate. The recorded evidence for these parts is the author's own run.

**Suggested fix:** Add offline tests for `verifyPrefixes` built from synthetic account bytes. Run the host property harness (for both builds, with the settlement program linked) and the reproducible-build check as a required lane on a runner that has `cc` and the pinned toolchain. Make the localnet lane run `npm run test:localnet` on a runner with the pinned validator, or remove the lane.

**Related seeds:** R3-G7b-001, R3-G7b-002, R3-G8-003.

**Test:** Not applicable (absence of coverage). The three tests above show what the missing coverage would have caught.

### CLAUDE-programs-006: A hang-up leaves the validator running, exposed, with its key files on disk

**Fix status:** partly fixed in bark-recon #20 (through 004 the validator runs in its own loopback-only network namespace, so a left-over validator is no longer exposed on the host's interfaces); SIGHUP handling, a process-group kill on a hard exit and a stale-session check in `start()` are open.

**Severity:** low

**Location:** `packages/frontier-localnet/src/harness.localnet.ts:99` and `:100` (only SIGINT and SIGTERM are handled), `:147` (`detached: true`)

**What is wrong:** The validator is started in its own process group and is stopped only by `stop()`. The harness handles SIGINT and SIGTERM. A SIGHUP (closed terminal, dropped SSH session) or any hard exit of the Node process skips `stop()`.

**Evidence:** Observed: after `kill -HUP` of a Node process holding a session, the validator kept running and kept listening on `0.0.0.0:48200`, `:48201` and `:48204`. Its ledger directory remained in `/tmp/bark-localnet-*` with `faucet-keypair.json`, `validator-keypair.json`, `vote-account-keypair.json` and `stake-account-keypair.json` (file names only; contents were not read). No orphan from earlier runs was present on the host before the experiment.

**Impact:** Combined with 004, a dropped session leaves an unauthenticated validator on all interfaces until someone notices. The retained keys are synthetic localnet infrastructure keys.

**Suggested fix:** Handle SIGHUP like SIGINT, add a synchronous process-group kill on `exit`, and have the next `start()` detect and report stale `bark-localnet-*` sessions.

**Related seeds:** R3-G7b-006 (this is a concrete, ordinary trigger for the retention it describes).

**Test:** None (low). Reproduction is described above.

### CLAUDE-programs-007: Admission accepts a pre-funded intake account

**Severity:** low

**Location:** `programs/bark-liquidity-controller/controller.localnet.c:27` (compare `:25` and `:26`)

**What is wrong:** `initialize` requires the position vault and the fee reserve to be empty but does not check the intake balance. The audit packet says admission requires "empty custody and fee accounts".

**Evidence:** Host model: `initialize` returns 0 with 5 units already in intake. The verifier then fails from the first prefix (intake `=== claimed`, see 003).

**Impact:** No value moves. Pre-existing intake units are indistinguishable from collected fees on chain, and the off-chain witness can never start.

**Suggested fix:** Require a zero intake balance at admission, or record the opening intake balance in state and have the verifier use it.

**Related seeds:** R3-G7b-002.

**Test:** None (low). Scenario `prefunded-intake` in `review-tests/programs/host-model/host.c`.

### CLAUDE-programs-008: The fee-mint checks exclude both assumed quote assets

**Severity:** low (fail-closed design limit; by SPL Token semantics, not executed)

**Location:** `programs/bark-liquidity-controller/token.localnet.h:38` to `:46`; `programs/bark-liquidity-controller/controller.localnet.c:24` to `:27`

**What is wrong:** `fixed_mint` requires a mint with no mint authority and no freeze authority. `plain` requires a token account whose `is_native` option is empty. The quote assets assumed for the next stages are wrapped SOL on devnet and USDC in tests (`ASSUME-Q01-QUOTE-ASSET` in `docs/frontier/assumptions.json`). Every wrapped-SOL token account has `is_native` set, so `plain` rejects the fee reserve, intake, vault and destinations. USDC has both authorities set, so `fixed_mint` rejects the mint.

**Evidence:** Reading of the two helper functions against the SPL Token account and mint layouts. Admission would return 7 for either asset.

**Impact:** The controller and settlement fixtures cannot be admitted with either assumed fee asset. This is safe, but the current evidence does not transfer to the planned devnet configuration without an ABI change, which reopens review of the sealed binary.

**Suggested fix:** Decide the fee asset policy first (owner decision 1 asks for venue-exact units), then define the account checks for that asset explicitly, including what a freeze authority on the fee mint means for earned claims.

**Related seeds:** R3-G7b-002.

**Test:** None (low).

### CLAUDE-programs-009: An explicit validator choice silently falls back to other binaries

**Severity:** low

**Location:** `packages/frontier-localnet/src/selection.ts:12` to `:19` and `:33`

**What is wrong:** `BARK_VALIDATOR_BIN` is only the first candidate. If it is missing, not executable or fails to start, the harness goes on to the cache and then to any `solana-test-validator` on `PATH`, and runs it.

**Evidence:** The package's own test asserts this fallback (`packages/frontier-localnet/test/selection.synthetic.test.ts:26`). The validator hash is recorded in the evidence but compared with nothing.

**Impact:** An operator who names the reviewed build can get evidence from a different, unreviewed binary. It is detectable afterwards from `validatorSha256`, if someone compares it.

**Suggested fix:** When an explicit binary is given, use only that one. Compare the validator digest with an approved list before starting.

**Related seeds:** R3-G7b-003.

**Test:** None (low).

### CLAUDE-programs-010: The controller test shells out to an unpinned `solana` CLI

**Severity:** low

**Location:** `packages/frontier-liquidity/test/controller.localnet.mjs:139` and `:140`

**What is wrong:** The rent estimates in the evidence line come from `execFileSync("solana", …)`. That binary is taken from `PATH`, is not pinned or declared, and talks to the RPC port directly, outside the session's method allowlist and genesis check.

**Evidence:** `solana` is not on `PATH` on this host, and the cached Agave directory contains only `solana-test-validator`. By inspection the script would fail at that line after all chain steps, and `npm run test:localnet` would stop before the handoff, deployment, signing and settlement scripts. Not run here (see Coverage).

**Impact:** The documented reproduction command depends on an undeclared tool, and part of the printed evidence comes from an unidentified binary.

**Suggested fix:** Compute rent from the known formula in the test, or add the needed read method to the session allowlist. Drop the CLI call.

**Related seeds:** R3-G7b-003.

**Test:** None (low).

### CLAUDE-programs-011: The end-to-end balance history is self-derived after the fill, and uses toy numbers

**Severity:** low

**Location:** `packages/frontier-e2e/test/history.synthetic.ts:59` to `:65`; `packages/frontier-e2e/test/flow.synthetic.test.ts:186`, `:214`, `:243`

**What is wrong:** For the `ledger`, `migration` and `claim` stages the recorded closing balances are computed from the same movement list they are then checked against. For those stages `checkHistory` proves only that accounts exist and movements are funded. Independent observed balances are used at initial funding, publication and the matched fill. The migration reserves are also given `residual: 0n` by assignment in the test, not by a check. The scenario is a fixed 10,000-unit worksheet with an 80 basis point fee sheet that divides exactly.

**Evidence:** `record()` without `observed` derives each closing balance from `movements`. A scratch check of the two synthetic adapters shows no residual in this scenario (4,951 + 9 and 9,901 + 19 for DBC; 4,960 and 9,920 for LaunchLab), so nothing is wrong in the numbers themselves.

**Impact:** The test title "conserve each asset through a synthetic claim" claims more than is checked after the fill. The composition never exercises the configuration in owner decision 1 (1bn supply, 200m net pool tokens, 25k net quote) or a rounding residual or a claim too small to pay (decision 5).

**Suggested fix:** Supply independent closing balances for the migration and claim stages, assert the curve account ends at zero, and add a second scenario on the decision-1 configuration with a fee split that leaves dust.

**Related seeds:** F13-ASTRA-002, R3-G4-004.

**Test:** None (low).

### CLAUDE-programs-012: The newest programs had no review, and the registers are out of date

**Severity:** info

**Location:** `programs/bark-settlement/settlement.localnet.c:1`; `programs/bark-wallet-receipt/receipt.localnet.c:1`; `programs/bark-liquidity-controller/controller.localnet.c:54`; registers in `docs/audit/R3-FINDINGS.json` and `docs/frontier/decisions.json` (outside the slice)

**What is wrong:**
- The settlement program, the paired controller branch and the wallet receipt program were committed on 2026-12-06 at 12:19 and 11:48 (`7b1bfbd2`, `812b4da8`), after the last GPT cross-review (`46c2e8e6`, 08:19). `docs/audit/R3-REVIEW-G8.md` says "F10 executable program/client: not reviewable: A14c missing", and R3-G8-003 is still titled "executable settlement … unavailable". Their status in `docs/frontier/STATUS.md` is the author's own "pass-with-limitations".
- `docs/frontier/decisions.json` still records Q01, Q03, Q04, N2 and N4 as unanswered, and `docs/state-of-the-project.md:47` says "Q01–Q17 and N1–N7 remain unanswered". The owner answered them on 6 December. Every module in this slice is admitted through `requireAssumption`, which throws as soon as a decision is recorded. That is fail-closed, but the in-scope tests will fail when the register is updated, and `ASSUME-Q04-NONE` ("no conduct rule active") now contradicts decision 18.

**Impact:** Readers of the registers would not know that the settlement code exists unreviewed, or that the gates are keyed to a state the owner has already changed.

**Suggested fix:** Add register entries for the A14c and A37 code with this review's findings. Plan the move from assumptions to recorded decisions as one change with the affected tests.

**Related seeds:** R3-G8-003.

**Test:** None (info).

## Seed status

No open `AUD-*` item in `docs/audit/OPEN.md` or `docs/audit/findings.json` cites a file in this slice.

| Seed | Status | Evidence |
| --- | --- | --- |
| R3-G7b-001 | still open | Host harness domain is small and its PDA double ignores the bump (`properties.synthetic.c:27`, `:60`). The paired build has no property coverage (005). One committed failure rollback is tested (`controller.localnet.mjs:105` to `:113`). |
| R3-G7b-002 | still open | The fee allowance is whatever the state signer supplies (`controller.localnet.c:33`). The verifier returns `coverage: "partial"` (`controller.synthetic.ts:102`). See also 003, 007, 008. |
| R3-G7b-003 | still open, wider than recorded | RPC and faucet are reachable beyond loopback (004). The explicit validator choice is not exclusive (009). An unpinned CLI is used (010). |
| R3-G7b-005 | still open (in-slice part) | `verifyPrefixes` returns digests of supplied snapshots and binds no receipt history (`controller.synthetic.ts:98` to `:106`). The coordinator side is outside this slice. |
| R3-G7b-006 | still open | A plain SIGHUP leaves the validator and its key files behind (006). |
| R3-G7a-002 | still open | Recorded fixtures carry account indices only. The decoder labels output `unqualified` and plans list `missing` items (`instruction-data.ts:28`, `:113`). |
| R3-G8-003 | still open; register text is stale | The program now exists and was unreviewed (012). This review found 001 and 002 in it. |
| R3-G8-004 | still open | Window completeness is asserted by the caller (`measurement.ts:46`). The report states devnet is unavailable (`measurement.ts:198`). |
| R3-G8-005 | appears fixed | `validateWindowProvenance` (`measurement.ts:224`) and the test "detached F11 windows retain checked provenance through serialization" pass. |
| R3-G8-001, R3-G8-002 | undetermined | Their files are in `frontier-wallet`, outside this slice. The in-slice `signing.localnet.mjs` was read but not run. |
| R3-G4-003 | still open | The flow test asserts terminal labels and bounded negative controls only. No independent lane records were added. |
| R3-G4-004 | still open | `restart()` reuses in-process journal entries (`flow.synthetic.test.ts:294`). No fresh-process or selected-store recovery. See also 011. |
| R3-G5-005 | still open | The flow ends in status `synthetic`, never paid or qualified (`flow.synthetic.test.ts:311`). |
| F13-ASTRA-002 | appears fixed, with a caveat | `checkHistory` and its regression test pass. Frames after the fill are self-derived (011). |
| F13-ASTRA-004 | appears fixed | Unmatched positions and intents are both reported (`measurement.ts:98` to `:114`); test passes. |
| F13-ASTRA-005 | appears fixed | Provenance is built and validated at every level (`measurement.ts:209` to `:245`); tests pass. |
| F13-ASTRA-006 | appears fixed | `validateFees` checks type and range (`conduct.ts:63` to `:75`); test passes. |

## Coverage

Read in full:
- `programs/bark-liquidity-controller/`: `controller.localnet.c`, `token.localnet.h`, `properties.synthetic.c`, `localnet.ld`, `build.localnet.sh`, `test.localnet.sh`, `elf.localnet.sha256`
- `programs/bark-settlement/`: `settlement.localnet.c`, `build.localnet.sh`, `elf.localnet.sha256`
- `programs/bark-wallet-receipt/`: `receipt.localnet.c`, `build.localnet.sh`, `elf.localnet.sha256`
- `packages/frontier-localnet/`: `README.md`, `package.json`, `tsconfig.json`, `src/` (3 files), `test/` (4 files)
- `packages/frontier-liquidity/`: `package.json`, `tsconfig.json`, `src/` (2 files), `test/` (4 files)
- `packages/frontier-solana/`: `package.json`, `tsconfig.json`, licence file, `src/` (5 files), `test/` (6 test files), `test/fixtures/opening.synthetic.ts`, `trade-data.synthetic.json`, the three `raydium-*.json` records
- `packages/frontier-e2e/`: `package.json`, `tsconfig.json`, `src/index.ts`, `test-kit/ports.synthetic.mjs`, `test/` (2 files)
- Outside the slice, as needed: `packages/frontier-gates/src/` (all), `packages/frontier-settlement/src/` and `test/settlement.localnet.mjs`, `scripts/ci-optional.mjs`, `.github/workflows/ci-optional.yml`, `docs/frontier/F7-AUDIT-PACKET.md`, the F7 and F10 localnet records, `docs/audit/R3-REVIEW-G7b.md`, parts of `R3-REVIEW-G4.md` and `R3-REVIEW-G8.md`

Read for structure only: `launchlab-accounts.recorded.json` and `meteora-probe.2026-12-05.json` (14,602 lines). Both are public devnet observations with account identities reduced to indices; a pattern search found no secret-like fields.

Run:
- `node --test` on the four packages' `dist/test/*.test.js`: 32 of 32 pass.
- `bash programs/bark-liquidity-controller/build.localnet.sh --check`: two builds identical, ELF `167d2521…` matches the pin. Settlement build to a temporary directory: both pins match (`eee8221c…`, `d18d48bc…`). Wallet receipt build: `daff2737…` matches.
- Host property harness (`properties.synthetic.c`): 10,000 sequences, exit 0.
- `packages/frontier-localnet/test/self.localnet.mjs` with the cached Agave 2.3.13: exit 0.
- The four review tests, with the results quoted above.

Checked and found sound:
- Cluster safety. The slice contains no RPC URL setting and no endpoint other than `127.0.0.1`. `requireCluster` refuses the mainnet genesis always and devnet or testnet for a local target. The genesis pin is the hash of the local `genesis.bin`.
- The paired fixture program ids are SHA-256 outputs of public strings (verified against the constants in both C files), so those builds cannot be deployed at their ids on a public cluster.
- Keys. Application signers are in-memory `KeyObject` closures. No key material is in the tracked files.
- Arithmetic in both programs: every add and subtract is guarded, and there is no multiplication or division. Loader input parsing, account-count and data-length bounds, duplicate-account refusal, and the syscall struct layouts match the legacy C ABI.
- Decoder constants: the three Anchor discriminators were recomputed and match.
- `timerBuckets`: the 11 percent bucket is floored and the controller bucket takes the dust, which is the conservative direction for decision 2.

Not done:
- `npm run test:localnet` beyond the self-test. The controller, handoff, deployment, signing and settlement scripts create `programs/*/dist/` build directories, which the review rules do not allow. The SBF binaries were therefore not executed in this review.
- `packages/frontier-wallet`, `frontier-migration`, `frontier-curve`, `frontier-fees`, `frontier-ledger` and `frontier-reconcile` sources, which the in-slice tests import, were not reviewed.
- Host firewall state for finding 004.

Left on the host by this review (outside the repository):
- `/tmp/bark-localnet-ANjFzG`: the ledger of the validator used for the SIGHUP experiment in 006. The validator process was stopped. Removing the directory was refused by the session's permission mode, so it needs manual deletion. It contains synthetic localnet key files.
- `/tmp/claude-review-programs/`: scratch build outputs and probe scripts.
