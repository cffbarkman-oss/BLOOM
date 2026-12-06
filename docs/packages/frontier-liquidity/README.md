# @bark/frontier-liquidity

## Purpose

Check every admitted prefix of an isolated immutable controller holding a synthetic SPL position and a separately denominated fee lot.

## Public API

The root exports only account, binding, checkpoint and prefix types. Internal test composition uses `verifyPrefixes(binding, expected, prefixes)` and `timerBuckets(units, secondsFromMigration)`. Verification checks coherent account sets against an independently supplied checkpoint sequence. It emits a partial synthetic F4 protection witness. The controller state identifies the fixture pool. The timer function reproduces the pinned SDK cliff arithmetic on a synthetic basis.

## Stability

Research only. The localnet state layout and fee allowance model are specific to this fixture.

## Frontier markers

Q01, G7 and external G8 are open. Localnet and devnet profile imports throw OwnerDecisionPending. The loopback harness itself runs under the test profile.

## Tests

After the workspace build, run `node --test packages/frontier-liquidity/dist/test/*.test.js`. For the complete host properties and loopback corpus run `bash programs/bark-liquidity-controller/test.localnet.sh /path/to/solana-test-validator`. Set `SBF_LLVM_BIN` to the Solana platform-tools v1.57 LLVM binary directory if installed outside the default cache.

The controller uses the shared test-only launcher. See the [localnet runbook](../../frontier/LOCALNET.md) for validator selection, the combined self-test and evidence labels.

The sealed localnet fixture also submits an admission followed by a one-unit claim against the empty fixture reserve. It verifies the confirmed SPL error and compares all affected custody and controller accounts with their pre-transaction values at or after the failure slot. The subsequent funded fixture exercises recovery.
