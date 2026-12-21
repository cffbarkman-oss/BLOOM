import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { RAYDIUM_CPMM_PROGRAM_ID } from "../src/raydium-cpmm.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";
import { decodeLaunchLabMigration, type RaydiumInstructionObservation } from "../src/raydium-migration-events.js";
import { LP_BURN_ADDRESSES, type LpLock } from "../src/lp-protection.js";
import {
  DEVNET_SCALED_LABEL, DEVNET_SCALED_TARGET_CAP_LAMPORTS, LaunchLabGraduationError, RAYDIUM_DEVNET_PROGRAM_IDS,
  observeLaunchLabGraduation,
  type GraduationAccountRead, type GraduationLpRead, type GraduationTransactionRead, type LaunchLabGraduationReads,
  type LaunchLabGraduationRecord,
} from "../src/launchlab-graduation-observe.js";

// Synthetic cases are all derived from one recorded devnet graduation.
// Each changes named bytes or accounts of it.
//
// The recording is read-only, from the public keyless devnet RPC (18 Dec 2026).
// It checked the genesis hash first and read everything at finalized.
// It used no keys and signed nothing.
// The four accounts come from one getMultipleAccounts call, so they share one slot.
// The migration transaction is a v0 message with 38 accounts.
// Its 3 outer instructions are kept, plus inner 2.1, the CPMM pool creation.
// The other 42 inner instructions are left out.
// The signature keeps only its first and last 8 characters.
// The sha256 of its 64 bytes is kept too.
const RECORDED = {
  genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  readSlot: 534385496,
  observedAt: 1797588492,
  curve: {
    address: "JA3u6SK9eRkEj9yGA8SSLGjHFXWFaM7F2ZpRqs6R6aFL",
    owner: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
    sha256: "37f22cd2b2b2b72369b34a46fafc3d8d0d28ee04f535526dcf97779473babb04",
    dataHex: "f7ede3f5d7c3de46d404000000000000ff020609010080c6a47e8d03000078c5fb51d1020076ef7c3ee9cf0300c8470d01000000000078c5fb51d1020081f0fa020000000080f0fa020000000092b002000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006173ec0b615bbfce432f28e52f020789644ce7b4fc4098517cf1a9c10c1c067ddcbf8d57811032b24fbeb1d5bdd312b79a5449d046f6eee11bacc57660b85e756fb9dc7497a50676689832cbd47d81925d6ae877a3f04bcacc724ba875d7fd6d069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f0000000000111e331060678406d2d57ec482b1054267721e22a952a583d4907e69826e4491af94ddf185b8b7df17ef47805f2fe41fb65b9379e6ce4ffa0bd6a65e19fe8b9b0bffcf74a3010f6230ae39cce9fadcbf0f8bf4391de339f3826e489bdea107d1301000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
  },
  successorPool: {
    address: "DAzxXy4MZ1t3n1bJvbtWKK6Hv2acug8ni86PFXBmBtPA",
    owner: "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
    sha256: "89dbe26ff30fa8c95e537cd477de38bf5f8dc121f18a1d49ec4e8b717925030d",
    dataHex: "f7ede3f5d7c3de465dc7d9cd0b146cf6c8d396480728081eaf634b1a492366d4f68074660f9e4271bffcf74a3010f6230ae39cce9fadcbf0f8bf4391de339f3826e489bdea107d13e6fc21eee8d98908cd2d46d26890714ca792901b2b9eb26840a7237261150eccf5c016029bf80d4e3eb7005d012994d3c8da0cb836e6125504bb7934d5fbc507437146f58816656c5c92f312884fc0234bb10774c38dd261fee0f7d15a010366069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000016fb9dc7497a50676689832cbd47d81925d6ae877a3f04bcacc724ba875d7fd6d06ddf6e1d765a193d9cbe146ceeb79ac1cb485ed5f5b37913a8cf5857eff00a906ddf6e1ee758fde18425dbce46ccddab61afc4d83b90d27febdf928d8a18bfc638f688a45356192a8b7f2b550fea1d2a34f593cb9b922611f8a251263db0ecaff00090906f82469ae17000000dc05000000000000ac2779b138000000f401000000000000390dd3e512000000df6f246b00000000d4040000000000000101000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
  },
  ammConfig: {
    address: "7K5fZrc5LPZjDSvQZ1LmWJJoas86PX55YWBDuFqsP4qN",
    owner: "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
    sha256: "087686019d63c6caa5f04e2e686429ac41002e602f1a2d81f03cbe21ba99642b",
    dataHex: "daf42168cbcb2b6fff000800c409000000000000c0d4010000000000409c00000000000080d1f00800000000b898969138dbf303ab03a76004d70460aa699920e4319df67b6c58238e6027acb898969138dbf303ab03a76004d70460aa699920e4319df67b6c58238e6027acd430000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
  },
  lpMint: {
    address: "5YGVvWgS8onXMCaqjnuKpGAogKq58vK13hNRe3GkV9yf",
    owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    sha256: "002a8c987d85be077748a9ecc068ade75383157628ad033623f5c7204ceca726",
    dataHex: "01000000ab53ab772724caf0b6a150d55ce2c8cf302e51a1aeafcac5428c9a7433d9f72a942469ae170000000901000000000000000000000000000000000000000000000000000000000000000000000000",
  },
  transaction: {
    slot: 534224955,
    blockTime: 1797550046,
    signature: "4R6viWrG...MGz8kTSv",
    signatureSha256: "98a0e491bfe7148d39a624481be5a70ba2ef7929d8bb485140d5b8989395f90f",
    signers: [
      "DRayP1Yav394wpS47WQJ5Qm6d95WTQFtGGh54cVQFmhF", "BGaRJmnGNZDTiFMzyxfJus9Sbn8CKmy5Z9Cf83qDPgvb",
    ],
  },
  instructions: [
    { programId: "ComputeBudget111111111111111111111111111111", dataHex: "02ff6c0600", accounts: [] },
    { programId: "ComputeBudget111111111111111111111111111111", dataHex: "03c35c000000000000", accounts: [] },
    {
      programId: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
      dataHex: "885cc8671cda908c",
      accounts: [
        "DRayP1Yav394wpS47WQJ5Qm6d95WTQFtGGh54cVQFmhF", "8X8dbgMHceWuhZN1fot85oRYUE8LnsZzK46fvKg2YS3n", "So11111111111111111111111111111111111111112",
        "Fri6z4mWndv1VgrVcBQVguUYs7Q8SyizyAj2zC2pL88U", "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb", "DAzxXy4MZ1t3n1bJvbtWKK6Hv2acug8ni86PFXBmBtPA",
        "CXniRufdq5xL8t8jZAPxsPZDpuudwuJSPWnbcD5Y5Nxq", "5YGVvWgS8onXMCaqjnuKpGAogKq58vK13hNRe3GkV9yf", "HYJmXkthXd8crALHkLSArsmcH5K7xc4aPbdk6xwE1B4a",
        "GYfkxDJxpUweDN3GauCbWb7zfTCp1n9AAyFZ5vwkrnEo", "7K5fZrc5LPZjDSvQZ1LmWJJoas86PX55YWBDuFqsP4qN", "3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy",
        "7heCCnbjv8vpt9bH4DXTvz5fu8XiWuGv7Pe9yuuP6pss", "DRay25Usp3YJAi7beckgpGUC7mGJ2cR1AVPxhYfwVCUX", "7qWVV8UY2bRJfDLP4s37YzBPKUkVB46DStYJBpYbQzu3",
        "tW9hihJmH2F9M5sZWsX8KQbWbbujv2JcpwXEtQRewi6", "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq", "JA3u6SK9eRkEj9yGA8SSLGjHFXWFaM7F2ZpRqs6R6aFL",
        "7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt", "2CprtdQ67BMTxr1MmyJQSwvbozFPPVB7TJHyygj2gj1B", "HnBPRjGMGNikfJcBUrWVmiaf3Ei7fg7we6ci6cuBiNum",
        "3wWibkyNDvHPZSn2Rd9rEsHENA8ix7T8VBnqtSb92UeM", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
        "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "11111111111111111111111111111111", "SysvarRent111111111111111111111111111111111",
        "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s", "DvSbVT2uKjJzEXnKoRht4M4okgE4APV7DpS1hVQUhFHk", "BGaRJmnGNZDTiFMzyxfJus9Sbn8CKmy5Z9Cf83qDPgvb",
        "4dKTMbC769DjWgcNZnwvXV54h7B7kPoQXXErf9qbfV6f", "66LbhyifweQsuDtiEgggEPjK6vMe2mTMvyHLf8ZNK1cu", "2ZfhBwFyxtUQQCQvGGLtqVaYAT1yddFtfYLZzkBEGNXU",
        "DvSbVT2uKjJzEXnKoRht4M4okgE4APV7DpS1hVQUhFHk", "7BCZCNvf2TnXavEAtrf7JRAZyLGJ3mJsqQhyLkuqC1Tb", "11111111111111111111111111111111",
        "6sv7PSfU84AJkLkavd2hRphdwpSqwmixFsL6fEddg7oK", "CA5xG6wB7EWf7Qef8k9WNDrMx48QDibMhKunEEVrY9F5",
      ],
    },
    {
      programId: "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
      dataHex: "3f37fe4131b2597981f0fa0200000000000801a92cbc0000000000000000000001",
      accounts: [
        "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq", "DvSbVT2uKjJzEXnKoRht4M4okgE4APV7DpS1hVQUhFHk", "7K5fZrc5LPZjDSvQZ1LmWJJoas86PX55YWBDuFqsP4qN",
        "CXniRufdq5xL8t8jZAPxsPZDpuudwuJSPWnbcD5Y5Nxq", "DAzxXy4MZ1t3n1bJvbtWKK6Hv2acug8ni86PFXBmBtPA", "So11111111111111111111111111111111111111112",
        "8X8dbgMHceWuhZN1fot85oRYUE8LnsZzK46fvKg2YS3n", "5YGVvWgS8onXMCaqjnuKpGAogKq58vK13hNRe3GkV9yf", "HnBPRjGMGNikfJcBUrWVmiaf3Ei7fg7we6ci6cuBiNum",
        "2CprtdQ67BMTxr1MmyJQSwvbozFPPVB7TJHyygj2gj1B", "3wWibkyNDvHPZSn2Rd9rEsHENA8ix7T8VBnqtSb92UeM", "GYfkxDJxpUweDN3GauCbWb7zfTCp1n9AAyFZ5vwkrnEo",
        "HYJmXkthXd8crALHkLSArsmcH5K7xc4aPbdk6xwE1B4a", "3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy", "7heCCnbjv8vpt9bH4DXTvz5fu8XiWuGv7Pe9yuuP6pss",
        "7BCZCNvf2TnXavEAtrf7JRAZyLGJ3mJsqQhyLkuqC1Tb", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "11111111111111111111111111111111",
        "6sv7PSfU84AJkLkavd2hRphdwpSqwmixFsL6fEddg7oK", "CA5xG6wB7EWf7Qef8k9WNDrMx48QDibMhKunEEVrY9F5",
      ],
    },
  ],
} as const;

const WSOL = "So11111111111111111111111111111111111111112";
const BASE_MINT = "8X8dbgMHceWuhZN1fot85oRYUE8LnsZzK46fvKg2YS3n";
const LAUNCH_CREATOR = "DvSbVT2uKjJzEXnKoRht4M4okgE4APV7DpS1hVQUhFHk";
const MIGRATION_WALLET = "DRayP1Yav394wpS47WQJ5Qm6d95WTQFtGGh54cVQFmhF";
const SECOND_SIGNER = "BGaRJmnGNZDTiFMzyxfJus9Sbn8CKmy5Z9Cf83qDPgvb";
const PLATFORM_CONFIG = "Fri6z4mWndv1VgrVcBQVguUYs7Q8SyizyAj2zC2pL88U";
const GLOBAL_CONFIG = "7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt";
const MAINNET_POOL_FEE_RECEIVER = "DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8";
const MIGRATE = 2;
// PoolState offsets (decodeRaydiumLaunchPool) and CPMM PoolState offsets (decodeRaydiumCpmmPool).
const CURVE_STATUS = 17, CURVE_REAL_QUOTE = 61, CURVE_TARGET = 69, CURVE_BASE_MINT = 205, CURVE_QUOTE_MINT = 237;
const POOL_AMM_CONFIG = 8, POOL_LP_MINT = 136, POOL_TOKEN_1 = 200, POOL_LP_SUPPLY = 333;

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
const other = (fill: number): string => encodeBase58(new Uint8Array(32).fill(fill));

function withU64(data: Uint8Array, at: number, value: bigint): Uint8Array {
  const copy = Uint8Array.from(data);
  new DataView(copy.buffer).setBigUint64(at, value, true);
  return copy;
}

function withAddress(data: Uint8Array, at: number, address: string): Uint8Array {
  const copy = Uint8Array.from(data);
  copy.set(decodeBase58(address), at);
  return copy;
}

function withByte(data: Uint8Array, at: number, value: number): Uint8Array {
  const copy = Uint8Array.from(data);
  copy[at] = value;
  return copy;
}

function read(account: { readonly address: string; readonly owner: string; readonly dataHex: string }): GraduationAccountRead {
  return { address: account.address, owner: account.owner, slot: RECORDED.readSlot, data: bytes(account.dataHex) };
}

function instructions(): RaydiumInstructionObservation[] {
  return RECORDED.instructions.map(ix => ({
    programId: ix.programId, slot: RECORDED.transaction.slot, signature: RECORDED.transaction.signature,
    data: bytes(ix.dataHex), accounts: [...ix.accounts],
  }));
}

/** The recorded instructions with migrate_to_cpswap account `at` replaced. */
function migrateWith(at: number, address: string): RaydiumInstructionObservation[] {
  const all = instructions();
  all[MIGRATE] = { ...all[MIGRATE], accounts: all[MIGRATE].accounts.map((account, n) => n === at ? address : account) };
  return all;
}

function transaction(change: Partial<GraduationTransactionRead> = {}): GraduationTransactionRead {
  return {
    signature: RECORDED.transaction.signature, slot: RECORDED.transaction.slot, commitment: "finalized", succeeded: true,
    signers: [...RECORDED.transaction.signers], instructions: instructions(), ...change,
  };
}

/** The LP mint's supply: u64 at offset 36 of the recorded SPL mint account. */
const RECORDED_LP_MINT_SUPPLY = new DataView(bytes(RECORDED.lpMint.dataHex).buffer).getBigUint64(36, true);

function lpRead(change: Partial<GraduationLpRead> = {}): GraduationLpRead {
  return {
    source: "recorded-devnet-read", slot: RECORDED.readSlot, observedAt: RECORDED.observedAt, asOf: RECORDED.observedAt,
    mintSupply: RECORDED_LP_MINT_SUPPLY, tokenAccounts: [], locks: [], ...change,
  };
}

function recordedReads(change: Partial<LaunchLabGraduationReads> = {}): LaunchLabGraduationReads {
  return {
    curve: read(RECORDED.curve), migration: transaction(), successorPool: read(RECORDED.successorPool),
    ammConfig: read(RECORDED.ammConfig), lp: lpRead(), ...change,
  };
}

/** The recorded curve PoolState with new status and quote amounts. */
function curveRead(status: number, realQuote: bigint, target = 50_000_000n): GraduationAccountRead {
  const recorded = bytes(RECORDED.curve.dataHex);
  const data = withU64(withU64(withByte(recorded, CURVE_STATUS, status), CURVE_REAL_QUOTE, realQuote), CURVE_TARGET, target);
  return { ...read(RECORDED.curve), data };
}

function poolWith(data: Uint8Array): GraduationAccountRead {
  return { ...read(RECORDED.successorPool), data };
}

function refused(code: string, message: RegExp, run: () => unknown): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof LaunchLabGraduationError, String(error));
    assert.equal(error.code, code, error.message);
    assert.match(error.message, message);
    return true;
  });
}

function observed(record: LaunchLabGraduationRecord) {
  assert.equal(record.migration.state, "observed");
  if (record.migration.state !== "observed") throw new Error("unreachable");
  return record.migration;
}

const NOTHING_BOUND = {
  successorPool: { state: "unknown", reason: "no-observed-migration" },
  liveFee: { state: "unknown", reason: "no-observed-successor", ammConfig: null, detail: null },
  lpProtection: { state: "unknown", reason: "no-observed-successor" },
} as const;

test("recorded devnet graduation joins curve, migration, successor and fee", () => {
  for (const name of ["curve", "successorPool", "ammConfig", "lpMint"] as const) {
    assert.equal(createHash("sha256").update(bytes(RECORDED[name].dataHex)).digest("hex"), RECORDED[name].sha256, name);
  }
  const record = observeLaunchLabGraduation(recordedReads());
  assert.equal(record.label, "devnet-scaled: not Config A");
  assert.equal(record.label, DEVNET_SCALED_LABEL);
  assert.equal(record.cluster, "devnet");
  assert.deepEqual(record.curve, {
    address: RECORDED.curve.address, programId: RAYDIUM_DEVNET_PROGRAM_IDS.launchLab, slot: RECORDED.readSlot,
    state: "eligible", status: "migrated", baseMint: BASE_MINT, quoteMint: WSOL, creator: LAUNCH_CREATOR,
    realQuote: 50_000_001n, targetQuote: 50_000_000n, progressBps: 10_000, progressPpm: 1_000_000,
  });
  assert.deepEqual(record.migration, {
    state: "observed",
    programId: RAYDIUM_DEVNET_PROGRAM_IDS.launchLab, successorProgramId: RAYDIUM_DEVNET_PROGRAM_IDS.cpmm,
    signature: RECORDED.transaction.signature, slot: RECORDED.transaction.slot,
    layoutVersion: "raydium-launchpad/2026-09-09/migrate_to_cpswap",
    signers: [MIGRATION_WALLET, SECOND_SIGNER], feePayer: MIGRATION_WALLET, payer: MIGRATION_WALLET,
    poolId: RECORDED.successorPool.address, lpMint: RECORDED.lpMint.address, ammConfig: RECORDED.ammConfig.address,
    platformConfig: PLATFORM_CONFIG, globalConfig: GLOBAL_CONFIG,
  });
  assert.deepEqual(record.successorPool, {
    state: "observed", address: RECORDED.successorPool.address, programId: RAYDIUM_DEVNET_PROGRAM_IDS.cpmm,
    slot: RECORDED.readSlot, ammConfig: RECORDED.ammConfig.address, lpMint: RECORDED.lpMint.address,
    token0Mint: WSOL, token1Mint: BASE_MINT, poolCreator: LAUNCH_CREATOR, lpSupply: 101_710_374_136n,
    statusBits: 0, creatorFeeEnabled: true, creatorFeeOn: "token-0-only",
  });
  const at = (value: bigint) => ({ state: "observed", value, slot: RECORDED.readSlot });
  assert.deepEqual(record.liveFee, {
    state: "observed", ammConfig: RECORDED.ammConfig.address, slot: RECORDED.readSlot,
    fees: {
      tradeFeeRate: at(2_500n), protocolFeeRate: at(120_000n), fundFeeRate: at(40_000n),
      creatorFeeRate: at(12_500n), creatorFeeShareRate: at(0n), createPoolFee: at(150_000_000n),
    },
  });
  // The LP mint holds exactly lp_supply minus the 100 units CPMM never mints: nothing was burned.
  // The platform locked all LP with the devnet LP-Lock.
  // That is not a reviewed locker, so the result is unknown.
  assert.equal(RECORDED_LP_MINT_SUPPLY, 101_710_374_036n);
  assert.deepEqual(record.lpProtection, {
    pool: RECORDED.successorPool.address, venue: "raydium-cpmm-devnet", source: "recorded-devnet-read",
    slot: RECORDED.readSlot, observedAt: RECORDED.observedAt, asOf: RECORDED.observedAt,
    state: "unknown", reason: "no-burn-or-named-lock", lpMint: RECORDED.lpMint.address, uncounted: [],
  });
  assert.ok(Object.isFrozen(record) && Object.isFrozen(record.migration) && Object.isFrozen(record.liveFee));
});

test("the signers are recorded as observed; no crank is assumed", () => {
  const record = observeLaunchLabGraduation(recordedReads());
  // Independent check: the recorded devnet GlobalConfig names this payer.
  // It is the migrate_to_cpswap wallet, the pubkey at byte 211.
  // The observer never reads or needs that account.
  const fixture = JSON.parse(readFileSync(new URL("../../test/fixtures/venue-fee-configs.devnet.json", import.meta.url), "utf8")) as {
    accounts: { address: string; kind: string; dataHex: string }[];
  };
  const globalConfig = fixture.accounts.find(account => account.address === GLOBAL_CONFIG);
  assert.equal(globalConfig?.kind, "launchlab-global-config");
  assert.equal(encodeBase58(bytes(globalConfig.dataHex).subarray(211, 243)), observed(record).payer);
  // Any other payer is recorded just the same, and the fee payer is whoever signed first.
  const payer = other(7);
  const alternate = observeLaunchLabGraduation(recordedReads({
    migration: transaction({ signers: [SECOND_SIGNER, payer], instructions: migrateWith(0, payer) }),
  }));
  assert.deepEqual(
    [observed(alternate).payer, observed(alternate).feePayer, observed(alternate).signers],
    [payer, SECOND_SIGNER, [SECOND_SIGNER, payer]],
  );
  const text = JSON.stringify(alternate, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value);
  assert.doesNotMatch(text, /crank|raydium-operated/i);
  refused("migration-mismatch", /payer \(account 0\) did not sign/, () => observeLaunchLabGraduation(recordedReads({
    migration: transaction({ signers: [SECOND_SIGNER], instructions: migrateWith(0, payer) }),
  })));
});

test("devnet runs the pinned migration layout under three other ids", () => {
  const idl = JSON.parse(readFileSync(new URL("../../idl/raydium-launchlab-migration.json", import.meta.url), "utf8")) as {
    address: string;
    instructions: { name: string; discriminator: number[]; accounts: { name: string; address?: string }[] }[];
  };
  const [migrate] = idl.instructions;
  assert.equal(migrate.name, "migrate_to_cpswap");
  assert.deepEqual(migrate.discriminator, [...bytes(RECORDED.instructions[MIGRATE].dataHex)]);
  assert.deepEqual(
    [0, 3, 4, 7, 10, 13, 17, 18].map(at => migrate.accounts[at].name),
    ["payer", "platform_config", "cpswap_program", "cpswap_lp_mint", "cpswap_config", "lock_program", "pool_state", "global_config"],
  );
  const recorded = RECORDED.instructions[MIGRATE].accounts;
  assert.equal(recorded.length, 38);
  for (const [at, account] of migrate.accounts.entries()) {
    if (account.address === undefined) continue;
    const devnet = at === 4 ? RAYDIUM_DEVNET_PROGRAM_IDS.cpmm : at === 13 ? RAYDIUM_DEVNET_PROGRAM_IDS.lpLock : account.address;
    assert.equal(recorded[at], devnet, account.name);
  }
  assert.deepEqual([migrate.accounts[4].address, migrate.accounts[13].address],
    [RAYDIUM_CPMM_PROGRAM_ID, "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE"]);
  // The pinned decoder (unchanged) refuses the devnet instruction as it stands.
  assert.deepEqual(decodeLaunchLabMigration(instructions()[MIGRATE]), { status: "unsupported", reason: "unexpected program id" });
  assert.equal(observed(observeLaunchLabGraduation(recordedReads())).poolId, recorded[5]);
});

test("mainnet ids mixed into a devnet migration leave it unknown", () => {
  const unknownWith = (detail: RegExp, list: RaydiumInstructionObservation[]) => {
    const record = observeLaunchLabGraduation(recordedReads({ migration: transaction({ instructions: list }) }));
    assert.equal(record.migration.state, "unknown");
    if (record.migration.state !== "unknown") return;
    assert.equal(record.migration.reason, "unsupported-layout");
    assert.match(record.migration.detail ?? "", detail);
    assert.equal(record.migration.signature, RECORDED.transaction.signature);
    assert.deepEqual({ successorPool: record.successorPool, liveFee: record.liveFee, lpProtection: record.lpProtection }, NOTHING_BOUND);
  };
  // Account 11 is not fixed by the IDL. Only the mixing check sees this one.
  unknownWith(/mainnet Raydium id/, migrateWith(11, MAINNET_POOL_FEE_RECEIVER));
  unknownWith(/mainnet Raydium id/, migrateWith(13, "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE"));
  unknownWith(/mainnet Raydium id/, migrateWith(4, RAYDIUM_CPMM_PROGRAM_ID));
  unknownWith(/accounts 4 and 13/, migrateWith(4, other(9)));
  unknownWith(/accounts 4 and 13/, migrateWith(13, RAYDIUM_DEVNET_PROGRAM_IDS.cpmm));
  // The decoder's own checks still run after the binding.
  // Here: a data tail, then a missing account.
  const tail = instructions();
  tail[MIGRATE] = { ...tail[MIGRATE], data: Uint8Array.of(...tail[MIGRATE].data, 0) };
  unknownWith(/unknown migration data layout/, tail);
  const short = instructions();
  short[MIGRATE] = { ...short[MIGRATE], accounts: short[MIGRATE].accounts.slice(0, 27) };
  unknownWith(/unknown migration accounts layout/, short);
  // Under the mainnet LaunchLab id, it is no devnet migration.
  const mainnet = instructions();
  mainnet[MIGRATE] = { ...mainnet[MIGRATE], programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID };
  const record = observeLaunchLabGraduation(recordedReads({ migration: transaction({ instructions: mainnet }) }));
  assert.deepEqual(record.migration, {
    state: "unknown", reason: "no-migration-instruction", signature: RECORDED.transaction.signature, detail: null,
  });
});

test("no migration yet: the curve is read and nothing is assumed", () => {
  const open = observeLaunchLabGraduation({ curve: curveRead(0, 1_000_000n) });
  assert.deepEqual(
    { label: open.label, state: open.curve.state, status: open.curve.status, bps: open.curve.progressBps, ppm: open.curve.progressPpm },
    { label: DEVNET_SCALED_LABEL, state: "open", status: "funding", bps: 200, ppm: 20_000 },
  );
  assert.deepEqual(open.migration, { state: "unknown", reason: "no-transaction", signature: null, detail: null });
  assert.deepEqual({ successorPool: open.successorPool, liveFee: open.liveFee, lpProtection: open.lpProtection }, NOTHING_BOUND);
  // The imminent band starts at 9,900 bps.
  // Meeting the target is eligible, which is not migrated.
  assert.equal(observeLaunchLabGraduation({ curve: curveRead(0, 49_499_999n) }).curve.state, "open");
  assert.equal(observeLaunchLabGraduation({ curve: curveRead(0, 49_500_000n) }).curve.state, "imminent");
  const waiting = observeLaunchLabGraduation({ curve: curveRead(1, 50_000_000n) });
  assert.deepEqual([waiting.curve.state, waiting.curve.status, waiting.migration.state], ["eligible", "awaiting-migration", "unknown"]);
  // Reads that no observed migration binds are left unknown, not used.
  const unbound = observeLaunchLabGraduation(recordedReads({ curve: curveRead(1, 50_000_000n), migration: undefined }));
  assert.deepEqual({ successorPool: unbound.successorPool, liveFee: unbound.liveFee, lpProtection: unbound.lpProtection }, NOTHING_BOUND);
});

test("a migration that failed, is unfinalized or is absent stays unknown", () => {
  const unknown = (migration: GraduationTransactionRead) => observeLaunchLabGraduation(recordedReads({ migration })).migration;
  const signature = RECORDED.transaction.signature;
  assert.deepEqual(unknown(transaction({ succeeded: false })), { state: "unknown", reason: "transaction-failed", signature, detail: null });
  assert.deepEqual(unknown(transaction({ commitment: "confirmed" })), { state: "unknown", reason: "not-finalized", signature, detail: "confirmed" });
  assert.deepEqual(unknown(transaction({ commitment: "processed" })), { state: "unknown", reason: "not-finalized", signature, detail: "processed" });
  // A LaunchLab buy_exact_in in place of the migration: no migrate_to_cpswap, so no migration.
  const buy = instructions();
  buy[MIGRATE] = { ...buy[MIGRATE], data: bytes("faea0d7bd59c13ec" + "00".repeat(24)) };
  assert.deepEqual(unknown(transaction({ instructions: buy })), {
    state: "unknown", reason: "no-migration-instruction", signature, detail: null,
  });
  assert.deepEqual(unknown(transaction({ instructions: [] })), {
    state: "unknown", reason: "no-migration-instruction", signature, detail: null,
  });
});

test("a migration of another curve or other mints is refused", () => {
  const observe = (change: Partial<LaunchLabGraduationReads>) => () => observeLaunchLabGraduation(recordedReads(change));
  refused("migration-mismatch", /another curve only/, observe({ migration: transaction({ instructions: migrateWith(17, other(3)) }) }));
  const twice = instructions();
  twice.push({ ...twice[MIGRATE] });
  refused("migration-mismatch", /migrates the curve twice/, observe({ migration: transaction({ instructions: twice }) }));
  const otherBase = { ...read(RECORDED.curve), data: withAddress(bytes(RECORDED.curve.dataHex), CURVE_BASE_MINT, other(4)) };
  refused("migration-mismatch", /mints are not the curve's/, observe({ curve: otherBase }));
  // A curve read at or after the migration slot must show the migrated status.
  const sameSlot = { ...curveRead(1, 50_000_001n), slot: RECORDED.transaction.slot };
  refused("migration-mismatch", /is not migrated/, observe({ curve: sameSlot }));
  const earlier = { ...curveRead(1, 50_000_001n), slot: RECORDED.transaction.slot - 1 };
  const before = observeLaunchLabGraduation(recordedReads({ curve: earlier }));
  assert.deepEqual([before.curve.status, before.migration.state, before.successorPool.state], ["awaiting-migration", "observed", "observed"]);
});

test("a successor pool that does not match the migration is refused", () => {
  const pool = bytes(RECORDED.successorPool.dataHex);
  const cases: [string, RegExp, GraduationAccountRead][] = [
    ["address", /not the pool the migration created/, { ...read(RECORDED.successorPool), address: RECORDED.lpMint.address }],
    ["owner", /owner is not the devnet CPMM program/, { ...read(RECORDED.successorPool), owner: RAYDIUM_CPMM_PROGRAM_ID }],
    ["slot", /read before the migration slot/, { ...read(RECORDED.successorPool), slot: RECORDED.transaction.slot - 1 }],
    ["bytes", /CPMM pool must be 637 bytes, got 636/, poolWith(pool.subarray(0, 636))],
    ["mints", /mints are not the curve's/, poolWith(withAddress(pool, POOL_TOKEN_1, other(5)))],
    ["lp mint", /LP mint is not the migration's/, poolWith(withAddress(pool, POOL_LP_MINT, other(6)))],
    ["config", /AmmConfig is not the migration's/, poolWith(withAddress(pool, POOL_AMM_CONFIG, other(8)))],
    ["lp supply", /below the 100 units/, poolWith(withU64(pool, POOL_LP_SUPPLY, 99n))],
  ];
  for (const [name, message, successorPool] of cases) {
    assert.doesNotThrow(() => observeLaunchLabGraduation(recordedReads()), name);
    refused("successor-mismatch", message, () => observeLaunchLabGraduation(recordedReads({ successorPool })));
  }
  const unread = observeLaunchLabGraduation(recordedReads({ successorPool: undefined }));
  assert.deepEqual([unread.successorPool, unread.liveFee.state, unread.lpProtection.state],
    [{ state: "unknown", reason: "not-read" }, "unknown", "unknown"]);
});

test("an unreadable fee is unknown and never reads as zero", () => {
  const config = read(RECORDED.ammConfig);
  const fee = (ammConfig: GraduationAccountRead | undefined) => observeLaunchLabGraduation(recordedReads({ ammConfig })).liveFee;
  const flipped = withByte(config.data, 0, config.data[0] ^ 0xff);
  const cases: [GraduationAccountRead | undefined, string, string | RegExp | null][] = [
    [undefined, "not-read", null],
    [{ ...config, data: config.data.subarray(0, 235) }, "unreadable", /^size: cpmm-amm-config: AmmConfig data is 236 bytes, got 235$/],
    [{ ...config, data: flipped }, "unreadable", /^discriminator: /],
    [{ ...config, owner: RAYDIUM_DEVNET_PROGRAM_IDS.launchLab }, "unreadable", "the owner is not the devnet CPMM program"],
    [{ ...config, data: undefined as unknown as Uint8Array }, "unreadable", "no account bytes"],
  ];
  for (const [ammConfig, reason, detail] of cases) {
    const liveFee = fee(ammConfig);
    assert.equal(liveFee.state, "unknown");
    if (liveFee.state !== "unknown") continue;
    assert.deepEqual([liveFee.reason, liveFee.ammConfig], [reason, RECORDED.ammConfig.address]);
    if (detail instanceof RegExp) assert.match(liveFee.detail ?? "", detail);
    else assert.equal(liveFee.detail, detail);
    assert.equal("fees" in liveFee, false);
  }
  // A later read of the same AmmConfig carries its own slot on every field.
  const later = fee({ ...config, slot: RECORDED.readSlot + 5 });
  assert.equal(later.state === "observed" && later.slot, RECORDED.readSlot + 5);
  assert.deepEqual(later.state === "observed" && later.fees.tradeFeeRate, { state: "observed", value: 2_500n, slot: RECORDED.readSlot + 5 });
  refused("fee-mismatch", /not the successor pool's AmmConfig/, () => fee({ ...config, address: other(2) }));
});

test("LP protection is observed or unknown, never assumed", () => {
  const lpSupply = 101_710_374_136n;
  const lp = (change: Partial<GraduationLpRead>) => observeLaunchLabGraduation(recordedReads({ lp: lpRead(change) })).lpProtection;
  // Read at the pool's slot, lp_supply minus 100 is the count, so a later SPL burn shows.
  const burned = lp({ mintSupply: lpSupply - 100n - 1_000_000n });
  assert.equal(burned.state, "observed");
  if (burned.state === "observed") {
    assert.deepEqual(burned.basis, { kind: "supply-without-burns", amount: lpSupply - 100n });
    assert.deepEqual(burned.parts.map(part => [part.kind, part.amount]), [["burned", 1_000_000n]]);
  }
  // At another slot the counts are not comparable.
  // No burn is claimed; the mint supply is the basis.
  const incinerator = { address: other(11), mint: RECORDED.lpMint.address, owner: LP_BURN_ADDRESSES[0], amount: 10n };
  const elsewhere = lp({ slot: RECORDED.readSlot + 1, mintSupply: lpSupply - 100n - 1_000_000n, tokenAccounts: [incinerator] });
  assert.equal(elsewhere.state, "observed");
  if (elsewhere.state === "observed") {
    assert.deepEqual(elsewhere.basis, { kind: "mint-supply", amount: lpSupply - 100n - 1_000_000n });
    assert.deepEqual(elsewhere.parts.map(part => [part.kind, part.amount]), [["burn-address", 10n]]);
  }
  assert.equal(lp({ slot: RECORDED.readSlot + 1, mintSupply: lpSupply - 100n - 1_000_000n }).state, "unknown");
  // The devnet LP-Lock program is not a reviewed locker.
  // A lock there counts for nothing.
  const vault = { address: other(12), mint: RECORDED.lpMint.address, owner: other(13), amount: lpSupply - 100n };
  const lock: LpLock = {
    programId: RAYDIUM_DEVNET_PROGRAM_IDS.lpLock, lockAccount: other(14), mint: RECORDED.lpMint.address, vault: vault.address,
    amount: lpSupply - 100n, unlock: { kind: "permanent" }, cancellable: false, feeRightHolder: null,
  };
  const locked = lp({ tokenAccounts: [vault], locks: [lock] });
  assert.deepEqual(locked.state === "unknown" && "uncounted" in locked && locked.uncounted.map(entry => entry.reason), ["unrecognised-locker"]);
  refused("successor-mismatch", /lp: read before the migration slot/, () => lp({ slot: RECORDED.transaction.slot - 1 }));
  refused("input", /lp: lp-protection: lp\.mintSupply must be a u64 bigint/, () => lp({ mintSupply: -1n }));
  assert.deepEqual(observeLaunchLabGraduation(recordedReads({ lp: undefined })).lpProtection, { state: "unknown", reason: "not-read" });
  for (const result of [burned, elsewhere, locked]) assert.notEqual(result.state, "unavailable");
});

test("R4 bounds the label: at most 0.5 SOL in wrapped SOL", () => {
  assert.equal(DEVNET_SCALED_TARGET_CAP_LAMPORTS, 500_000_000n);
  const atCap = observeLaunchLabGraduation({ curve: curveRead(0, 0n, 500_000_000n) });
  assert.deepEqual([atCap.label, atCap.curve.targetQuote, atCap.curve.state], [DEVNET_SCALED_LABEL, 500_000_000n, "open"]);
  refused("not-devnet-scaled", /outside R4/, () => observeLaunchLabGraduation({ curve: curveRead(0, 0n, 500_000_001n) }));
  refused("not-devnet-scaled", /outside R4/, () => observeLaunchLabGraduation({ curve: curveRead(0, 0n, 0n) }));
  const usdQuote = { ...read(RECORDED.curve), data: withAddress(bytes(RECORDED.curve.dataHex), CURVE_QUOTE_MINT, other(15)) };
  refused("not-devnet-scaled", /not wrapped SOL/, () => observeLaunchLabGraduation({ curve: usdQuote }));
});

test("malformed reads are refused with a typed error", () => {
  const observe = (reads: unknown) => () => observeLaunchLabGraduation(reads as LaunchLabGraduationReads);
  refused("input", /reads must be an object/, observe(null));
  refused("input", /curve must be an object/, observe({}));
  refused("input", /owner is not the devnet LaunchLab program/, observe({ curve: { ...read(RECORDED.curve), owner: RAYDIUM_LAUNCHLAB_PROGRAM_ID } }));
  refused("input", /LaunchLab pool must be 429 bytes, got 428/, observe({ curve: { ...read(RECORDED.curve), data: bytes(RECORDED.curve.dataHex).subarray(0, 428) } }));
  refused("input", /status 3 is not 0, 1 or 2/, observe({ curve: curveRead(3, 50_000_001n) }));
  refused("input", /curve\.slot must be/, observe({ curve: { ...read(RECORDED.curve), slot: -1 } }));
  const stray = instructions();
  stray[0] = { ...stray[0], slot: RECORDED.transaction.slot + 1 };
  refused("input", /instructions\[0\] is not from this transaction/, observe(recordedReads({ migration: transaction({ instructions: stray }) })));
  refused("input", /signers must be a non-empty list/, observe(recordedReads({ migration: transaction({ signers: [] }) })));
  refused("input", /names a signer twice/, observe(recordedReads({ migration: transaction({ signers: [MIGRATION_WALLET, MIGRATION_WALLET] }) })));
  refused("input", /commitment must be/, observe(recordedReads({ migration: transaction({ commitment: "final" as "finalized" }) })));
});
