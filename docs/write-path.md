# The write path, verified on chain

For 130+ rounds this repository said: *the instructions are encoded and signed, but no validator has
executed them.* On 2026-11-19 a local validator did.

---

## The run

~~~text
$ node scripts/validator-send.mjs
plan: create-account -> initialize-mint -> create-ata -> mint-supply -> revoke-mint-authority
mint: 7DjnzQLX1S381Z1PYwB2FcCFHw2qBo6RXThEe5a1Lt82
pool ata: pCHiQMh3qa2fPHciBpQXeUzntAogB4M199sPHtSV6Kd
sent: 3zmZm9kB1oW961BTbtsd2nCeefM1iJwoQQZFPvBrw4uxPr4zRiTXUdk4D22uK9yYDrCvQ8CvipCvAkpyG8egE3kq
status: confirmed ok
mint owner: TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA
mint authority present: false | supply: 1000000000000000 | decimals: 6
pool token balance: 1000000000000000
verified on chain: mint exists, supply matches, authority revoked, pool funded
~~~

Evidence: `docs/evidence/write-path-2026-11-19.json`.

---

## What the assertions establish

| Assertion | Why it matters |
| --- | --- |
| mint owned by the Token program | `initialize-mint` produced a real mint, not just an account |
| mint authority **None** | the revoke landed - a launch that can still mint is not a launch |
| supply equals total supply | `mint-supply` wrote what the plan said |
| pool ATA holds everything | `mint-supply` put the whole supply in one token account. The script sets the pool owner to the payer, so that account is the payer's associated token account; no curve or venue pool holds or prices it in this run |

That last group is the difference between *matches the spec* and *works on chain*, and it is why the
claim existed.

---

## Three things the validator taught that documentation did not

1. **Preflight lied.** The test validator rejected a valid transaction with `BlockhashNotFound`;
   the identical bytes confirmed with `skipPreflight: true`. The script now skips preflight and lets
   the status poll decide, with the reason in a comment.
2. **Confirmed is ahead of finalised.** Reading the mint immediately after confirmation returned
   `null`; a retry loop at `confirmed` commitment fixed it. The account existed the whole time.
3. **The plan order matters and holds.** `assertPlanOrder` refused nothing here, but the run is the
   first end-to-end proof that minting-before-revoking compiles and executes as intended.

Each of these would have been invisible to a fixture, which is the entire argument for the round.

---

## Running it

~~~bash
solana-test-validator --reset
solana airdrop 5 /tmp/bark-payer.json
node scripts/validator-send.mjs --url http://127.0.0.1:8899
~~~

The toolchain installs with the official Agave script and lives outside the repository; the script
finds it on `PATH`.

---

## Re-running it

The one-shot proof in `docs/evidence/write-path-2026-11-19.json` is a fact from a day. The repeatable
version:

~~~bash
# starts nothing; needs a local validator at 127.0.0.1:8899 and the genesis hash it printed at start-up
npm run verify:chain -- --genesis <hash>
node scripts/verify-chain.mjs --genesis <hash> --url http://127.0.0.1:8899
~~~

It refuses any URL that is not a literal loopback address, and any validator whose genesis hash
does not match `--genesis` or is not admitted as localnet. It then creates and funds a payer if
needed, runs the launch, and writes `docs/evidence/write-path-latest.json`. The verifier lists the
labelled lines of the send script's output it needs: `plan`, `mint`, `pool ata`, `sent`, `status`,
`mint owner`, `mint authority present`, `pool token balance` and `verified on chain`. Each must
appear exactly once with a value; a missing, empty or repeated line fails the run and is named in
`missingFields`. The file records the cluster (`localnet`) and the pinned genesis hash, the mint,
pool account, signature and mint owner, and four assertions: status `confirmed ok` or
`finalized ok`, mint owned by the Token program, mint authority `false`, and the send script's
`verified on chain` line. It also lists any assertion that did not hold under `failedAssertions`.
`output` keeps only the listed lines. Anything else (errors, stack traces, RPC diagnostics) goes to
the terminal and never into the tracked file (AUD-114).

**What the committed file proves today.** `docs/evidence/write-path-latest.json` was captured on
2026-11-19 at 13:30 UTC from a local validator at `127.0.0.1:8899`, by an earlier version of the
verifier. That version split the output on the wrong separator (CLAUDE-gates-docs-006), so the
file's `mint`, `poolAta`, `signature` and `mintOwner` are `null` and its `confirmed` assertion is
`false`, while its `ok: true` reflects only the send script's exit status. It predates the genesis
pin and records no genesis hash, so the file alone does not show which cluster answered; only the
loopback endpoint is recorded. Its `output` text holds the run log (status `confirmed ok`, mint
authority `false`, supply and pool balance `1000000000000000`, `verified on chain`), but as
unchecked text, not as parsed fields. It has not been regenerated with the fixed verifier: no local
validator is installed on the queue runner, and the file is never edited by hand. Until a localnet
re-run replaces it, read its empty fields as missing evidence, not as a pass.

Exit codes are the point:

| Code | Meaning |
| --- | --- |
| 0 | the send exited 0, every listed line was read once, and all four assertions hold |
| 1 | the send failed, a listed line was missing, empty or repeated, or an assertion did not hold - evidence still written with `ok: false` |
| 2 | refused URL or genesis, no validator, no payer, or no airdrop: nothing was attempted |

**When to re-run:** after any change to `packages/txbuilder`, `packages/solana` instruction encoding,
or the message compiler. The run takes about 1.6 seconds plus the validator's start-up, so there is
no reason to guess.

