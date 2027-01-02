# Devnet signer: the pinned wallet and where the Solana CLI is installed

`loadDevnetSigner` in `packages/frontier-gates/src/keys.ts` opens one wallet only: the capped devnet
wallet `FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv` (owner decision 6 Dec 2026 #3, pinned under
8 Dec 2026 R8 and 10 Dec 2026 Money 6 A). A key file with any other address is refused. It is a
devnet address; nothing here is cleared for real funds.

That wallet signs off-chain messages and serves the read-only steps of a v1 plan. It can no longer sign
a devnet transaction. The M2 rehearsal signs only with the disposable wallet of an approved
v2 plan, described [below](#the-disposable-wallet-of-the-m2-rehearsal).

The signer runs `solana-keygen` and `solana` from one fixed directory, `/opt/bark/solana/bin`, and
never looks them up on `PATH`. Before a binary is handed the open key file it must be a regular file
reached through no symlink, and it and every directory above it must be owned by root or by the user
running the signer and must not be group- or world-writable. The one exception is a sticky directory
(such as `/tmp`) above the binary's own directory: only an entry's owner can replace it there, and
that owner is checked too. The child process gets an empty environment, so the CLI finds its home
directory from the account's passwd entry; an account with no such entry cannot sign (CLI 4.1.2
stops when it finds no home directory). To install, copy the two binaries from the Solana CLI
release in use (4.1.2 is the version recorded in [DEPENDENCIES.md](DEPENDENCIES.md)), as root:

```sh
sudo install -d -m 0755 /opt/bark /opt/bark/solana /opt/bark/solana/bin
sudo install -m 0755 -o root -g root RELEASE/bin/solana RELEASE/bin/solana-keygen /opt/bark/solana/bin/
```

`RELEASE` is the release directory, for example the target of
`~/.local/share/solana/install/active_release`. A symlink into that directory is refused, so copy the
files again after a CLI upgrade. The signer also checks each signature the CLI prints against the
pinned address and Solana's off-chain message encoding (version 0) before returning it.

The address and the directory are constants in reviewed source. Changing either is a protected
change to `packages/frontier-gates/`. Tests use stand-in binaries through `loadPathSignerForTest`,
which works in the `test` profile only and takes the directory as an argument; no environment
variable can redirect the devnet signer.

## The disposable wallet of the M2 rehearsal

`openDevnetWallet` in the same file opens a fresh wallet. It serves one rehearsal and is then retired.
Its address comes from the plan. The plan counts only when its SHA-256 equals `APPROVED_PLAN_SHA256`, a
constant in `scripts/frontier/devnet-e2e-rehearsal.mjs`. That value is `null` today, so no wallet can be opened. No
option, environment variable or argument can name another wallet. `BARK_DEVNET_KEYPAIR` only says
where the key file is, and that file must hold the key of the planned address.

The wallet reads all its evidence itself: the cluster, block heights, signature statuses, balances and the fee of each message. Its reader is
`devnetWalletReader` in the same file. It makes read-only calls to `https://api.devnet.solana.com` and nothing else. A caller that
passes a reader of its own is refused. Only the `test` profile accepts another reader, through `openDevnetWalletForTest`.

### Owner decision of 1 Jan 2027

On 1 Jan 2027 at 22:24 CET Charlie chose the terms of this rehearsal:

- a fresh disposable devnet wallet, which replaces the pinned wallet `FFJ3...pv` for this rehearsal;
- one funding of exactly 4 SOL and no top-up;
- a floor of 2 SOL, which no debit may break;
- at most 0.5 SOL per transaction, and 1.2 SOL for all spending together.

Spending all of it still leaves 2.8 of the 4 SOL. The floor is checked as well, before every reservation.
These are limits only. The decision approves no plan, and `APPROVED_PLAN_SHA256` stays `null`.

### Procedure

Keep this order. A wallet funded before step 5 is refused for good.

1. Charlie authorizes the rehearsal. Nobody makes a key before that.
2. Make a fresh key outside every repository, as the user who runs the rehearsal. `--silent` keeps the
   recovery words off the screen. Read the public address, and do not fund it.

   ```sh
   install -d -m 0700 ~/bark-devnet-wallet
   /opt/bark/solana/bin/solana-keygen new --silent --no-bip39-passphrase --outfile ~/bark-devnet-wallet/wallet.json
   chmod 600 ~/bark-devnet-wallet/wallet.json
   /opt/bark/solana/bin/solana-keygen pubkey ~/bark-devnet-wallet/wallet.json
   ```

   Once per host, also make the directory for the [latest state of each budget](#budget-records). Only root can. Without it no wallet opens.

   ```sh
   sudo install -d -m 0700 -o "$(id -un)" -g "$(id -gn)" /var/lib/bark-devnet-wallets
   ```

3. Put the address in a plan. The tool works offline, makes no key and records no approval. It prints the
   plan on standard output and its digest on standard error. It reads a v1 or a v2 plan. Without `--wallet`
   it prints an unbound draft. A draft can be reviewed but can never sign. The run total of a v1 plan becomes
   `cumulativeCapLamports`, lowered to 1.2 SOL if it is higher. Its floor was set for the old pinned wallet and is
   not copied: the draft states the owner's 4 SOL funding and 2 SOL floor. A v2 plan keeps the limits that it sets
   tighter, a higher floor included. The earlier v2 terms, funding of 2 SOL and a 0.5 SOL
   floor, are both refused.

   ```sh
   node scripts/frontier/devnet-e2e-rehearsal.mjs --draft-wallet-plan \
     --plan docs/frontier/devnet-plan.launchlab.draft.json --wallet ADDRESS > plan.json
   sha256sum plan.json
   ```

4. Charlie reviews the plan and approves its digest. A reviewed pull request records it in
   `APPROVED_PLAN_SHA256`. Any later change to the file gives another digest and needs another approval.
5. Run D0 before the funding, with `--target devnet --plan plan.json --preflight`. It reads the finalized
   history and records the wallet as fresh. It then ends blocked with "the wallet is recorded as fresh
   and not funded". This step writes the first budget record, in dry-run mode too.
6. Charlie sends exactly 4 devnet SOL in one transaction and waits for its finalization. The script has no
   airdrop call.
7. Run D0 again with a new run id. It passes only if the history shows that one funding, from 0 to 4 SOL, as the
   wallet's first transaction. What is left of the plan total must fit above the plan's floor too (check W4). D0 is not
   the last word: [every planned step checks the wallet again](#checks-before-a-step).
8. Each transaction is reserved, signed and then settled. Nobody can tell the wallet an outcome: it reads the
   [evidence](#how-an-outcome-is-proven) itself. Until that proves an outcome, it stops with "Outcome unknown. Don't retry."
9. Retire the wallet after the run. A second funding is refused, and so is another plan for the same wallet.

### Plan format `bark.devnet-e2e-plan.v2`

A v2 plan is a v1 plan with a `wallet` member in place of `floorLamports` and `runTotalLamports`. Each
transaction also states `tipLamports`. The file must be exactly the two-space JSON that the tool prints,
with one final newline. The digest covers every byte of it.

| Member of `wallet` | Allowed value |
| --- | --- |
| `address` | the fresh wallet, or `null` in an unbound draft |
| `genesisHash` | the devnet genesis hash |
| `singleUse` | `true`: one plan per wallet, whatever the run id |
| `fundingLamports` | exactly 4,000,000,000 (4 SOL), once |
| `transactionCapLamports` | at most 500,000,000 (0.5 SOL) |
| `cumulativeCapLamports` | at most 1,200,000,000 (1.2 SOL) for all transactions together |
| `floorLamports` | at least 2,000,000,000 (2 SOL) |
| `priorityPlusTipCapLamports` | at most 1,000,000 (0.001 SOL) per transaction |
| `maxTransactions` | at most 12 |

The members keep this order. None may be missing or added. A plan may be tighter than these limits and
never looser. A debit is the amount, network fee, priority fee, tip and rent together. Proceeds are never
subtracted. Failed transactions, unknown outcomes and reservations that were never sent count in full.

The caller states these costs, but not the fee alone. Before a reservation the wallet asks its own reader what devnet charges for
exactly this message. The network and priority fee must together be that amount. A missing or different quote is refused, and nothing is stored.

### Budget records

The budget is a directory named after the wallet, under `.bark-devnet-wallets` in the home directory of the
account's passwd entry. Every process, run id and plan for that wallet therefore meets the same budget. Each step is
one numbered file: `opened`, `funded`, then `reserved`, `signed` and `settled` for each transaction. An `observed` file can come between
them (see [Finalized history](#finalized-history)). A record
is created exclusively and synced to disk before the key is used, so of two processes only one can win. Each
file ends with a digest that covers it and all files before it. They hold public facts only, and no key or path. Each file except
`signed` also keeps the finalized snapshot it was made from. A `reserved` file also keeps the block height and its slot.
A budget whose files lack these is refused, such as one written in an earlier format.

A second record lies outside the home directory: `/var/lib/bark-devnet-wallets/ADDRESS.json`. It
states how many records there are and the digest of the last one. Each step is written and synced in both places
before anything can be signed. On every use the two must agree exactly. So a lost last record, a shorter copy, a deleted
budget and a missing or changed second record all refuse the wallet, and a budget of the earlier format without
a second record is refused too. Nothing is repaired or started again.

An old copy of the whole home directory is refused too: its records fit each other, but not the second record. That only
holds while one restore cannot reach both. So the path is a constant, and one inside the home directory is refused. It must
belong to this user with mode 700, and nobody else may be able to replace it. The tool never makes it.

Right before the key is used, the wallet reads both places once more. Both must still hold this exact reservation, open and with no signature stored.
If either one lost it in the meantime, the key is not asked.

A budget starts only when neither place knows the wallet and its finalized history is empty. If the process dies
between the two writes, the wallet stays refused for good. That reservation then counts as unknown, and the rehearsal needs a fresh
wallet and a new approval. Another process that looks between the two writes is refused for that moment.

The wallet is also refused when a record is changed, out of order or writable by others.

### Finalized history

D0 and every reservation read one finalized snapshot: the balance, and the wallet's lamports before and after each
transaction that names it. The transactions must form one unbroken line:

- the first one is the funding, from exactly 0 to exactly 4 SOL;
- each later one starts from the balance that the one before it left;
- no balance on the way is below 0 or above 4 SOL, and the last one is the finalized balance;
- every payment by the wallet and every change of its balance belongs to a recorded reservation.

Net changes are not enough, because a funding from 5 to 9 SOL also adds 4. A list of 1,000 transactions may be cut off, so it is
refused. So are duplicates, rows that are not finalized and unreadable balances. Each transaction must list every account once,
with one balance before and one after. Its error must be the same in the list, in the transaction and in the signature status. It must also be
an error that Solana has, with details of its kind. An error that this code does not know is refused until a reviewed change adds it.

The payer is the first account of the message itself. An account from a lookup table never signs, so it is never taken for the payer.
A message that has fewer accounts of its own than signatures is refused.

When a snapshot shows a transaction that no record holds yet, an `observed` record keeps it before anything else happens. That holds
for opening the wallet, for a reservation and for a settlement, also when the settlement then proves nothing. So a payment that one process saw cannot
disappear for the next one. A snapshot that is itself refused is not kept.

What a stored snapshot showed is final. Every later one must repeat its transactions exactly, with the same slots, errors and
balances, and may only add transactions of later slots. The wallet checks this on opening, at each reservation and at each settlement. If a provider revises its answer, or adds a transaction late, the wallet is refused until the answer fits again. D0 also refuses when its own first
balance read differs from this snapshot. Even a top-up of one lamport by a stranger ends the wallet for good.

### Checks before a step

Opening the wallet gives one view: a snapshot, and the budget that was checked against it. D0 uses that pair only. It never
combines the balance with a later budget read. If the number of records or the last seal has changed by the end, D0 stops.

D5 to D8 and D11 open the wallet again and repeat these checks. They project the step itself and the steps after it. So a changed
balance, an open reservation or too little room stops the step, whatever D0 recorded. If the wallet cannot be checked,
that is one more reason why the step is blocked. All other send blockers stay.

### How an outcome is proven

`reserve` returns the identifier of the reservation, and `settle` takes only that identifier. The wallet then asks its own
reader. The answer must repeat the identifier, wallet, message and signature. Evidence about anything else is refused.

| Outcome | What the finalized evidence must show |
| --- | --- |
| `executed` | the status of the signature is finalized with `err: null`, and the history holds the same transaction |
| `landed-failed` | the same with an error, and the transaction took its network and priority fee at most |
| `not-executed` | the block height is above the message's limit, the signature has no status, and the history lacks the transaction |

The limit is fixed at the reservation: the finalized block height at that time plus 150 blocks. The message's blockhash
must be valid and finalized then, so the limit is never too low. The block height is read before the status and the
balances. Otherwise a transaction could land between the two reads. At the limit itself it can still land.

All these facts must also fit one order of events:

- no read is older than the reservation;
- a block height is never above its slot, never falls and grows by at most the slots that passed;
- it also grows by at least the finalized blocks that are known in between: one for every slot of a listed transaction or of an earlier read;
- a status is not read before the slot in which it says that the transaction landed;
- a transaction does not land after its last block.

The status reply must hold exactly one entry, because one signature was asked for. Only a null there says that there is no status. A finalized
status has no count of confirmations. One that still states a count contradicts itself and proves nothing.

A reservation without a stored signature may still have been signed. It settles as `not-executed` only above the same
limit, and only if every payment in the history is recorded. Missing, stale, contradictory or unavailable
evidence leaves a reservation open. The proof is stored with the outcome and checked again on every use. An
outcome never gives budget back.

### Key file

All checks above still apply. In addition the key file must be a regular file of this user with mode 600, in a
directory of this user with mode 700, and nobody else may be able to replace it. The old pinned wallet and the
addresses in [denied-public-keys.json](denied-public-keys.json) are refused before the key file is opened.

### What this does not do

- Nothing here sends a transaction. The rehearsal still lacks its transaction signer and its message builder.
- Both places of the budget are ordinary files that this account can write. Losing or rolling back either one is refused, the whole home
  directory included, and a wallet that is open also refuses old copies of both. Only a restore that reaches both places between two
  runs, such as one of the whole disk, is not noticed until the transaction shows in the finalized history. Never
  restore, edit or delete these files.
- Use one host and one account. A second host has no budget for the wallet, so it refuses a wallet with history.
- The checks trust the answers of the one fixed devnet endpoint. Missing, unreadable or contradictory answers are refused.
- v1 plans stay readable for offline replay and the read-only steps. They never lead to a send.
- An outside audit has not seen this. It is for devnet only and not cleared for real funds.
