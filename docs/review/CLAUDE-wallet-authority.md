# Claude review: wallet-authority

## Header

| Field | Value |
| --- | --- |
| Slice | `wallet-authority` |
| Scope | `packages/wallet`, `packages/frontier-wallet`, `packages/embedded`, `packages/auth`, `packages/authenticity`, `packages/compliance`, `packages/frontier-compliance`, `packages/frontier-gates`, `packages/frontier` |
| Model and effort | `fable` / `xhigh` |
| Head | `74c3c9a5` (branch `frontier/round3b-2026-12`) |
| Date | 2026-12-07 |
| Review type | Same-model review (Claude), fresh session; not an independent or human audit |

This is a review only. Nothing outside this file and `review-tests/wallet-authority/` was created or changed. No network, keys, funds or git writes were used.

## Summary

- No critical or high findings. I found no path in this slice that can sign, send or read on mainnet, and no code that stores a private key or seed phrase.
- The strongest part of the slice is the F9 rehearsal gate in `frontier-wallet`: the transaction parser, the exact-return check, the small-order key rejection and the reservation markers all held up under probing.
- The main weakness is a fail-open default: an unset `BARK_FRONTIER_PROFILE` is treated as the synthetic `test` profile, which satisfies every frontier `test`-only fence (001). The recon packages deliberately refuse that inference; the frontier packages do not.
- The F9 gate checks the consent cap against a fee number supplied by the consent itself and never observes the network fee (002).
- `verifyClaim` returns `valid: true` for a self-asserted claim about any mint unless the caller remembers an optional pin (004).
- The older recon packages (`auth`, `authenticity`, `embedded`, `wallet`) validate less strictly than the frontier ones: small-order keys, non-finite clocks, unknown custody values and over-long input are all accepted (003, 005, 006, 007).
- Baseline: `node --test` over the nine packages' `dist/test/*.test.js` gave 156 tests, 151 pass, 5 todo, 0 fail. The five todos are honest placeholders for unapproved F14/F16 work, not disguised passes.
- All 18 in-slice seeds were checked: 10 still open, 8 appear fixed (5 of those with a residual recorded here).

| Severity | Count |
| --- | --- |
| critical | 0 |
| high | 0 |
| medium | 3 |
| low | 11 |
| info | 1 |

Tests are mandatory only for critical and high findings. I wrote failing tests for nine of the findings anyway (001 to 008 and 011); each was run with `node --test <file>` and fails on the current code for the stated reason.

## Findings

### CLAUDE-wallet-authority-001: an unset `BARK_FRONTIER_PROFILE` is treated as the `test` profile

**Fix status:** fixed in bark-recon #20.

**Severity:** medium

**Location:**
- `packages/frontier-gates/src/profile.ts:6` (the default) and `packages/frontier-gates/src/profile.ts:11` (the exported constant)
- Fences that rely on it, for example `packages/frontier-wallet/src/gate.ts:117`, `packages/frontier-compliance/src/hooks.ts:20`, `packages/frontier-gates/src/keys.ts:66`, `packages/frontier-gates/src/cluster.ts:21`
- `packages/frontier-gates/test/guards.test.ts:23` (a test that pins the default)
- `docs/env.md:103` (documents the default) against `docs/env.md:27` (documents the opposite rule for recon)

**What is wrong:** `parseProfile(undefined)` returns `"test"`. An ordinary process that was never configured therefore passes every frontier fence written as `profile !== "test"`. A search finds roughly 45 comparisons of a profile value with `"test"` across 13 `frontier-*` packages. The recon side refuses this inference: `packages/compliance/src/recon.ts:22-30` and `packages/paper/src/leaderboard-access.ts:13-15` treat an unset profile as `test` only inside a `node:test` child, and `packages/auth/src/telegram-binding.ts:26` requires the exact string.

**Evidence:** The test spawns a plain `node` child with no `BARK_*` variables and no `NODE_TEST_CONTEXT`. In that child the recon hook denies, the frontier profile is `test`, and the F9 rehearsal runs through wallet signing to dispatch using the `matrixFixture` permits (exported publicly as `@bark/frontier-compliance/test-kit`, `packages/frontier-compliance/package.json:18`).

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-001.review.test.mjs
not ok 1 - an unconfigured ordinary process is not inferred to be the frontier test profile
  error: 'frontier profile defaulted to test with the variable unset'
not ok 2 - the F9 wallet rehearsal does not reach signing or dispatch in an unconfigured process
  error: 'rehearsal ran to completion: dispatched:1 signs:1'
```

**Impact:** Missing configuration selects the most permissive profile. Synthetic permits, `generateTestSigner`, the localnet receipt lane and the testnet branch of `requireCluster` all become available by omission. This does not open a funds path today: `requireCluster` denies the mainnet genesis in every profile, the devnet lane of the gate needs a fixture blockhash that cannot land (`gate.ts:99`), `loadDevnetSigner` needs an explicit `devnet` profile, and item flags default off. The risk is that every later fence written against "test only" inherits a default nobody chose.

**Suggested fix:** Make the profile explicit. Treat an unset value as a denying state, or adopt the recon rule (unset counts as `test` only inside a `node:test` child). Update `guards.test.ts:23`, `docs/env.md:103` and the test scripts to set the variable. Use one shared helper for both halves so the rule cannot diverge again.

**Related seeds:** R3-G10-001 (same theme: ambient profile admission), R3-G10-005

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-001.review.test.mjs` (fails 2 of 2)

### CLAUDE-wallet-authority-002: the F9 gate never observes the network fee, so the consent cap is checked against a self-declared number

**Fix status:** fixed in bark-recon #20.

**Severity:** medium

**Location:**
- `packages/frontier-wallet/src/gate.ts:106-113` (cap arithmetic; the comparison is on line 112)
- `packages/frontier-wallet/src/gate.ts:74-87` (`FixtureHost` has no fee port)
- `packages/frontier-wallet/src/gate.ts:50` (the review summary shows `c.fee`)
- `packages/frontier-wallet/test/scenario.synthetic.ts:30` (fixture fee of 5 lamports)

**What is wrong:** The only fee the gate knows is `c.fee`, a field of the consent row. The cap check is `plan.amount + c.fee > c.maxDebit`, so it compares the consent with itself. Nothing ties `c.fee` to the fee the cluster will charge for the exact message. The design requires that binding: `docs/frontier/wallet-signing.md:86` says to "Bind cap, payer, amounts, explicit CU instructions and fee observation", line 89 names `getFeeForMessage`, and line 656 says a null fee observation stays unknown. The only place the fee is observed is a script outside the gate (`scripts/frontier/localnet-wallet.mjs:69-73`).

**Evidence:** A consent that states a fee of zero with `maxDebit` equal to the transfer amount is accepted, signed and dispatched. So is a fee of 4,999 lamports, one below the base fee for a one-signature message.

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-002.review.test.mjs
not ok 1 - a consent whose stated fee is zero (cap == transfer amount) is refused before signing
  error: 'gate accepted fee 0 with maxDebit == amount: {"refused":null,"signs":1,"dispatches":1}'
not ok 2 - a consent whose stated fee is below the one-signature base fee is refused before signing
  error: 'gate accepted fee 4999 for a one-signature message: {"refused":null,"signs":1,"dispatches":1}'
```

**Impact:** `maxDebit` is the user's promise that no more than this leaves the wallet. As written, the real debit can exceed it by the real fee. The parser admits only a one-signature System transfer with no compute-budget instructions, so the excess is bounded by the base fee (5,000 lamports at the current rate). The stage functions only pass in the `test` profile (`gate.ts:117`), so no user funds are exposed today. The defect matters because this gate is what a devnet pilot would be built on, and its headline guarantee is not enforced.

**Suggested fix:** Give the host a required fee-observation port for the exact message bytes and have the gate refuse when the observation is missing, null, or different from `c.fee`. Until then, derive the minimum fee from the parsed signature count and refuse anything lower. Apply the equality check (`maxDebit === amount + fee`) to the plain transfer lane as well as the receipt lane, or document why headroom is allowed.

**Related seeds:** R3-G8-001

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-002.review.test.mjs` (fails 2 of 2)

### CLAUDE-wallet-authority-003: `@bark/embedded` accepts a provider whose custody, recovery or export status is unknown

**Severity:** low

**Location:** `packages/embedded/src/providers.ts:77`, `:80`, `:86`, `:96`, `:110-115`

**What is wrong:** `assess` fails a provider only when `custody === "custodial"` and `recovery === "none"`, and treats any truthy `exportable` as proof of export. A missing or unrecognised value passes. The module comment calls custody "a hard no", but the check is a deny-list of one string. For an unknown custody the score is `NaN`, which also breaks the comparator in `chooseProvider`.

**Evidence:**

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-003.review.test.mjs
not ok 1 - a provider with no custody evidence is not acceptable
    custody undefined -> {"ok":true,"failures":[],"warnings":[],"score":null}
not ok 2 - a provider with no recovery evidence is not acceptable
not ok 3 - a truthy non-boolean export status is not proof of export
not ok 4 - chooseProvider never prefers a provider of unknown custody over a self-custody one
  expected: 'Self'   actual: 'Unknown'
```

**Impact:** A provider record loaded from JSON or built without type checking can be reported as acceptable, and can be chosen ahead of a self-custody provider depending on array order. This is a decision helper with no runtime consumer of `assess` outside its own package, and typed literals are caught by the compiler, which is why it is low. It matters because owner decision 16 keeps embedded wallets in the public release and this module is where the "Bark never holds a key" requirement is encoded.

**Suggested fix:** Allow-list the acceptable custody and recovery values, require `exportable === true` and `policyEngine` to be booleans, and report a distinct failure such as "unknown-custody" for anything else. Make the score total so the comparator cannot see `NaN`.

**Related seeds:** none

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-003.review.test.mjs` (fails 4 of 4)

### CLAUDE-wallet-authority-004: `verifyClaim` reports a self-asserted claim over any mint as valid when the creator is not pinned

**Fix status:** fixed in bark-recon #20.

**Severity:** medium

**Location:** `packages/authenticity/src/claims.ts:76` (the pin is optional), `:85` (only compared when supplied), `:116` (returns `valid: true`); the claim it contradicts is at `:4-6`

**What is wrong:** The signature is checked against `claim.creator`, a field chosen by whoever wrote the claim. Nothing connects that key to the mint unless the caller passes `expectedCreator`, and the type makes it optional. The file header says a claim is something "anyone can verify against the mint". Without the pin, `valid: true` means only that somebody signed some text.

**Evidence:** An impostor key signs a claim naming someone else's mint, and `verifyClaim(claim, { now })` returns `{ valid: true }`.

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-004.review.test.mjs
not ok 1 - a self-asserted claim over somebody else's mint is not valid without a creator pin
  expected: false
  actual: true
```

**Impact:** Any caller that follows the type signature and omits the pin will mark a copycat's claim as authentic, which is the exact failure the package exists to prevent. No caller relies on this today: of the two call sites, `packages/integration/src/scenario.ts:117` pins the creator and `:247` is a tamper check that expects a failure. This is a latent defect in a trust primitive, hence medium and not higher.

**Suggested fix:** Make the expected creator a required argument, or return a distinct result such as "signature-only" when it is absent so that `valid: true` always means the mint's known creator signed. Say in the doc comment where the expected creator must come from (the launch record, not the claim).

**Related seeds:** AUD-110 (same function)

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-004.review.test.mjs` (fails 1 of 1)

### CLAUDE-wallet-authority-005: `verifyClaim` does not validate types, so claims can be made never to expire

**Severity:** low

**Location:** `packages/authenticity/src/claims.ts:78`, `:81`, `:109-115`; `version` is declared at `:16` and never checked; `signClaim` at `:61-65`

**What is wrong:**
- **Expiry:** the two staleness comparisons are false for `NaN`, so a claim with a non-numeric `signedAt`, or a call with a missing or non-finite `now` or `maxAgeSeconds`, never expires and is never future-dated.
- **Version:** `version` is signed but never compared with 1, so a claim with `version: 99` verifies.
- **Malformed input:** a missing `mint` or `signature` throws a `TypeError` instead of returning a reason.
- **Signature encoding:** `Buffer.from(…, "base64")` ignores junk characters, so many strings decode to the same signature.
- **Signing surface:** `signClaim` takes a raw 32-byte seed and is exported from the package root.

**Evidence:**

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-005.review.test.mjs
not ok 1 - a claim with a non-numeric signedAt does not stay valid for ever
not ok 2 - a missing or non-finite clock does not disable expiry
not ok 3 - an unknown claim version is refused
not ok 4 - malformed claims return a reason instead of throwing
  error: "Cannot read properties of undefined (reading 'length')"
```

**Impact:** A creator can sign one claim with `signedAt: "never"` that outlives the one-year limit. A caller that passes an options object without a numeric `now` silently loses expiry; this is the remainder of AUD-110, whose fix covered only the fully omitted options argument. The seed-taking `signClaim` is used only by tests and the offline integration scenario, but it invites a server-side caller to handle a creator's seed, which conflicts with the rule that no private keys are handled.

**Suggested fix:** Validate every field's type and range before any comparison, require `version === 1`, require `now` and `maxAgeSeconds` to be safe integers, decode the signature strictly, and return "missing-field" for malformed input. Move `signClaim` to a test-kit export, or change it to accept a signer callback instead of a seed.

**Related seeds:** AUD-110

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-005.review.test.mjs` (fails 4 of 4)

### CLAUDE-wallet-authority-006: `@bark/auth` and `@bark/authenticity` accept small-order public keys, so a control proof can be forged without a private key

**Severity:** low

**Location:**
- `packages/auth/src/wallet-proof.ts:42-45` (address check) and `:75-82` (verification)
- `packages/auth/src/telegram-binding.ts:47`, `:66-69`, `:114`
- `packages/authenticity/src/claims.ts:101-106`, through `packages/txbuilder/src/signer.ts:38-45` (outside scope)
- `packages/auth/test/persistence.synthetic.test.ts:17` (a test that uses the System Program id as a wallet)
- Contrast: `packages/frontier-wallet/src/proof.ts:17-31`

**What is wrong:** Any 32-byte value is accepted as a wallet, and verification uses Node's `crypto.verify`, which accepts signatures under small-order keys that anyone can construct. The System Program id (32 zero bytes) is one such key. `frontier-wallet` rejects these keys explicitly; the two recon packages do not.

**Evidence:** With a fixed signature (a small-order R and S = 0) and no key material, a chat binds the System Program id on the first challenge, and a claim pinned to that creator verifies. The control subtest shows `frontier-wallet` refusing the same inputs.

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-006.review.test.mjs
not ok 1 - the System Program id is not an acceptable wallet for a control proof
not ok 2 - a chat cannot bind an address nobody controls with a keyless signature
    binding forged without any private key: {"attempt":1,"r":"00…00","wallet":"11111111111111111111111111111111"}
not ok 3 - a creator claim naming an address nobody controls cannot be 'signed' without a key
    pinned claim verified without any private key: {"attempt":1}
ok 4 - control: frontier-wallet refuses the same keyless signatures for the same address
```

**Impact:** A chat can hold a "proven" binding to one of a handful of addresses that nobody controls, and `packages/execution/src/telegram-flow.ts:45-46` then treats it as wallet-bound. No transaction can be signed for such an address, so no funds move. The harm is limited to a false control proof and to anything later keyed on a bound wallet or a default (all-zero) creator field. Related: a failed `confirm` does not consume the challenge (`telegram-binding.ts:67` returns before the delete on line 68), so attempts within the window are unlimited.

**Suggested fix:** Move the small-order rejection from `frontier-wallet/src/proof.ts` into `@bark/solana` and use it in `auth`, `authenticity` and `txbuilder.verifySignature`. Refuse such addresses at `issue` time as well as at verification. Consider limiting failed confirmations per challenge.

**Related seeds:** none

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-006.review.test.mjs` (fails 3 of 4; the fourth is the passing control)

### CLAUDE-wallet-authority-007: `isWalletAddress` runs a quadratic base58 decode on unbounded chat input

**Severity:** low

**Location:** `packages/auth/src/wallet-proof.ts:29-40` and `:42-45`; reached from `packages/auth/src/telegram-binding.ts:47`

**What is wrong:** `@bark/auth` carries its own base58 decoder that multiplies a growing `BigInt` once per character and checks the length only after decoding. The wallet string comes from the chat.

**Evidence:** I also measured 200,000 characters at about 11 seconds earlier in the session.

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-007.review.test.mjs
not ok 1 - an over-long candidate address is rejected in bounded time
  error: '50,000 characters took 483.6 ms (44 characters: 0.356 ms)'
not ok 2 - the binding store does not spend that time on a chat-supplied string
  error: 'issue() took 471.0 ms'
```

**Impact:** One message can block the event loop of whatever process hosts the binding store. Telegram's own message limit (4,096 characters, about 6 ms here) bounds this for a real bot, so the practical exposure is any other transport that feeds the store.

**Suggested fix:** Reject strings longer than 44 characters before decoding, and use the `@bark/solana` decoder that the rest of the repository uses. AUD-104 unified the wallet and builder decoders; this third copy was left behind.

**Related seeds:** AUD-104

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-007.review.test.mjs` (fails 2 of 2; timing-based, with a tenfold margin)

### CLAUDE-wallet-authority-008: the binding file is world-readable, written through a predictable temp path, and silently emptied when corrupt

**Severity:** low

**Location:** `packages/auth/src/binding-store-file.ts:24-29` and `:66-70`

**What is wrong:**
- **Permissions:** the file is written with the default mode, so it follows the umask (0664 in this environment). It holds the chat-to-wallet map. The frontier reservation store uses 0700 and 0600 (`packages/frontier-wallet/src/reservation.ts:16-18`).
- **Temp path:** the temporary file is always `path + ".tmp"` and is opened without exclusive create, so a pre-placed symlink there is followed.
- **Corruption:** a file that fails to parse is treated as an empty store and overwritten on the next write. The file header documents this as intended, but nothing is reported and every binding is lost.
- **Durability:** there is no `fsync` of the file or the directory before or after the rename.

**Evidence:**

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-008.review.test.mjs
not ok 1 - binding file is not readable by other local users        (expected: 0, actual: 52)
not ok 2 - a torn binding file is reported, not replaced by an empty store   (expected the bound wallet, actual: null)
not ok 3 - persisting does not follow a pre-placed symlink at the temp path  (expected: 'untouched')
```

**Impact:** Other local users can read which chat controls which wallet. A local user who can write to the directory can redirect the write. A crash during a write, or any corruption, unbinds every user without a signal to the operator. Losing a binding fails closed for trading (the chat must bind again), so this is a privacy and availability problem, not an authority one. A smaller divergence: after expiry the file store answers "no-challenge" where the in-memory store answers "expired", because the staged copy drops the expired-challenge map.

**Suggested fix:** Create the file with mode 0600 through an exclusive, randomly named temporary file in the same directory, `fsync` the file and the directory around the rename, and refuse to start on a corrupt file (or move it aside and report it) instead of treating it as empty.

**Related seeds:** AUD-029, AUD-184, R3-G11-006

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-008.review.test.mjs` (fails 3 of 3)

### CLAUDE-wallet-authority-009: `KeyStore` cannot revoke a key, and `issueKey` does not validate what it issues

**Severity:** low

**Location:** `packages/auth/src/keys.ts:90-135` (the class), `:57`, `:64`, `:67` (issuance); `docs/api-keys.md:56-59`

**What is wrong:** The documentation says "Removing a record is revocation". `KeyStore` has no way to remove a record: its public methods are `add`, `size` and `verify`, and the map is private. The server holds the store by reference (`packages/server/src/server.ts:144`), so revoking a leaked key means rebuilding the store and the server. Separately, `issueKey` returns a plaintext key for records that `add` then rejects: an unknown scope such as `"root"`, or an `expiresAt` earlier than `now`.

**Evidence:** Probe output from this session:

```
KeyStore public methods: constructor, add, size, verify
issueKey accepts expiresAt < now: 5 | add -> rejected: invalid key metadata
issueKey accepts unknown scope: ["root"]
```

**Impact:** A leaked `trade` or `admin` key stays valid until the process restarts with a new record set. The issuance gap is a usability trap (a key is handed out that can never authenticate) and fails closed.

**Suggested fix:** Add an explicit removal method keyed by id or hash, with a test that a removed key answers "unknown". Run the same validation in `issueKey` that `add` applies.

**Related seeds:** AUD-086

**Test:** none (not required for this severity); evidence is the probe output above and the class body

### CLAUDE-wallet-authority-010: `loadDevnetSigner` hands the key descriptor to whatever `solana` binary is first on `PATH`, and never pins the approved address

**Severity:** low

**Location:** `packages/frontier-gates/src/keys.ts:16-18`, `:35-37`, `:45-49`; `packages/frontier-gates/test/guards.test.ts:116-117`

**What is wrong:**
1. `solana-keygen` and `solana` are resolved through the caller's `PATH` and receive the open keypair file as descriptor 3. The repository's own test helper shows such a binary can read the secret: its stand-in script runs `cat "$2"` on that descriptor.
2. The derived public key is compared only with a deny-list (`docs/frontier/denied-public-keys.json` holds the System Program id alone). Owner decision 3 allows devnet SOL only "after verifying full address FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv and the devnet cluster". That address appears nowhere in the repository, so no code can verify it.
3. The signature printed by the CLI is returned after a length check only. It is not verified against the public key and message.

**Evidence:** Reading of the lines above, and a repository-wide search for the approved address that returned no files. I did not run this path: it needs a real keypair and the Solana CLI.

**Impact:** The key in question is a devnet faucet key, the profile must be exactly `devnet`, the path must equal `BARK_DEVNET_KEYPAIR`, and the function has no caller outside its test. So exposure is small. The first devnet step the owner has approved depends on an address check that does not exist in code, and a wrong or planted CLI binary would both see the key and be trusted for the signature.

**Suggested fix:** Pin the approved devnet address as an allow-list entry and refuse any other key. Resolve the CLI from an absolute, operator-configured path and check its ownership and mode. Verify the returned signature against the public key before returning it.

**Related seeds:** R3-G7b-006 (same file)

**Test:** none (not required for this severity; exercising it needs a keypair, which the review rules exclude)

### CLAUDE-wallet-authority-011: `requireCluster` admits the public Solana testnet in the `test` profile

**Severity:** low

**Location:** `packages/frontier-gates/src/cluster.ts:21`

**What is wrong:** With the target `testnet` and the profile `test`, the public testnet genesis hash is accepted. The owner decisions authorise devnet and localnet only. Because of finding 001, `test` is also the profile of an unconfigured process.

**Evidence:** No network is used; the provider is a stub that returns the well-known testnet hash.

```
node --test review-tests/wallet-authority/CLAUDE-wallet-authority-011.review.test.mjs
not ok 1 - the public testnet is not an admitted cluster
  error: 'Missing expected rejection (ClusterNotAllowed).'
```

**Impact:** None today: no caller in `packages/*/src` or `scripts/` passes `"testnet"`. It is an unused permission for a public cluster that no decision covers, in the one function that is meant to be the cluster allow-list.

**Suggested fix:** Remove the testnet branch and the `"testnet"` target, or record an owner decision that covers it.

**Related seeds:** none

**Test:** `review-tests/wallet-authority/CLAUDE-wallet-authority-011.review.test.mjs` (fails 1 of 1)

### CLAUDE-wallet-authority-012: wallet and provider helpers default to `solana:mainnet`

**Severity:** low

**Location:** `packages/wallet/src/standard.ts:88` and `:120`; `packages/embedded/src/providers.ts:48` and `:83`

**What is wrong:** `checkCompatibility` and `selectWallet` default the chain to `solana:mainnet`, and `assess` requires `solana:mainnet` support with no parameter. Mainnet is out of scope until the outside audit; the pilot is devnet only.

**Evidence:** The default parameter values on the lines above. `frontier-wallet` models only `solana:devnet` and `solana:localnet` (`packages/frontier-wallet/src/session.ts:13`).

**Impact:** These helpers only read declarations and send nothing, so this cannot execute on mainnet. A caller that omits the chain will select a mainnet account for a devnet pilot, which then fails later or, worse, sets up a mainnet prompt in a UI that has not been built yet.

**Suggested fix:** Remove the defaults so the chain is always explicit, and take the required chain in `assess` as an argument.

**Related seeds:** none

**Test:** none (not required for this severity)

### CLAUDE-wallet-authority-013: the decision register is stale, and tests pin it that way

**Severity:** low

**Location:** `docs/frontier/decisions.json` (all 26 records `unanswered`); `docs/frontier/ASSUMPTIONS.md:25`; `docs/state-of-the-project.md:47-50`; `packages/frontier/test/gate.test.ts:7-26`; `packages/frontier/test/decision.synthetic.test.ts:93-98`; `packages/frontier-gates/src/decisions.ts:32-36`

**What is wrong:** The prose documents say the owner approved N8 and N9 on 2026-12-05, but the machine-readable register still lists both as unanswered, and none of the 2026-12-06 owner decisions is recorded. Two tests assert that every record is unanswered, so recording a real decision breaks the build. `requireAssumption` also requires the matching record to be unanswered, so recording an answer for Q02 or Q05 would disable every test and localnet lane that depends on those assumptions.

**Evidence:** Reading the register gave 26 records, all with status `unanswered`, including N8 and N9. The tests and the assumption check are on the lines cited.

**Impact:** The register cannot be used as evidence of what the owner decided, and the code offers no path from "decided" to "allowed" (`requireDecision` and `evaluateOwnerDecision` always deny, which is correct for now). The fail-closed behaviour is right. The issue is that documentation and register disagree, and the tests enforce the stale side.

**Suggested fix:** Record the answered decisions with source and date, change the tests to compare against the reviewed register instead of "all unanswered", and decide how an assumption is retired when its question is answered.

**Related seeds:** none

**Test:** none (not required for this severity)

### CLAUDE-wallet-authority-014: `selectWallet` trusts self-declared names and feature counts

**Severity:** low

**Location:** `packages/wallet/src/standard.ts:128-131` and `:133-138`

**What is wrong:** The preferred wallet is matched by its self-declared `name` and the first match wins. Otherwise the wallet that advertises the most non-required feature strings wins, and those strings are arbitrary.

**Evidence:** Reading of the lines above: `find` on `entry.wallet.name === preferred`, then a sort on the count of features not in `REQUIRED_FEATURES`.

**Impact:** A hostile extension that registers the same name as the user's usual wallet, or simply lists many feature strings, is selected automatically. It would still need the user to approve its own prompt, and no caller uses this function outside its tests. `frontier-wallet` avoids the problem by binding the session to an address and an object identity.

**Suggested fix:** Do not auto-select: return the ranked list for the user to choose from. If a stored preference is kept, bind it to the account address, and count only known optional features.

**Related seeds:** none

**Test:** none (not required for this severity)

### CLAUDE-wallet-authority-015: cost model notes

**Severity:** info

**Location:** `packages/embedded/src/cost.ts:29`, `:78-81`, `:90`; `packages/embedded/test/cost.test.ts:53-60`

**What is wrong:**
- The `privy` terms describe a tier that covers 2,500 monthly users, but the model has no per-user meter and no tier ceiling, so 100,000 users at one signature a day is priced at $3,249 a month as if the tier still applied.
- Cents are rounded with floating-point arithmetic (`Math.ceil(usd * 100) / 100`). This is fine for a planning estimate and must not be reused for money.
- The test titled "every declared vendor states a meter, and none is two at once" asserts only the first half.

**Evidence:** Probe output from this session for the first point, and reading of the test body for the third.

**Impact:** A planning estimate can understate cost at scale. No funds are involved.

**Suggested fix:** Model the tier ceiling (or refuse usage above it), and either complete the test or rename it.

**Related seeds:** AUD-111 (same file)

**Test:** none

## Seed status table

| Id | Status | Evidence |
| --- | --- | --- |
| R3-G8-001 | still open | `reviewHash` is only shape-checked for a plain transfer (`packages/frontier-wallet/src/gate.ts:106-107`) and compared only on the localnet receipt lane (`:108`). `FixtureHost` has no human-review or display port (`:74-87`). The fee is unobserved (finding 002). |
| R3-G8-002 | still open | `packages/frontier-wallet/src/reservation.ts:11-13` states the store is one slot for one synthetic operation; `:41-53` is a single-directory marker scheme. There is no shared budget or lost-acknowledgement recovery. The markers themselves are sound. |
| R3-G10-001 | still open | `packages/compliance/src/evaluate.ts:17` takes only matrix, context and clock. Profile admission lives in the callers (`packages/frontier-compliance/src/hooks.ts:20`, `packages/compliance/src/recon.ts:45`). Finding 001 makes the frontier half default-open. |
| R3-G10-002 | still open | Partly addressed: `requireReconCompliance` is now called at `packages/market/src/listing.ts:109,127` and `packages/community/src/posting.ts:81,95,156,172`. It is a profile switch, not a current-policy hook: `packages/compliance/src/recon.ts:44` evaluates constant empty inputs. Server routes were not assessed (outside the slice). |
| R3-G10-003 | still open | `packages/frontier-compliance/src/privacy.ts:8-10` binds subject, kind, operation, retention key and duration, but no schedule generation or approval reference. The base `PrivacyRequests` readers have no fence if constructed directly (`packages/compliance/src/privacy.ts:245-253`). |
| R3-G10-004 | still open | `packages/frontier-compliance/src/hooks.ts:19-27` accepts whatever the host's `MatrixSource` returns on each call. There is no authenticated scope or shared revocation store. It is test-profile only, and denies on missing evidence. |
| R3-G10-005 | still open | `packages/frontier-wallet/src/session.ts:7-11` admits `test` and `devnet` on the Q02 and Q05 assumptions alone. `WalletSession` calls no compliance hook. The migration half is outside the slice. |
| R3-G7b-006 | still open | `packages/frontier-gates/src/keys.ts:65-70` is unchanged: the test signer is a closure over an in-memory key with no close step. The harness half is outside the slice. |
| R3-G11-006 | still open | Pruning runs only on issue, confirm, `toJSON` and `fromJSON` (`packages/auth/src/telegram-binding.ts:83-92`). The file is rewritten only on a state change (`packages/auth/src/binding-store-file.ts:66-70`), so an idle file keeps expired challenges. |
| AUD-029 | appears fixed | Mutations are staged on a copy and published only after the rename (`packages/auth/src/binding-store-file.ts:62-71`); `packages/auth/test/persistence.synthetic.test.ts:17-18` asserts no change on a failed write. Durability residue is finding 008. |
| AUD-086 | appears fixed | `packages/auth/src/keys.ts:97-105` validates loaded records. `issueKey` itself does not validate (finding 009). |
| AUD-087 | appears fixed | In memory: `packages/auth/src/telegram-binding.ts:83-92`, with pruning in `toJSON` (`:97`) and `fromJSON` (`:135`). The on-disk remainder is R3-G11-006. |
| AUD-104 | appears fixed | `packages/wallet/src/standard.ts:39-42` now validates through `PublicKey`. A third decoder remains in `@bark/auth` (finding 007). |
| AUD-110 | appears fixed | The default options now use the wall clock (`packages/authenticity/src/claims.ts:76`). Residual: an options object without a numeric `now` disables expiry (finding 005). |
| AUD-111 | appears fixed | `packages/embedded/src/cost.ts:66-68` rejects non-finite or non-positive durations. |
| AUD-183 | appears fixed | Code only: issuance, restore and verification share `validBindingWindow` (`packages/auth/src/wallet-proof.ts:52-55`, `:62`, `:73`; `packages/auth/src/telegram-binding.ts:129`). The seed's documentation lines in `docs/recon/telegram-wallet-binding.md` were not checked. |
| AUD-184 | still open | Partly fixed: read errors other than a missing file now propagate (`packages/auth/src/binding-store-file.ts:27`). A corrupt file is still treated as absent state (finding 008, subtest 2). |
| AUD-186 | appears fixed | `packages/server/src/server.ts:246` sends `WWW-Authenticate: Bearer` on 401. |

No other R3 or AUD seed was identified as touching this slice; seeds for other slices were not assessed.

## Coverage

**Read in full:** every file under `src/` and `test/` (and `test-kit/` where present) of the nine packages in scope, with each package's `package.json` and README.

**Read outside scope, as callers or callees:**
- `packages/solana/src/ed25519.ts` and the base58 code
- `packages/txbuilder/src/signer.ts` and `pubkeyBytes` in `instructions.ts`
- `packages/execution/src/telegram-flow.ts`
- `scripts/frontier/devnet-wallet.mjs` and `localnet-wallet.mjs`
- the three registers under `docs/frontier/` (`decisions.json`, `assumptions.json`, `denied-public-keys.json`)
- `docs/authenticity.md`, `docs/api-keys.md` and the package READMEs under `docs/packages/`
- both owner-decision files, `README.md`, `docs/state-of-the-project.md`, and the audit seed files

**Read in part only (searched, not read end to end):** `docs/frontier/wallet-signing.md`, `docs/env.md`, `docs/frontier/ASSUMPTIONS.md`, `docs/audit/WAVE2-STATUS.md`, `scripts/frontier/meteora-probe.mjs`, `devnet-meteora.mjs`, `r1-devnet-smoke.mjs`, `packages/integration/src/scenario.ts`, `packages/server/src/server.ts`.

**Not done:**
- `docs/recon/telegram-wallet-binding.md` was not read (affects the AUD-183 documentation lines).
- Server routes that consume `KeyStore` were not reviewed.
- Nothing that needs a validator, a network, a keypair or the Solana CLI was run: the localnet and devnet scripts and `loadDevnetSigner` were reviewed by reading only.

**Probed and found sound:**
- `frontier-wallet` transaction parsing rejected all 15 structural mutations I tried, plus trailing bytes and v0 address-table lookups.
- `exactReturn` accepts only the same message with one valid signature from the expected signer.
- Small-order key and R rejection in `proof.ts` (300 of 300 honest keys still verify).
- Reservation stage markers use exclusive directory creation and refuse out-of-order stages.
- `requireCluster` denies the mainnet genesis in every profile, and `parseProfile` rejects any value other than the three profiles.
- `requireDecision` and `requireOwnerDecision` deny unconditionally.
- The compliance matrix loader and evaluator deny on missing, expired or malformed input.
- API key comparison is constant-time over all records.

**By review category:**
- **Money paths:** the slice contains almost no arithmetic. The F9 cap check uses `bigint` throughout (finding 002 is about what it compares, not how). There are no fee splits, curve maths or claim rounding in scope, so owner decision 5 is not exercised here.
- **Cluster safety:** no in-scope source file opens a network connection or reads `BARK_MAINNET_READ`. Findings 011 and 012 are the only cluster-related items.
- **Tests and gates:** the frontier-package tests are substantive, with many negative cases. The weak spots are the tests that pin a permissive default (`guards.test.ts:23`), pin a stale register (finding 013), use a small-order key as a wallet fixture (finding 006), and one mis-titled cost test (finding 015).
