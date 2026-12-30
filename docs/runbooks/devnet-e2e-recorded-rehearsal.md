# Recorded devnet end-to-end rehearsal

> **Devnet only. No mainnet, no real funds, no custody.**
> **The rehearsal sign-off stays with Charlie. An agent never signs off the run.**

This runbook tells the operator what to run, what to record and when to stop.
The rules come from the [rehearsal specification](../bark/backend/DEVNET-E2E-REHEARSAL.md).
If the two differ, the specification wins: stop and report the difference.
All commands use [`scripts/frontier/devnet-e2e-rehearsal.mjs`](../../scripts/frontier/devnet-e2e-rehearsal.mjs), called "the script" below.

## What you can record today

The script cannot send a transaction yet.
It waits for a reviewed devnet transaction signer (blocker B1) and a reviewed message builder for the launch venue (blocker B5).

| Part | Result today |
| --- | --- |
| L1, L2 (localnet) | Run for real on a private local validator. |
| L3 (localnet dress rehearsal) | `blocked`. Phase L therefore ends `blocked`, exit 2. |
| D0 to D4 (preflight) | Read-only practice against devnet. The gate below is not met. |
| D5 (launch) | `blocked`, exit 2. The script then closes the run. |
| D6 to D11 | `not-run`, because the run is closed. |
| D12 (close-out) | Written by the script as part of the D5 block. |

A run recorded today ends `blocked`.
That is the correct result, and it is not a completed rehearsal.
The specification opens Phase D only after L1, L2 and L3 passed in the same run and Charlie approved the plan.
Until then the script still allows D0 to D4 as a dry run, but they are practice, not rehearsal steps.
Do not report the rehearsal as done until both blockers are resolved and a run has gone through every step.
The sections for D5 to D11 describe what to record once the script can send.

## Who does what

| Role | Does | Never does |
| --- | --- | --- |
| Operator (a person or an agent) | Runs each command once, keeps the log, stops the run. | Approves a plan, raises a limit, signs off. |
| Evidence reviewer (one fresh Fable session that did not write the script) | Reads the raw evidence and reports findings to Charlie. | Signs off. |
| Charlie | Approves the plan by its SHA-256. Gives a named sign-off before the first `--send`. Reviews the evidence. Alone decides on the rehearsal sign-off. | n/a |

These are not a sign-off: a `passed` summary, exit code 0, a green check, an agent review, or a merged pull request.

## Rules for the whole run

- **Devnet only.** Every devnet call goes to `https://api.devnet.solana.com`. The script refuses mainnet and any other endpoint.
- **No real funds.** Only free devnet SOL is used. Never request an airdrop or top up the wallet during a run.
- **No custody.** The only wallet is Bark's own capped devnet test wallet. No user wallet, key or money takes part.
- **Bark fee is 0 bps.** Any other Bark fee is a hard stop (S11).
- **Never retry a send.** This includes running a send step again because its record is missing.
- **Unknown stays unknown.** Never write 0, "ok" or "failed" for something you did not observe.
- **Never record** key bytes, the keypair path, a seed phrase, an environment dump, or signed bytes that were not sent.

Charlie's limits, which a plan may only tighten:

| Limit | Value |
| --- | --- |
| Wallet balance | at most 10 SOL |
| Balance floor | at least 2.0 SOL |
| Whole run | at most 1.5 SOL |
| One transaction | at most 0.5 SOL |
| Priority fee plus tip, per transaction | at most 0.01 SOL, with a warning above 0.001 SOL |
| Devnet-scaled graduation target | at most 0.5 SOL |

## Set up the recording

1. Use a clean checkout of `main` and build it with `npm ci && npm run build`. `git status --porcelain` must print nothing.
2. Check the tools:
   - Phase L needs `solana-test-validator` 2.3.x, a C compiler, the Solana CLI and the platform-tools LLVM in its default folder. The script does not pass `SBF_LLVM_BIN` on.
   - D0 needs the signer's Solana CLI, installed as described in [devnet-signer.md](../frontier/devnet-signer.md).
   - D3 needs `anchor`, only when the plan uses Meteora.
3. From the repository root, paste this into the shell you will use for the whole run. Set `PLAN` to the plan file Charlie approved, or to the draft for practice:

```sh
umask 077
export RUN="devnet-e2e-$(date -u +%Y%m%dT%H%MZ)"
export EVID="$HOME/bark-evidence/devnet-e2e/$RUN"
export LOG="$EVID/operator.log"
export PLAN="$PWD/docs/frontier/devnet-plan.launchlab.draft.json"
mkdir -p "$EVID"

note() { printf '%s NOTE %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$LOG"; }

rehearse() {
  set -o pipefail
  label=$1; shift
  printf '\n%s START %s: %s\n' "$(date -u +%FT%TZ)" "$label" "$*" | tee -a "$LOG"
  node scripts/frontier/devnet-e2e-rehearsal.mjs "$@" \
    --plan "$PLAN" --run-id "$RUN" --evidence-dir "$EVID" 2>&1 | tee -a "$LOG"
  code=$?
  printf '%s END %s: exit %s\n' "$(date -u +%FT%TZ)" "$label" "$code" | tee -a "$LOG"
}
```

`rehearse` logs the start time, the options, the output and the script's exit code.
The evidence directory must be outside every Git repository. If your home directory is one, choose another absolute path.

4. Open the log with the facts the script does not record:

```sh
note "operator: <name or session id>"
note "commit: $(git rev-parse HEAD); uncommitted files: $(git status --porcelain | wc -l)"
note "rehearsal sign-off: not signed off (Charlie only)"
```

5. Check the plan offline. This contacts no network and writes no evidence record:

```sh
node scripts/frontier/devnet-e2e-rehearsal.mjs --dry-run --plan "$PLAN" | tee -a "$LOG"
```

The `Plan: sha256` line shows the digest and whether Charlie approved it.
Today it says `(not approved)`, which is enough for read-only practice only.
Only Charlie's own reviewed pull request may record an approved digest in the script. An agent never changes it.
Read the [known gaps of the draft plan](../frontier/devnet-plan.md#known-gaps-before-approval) first. Its program rows may be out of date, and D0 then stops with S3.

## How to record each step

1. Run the step's command once, through `rehearse`.
2. Read the exit code and follow this table.

| Exit | Meaning | What you do |
| --- | --- | --- |
| 0 | The step is recorded as `passed`, `skipped` or `unsupported`. | Check the record, then go on. |
| 1 | Wrong command (`Usage:`) or an unexpected error. | After `Usage:` nothing ran, so correct the command. After any other error the run is over. |
| 2 | Blocked before any send, or a close-out that is not a pass. | The run is over. Only Phase L today differs, see below. |
| 3 | Hard stop. | The run is over. Tell Charlie the run id, the stop and the summary path. |

3. Open the step's record in `$EVID` and compare it with the "Check" list of that step. Every record must also show:
   - the right `runId`, `planSha256` and `sourceCommit`;
   - `cluster` and `profile` both `devnet` (`localnet` and `test` in Phase L);
   - the `label` that says it is a rehearsal;
   - `observedAt` and `slot` (`slot` is always `unknown` in Phase L).
4. Log one line, for example `note "D0 passed; checked W1-W6; opening balance 5000000000 lamports"`.
5. If the record and the output disagree, or a field is missing, log that and stop.

When the script stops or blocks a run, it writes the record and the close-out itself. The run id is then closed: start again later with a new one.
A hard stop before the run starts, such as a refused plan, writes no record. Your log is then the only trace, so keep it.
Never edit, rename or delete a record. The script never overwrites one either.

**One run id has one mode.** The script treats a record made without `--send` as foreign to a run with `--send`, and stops with S10.
In a send run, give every Phase D command `--send`, the read-only ones too. Those still send nothing.
Today, leave `--send` out everywhere: the script refuses it and closes the run id. The commands below show today's form.

## Phase L: localnet first

`BARK_DEVNET_KEYPAIR` must be unset. Localnet uses keys that exist only in memory.

```sh
unset BARK_DEVNET_KEYPAIR
rehearse "Phase L" --target localnet --validator /absolute/path/to/solana-test-validator
```

This one command runs L1, L2 and L3. Do not also write the specification's separate L1 and L2 commands into the same `$EVID`. They use the same file names, and the script then stops with S10.

| Record | Check |
| --- | --- |
| `L1-test-localnet.localnet.json` and `.log` | `passed`; every line has profile `test` and `synthetic: true`. |
| `L2-localnet-wallet.localnet.json` and `.log` | `passed`; versions `legacy` and `0` are both listed. |
| `L3-localnet-dress.localnet.json` | `blocked` today. |
| `L3-summary.localnet.json` | `blocked` today. It must be `passed` before any devnet send. |

Phase L ends with exit 2 today, because L3 is blocked. If L1 and L2 passed, you may still practise the read-only preflight in the same run id.
First log that the gate is not met:

```sh
note "Phase D gate not met (L3 blocked, plan not approved): D0-D4 are read-only practice"
```

If L1 or L2 did not pass, stop here.

## 1. Preflight (D0 to D4)

Run these lines one at a time. After `read`, paste the absolute path of the key file and press Enter. Nothing appears on the screen, in the log or in the shell history:

```sh
unset BARK_MAINNET_READ BARK_RPC_URL BARK_DEVNET_RPC
export BARK_FRONTIER_PROFILE=devnet
read -rs BARK_DEVNET_KEYPAIR && export BARK_DEVNET_KEYPAIR
rehearse preflight --target devnet --preflight
```

The file must be outside every Git worktree. From here on, do not run `env`, `printenv` or `set` in this shell.

| Record | Check |
| --- | --- |
| `D0-preflight.devnet.json` | `passed`; W1 to W6 are all listed; `address` is the full approved address; the opening balance is at most 10 SOL and covers the plan total plus the floor; `planSha256` equals the digest in your log. Copy any `planWarnings` into the log. |
| `D1-r1-smoke.devnet.json` | `passed`, or `skipped` when a register answer stopped this optional check. |
| `D2-wallet-fence.devnet.json` | `passed` with 0 signs, 0 simulations and 0 dispatches. Anything else means the fence leaked: tell Charlie. |
| `D3-venue-idl.devnet.json` | `passed` with `idlMatches: true` twice, or `skipped` for a LaunchLab plan. A match is not proof that the program behaves the same. |
| `D4-program-drift.devnet.json` | `passed`; no program changed or was unavailable; no mainnet row. |

The preflight signs nothing and leaves the run open.
If you end here on purpose, go to [close-out](#9-close-out-d12).

## 2. Launch (D5)

Before the first send, all of this must be true. Otherwise, do not send.

- Phase L passed in this run id with the same plan file.
- The offline plan shows `(approved)` next to the plan's SHA-256.
- Charlie gave a named sign-off for `--send`. Log its date and exact words.

```sh
rehearse launch --target devnet --step launch
```

- **Today:** `blocked`, exit 2, and the run closes. Go to [Hand over the evidence](#hand-over-the-evidence).
- **Record:** `D5-launch.devnet.json` with the signature, slot, finality, invoked programs, lamports before and after, mint, pool, budget against actual debit, and the 0% Bark fee configuration.
- **Check:**
  - One transaction landed at `finalized`.
  - The only signers are the approved address and the fresh mint key.
  - The debit is within the launch budget.
  - The mint and the pool read back with the expected owners.
- **Stop:** any hard stop. If the outcome is unclear, go to [recovery](#8-outcome-unknown-recovery-d11).

## 3. Buy (D6)

Read the quote before you confirm. It must show the amount in, the minimum out, the expiry height, every charge and the recipient.
Your confirmation covers this one quote, once. It is not a sign-off of the run.

```sh
rehearse buy --target devnet --step buy
```

- **Record:** `D6-buy.devnet.json` with the quote digest, consent time, signature, debits and credits per account, and each fee with its payee.
- **Check:**
  - It landed at `finalized`.
  - Tokens received are at least the minimum out.
  - The SOL debit is at most the quoted maximum.
  - The Bark fee is exactly 0. Venue and network costs are listed separately.
- **Stop:** any hard stop, less than the minimum out, or a Bark fee above 0.

## 4. Sell (D7)

Sell no more than D6 bought. Read and confirm a new quote, as for the buy.

```sh
rehearse sell --target devnet --step sell
```

- **Record:** `D7-sell.devnet.json`, with the same fields as the buy.
- **Check:**
  - It landed at `finalized`.
  - SOL received is at least the minimum out.
  - The token balance fell by exactly the amount sold.
  - The Bark fee is exactly 0.
- **Stop:** as for the buy.

## 5. Migration (D8)

Run this step even when the plan has no graduation target. The receipt step needs its record.

```sh
rehearse migrate --target devnet --step migrate
```

- **Record:** `D8-migrate.devnet.json`. Without a target it says `unsupported`, which is never a pass of the migration.
- **Check, when the plan has a target:**
  - The record says `devnet-scaled: not Config A`.
  - The successor pool exists at `finalized` with the expected owner.
  - The deposits equal the plan's prediction.
  - Liquidity protection and the live pool fee are observed values or `unknown`.
- **Stop:** any hard stop, a missing successor pool, or a deposit that differs from the plan.

## 6. Receipt (D9)

This step only reads.

```sh
rehearse receipt --target devnet --step receipt
```

- **Record:** `D9-receipt.devnet.json`, one row per operation: signature, slot, finality, balance changes and disposition.
- **Check:**
  - Every signature of the run has a row at `finalized`.
  - Every row is `matched`.
  - Every invoked program is in the plan.
  - The balance replays from the D0 opening balance to the current balance with no gap.
  - Total spend is within the plan total.
- **Stop:** any row that is `unmatched` or `unknown`. Do not go on to D10 or D11.

## 7. Claim drill (D10)

This step reads the claim balance and sends nothing.
With a 0% Bark fee, nothing accrues to Bark. A venue-side creator or LP claim may still be above 0.
Expect one on Meteora DBC, where the creator fee is at least 0.20% of each trade.

```sh
rehearse claim --target devnet --step claim
```

- **Record:** `D10-claim.devnet.json` with the claim source, the observed amount and the action `none`.
- **Check:** the amount was read, and the record matches its row:

| Observed amount | The record says | What you do |
| --- | --- | --- |
| 0 | "nothing to claim" | Go on. |
| Above 0 | The exact amount, as an accrued claim. Never 0 or "nothing to claim". | Do not claim it. Log the source and the amount, tell Charlie, then go on. |

The specification allows a claim only when the plan lists it, and today's plan format has no claim step.
An accrued claim is preserved, even when it is too small to pay out. Never drop it or round it down to 0.

- **Stop:** a negative or unreadable amount, an unknown amount shown as 0, an accrued claim recorded as 0 or "nothing to claim", or a claim sent that the plan does not list.

## 8. Outcome-unknown recovery (D11)

```sh
rehearse recovery --target devnet --step recovery-drill
```

- **Drill A:** a buy is signed and never broadcast. The expected verdict is `not-executed`.
- **Drill B:** a buy is broadcast and its response is dropped. The expected verdict is `executed`, and it then reconciles as in D9.
- **Record:** the specification asks for `D11-recovery-A.devnet.json` and `D11-recovery-B.devnet.json`. The script's step table still names one file, `D11-recovery-drill.devnet.json`. Whichever exists, both drills must be covered.

### The procedure, for a drill or any unclear send

A send is unclear when you do not have a finalized result for it. A timeout, a lost connection and a crashed script all count.

1. Log "Outcome unknown. Don't retry." Do not run the step again, even when it left no record.
2. Log the signature and its `lastValidBlockHeight` if you have them. If either is missing, the outcome stays unknown: go to step 6.
3. Wait until the **finalized** block height is above `lastValidBlockHeight`. Use the height, not a clock. The transaction can then no longer land. This alone proves nothing about whether it already did.
4. Read the signature status at `finalized` with `searchTransactionHistory: true`. Then compare the payer and recipient balances with the snapshot taken before signing.
5. Choose the verdict only from both proofs:

| Signature status | Balances | Verdict |
| --- | --- | --- |
| Finalized, `err` is null | changed | `executed`. Reconcile it as in D9. |
| Finalized, `err` is set | changed | `landed-failed`. The network fee was paid and the trade did not happen. |
| Not found after expiry | unchanged | `not-executed`. |
| Anything else | any | Still unknown (S5). |

The specification names `executed` and `not-executed`. The script adds `landed-failed`, so that a failed trade is never called executed.

6. If it is still unknown, stop and tell Charlie. Never choose the most likely verdict.
7. Log the remaining quantity and cost. A new attempt always needs fresh consent. The drills make none.

- **Check:** each drill has its expiry height, observed height, status result, balances before and after, verdict and the "Don't retry" text. Neither drill sent twice.
- **Stop:** a verdict from expiry alone, a status that disagrees with the balances, any resend, or a verdict other than the expected one.

If the script already closed the run, finish the reads and record them in `$LOG`. The closed run id takes no new records.

## 9. Close-out (D12)

Every started run gets a close-out, a stopped one too. If `summary.devnet.json` exists, the script already wrote it. Otherwise run:

```sh
rehearse closeout --target devnet --step closeout
```

- **Record:** `summary.devnet.json` with a status for every step, the opening and closing balance, the spend against the plan, and the floor check.
- **Check:** compare the step statuses with your log, and list each one that is not `passed`.

| Summary status | Exit | Meaning |
| --- | --- | --- |
| `passed` | 0 | Every step is `passed`, `skipped` or `unsupported`, and the balance check holds. It is still not a sign-off. |
| `incomplete` or `not-run` | 2 | A step or a balance has no passing evidence. Normal after a preflight-only run. |
| `blocked` | 2 | A tool, decision or precondition was missing. Normal today. |
| `stopped` | 3 | A hard stop, including a closing balance below the floor (S7) or spend above the plan (S6). |
| `error` | 1 | An unexpected error ended the run. |

If the summary cannot be written, the run is never a pass (S10).

## Hand over the evidence

1. Remove the keypair path from the shell, then seal the evidence. Write nothing to `$EVID` afterwards.

```sh
unset BARK_DEVNET_KEYPAIR
note "run ended; evidence sealed; rehearsal sign-off: not signed off (Charlie only)"
(cd "$EVID" && grep '^  "status"' -- *.json; find . -type f ! -name SHA256SUMS -exec sha256sum {} + > SHA256SUMS; sha256sum SHA256SUMS)
```

2. Give Charlie and the evidence reviewer the run id, the location of `$EVID` and the digest of `SHA256SUMS`. They check the files with `sha256sum -c SHA256SUMS`.
3. Keep the raw evidence private and outside every repository. Do not paste it into a pull request or a chat.
4. If a public record is wanted, commit only a redacted summary through a draft docs pull request:
   - Keep the label "devnet rehearsal: not production, not qualification evidence".
   - Shorten each signature to its first 8 and last 8 characters.
   - Leave out local paths, user names and raw logs.
   - Keep every `unknown`, `blocked`, `unsupported` and `not-run` status as it is.
5. Fill in this form for Charlie:

```text
Devnet rehearsal: not production, not qualification evidence
Run id:
Source commit:
Plan SHA-256, and whether Charlie approved it:
Summary status and exit code:
Steps that are not passed, each with its reason:
Facts that are still unknown:
SHA256SUMS digest:
Evidence reviewer and findings (not a sign-off):
Rehearsal sign-off (Charlie only): not signed off
```

An agent may fill in every line except the last one.
That line stays `not signed off` until Charlie's own dated decision is recorded in [DECISIONS.md](../bark/context/DECISIONS.md). An agent never writes the sign-off for Charlie or infers it from silence.

A signed-off devnet rehearsal still clears nothing for mainnet, real funds or custody.
Those need the outside security audit and Charlie's separate approval.
