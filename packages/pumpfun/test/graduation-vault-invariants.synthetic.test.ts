import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey, SYSTEM_PROGRAM, createProgramAddress, type RpcAccountInfo } from "@bark/solana";
import { AccountDecodeError } from "../src/accounts.js";
import {
  CREATOR_VAULT_RENT_EXEMPT_MINIMUM,
  deriveCreatorVaultAddress,
  readCreatorVaultBalance,
  type CreatorVaultReadOptions,
} from "../src/creator-vault.js";
import { initialCurveState, quoteBuy, type CurveParams } from "../src/curve.js";
import { PUMP_PROGRAM_ID } from "../src/programs.js";
import {
  curveGraduation,
  formatGraduation,
  type CurveGraduationInput,
  type GraduationRatio,
} from "../src/progress.js";

// Synthetic curve. The token gap stays at 100 throughout the buy path.
const params: CurveParams = {
  initialVirtualTokenReserves: 241n,
  initialRealTokenReserves: 141n,
  initialVirtualQuoteReserves: 37n,
  tokenTotalSupply: 200n,
  protocolFeeBps: 0,
  creatorFeeBps: 0,
};
const launch = initialCurveState(params);
const maxU64 = (1n << 64n) - 1n;
const reserveFields = [
  "virtualTokenReserves", "virtualQuoteReserves", "realTokenReserves", "realQuoteReserves",
] as const;

function bonding(input: CurveGraduationInput) {
  const result = curveGraduation(input);
  assert.equal(result.status, "bonding");
  return result;
}

function checkProgress(current: GraduationRatio, previous?: GraduationRatio) {
  const { numerator, denominator } = current;
  assert.ok(denominator > 0n);
  assert.ok(numerator >= 0n && numerator < denominator);
  if (previous) {
    assert.ok(numerator * previous.denominator > previous.numerator * denominator,
      `progress stalled or fell at ${numerator}/${denominator}`);
  }
}

test("each additional quote unit advances progress along the synthetic buy curve", () => {
  // 141 × 37 = 5217. The first buy reaching all 141 tokens costs 53.
  let previous: GraduationRatio | undefined;
  for (let input = 0n; input < 53n; input += 1n) {
    const { state } = quoteBuy(launch, input, params);
    const { progress, quoteRaised, quoteToGraduate } = bonding(state);
    checkProgress(progress, previous);
    assert.equal(quoteRaised, input);
    assert.deepEqual(progress, { numerator: input, denominator: input + quoteToGraduate });
    // Bracket the exact-output price independently of the division in curve.ts.
    const product = state.realTokenReserves * state.virtualQuoteReserves;
    assert.ok((quoteToGraduate - 1n) * 100n <= product);
    assert.ok(quoteToGraduate * 100n > product);
    previous = progress;
  }
});

test("the final unit reaches unity and excess quote cannot overshoot", () => {
  const short = quoteBuy(launch, 52n, params).state;
  assert.deepEqual(bonding(short).progress, { numerator: 52n, denominator: 53n });
  for (const input of [53n, 54n, maxU64]) {
    const { state } = quoteBuy(launch, input, params);
    assert.equal(state.realQuoteReserves, 53n);
    assert.equal(state.realTokenReserves, 0n);
    const result = curveGraduation(state);
    assert.deepEqual(result, {
      status: "graduated", progress: { numerator: 1n, denominator: 1n }, quoteToGraduate: 0n,
    });
    assert.equal(formatGraduation(result, 18), "100.000000000000000000%");
  }
});

test("adjacent real quote balances stay ordered past floating point precision", () => {
  const depth = 1n << 62n;
  const pivot = 1n << 53n;
  let previous: GraduationRatio | undefined;
  for (const raised of [0n, 1n, 4n, pivot - 1n, pivot, pivot + 1n, maxU64 - 2n, maxU64 - 1n]) {
    const { progress } = bonding({
      complete: false,
      virtualTokenReserves: depth + 1n,
      realTokenReserves: 1n,
      virtualQuoteReserves: maxU64,
      realQuoteReserves: raised,
    });
    checkProgress(progress, previous);
    assert.deepEqual(progress, { numerator: raised, denominator: raised + 4n });
    previous = progress;
  }
});

test("exact division still adds one quote unit to the buyout", () => {
  // Real tokens / gap = 10/20, so the cost is floor(vQ/2) + 1.
  for (const [virtualQuoteReserves, cost] of [[21n, 11n], [22n, 12n], [23n, 12n]] as const) {
    const result = bonding({
      complete: false, virtualTokenReserves: 30n, realTokenReserves: 10n,
      virtualQuoteReserves, realQuoteReserves: 8n,
    });
    assert.equal(result.quoteToGraduate, cost);
    assert.deepEqual(result.progress, { numerator: 8n, denominator: 8n + cost });
  }
});

test("a wide reserve product preserves the buyout remainder", () => {
  // With gap h = 2^63, the product is (2h - 4)h + 2.
  const result = bonding({
    complete: false,
    virtualTokenReserves: maxU64,
    realTokenReserves: (1n << 63n) - 1n,
    virtualQuoteReserves: maxU64 - 1n,
    realQuoteReserves: 1n,
  });
  assert.equal(result.quoteToGraduate, maxU64 - 2n);
  assert.deepEqual(result.progress, { numerator: 1n, denominator: maxU64 - 1n });
});

test("one remaining lamport stays visible at maximum display precision", () => {
  const target = 1n << 63n;
  const result = bonding({
    complete: false, virtualTokenReserves: maxU64, realTokenReserves: 1n,
    virtualQuoteReserves: target, realQuoteReserves: target - 1n,
  });
  assert.deepEqual(result.progress, { numerator: target - 1n, denominator: target });
  assert.equal(formatGraduation(result, 18), "99.999999999999999989%");
});

test("negative reserves and an inverted token gap yield no ratio", () => {
  const unknown = { status: "unknown", reason: "inconsistent-reserves" };
  for (const field of reserveFields) {
    assert.deepEqual(curveGraduation({ ...launch, [field]: -maxU64 }), unknown, field);
  }
  assert.deepEqual(curveGraduation({ ...launch, realTokenReserves: 242n }), unknown);
});

test("malformed reserve fields are identified without coercion", () => {
  for (const field of reserveFields) {
    for (const invalid of ["1", 1, true, null]) {
      const result = curveGraduation({ ...launch, [field]: invalid });
      assert.deepEqual(result, { status: "unknown", reason: "missing-fields", missing: [field] });
      assert.equal(formatGraduation(result, 18), "unknown");
    }
  }
});

test("only literal completion can bypass unavailable migration reserves", () => {
  const migrated = {
    complete: true,
    get realQuoteReserves(): bigint { throw new Error("migration reserves were accessed"); },
  };
  assert.deepEqual(curveGraduation(migrated), {
    status: "graduated", progress: { numerator: 1n, denominator: 1n }, quoteToGraduate: 0n,
  });
  const malformed = { ...launch, complete: "true", realQuoteReserves: null, realTokenReserves: -1n };
  assert.deepEqual(curveGraduation(malformed as unknown as CurveGraduationInput), {
    status: "unknown", reason: "missing-fields", missing: ["complete", "realQuoteReserves"],
  });
});

// Synthetic creators differ by one bit in the last byte.
const alice = new PublicKey(new Uint8Array(32).fill(7));
const bob = new PublicKey(Uint8Array.of(...alice.toBytes().slice(0, 31), 6));
const rent = CREATOR_VAULT_RENT_EXEMPT_MINIMUM;

// Pin seed order and bumps independently of the address search.
function vaultAtBump(creator: PublicKey, bump: number) {
  return createProgramAddress(["creator-vault", creator.toBytes(), Uint8Array.of(bump)], PUMP_PROGRAM_ID);
}

const aliceVault = vaultAtBump(alice, 255);
const bobVault = vaultAtBump(bob, 252);

function account(lamports: number): RpcAccountInfo {
  return { data: ["", "base64"], executable: false, lamports, owner: SYSTEM_PROGRAM.toBase58(), rentEpoch: 0, space: 0 };
}

function balanceFor(
  creator: PublicKey,
  reader: (address: string) => RpcAccountInfo | null,
  options?: CreatorVaultReadOptions,
) {
  const address = deriveCreatorVaultAddress(creator, options?.programId).address.toBase58();
  return readCreatorVaultBalance({ creator, address, account: reader(address) }, options);
}

test("interleaved derivations preserve each synthetic creator's address and bump", () => {
  const first = deriveCreatorVaultAddress(alice);
  const second = deriveCreatorVaultAddress(bob);
  assert.notEqual(first.address.toBase58(), second.address.toBase58());
  assert.deepEqual(first, { address: aliceVault, bump: 255 });
  assert.deepEqual(second, { address: bobVault, bump: 252 });
  assert.deepEqual(deriveCreatorVaultAddress(alice.toBase58()), first);
  assert.deepEqual(deriveCreatorVaultAddress(bob.toBase58()), second);
});

test("creator reassignment invalidates a stale vault before account access", () => {
  const stale = {
    creator: bob,
    address: aliceVault,
    get account(): RpcAccountInfo { throw new Error("stale account was accessed"); },
  };
  assert.throws(() => readCreatorVaultBalance(stale), AccountDecodeError);
});

test("only the first lamport above rent becomes claimable", () => {
  // Numeric literals model the JSON wire field. All balance arithmetic is bigint.
  for (const [wire, delta, claimable] of [[890_879, -1n, 0n], [890_880, 0n, 0n], [890_881, 1n, 1n]] as const) {
    const balance = balanceFor(alice, () => account(wire));
    assert.equal(balance.state, "observed");
    assert.equal(balance.coverage, "vault-only");
    assert.equal(balance.lamports, rent + delta);
    assert.equal(balance.rentExemptMinimumLamports, rent);
    assert.ok(balance.vaultAccruedLamports >= 0n);
    assert.equal(balance.vaultAccruedLamports, claimable);
  }
});

test("the injected reader separates a missing vault from observed zero accrual", () => {
  const accounts = new Map([[aliceVault.toBase58(), account(890_878)]]);
  const reader = (address: string) => accounts.get(address) ?? null;
  assert.equal(balanceFor(alice, reader).vaultAccruedLamports, 0n);
  assert.deepEqual(balanceFor(bob, reader), {
    state: "unknown", reason: "account-absent", coverage: "vault-only",
    lamports: null, vaultAccruedLamports: null,
  });
  accounts.set(bobVault.toBase58(), account(900_881));
  assert.equal(balanceFor(bob, reader).vaultAccruedLamports, 10_001n);
  assert.equal(balanceFor(alice, reader).vaultAccruedLamports, 0n);
});

test("custom rent saturates across the largest exact wire balance", () => {
  const total = (1n << 53n) - 1n;
  const reader = () => account(Number.MAX_SAFE_INTEGER);
  for (const [minimum, payout] of [
    [1n, total - 1n], [total - 1n, 1n], [total, 0n], [total + 1n, 0n], [maxU64, 0n],
  ] as const) {
    const balance = balanceFor(bob, reader, { rentExemptMinimumLamports: minimum });
    assert.equal(balance.state, "observed");
    assert.equal(balance.rentExemptMinimumLamports, minimum);
    assert.equal(balance.vaultAccruedLamports, payout);
    // Bark charges 0 bps. The vault retains at most its entire balance.
    assert.equal(balance.lamports - balance.vaultAccruedLamports, minimum > total ? total : minimum);
  }
});

test("coercible rent overrides fail before account absence can hide them", () => {
  for (const invalid of [0, "0", false]) {
    assert.throws(() => balanceFor(alice, () => null, {
      rentExemptMinimumLamports: invalid as unknown as bigint,
    }), RangeError);
  }
});

test("a declared empty vault cannot hide a nonempty payload", () => {
  for (const data of [["1", "base58"], ["AA==", "base64"]] as [string, string][]) {
    assert.throws(() => balanceFor(bob, () => ({ ...account(890_881), data })), AccountDecodeError);
  }
});

test("non-numeric wire balances cannot become claimable lamports", () => {
  for (const invalid of ["890881", 890_881n, true, null]) {
    assert.throws(() => balanceFor(alice, () => account(invalid as unknown as number)), AccountDecodeError);
  }
});
