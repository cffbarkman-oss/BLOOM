import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { PublicKey, SYSTEM_PROGRAM, fromHex, type RpcAccountInfo } from "@bark/solana";
import { AccountDecodeError, decodeBondingCurve } from "../src/accounts.js";
import {
  CREATOR_VAULT_RENT_EXEMPT_MINIMUM,
  CREATOR_VAULT_SEED,
  deriveCreatorVaultAddress,
  readCreatorVaultBalance,
  type CreatorVaultBalance,
  type CreatorVaultReadOptions,
} from "../src/creator-vault.js";
import { decodeCreateEvent } from "../src/events.js";
import { PUMP_FEE_PROGRAM_ID, PUMP_GLOBAL_ACCOUNT, PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "../src/programs.js";
import { LAUNCH_CAPTURE, TRADE_CAPTURE } from "./fixtures.js";

/**
 * Fixed vectors. Each expected address and bump was computed by a separate
 * Python implementation of the runtime PDA rule (sha256 over seeds, bump,
 * program id and "ProgramDerivedAddress", with an ed25519 on-curve test written
 * from the curve equation), not by @bark/solana. The two agreed on these and on
 * 400 random creator keys, 193 of which needed a bump below 255.
 *
 * The creator keys are real: the launch creator from the recorded CreateEvent
 * and the creator field of the recorded bonding-curve account. No on-chain vault
 * account is recorded in this repo yet, so the vectors pin the derivation rule,
 * not a live balance.
 */
const launchCreator = decodeCreateEvent(fromHex(LAUNCH_CAPTURE.createEventHex)).creator;
const recordedCurve = decodeBondingCurve(
  "DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB",
  fromHex(TRADE_CAPTURE.bondingCurveHex),
);
const curveCreator = recordedCurve.creator;
const launchVault = "2YsXzneqBCko4sWr1sNWSb8JPZDquZTpWaeKvz81pL77";

const PINNED_SOURCE = join(
  process.cwd(),
  "docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062/source/programs/pump/src/collect_v2.rs.txt",
);

/** Reads `account` as the launch creator's vault, at the derived address. */
function readLaunchVault(account: RpcAccountInfo | null, options?: CreatorVaultReadOptions): CreatorVaultBalance {
  return readCreatorVaultBalance({ creator: launchCreator, address: launchVault, account }, options);
}

function vault(lamports: number, overrides: Partial<RpcAccountInfo> = {}): RpcAccountInfo {
  return {
    data: ["", "base64"],
    executable: false,
    lamports,
    owner: SYSTEM_PROGRAM.toBase58(),
    rentEpoch: 0,
    space: 0,
    ...overrides,
  };
}

describe("pump.fun creator fee vault", () => {
  test("derives fixed vault addresses for the recorded creator keys", () => {
    assert.equal(launchCreator.toBase58(), "GPapF9HDwQbieFBx9Hdp9ibpg8oPZwcR9u1RTsLkuZxm");
    assert.ok(curveCreator !== null);
    assert.equal(curveCreator.toBase58(), "4sx4AcnbZzZEZC1azTpH3FhCNYio2NLcyC3tvn5ob3p2");

    const fromLaunch = deriveCreatorVaultAddress(launchCreator);
    assert.equal(fromLaunch.address.toBase58(), launchVault);
    assert.equal(fromLaunch.bump, 254);

    const fromCurve = deriveCreatorVaultAddress(curveCreator);
    assert.equal(fromCurve.address.toBase58(), "G53qK2K3iNtcTKKurfatUDhngkSMy2fAngyGN2MBHtHM");
    assert.equal(fromCurve.bump, 254);
  });

  test("derives fixed vectors whose first candidates fall on the curve", () => {
    const vectors: Array<[PublicKey | string, string, number]> = [
      [PUMP_GLOBAL_ACCOUNT, "D3dqncutj66Q4yUShSQ6FjEBJfQFf2CZqSKhQBQQp4ff", 253],
      [PUMP_ROUTER_PROGRAM_ID, "HVewSBUYUBV2su563whaQGTDAhv2NfvLrHiUKLnAze53", 253],
      [SYSTEM_PROGRAM.toBase58(), "2DR3iqRPVThyRLVJnwjPW1qiGWrp8RUFfHVjMbZyhdNc", 255],
    ];
    for (const [creator, address, bump] of vectors) {
      const derived = deriveCreatorVaultAddress(creator);
      assert.equal(derived.address.toBase58(), address);
      assert.equal(derived.bump, bump);
    }
  });

  test("accepts a base58 string or a PublicKey and defaults to the pump program", () => {
    const fromString = deriveCreatorVaultAddress(launchCreator.toBase58());
    const fromKey = deriveCreatorVaultAddress(new PublicKey(launchCreator.toBase58()));
    const explicit = deriveCreatorVaultAddress(launchCreator, PUMP_PROGRAM_ID);
    assert.equal(fromString.address.toBase58(), fromKey.address.toBase58());
    assert.equal(explicit.address.toBase58(), fromKey.address.toBase58());
    assert.equal(explicit.bump, fromKey.bump);
  });

  test("the program id is part of the derivation", () => {
    const underFeeProgram = deriveCreatorVaultAddress(launchCreator, PUMP_FEE_PROGRAM_ID);
    assert.equal(underFeeProgram.address.toBase58(), "6XT4NqbwyWyfT4dcfvwe6HZeZAyzWJSLDP35unbY3Qpc");
    assert.equal(underFeeProgram.bump, 254);
  });

  test("the seed is the pump program's hyphenated seed, matching the pinned source", () => {
    assert.equal(CREATOR_VAULT_SEED, "creator-vault");
    const source = readFileSync(PINNED_SOURCE, "utf8");
    assert.ok(source.includes('seeds=[b"creator-vault",creator.key().as_ref()]'));
    assert.ok(source.includes("a.creator_vault.lamports().saturating_sub(Rent::get()?.minimum_balance(0))"));
    // PumpSwap's underscore seed belongs to another program; under pump it is a different address.
    assert.notEqual(
      deriveCreatorVaultAddress(launchCreator).address.toBase58(),
      "5Aj9WGZbA7AA51ABS15zzN3Gy2TK92JEnhP7UkufUTf1",
    );
  });

  test("an absent account is unknown, never zero", () => {
    const balance = readLaunchVault(null);
    assert.deepEqual(balance, {
      state: "unknown",
      reason: "account-absent",
      coverage: "vault-only",
      lamports: null,
      vaultAccruedLamports: null,
    });
  });

  test("the figure is the vault only: creator fees still held on a bonding curve are not in it", () => {
    // The recorded curve holds creator fees that no vault read can see.
    assert.equal(recordedCurve.creatorFee, 110_997_350n);
    assert.ok(curveCreator !== null);
    const address = deriveCreatorVaultAddress(curveCreator).address;
    const observed = readCreatorVaultBalance({ creator: curveCreator, address, account: vault(890_880) });
    assert.deepEqual(observed, {
      state: "observed",
      coverage: "vault-only",
      lamports: 890_880n,
      rentExemptMinimumLamports: 890_880n,
      vaultAccruedLamports: 0n,
    });
    assert.equal(readCreatorVaultBalance({ creator: curveCreator, address, account: null }).coverage, "vault-only");
    // No field is named as a creator total, and the old unqualified name is gone.
    assert.equal("accruedLamports" in observed, false);
  });

  test("the accrued balance is lamports minus the zero-byte rent-exempt minimum", () => {
    assert.equal(CREATOR_VAULT_RENT_EXEMPT_MINIMUM, (128n + 0n) * 3_480n * 2n);
    assert.equal(CREATOR_VAULT_RENT_EXEMPT_MINIMUM, 890_880n);

    const vectors: Array<[number, bigint]> = [
      [890_880, 0n],
      [890_881, 1n],
      // Synthetic, not a recorded vault balance.
      [12_345_678_901, 12_344_788_021n],
      [Number.MAX_SAFE_INTEGER, 9_007_199_253_850_111n],
    ];
    for (const [lamports, accrued] of vectors) {
      const balance = readLaunchVault(vault(lamports));
      assert.equal(balance.state, "observed");
      assert.equal(balance.vaultAccruedLamports, accrued);
      assert.equal(balance.lamports?.toString(), String(lamports));
      if (balance.state === "observed") {
        assert.equal(balance.rentExemptMinimumLamports, 890_880n);
        // Nothing is deducted for Bark (0 bps): rent plus accrual is the whole balance.
        assert.equal(balance.rentExemptMinimumLamports + balance.vaultAccruedLamports, balance.lamports);
      }
    }
  });

  test("a balance at or below the rent-exempt minimum accrues nothing (saturating, as the program pays)", () => {
    for (const lamports of [0, 1, 500_000, 890_879, 890_880]) {
      const balance = readLaunchVault(vault(lamports));
      assert.equal(balance.state, "observed");
      assert.equal(balance.vaultAccruedLamports, 0n);
    }
  });

  test("lamports convert to bigint exactly across the safe-integer range", () => {
    let seed = 0x2026_1214;
    const values = [0, 1, 2, 3, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 52, 2 ** 53 - 2, Number.MAX_SAFE_INTEGER];
    for (let i = 0; i < 200; i += 1) {
      seed = (seed * 48_271) % 2_147_483_647;
      values.push(seed * 4_194_304 + (seed % 4_194_304));
    }
    for (const lamports of values) {
      const balance = readLaunchVault(vault(lamports), { rentExemptMinimumLamports: 0n });
      assert.equal(balance.lamports?.toString(), String(lamports));
      assert.equal(balance.vaultAccruedLamports?.toString(), String(lamports));
    }
  });

  test("an empty payload is accepted in either encoding the node reports", () => {
    const base58 = readLaunchVault(vault(1_000_000, { data: ["", "base58"] }));
    const noSpace = readLaunchVault(vault(1_000_000, { space: undefined }));
    assert.equal(base58.vaultAccruedLamports, 109_120n);
    assert.equal(noSpace.vaultAccruedLamports, 109_120n);
  });

  test("a caller-supplied rent-exempt minimum replaces the default", () => {
    const balance = readLaunchVault(vault(1_500_000), { rentExemptMinimumLamports: 1_000_000n });
    assert.equal(balance.state, "observed");
    assert.equal(balance.vaultAccruedLamports, 500_000n);
    if (balance.state === "observed") {
      assert.equal(balance.rentExemptMinimumLamports, 1_000_000n);
    }
    assert.throws(() => readLaunchVault(vault(1_500_000), { rentExemptMinimumLamports: -1n }), RangeError);
    assert.throws(() => readLaunchVault(null, { rentExemptMinimumLamports: -1n }), RangeError);
  });

  test("refuses an account that cannot be a creator vault", () => {
    const refused: Array<[string, RpcAccountInfo]> = [
      ["program-owned", vault(2_000_000, { owner: PUMP_PROGRAM_ID.toBase58() })],
      ["executable", vault(2_000_000, { executable: true })],
      ["carries data", vault(2_000_000, { data: ["AAAAAAAAAAA=", "base64"], space: 8 })],
      ["declares space", vault(2_000_000, { space: 8 })],
      ["negative lamports", vault(-1)],
      ["fractional lamports", vault(1.5)],
      ["unsafe lamports", vault(2 ** 53)],
      ["NaN lamports", vault(Number.NaN)],
    ];
    for (const [label, account] of refused) {
      assert.throws(() => readLaunchVault(account), AccountDecodeError, label);
    }
    assert.throws(
      () => readLaunchVault(vault(2_000_000, { data: ["", "jsonParsed"] })),
      /Unsupported account encoding/,
    );
  });

  test("refuses a read at any address other than the vault derived from the creator", () => {
    const wrongAddress: Array<[string, PublicKey | string]> = [
      ["the creator's own wallet", launchCreator],
      ["another creator's vault", deriveCreatorVaultAddress(curveCreator ?? SYSTEM_PROGRAM).address],
      ["PumpSwap's underscore-seed address", "5Aj9WGZbA7AA51ABS15zzN3Gy2TK92JEnhP7UkufUTf1"],
      ["the vault under another program", "6XT4NqbwyWyfT4dcfvwe6HZeZAyzWJSLDP35unbY3Qpc"],
      ["not a key", "not-a-key"],
    ];
    for (const [label, address] of wrongAddress) {
      for (const account of [vault(2_000_000), null]) {
        assert.throws(
          () => readCreatorVaultBalance({ creator: launchCreator, address, account }),
          /Creator vault: the address read is not the vault derived from this creator/,
          label,
        );
      }
    }
    // The creator's wallet is the likeliest mix-up: an ordinary wallet passes every shape check.
    assert.throws(
      () => readCreatorVaultBalance({ creator: launchCreator, address: launchCreator, account: vault(5_000_000_000) }),
      AccountDecodeError,
    );
  });

  test("the address check follows the program id option and accepts a base58 string or a PublicKey", () => {
    const underFeeProgram = "6XT4NqbwyWyfT4dcfvwe6HZeZAyzWJSLDP35unbY3Qpc";
    const balance = readCreatorVaultBalance(
      { creator: launchCreator.toBase58(), address: new PublicKey(underFeeProgram), account: vault(1_000_000) },
      { programId: PUMP_FEE_PROGRAM_ID },
    );
    assert.equal(balance.vaultAccruedLamports, 109_120n);
    assert.throws(
      () => readCreatorVaultBalance({ creator: launchCreator, address: launchVault, account: null }, { programId: PUMP_FEE_PROGRAM_ID }),
      AccountDecodeError,
    );
    assert.equal(
      readCreatorVaultBalance({ creator: launchCreator.toBase58(), address: new PublicKey(launchVault), account: null }).state,
      "unknown",
    );
  });
});
