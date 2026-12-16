// Synthetic decoded facts only: no RPC, no provider call, no recorded mainnet read. Addresses are
// filler keys (32 equal bytes) apart from the reviewed locker and burn-address constants.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import {
  LP_BURN_ADDRESSES, LP_LOCKERS, evaluateLpProtection,
  type LpLock, type LpLocker, type LpPoolFacts, type LpProtection, type LpProtectionFacts, type LpTokenAccount,
} from "../src/lp-protection.js";

const key = (byte: number): string => encodeBase58(new Uint8Array(32).fill(byte));
const POOL = key(1);
const LP_MINT = key(2);
const OTHER_MINT = key(3);
const WALLET = key(4);
const LOCKER_AUTHORITY = key(5);
const VAULT_A = key(6);
const VAULT_B = key(7);
const WALLET_ACCOUNT = key(8);
const BURN_ACCOUNT = key(9);
const LOCK_A = key(10);
const LOCK_B = key(11);
const FEE_KEY_OWNER = key(12);
const UNREVIEWED_PROGRAM = key(13);
const RAYDIUM_LOCK = "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE";
const STREAMFLOW = "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m";
const INCINERATOR = "1nc1nerator11111111111111111111111111111111";
const OBSERVED_AT = 1_765_600_000;
const DAY = 86_400;

type FungibleLp = Extract<LpPoolFacts, { kind: "fungible-lp" }>;

function facts(lp: Partial<FungibleLp> = {}): LpProtectionFacts {
  return {
    pool: POOL, venue: "pumpswap", source: "synthetic", slot: 330_000_000, observedAt: OBSERVED_AT,
    lp: { kind: "fungible-lp", lpMint: LP_MINT, mintSupply: 600n, supplyWithoutBurns: 1_000n, tokenAccounts: [], locks: [], ...lp },
  };
}
function account(address: string, owner: string, amount: bigint, mint = LP_MINT): LpTokenAccount {
  return { address, mint, owner, amount };
}
function lock(over: Partial<LpLock> = {}): LpLock {
  return {
    programId: RAYDIUM_LOCK, lockAccount: LOCK_A, mint: LP_MINT, vault: VAULT_A, amount: 300n,
    unlock: { kind: "permanent" }, cancellable: false, feeRightHolder: FEE_KEY_OWNER, ...over,
  };
}
function observed(result: LpProtection): Extract<LpProtection, { state: "observed" }> {
  assert.equal(result.state, "observed");
  return result as Extract<LpProtection, { state: "observed" }>;
}
const provenance = (asOf = OBSERVED_AT) => ({ pool: POOL, venue: "pumpswap", source: "synthetic", slot: 330_000_000, observedAt: OBSERVED_AT, asOf });
const share = (numerator: bigint, denominator: bigint) => ({ numerator, denominator });

test("a pre-graduation curve has no LP token: unavailable, never locked", () => {
  const result = evaluateLpProtection({ ...facts(), lp: { kind: "no-lp-token" } }, OBSERVED_AT);
  assert.deepEqual(result, { ...provenance(), state: "unavailable", reason: "no-lp-token" });
});

test("a concentrated-liquidity pool is unknown, not unavailable and not locked", () => {
  const result = evaluateLpProtection({ ...facts(), lp: { kind: "position-liquidity" } }, OBSERVED_AT);
  assert.deepEqual(result, { ...provenance(), state: "unknown", reason: "position-liquidity" });
});

test("a fully burned LP reads burned from mint supply against the venue's minted count", () => {
  const result = observed(evaluateLpProtection(facts({ mintSupply: 0n, supplyWithoutBurns: 4_193_388_452_772n }), OBSERVED_AT));
  assert.deepEqual(result.basis, { kind: "supply-without-burns", amount: 4_193_388_452_772n });
  assert.deepEqual(result.parts, [{
    kind: "burned", amount: 4_193_388_452_772n, share: share(4_193_388_452_772n, 4_193_388_452_772n),
    mintSupply: 0n, supplyWithoutBurns: 4_193_388_452_772n,
  }]);
  assert.deepEqual(result.notKnown, { amount: 0n, share: share(0n, 4_193_388_452_772n) });
});

test("a partly burned, partly locked LP lists each part and leaves the rest not known", () => {
  const result = evaluateLpProtection(facts({
    tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 300n), account(WALLET_ACCOUNT, WALLET, 300n)],
    locks: [lock()],
  }), OBSERVED_AT);
  assert.deepEqual(result, {
    ...provenance(), state: "observed", lpMint: LP_MINT,
    basis: { kind: "supply-without-burns", amount: 1_000n },
    parts: [
      { kind: "burned", amount: 400n, share: share(400n, 1_000n), mintSupply: 600n, supplyWithoutBurns: 1_000n },
      {
        kind: "locked", amount: 300n, share: share(300n, 1_000n), locker: "Raydium LP-Lock", programId: RAYDIUM_LOCK,
        lockAccount: LOCK_A, vault: VAULT_A, unlock: { kind: "permanent" }, cancellable: false, feeRightHolder: FEE_KEY_OWNER,
      },
    ],
    notKnown: { amount: 300n, share: share(300n, 1_000n) },
    uncounted: [],
  });
});

test("several locks may share one vault up to its balance", () => {
  const result = observed(evaluateLpProtection(facts({
    mintSupply: 1_000n, supplyWithoutBurns: null,
    tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 500n)],
    locks: [lock({ amount: 200n }), lock({ lockAccount: LOCK_B, amount: 300n, feeRightHolder: null })],
  }), OBSERVED_AT));
  assert.deepEqual(result.parts.map(part => [part.kind, part.amount]), [["locked", 200n], ["locked", 300n]]);
  assert.deepEqual(result.notKnown, { amount: 500n, share: share(500n, 1_000n) });
});

test("a timed lock counts until its unlock time, then expires back to not known", () => {
  const unlockAt = OBSERVED_AT + 30 * DAY;
  const lp = {
    mintSupply: 1_000n, supplyWithoutBurns: null,
    tokenAccounts: [account(VAULT_B, LOCKER_AUTHORITY, 500n)],
    locks: [lock({ programId: STREAMFLOW, lockAccount: LOCK_B, vault: VAULT_B, amount: 500n, unlock: { kind: "at", time: unlockAt }, feeRightHolder: null })],
  };
  const before = observed(evaluateLpProtection(facts(lp), unlockAt - 1));
  assert.equal(before.asOf, unlockAt - 1);
  assert.deepEqual(before.basis, { kind: "mint-supply", amount: 1_000n });
  assert.deepEqual(before.parts, [{
    kind: "locked", amount: 500n, share: share(500n, 1_000n), locker: "Streamflow", programId: STREAMFLOW,
    lockAccount: LOCK_B, vault: VAULT_B, unlock: { kind: "at", time: unlockAt }, cancellable: false, feeRightHolder: null,
  }]);
  const expired = { reason: "lock-expired", programId: STREAMFLOW, locker: "Streamflow", lockAccount: LOCK_B, vault: VAULT_B, amount: 500n, expiredAt: unlockAt };
  assert.deepEqual(evaluateLpProtection(facts(lp), unlockAt), {
    ...provenance(unlockAt), state: "unknown", reason: "no-burn-or-named-lock", lpMint: LP_MINT, uncounted: [expired],
  });
});

test("an expired lock next to a burn adds to the not-known part, not to a locked share", () => {
  const result = observed(evaluateLpProtection(facts({
    tokenAccounts: [account(VAULT_B, LOCKER_AUTHORITY, 600n)],
    locks: [lock({ programId: STREAMFLOW, vault: VAULT_B, amount: 600n, unlock: { kind: "at", time: OBSERVED_AT - DAY } })],
  }), OBSERVED_AT));
  assert.deepEqual(result.parts.map(part => part.kind), ["burned"]);
  assert.deepEqual(result.notKnown, { amount: 600n, share: share(600n, 1_000n) });
  assert.deepEqual(result.uncounted.map(entry => [entry.reason, entry.expiredAt]), [["lock-expired", OBSERVED_AT - DAY]]);
});

test("a clock earlier than the read cannot revive a lock that had expired at the read", () => {
  const result = evaluateLpProtection(facts({
    supplyWithoutBurns: 600n,
    tokenAccounts: [account(VAULT_B, LOCKER_AUTHORITY, 600n)],
    locks: [lock({ programId: STREAMFLOW, vault: VAULT_B, amount: 600n, unlock: { kind: "at", time: OBSERVED_AT } })],
  }), OBSERVED_AT - 10 * DAY);
  assert.equal(result.asOf, OBSERVED_AT);
  assert.equal(result.state, "unknown");
  assert.equal(result.state === "unknown" && result.reason, "no-burn-or-named-lock");
});

test("a lock held by a program off the reviewed list stays not known", () => {
  const result = evaluateLpProtection(facts({
    supplyWithoutBurns: 600n,
    tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 600n)],
    locks: [lock({ programId: UNREVIEWED_PROGRAM, amount: 600n })],
  }), OBSERVED_AT);
  assert.deepEqual(result, {
    ...provenance(), state: "unknown", reason: "no-burn-or-named-lock", lpMint: LP_MINT,
    uncounted: [{ reason: "unrecognised-locker", programId: UNREVIEWED_PROGRAM, locker: null, lockAccount: LOCK_A, vault: VAULT_A, amount: 600n, expiredAt: null }],
  });
});

test("a named lock whose unlock time or cancellability is not known does not count", () => {
  const result = evaluateLpProtection(facts({
    supplyWithoutBurns: 600n,
    tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 300n), account(VAULT_B, LOCKER_AUTHORITY, 300n)],
    locks: [
      lock({ programId: STREAMFLOW, unlock: { kind: "not-known" }, cancellable: null }),
      lock({ programId: STREAMFLOW, lockAccount: LOCK_B, vault: VAULT_B, unlock: { kind: "at", time: OBSERVED_AT + DAY }, cancellable: null }),
    ],
  }), OBSERVED_AT);
  assert.equal(result.state, "unknown");
  assert.deepEqual(result.state === "unknown" && result.reason === "no-burn-or-named-lock" && result.uncounted.map(entry => [entry.reason, entry.locker]),
    [["unlock-time-not-known", "Streamflow"], ["cancellability-not-known", "Streamflow"]]);
});

test("a cancellable lock is counted and says it can be cancelled", () => {
  const result = observed(evaluateLpProtection(facts({
    supplyWithoutBurns: 600n,
    tokenAccounts: [account(VAULT_B, LOCKER_AUTHORITY, 600n)],
    locks: [lock({ programId: STREAMFLOW, vault: VAULT_B, amount: 600n, unlock: { kind: "at", time: OBSERVED_AT + DAY }, cancellable: true })],
  }), OBSERVED_AT));
  const [part] = result.parts;
  assert.equal(part?.kind === "locked" && part.cancellable, true);
  assert.deepEqual(result.notKnown.amount, 0n);
});

test("LP at the incinerator is a burn-address part, never called burned", () => {
  const result = observed(evaluateLpProtection(facts({
    supplyWithoutBurns: 600n,
    tokenAccounts: [account(BURN_ACCOUNT, INCINERATOR, 150n), account(WALLET_ACCOUNT, WALLET, 450n)],
  }), OBSERVED_AT));
  assert.deepEqual(result.parts, [{ kind: "burn-address", amount: 150n, share: share(150n, 600n), tokenAccount: BURN_ACCOUNT, owner: INCINERATOR }]);
  assert.deepEqual(result.notKnown, { amount: 450n, share: share(450n, 600n) });
});

test("without the venue's minted count no burn is observed and shares are of current supply", () => {
  const result = observed(evaluateLpProtection(facts({
    mintSupply: 800n, supplyWithoutBurns: null,
    tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 200n)],
    locks: [lock({ amount: 200n })],
  }), OBSERVED_AT));
  assert.deepEqual(result.basis, { kind: "mint-supply", amount: 800n });
  assert.deepEqual(result.parts.map(part => [part.kind, part.share]), [["locked", share(200n, 800n)]]);
  assert.deepEqual(result.notKnown, { amount: 600n, share: share(600n, 800n) });
});

test("a pool with no burn and only wallet holders is unknown, never unlocked", () => {
  const result = evaluateLpProtection(facts({ supplyWithoutBurns: 600n, tokenAccounts: [account(WALLET_ACCOUNT, WALLET, 600n)] }), OBSERVED_AT);
  assert.deepEqual(result, { ...provenance(), state: "unknown", reason: "no-burn-or-named-lock", lpMint: LP_MINT, uncounted: [] });
});

test("an LP with no supply and no minted count is unknown", () => {
  for (const supplyWithoutBurns of [null, 0n]) {
    assert.deepEqual(evaluateLpProtection(facts({ mintSupply: 0n, supplyWithoutBurns }), OBSERVED_AT),
      { ...provenance(), state: "unknown", reason: "no-lp-supply", lpMint: LP_MINT });
  }
});

test("empty locks and empty burn-address accounts add no part, so nothing reads 0%", () => {
  const result = observed(evaluateLpProtection(facts({
    tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 0n), account(BURN_ACCOUNT, INCINERATOR, 0n)],
    locks: [lock({ amount: 0n })],
  }), OBSERVED_AT));
  assert.deepEqual(result.parts.map(part => part.kind), ["burned"]);
  assert.deepEqual(result.uncounted, []);
});

test("contradictory facts give unknown with no partial claim", () => {
  const vault = account(VAULT_A, LOCKER_AUTHORITY, 300n);
  const cases: [string, Partial<FungibleLp>][] = [
    ["mint supply above the venue's count of LP minted", { supplyWithoutBurns: 500n }],
    ["token account of another mint", { tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 300n, OTHER_MINT)] }],
    ["token account listed twice", { tokenAccounts: [vault, vault] }],
    ["token accounts hold more than the mint supply", { tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 601n)] }],
    ["lock of another mint", { tokenAccounts: [vault], locks: [lock({ mint: OTHER_MINT })] }],
    ["lock listed twice", { tokenAccounts: [vault], locks: [lock({ amount: 100n }), lock({ amount: 100n })] }],
    ["lock vault not among the token accounts", { locks: [lock()] }],
    ["lock vault owned by a burn address", { tokenAccounts: [account(VAULT_A, INCINERATOR, 300n)], locks: [lock()] }],
    ["locks exceed their vault balance", { tokenAccounts: [vault], locks: [lock({ amount: 200n }), lock({ lockAccount: LOCK_B, amount: 101n })] }],
  ];
  for (const [detail, lp] of cases) {
    assert.deepEqual(evaluateLpProtection(facts(lp), OBSERVED_AT), { ...provenance(), state: "unknown", reason: "inconsistent-facts", lpMint: LP_MINT, detail });
  }
});

test("no result ever says unlocked, and every listed part holds tokens", () => {
  const results = [
    evaluateLpProtection({ ...facts(), lp: { kind: "no-lp-token" } }, OBSERVED_AT),
    evaluateLpProtection({ ...facts(), lp: { kind: "position-liquidity" } }, OBSERVED_AT),
    evaluateLpProtection(facts({ supplyWithoutBurns: 600n, tokenAccounts: [account(WALLET_ACCOUNT, WALLET, 600n)] }), OBSERVED_AT),
    evaluateLpProtection(facts({
      tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 300n), account(VAULT_B, LOCKER_AUTHORITY, 100n), account(BURN_ACCOUNT, INCINERATOR, 50n)],
      locks: [lock(), lock({ programId: UNREVIEWED_PROGRAM, lockAccount: LOCK_B, vault: VAULT_B, amount: 100n })],
    }), OBSERVED_AT),
  ];
  for (const result of results) {
    const text = JSON.stringify(result, (_, value: unknown) => typeof value === "bigint" ? value.toString() : value);
    assert.doesNotMatch(text, /unlocked|not locked|safe|protected/i);
    if (result.state !== "observed") continue;
    for (const part of result.parts) {
      assert.ok(part.amount > 0n && part.share.numerator > 0n);
    }
    assert.equal(result.parts.reduce((sum, part) => sum + part.share.numerator, 0n) + result.notKnown.share.numerator, result.basis.amount);
  }
});

test("malformed facts are a contract error that does not echo the input", () => {
  const cases: LpProtectionFacts[] = [
    { ...facts(), pool: "not-an-address-value" },
    { ...facts(), slot: 1.5 },
    facts({ mintSupply: -1n }),
    facts({ mintSupply: 600 as unknown as bigint }),
    facts({ mintSupply: 0x1_0000_0000_0000_0000n }),
    facts({ tokenAccounts: [account("not-an-address-value", WALLET, 1n)] }),
    facts({ tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 300n)], locks: [lock({ unlock: { kind: "soon" } as unknown as LpLock["unlock"] })] }),
    facts({ tokenAccounts: [account(VAULT_A, LOCKER_AUTHORITY, 300n)], locks: [lock({ cancellable: "no" as unknown as boolean })] }),
    { ...facts(), lp: { kind: "amm" } as unknown as LpPoolFacts },
  ];
  for (const input of cases) {
    assert.throws(() => evaluateLpProtection(input, OBSERVED_AT), (error: unknown) =>
      error instanceof TypeError && error.message.startsWith("lp-protection: ") && !error.message.includes("not-an-address-value"));
  }
  assert.throws(() => evaluateLpProtection(facts(), -1), TypeError);
});

test("the reviewed locker and burn-address lists are fixed 32-byte program keys", () => {
  assert.deepEqual(LP_LOCKERS, [
    { programId: RAYDIUM_LOCK, name: "Raydium LP-Lock" },
    { programId: STREAMFLOW, name: "Streamflow" },
  ]);
  assert.deepEqual(LP_BURN_ADDRESSES, [INCINERATOR]);
  for (const address of [...LP_LOCKERS.map(entry => entry.programId), ...LP_BURN_ADDRESSES]) {
    assert.equal(decodeBase58(address).length, 32);
  }
  assert.ok(Object.isFrozen(LP_LOCKERS) && LP_LOCKERS.every(entry => Object.isFrozen(entry)) && Object.isFrozen(LP_BURN_ADDRESSES));
  assert.throws(() => (LP_LOCKERS as LpLocker[]).push({ programId: UNREVIEWED_PROGRAM, name: "unreviewed" }), TypeError);
});
