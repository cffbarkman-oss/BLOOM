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
| pool ATA holds everything | the supply is where the curve will price it |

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
npm run verify:chain            # starts nothing; needs a validator at 127.0.0.1:8899
node scripts/verify-chain.mjs --url http://127.0.0.1:8899
~~~

It checks the validator is up, creates and funds a payer if needed, runs the launch, and writes
`docs/evidence/write-path-latest.json` with the mint, pool account, signature, four assertions and
the full output.

Exit codes are the point:

| Code | Meaning |
| --- | --- |
| 0 | confirmed and all four assertions read back from chain |
| 1 | the transaction failed an assertion - evidence still written |
| 2 | no validator, no payer, or no airdrop: nothing was attempted |

**When to re-run:** after any change to `packages/txbuilder`, `packages/solana` instruction encoding,
or the message compiler. The run takes about 1.6 seconds plus the validator's start-up, so there is
no reason to guess.

