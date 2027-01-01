import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import type { RpcAccountInfo } from "@bark/solana";
import { LAUNCH_CLAIM_MAX_SLOT_AGE, viewLaunchClaimOverview } from "../src/launch-claim-overview.js";
import type {
  LaunchClaimOverview, LaunchClaimOverviewInput, LaunchClaimPoolRead, LaunchClaimVaultRead,
} from "../src/launch-claim-overview.js";
import { launchLabFeeVaultAddresses, readLaunchLabClaimBalance } from "../src/launchlab-claim-read.js";
import type { LaunchLabClaimRead, LaunchLabClaimReadRequest } from "../src/launchlab-claim-read.js";
import { observeLaunchLabGraduation, RAYDIUM_DEVNET_PROGRAM_IDS } from "../src/launchlab-graduation-observe.js";
import type { GraduationAccountRead, LaunchLabGraduationReads, LaunchLabGraduationRecord } from "../src/launchlab-graduation-observe.js";
import { RAYDIUM_CPMM_PROGRAM_ID } from "../src/raydium-cpmm.js";

// Two kinds of input, none fetched here:
// - RECORDED: a finalized devnet graduation after the 2026-12-21 upgrade, its curve account and its migration.
//   observeLaunchLabGraduation turns them into a real record.
// - SYNTHETIC: the successor pool account, written at the offsets of raydium-cp-swap states/pool.rs.
//   The fee vaults are synthetic too. A fake port in memory answers for them.

interface Fixture {
  accountRead: { slot: number };
  recordedAccounts: { id: string; address: string; owner: string; dataHex: string }[];
  recordedInstructions: { name: string; transaction: string; slot: number; dataHex: string; accounts: { role: string; address: string }[] }[];
}
const fixture = JSON.parse(readFileSync(join(process.cwd(),
  "packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json"), "utf8")) as Fixture;

function only<T>(rows: readonly T[]): T {
  assert.equal(rows.length, 1);
  return rows[0];
}
const CURVE = only(fixture.recordedAccounts.filter(row => row.id === "migrated_pool"));
const MIGRATION = only(fixture.recordedInstructions.filter(row => row.name === "migrate_to_cpswap"));
const role = (name: string): string => only(MIGRATION.accounts.filter(row => row.role === name)).address;
const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
const other = (fill: number): string => encodeBase58(new Uint8Array(32).fill(fill));

const POOL = role("cpswap_pool");
const CREATOR = role("launch_creator");
const BASE_MINT = role("base_mint");
const WSOL = role("quote_mint");
const SPL_TOKEN = role("token_program");
const U64_MAX = 0xffff_ffff_ffff_ffffn;
/** The slot of the recorded account read, about 2.9 million slots after the migration. */
const READ_SLOT = fixture.accountRead.slot;
const AS_OF = READ_SLOT + 40;
const QUOTE_FEES = 12_345_678_901n;

interface PoolParts {
  ammConfig: string; poolCreator: string; lpMint: string; token0Mint: string; token1Mint: string;
  creatorFeeOn: number; enableCreatorFee: number; fees0: bigint; fees1: bigint;
}

/** SYNTHETIC. A whole CPMM PoolState as the recorded migration would leave it: WSOL is token 0, fees in token 0 only. */
function poolBytes(change: Partial<PoolParts> = {}): Uint8Array {
  const parts: PoolParts = {
    ammConfig: role("cpswap_config"), poolCreator: CREATOR, lpMint: role("cpswap_lp_mint"), token0Mint: WSOL, token1Mint: BASE_MINT,
    creatorFeeOn: 1, enableCreatorFee: 1, fees0: QUOTE_FEES, fees1: 0n, ...change,
  };
  const data = Buffer.alloc(637);
  data.set(bytes("f7ede3f5d7c3de46"), 0);
  const addresses: [number, string][] = [[8, parts.ammConfig], [40, parts.poolCreator], [72, role("cpswap_quote_vault")],
    [104, role("cpswap_base_vault")], [136, parts.lpMint], [168, parts.token0Mint], [200, parts.token1Mint]];
  for (const [at, address] of addresses) data.set(decodeBase58(address), at);
  data.set([9, 9, 6], 330);
  data.writeBigUInt64LE(101_710_374_136n, 333);
  // Protocol and fund fees. They are nobody's creator fees, so they must never show up in an answer.
  [11n, 22n, 33n, 44n].forEach((fee, at) => data.writeBigUInt64LE(fee, 341 + at * 8));
  data[389] = parts.creatorFeeOn;
  data[390] = parts.enableCreatorFee;
  data.writeBigUInt64LE(parts.fees0, 397);
  data.writeBigUInt64LE(parts.fees1, 405);
  return Uint8Array.from(data);
}

function poolRead(change: Partial<LaunchClaimPoolRead> = {}): LaunchClaimPoolRead {
  return { address: POOL, owner: RAYDIUM_DEVNET_PROGRAM_IDS.cpmm, slot: READ_SLOT, commitment: "finalized", data: poolBytes(), ...change };
}

/** The recorded curve account, optionally with another PoolState status (byte 17) or read slot. */
function curveRead(status = 2, slot = READ_SLOT): GraduationAccountRead {
  const data = bytes(CURVE.dataHex);
  data[17] = status;
  return { address: CURVE.address, owner: CURVE.owner, slot, data };
}

type MigrationRead = NonNullable<LaunchLabGraduationReads["migration"]>;
function migrationRead(change: Partial<MigrationRead> = {}): MigrationRead {
  const { transaction: signature, slot } = MIGRATION;
  return {
    signature, slot, commitment: "finalized", succeeded: true, signers: [role("payer")],
    instructions: [{ programId: CURVE.owner, slot, signature, data: bytes(MIGRATION.dataHex), accounts: MIGRATION.accounts.map(row => row.address) }],
    ...change,
  };
}

const GRADUATED = observeLaunchLabGraduation({ curve: curveRead(), migration: migrationRead() });

const VAULT: LaunchLabClaimReadRequest = { programId: CURVE.owner, kind: "creator", owner: CREATOR, quoteMint: WSOL };
const VAULTS = launchLabFeeVaultAddresses(VAULT);
const RENT = 2_039_280n;

/** SYNTHETIC. A wrapped SOL token account of the creator fee vault authority. State 2 is frozen. */
function vaultAccount(amount: bigint, state = 1): RpcAccountInfo {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(WSOL), 0);
  data.set(decodeBase58(VAULTS.authority), 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = state;
  data.writeUInt32LE(1, 109);
  data.writeBigUInt64LE(RENT, 113);
  return { data: [data.toString("base64"), "base64"], executable: false, lamports: Number(amount + RENT), owner: SPL_TOKEN, rentEpoch: 0, space: 165 };
}

/** A real claim reader answer, through a port in memory. */
function claimRead(answers: Record<string, RpcAccountInfo>, request = VAULT): Promise<LaunchLabClaimRead> {
  return readLaunchLabClaimBalance({
    getAccountInfo: address => Promise.resolve(Object.hasOwn(answers, address) ? answers[address] : null),
  }, request);
}
const VAULT_BALANCE = await claimRead({ [VAULTS.current]: vaultAccount(700n), [VAULTS.legacy]: vaultAccount(55n) });

function vaultRead(change: Partial<LaunchClaimVaultRead> = {}): LaunchClaimVaultRead {
  return { slot: READ_SLOT, commitment: "finalized", balance: VAULT_BALANCE, ...change };
}

function view(change: Partial<LaunchClaimOverviewInput> = {}): LaunchClaimOverview {
  return viewLaunchClaimOverview({ graduation: GRADUATED, vault: vaultRead(), pool: poolRead(), asOfSlot: AS_OF, ...change });
}

const VAULT_LINE = { state: "observed", slot: READ_SLOT, amount: 755n, claimable: 700n };
const observedPool = (accruedQuote: bigint, accruedBase = 0n, creatorFeeEnabled = true, slot = READ_SLOT) =>
  ({ state: "observed", slot, accruedQuote, accruedBase, basis: "before-protocol-share", creatorFeeEnabled });
const unknown = (reason: string, slot: number | null = READ_SLOT) => ({ state: "unknown", slot, reason });

/** No bigint anywhere: such a line cannot be shown as an amount, not even as 0. */
function withoutAmount(line: object, what: string): void {
  assert.deepEqual(Object.values(line).filter(value => typeof value === "bigint"), [], what);
}

test("a graduated pool shows its accrued creator fees exactly", () => {
  assert.deepEqual(view(), {
    label: "devnet-scaled: not Config A",
    launch: { curve: CURVE.address, creator: CREATOR, baseMint: BASE_MINT, quoteMint: WSOL, pool: POOL },
    vault: VAULT_LINE,
    pool: observedPool(QUOTE_FEES),
  });
  // The claim read alone holds the curve fees and nothing of the pool.
  assert.ok(VAULT_BALANCE.state === "observed");
  assert.equal(VAULT_BALANCE.amount, 755n);

  // Exact above 2^53, up to the largest u64, and down to one unit.
  for (const fees0 of [1n, 2n ** 53n + 1n, U64_MAX - 1n, U64_MAX]) {
    assert.deepEqual(view({ pool: poolRead({ data: poolBytes({ fees0 }) }) }).pool, observedPool(fees0));
  }
  // Both tokens can hold fees in mode 0. The two sides stay apart.
  const both = poolBytes({ creatorFeeOn: 0, fees0: 5n, fees1: U64_MAX });
  assert.deepEqual(view({ pool: poolRead({ data: both }) }).pool, observedPool(5n, U64_MAX));
});

test("quote and base follow the mints, not the token order", () => {
  const swapped = { token0Mint: BASE_MINT, token1Mint: WSOL };
  const both = poolBytes({ ...swapped, creatorFeeOn: 0, fees0: 7n, fees1: 9n });
  assert.deepEqual(view({ pool: poolRead({ data: both }) }).pool, observedPool(9n, 7n));
  const quoteOnly = poolBytes({ ...swapped, creatorFeeOn: 2, fees0: 0n, fees1: 9n });
  assert.deepEqual(view({ pool: poolRead({ data: quoteOnly }) }).pool, observedPool(9n));
});

test("an observed zero is a real zero", () => {
  const collected = poolBytes({ fees0: 0n });
  assert.deepEqual(view({ pool: poolRead({ data: collected }) }).pool, observedPool(0n));
  const disabled = poolBytes({ enableCreatorFee: 0, fees0: 0n });
  assert.deepEqual(view({ pool: poolRead({ data: disabled }) }).pool, observedPool(0n, 0n, false));
});

test("missing account data is unknown, never zero", () => {
  const whole = poolBytes({ fees0: 0n });
  const cases: [string, unknown, object][] = [
    ["not read", null, unknown("not-read", null)],
    ["left out", undefined, unknown("not-read", null)],
    ["no data", { ...poolRead(), data: undefined }, unknown("malformed-read", null)],
    ["base64 text", { ...poolRead(), data: Buffer.from(whole).toString("base64") }, unknown("malformed-read", null)],
    ["a list of bytes", { ...poolRead(), data: [...whole] }, unknown("malformed-read", null)],
    ["no slot", { ...poolRead(), slot: undefined }, unknown("malformed-read", null)],
    ["a slot in text", { ...poolRead(), slot: String(READ_SLOT) }, unknown("malformed-read", null)],
    ["an empty account", poolRead({ data: new Uint8Array(0) }), unknown("malformed-read")],
    ["the fee counters cut off", poolRead({ data: whole.slice(0, 397) }), unknown("malformed-read")],
    ["one byte short", poolRead({ data: whole.slice(0, 636) }), unknown("malformed-read")],
    ["one byte more", poolRead({ data: Uint8Array.from([...whole, 0]) }), unknown("malformed-read")],
    ["all zero bytes", poolRead({ data: new Uint8Array(637) }), unknown("malformed-read")],
    ["an unknown fee mode", poolRead({ data: poolBytes({ creatorFeeOn: 3 }) }), unknown("malformed-read")],
    ["an unknown fee flag", poolRead({ data: poolBytes({ enableCreatorFee: 2 }) }), unknown("malformed-read")],
  ];
  for (const [what, pool, expected] of cases) {
    const overview = view({ pool: pool as LaunchClaimPoolRead });
    assert.deepEqual(overview.pool, expected, what);
    withoutAmount(overview.pool, what);
    // The other line stands, and the unread pool is still named.
    assert.deepEqual([overview.vault, overview.launch?.pool], [VAULT_LINE, POOL], what);
  }
});

test("a stale read is labelled stale and gives no amount", () => {
  assert.equal(LAUNCH_CLAIM_MAX_SLOT_AGE, 150);
  const edge = view({ asOfSlot: READ_SLOT + 150 });
  assert.deepEqual([edge.pool, edge.vault], [observedPool(QUOTE_FEES), VAULT_LINE]);
  const late = view({ asOfSlot: READ_SLOT + 151 });
  assert.deepEqual([late.pool, late.vault], [unknown("stale"), unknown("stale")]);
  withoutAmount(late.pool, "pool");
  withoutAmount(late.vault, "vault");
  // Each line has its own age.
  const mixed = view({ asOfSlot: READ_SLOT + 151, pool: poolRead({ slot: READ_SLOT + 1 }) });
  assert.deepEqual([mixed.pool, mixed.vault], [observedPool(QUOTE_FEES, 0n, true, READ_SLOT + 1), unknown("stale")]);
});

test("a read that is older than the record's own is stale", () => {
  // The record saw this pool at READ_SLOT + 10. An older answer arrives after that, still inside the age limit.
  const graduation = observeLaunchLabGraduation({
    curve: curveRead(), migration: migrationRead(), successorPool: { ...poolRead(), slot: READ_SLOT + 10 },
  });
  assert.equal(graduation.successorPool.state, "observed");
  assert.deepEqual(view({ graduation }).pool, unknown("stale"));
  assert.deepEqual(view({ graduation, pool: poolRead({ slot: READ_SLOT + 9 }) }).pool, unknown("stale", READ_SLOT + 9));
  assert.deepEqual(view({ graduation, pool: poolRead({ slot: READ_SLOT + 10 }) }).pool, observedPool(QUOTE_FEES, 0n, true, READ_SLOT + 10));

  // The pool did not exist before its migration.
  const { slot } = MIGRATION;
  const early = (poolSlot: number) => view({ asOfSlot: slot, pool: poolRead({ slot: poolSlot }) }).pool;
  assert.deepEqual(early(slot - 1), unknown("stale", slot - 1));
  assert.deepEqual(early(slot), observedPool(QUOTE_FEES, 0n, true, slot));
});

test("an age that cannot be measured is unknown", () => {
  for (const asOfSlot of [READ_SLOT - 1, -1, Number.NaN, Number.POSITIVE_INFINITY, READ_SLOT + 0.5, null, undefined, String(AS_OF), BigInt(AS_OF)]) {
    const overview = view({ asOfSlot: asOfSlot as number });
    assert.deepEqual([overview.pool, overview.vault], [unknown("age-unknown"), unknown("age-unknown")], String(asOfSlot));
  }
  assert.deepEqual(view({ asOfSlot: READ_SLOT }).pool, observedPool(QUOTE_FEES));
});

test("only finalized reads are observed", () => {
  for (const commitment of ["confirmed", "processed", "Finalized", "", undefined, null]) {
    const point = { commitment: commitment as "finalized" };
    const overview = view({ pool: poolRead(point), vault: vaultRead(point) });
    assert.deepEqual([overview.pool, overview.vault], [unknown("not-finalized"), unknown("not-finalized")], String(commitment));
  }
});

test("another account never answers for this launch", () => {
  const cases: [string, Partial<LaunchClaimPoolRead>, string][] = [
    ["another pool address", { address: other(3) }, "wrong-account"],
    ["the curve account", { address: CURVE.address, owner: CURVE.owner, data: bytes(CURVE.dataHex) }, "wrong-account"],
    ["the mainnet CPMM program", { owner: RAYDIUM_CPMM_PROGRAM_ID }, "wrong-account"],
    ["another LP mint", { data: poolBytes({ lpMint: other(4) }) }, "contradicts-record"],
    ["another AmmConfig", { data: poolBytes({ ammConfig: other(5) }) }, "contradicts-record"],
    ["another base mint", { data: poolBytes({ token1Mint: other(6) }) }, "contradicts-record"],
    ["another quote mint", { data: poolBytes({ token0Mint: other(7) }) }, "contradicts-record"],
    ["the base mint twice", { data: poolBytes({ token0Mint: BASE_MINT }) }, "contradicts-record"],
    ["the quote mint twice", { data: poolBytes({ token1Mint: WSOL }) }, "contradicts-record"],
  ];
  for (const [what, change, reason] of cases) assert.deepEqual(view({ pool: poolRead(change) }).pool, unknown(reason), what);
  // A mix-up is named whatever the age and the commitment.
  const mixedUp = poolRead({ address: other(3), commitment: "processed", slot: 1 });
  assert.deepEqual(view({ pool: mixedUp }).pool, unknown("wrong-account", 1));
});

test("fees of another pool creator are not shown as this creator's", () => {
  const poolCreator = other(8);
  const { pool } = view({ pool: poolRead({ data: poolBytes({ poolCreator }) }) });
  assert.deepEqual(pool, { state: "other-creator", slot: READ_SLOT, poolCreator });
  withoutAmount(pool, "other-creator");
  // A stale read does not get to name a creator either.
  const late = view({ asOfSlot: READ_SLOT + 151, pool: poolRead({ data: poolBytes({ poolCreator }) }) });
  assert.deepEqual(late.pool, unknown("stale"));
});

test("counters that contradict the fee mode are unknown", () => {
  // Which of token 0 and token 1 can hold fees, per creator_fee_on, while the fee is enabled.
  const holds = [[true, true], [true, false], [false, true]];
  for (const [creatorFeeOn, [first, second]] of holds.entries()) {
    for (const enableCreatorFee of [0, 1]) {
      for (const [fees0, fees1] of [[0n, 0n], [1n, 0n], [0n, 1n], [1n, 1n]]) {
        const possible = (fees0 === 0n || (first && enableCreatorFee === 1)) && (fees1 === 0n || (second && enableCreatorFee === 1));
        const { pool } = view({ pool: poolRead({ data: poolBytes({ creatorFeeOn, enableCreatorFee, fees0, fees1 }) }) });
        assert.deepEqual(pool, possible ? observedPool(fees0, fees1, enableCreatorFee === 1) : unknown("contradictory-fees"),
          [creatorFeeOn, enableCreatorFee, fees0, fees1].join());
      }
    }
  }
});

test("before graduation the pool line repeats the curve's own status", () => {
  for (const [code, curveStatus] of [[0, "funding"], [1, "awaiting-migration"]] as const) {
    const curve = curveRead(code);
    const graduation = observeLaunchLabGraduation({ curve });
    const overview = view({ graduation });
    assert.deepEqual(overview.pool, { state: "not-graduated", slot: READ_SLOT, curveStatus });
    withoutAmount(overview.pool, curveStatus);
    // No pool is named. A pool account that was passed anyway is not used. The vault stays readable.
    assert.deepEqual([overview.launch?.pool, overview.vault], [null, VAULT_LINE]);
    assert.deepEqual(view({ graduation, asOfSlot: READ_SLOT + 151 }).pool, unknown("stale"));
    assert.deepEqual(view({ graduation, asOfSlot: READ_SLOT - 1 }).pool, unknown("age-unknown"));

    const failed = observeLaunchLabGraduation({ curve, migration: migrationRead({ succeeded: false }) });
    assert.equal(view({ graduation: failed }).pool.state, "not-graduated");
    const unrelated = observeLaunchLabGraduation({ curve, migration: migrationRead({ instructions: [] }) });
    assert.equal(view({ graduation: unrelated }).pool.state, "not-graduated");
  }
});

test("a graduation that is not proven is unknown", () => {
  const unproven = unknown("migration-not-observed");
  // The curve has migrated, but no migration was read. So nothing says which pool is the successor.
  assert.deepEqual(view({ graduation: observeLaunchLabGraduation({ curve: curveRead() }) }).pool, unproven);
  // A migration that is not finalized, or cannot be read, leaves an open curve in doubt.
  const curve = curveRead(1);
  const accounts = MIGRATION.accounts.map(row => row.address).slice(0, 27);
  const pending = observeLaunchLabGraduation({ curve, migration: migrationRead({ commitment: "confirmed" }) });
  const [instruction] = migrationRead().instructions;
  const unreadable = observeLaunchLabGraduation({ curve, migration: migrationRead({ instructions: [{ ...instruction, accounts }] }) });
  assert.deepEqual([pending, unreadable].map(({ migration }) => migration.state === "unknown" && migration.reason), ["not-finalized", "unsupported-layout"]);
  for (const graduation of [pending, unreadable]) {
    const overview = view({ graduation });
    assert.deepEqual([overview.pool, overview.launch?.pool], [unproven, null]);
  }
  // A finalized migration stands, even when the curve was last read before it.
  const before = observeLaunchLabGraduation({ curve: curveRead(0, MIGRATION.slot - 1), migration: migrationRead() });
  assert.deepEqual(view({ graduation: before }).pool, observedPool(QUOTE_FEES));
});

test("the vault line repeats the claim read with its own reason", async () => {
  const line = async (answers: Record<string, RpcAccountInfo>) => view({ vault: vaultRead({ balance: await claimRead(answers) }) }).vault;
  assert.deepEqual(await line({ [VAULTS.current]: vaultAccount(0n) }), { state: "observed", slot: READ_SLOT, amount: 0n, claimable: 0n });
  assert.deepEqual(await line({ [VAULTS.legacy]: vaultAccount(55n) }), { state: "observed", slot: READ_SLOT, amount: 55n, claimable: 0n });
  assert.deepEqual(await line({}), { state: "unavailable", slot: READ_SLOT, reason: "no-fee-vault" });
  assert.deepEqual(await line({ [VAULTS.current]: vaultAccount(9n, 2) }), unknown("frozen"));
  const failing = await readLaunchLabClaimBalance({ getAccountInfo: () => Promise.reject(new Error("down")) }, VAULT);
  assert.deepEqual(view({ vault: vaultRead({ balance: failing }) }).vault, { state: "unavailable", slot: READ_SLOT, reason: "read-failed" });
  // The pool line does not depend on the vault.
  for (const vault of [null, undefined]) {
    const overview = view({ vault: vault as null });
    assert.deepEqual([overview.vault, overview.pool], [unknown("not-read", null), observedPool(QUOTE_FEES)]);
  }
});

test("a vault read of another owner, mint or kind is refused", async () => {
  const requests: LaunchLabClaimReadRequest[] = [{ ...VAULT, owner: other(9) }, { ...VAULT, quoteMint: other(9) }, { ...VAULT, kind: "platform" }];
  for (const request of requests) {
    // Nothing is there: even "no vault" may not be repeated for the wrong vault.
    assert.deepEqual(view({ vault: vaultRead({ balance: await claimRead({}, request) }) }).vault, unknown("wrong-account"));
  }
  // One right address is not enough.
  const { vaults } = VAULT_BALANCE;
  for (const at of [0, 1]) {
    const balance = { ...VAULT_BALANCE, vaults: vaults.map((vault, n) => n === at ? { ...vault, address: other(9) } : vault) } as LaunchLabClaimRead;
    assert.deepEqual(view({ vault: vaultRead({ balance }) }).vault, unknown("wrong-account"), String(at));
  }
});

test("a vault read that contradicts itself gives no amount", () => {
  assert.ok(VAULT_BALANCE.state === "observed");
  const [current, legacy] = VAULT_BALANCE.vaults;
  const absent = { derivation: "current", address: VAULTS.current, state: "absent" };
  const cases: [string, object][] = [
    ["amount above its vaults", { amount: 756n }],
    ["claimable is not the current vault", { claimable: 755n }],
    ["a number for an amount", { amount: 755 }],
    ["a negative vault", { amount: 0n, claimable: 700n, vaults: [current, { ...legacy, amount: -700n }] }],
    ["a sum above u64", { amount: U64_MAX + 55n, claimable: U64_MAX, vaults: [{ ...current, amount: U64_MAX }, legacy] }],
    ["observed with no vault there", { amount: 0n, claimable: 0n, vaults: [absent, { ...absent, address: VAULTS.legacy }] }],
    ["a legacy vault that was not observed", { vaults: [current, { ...legacy, state: "unknown" }] }],
    ["a current vault that was not observed", { vaults: [{ ...current, state: "unknown" }, legacy] }],
    ["a current vault without an amount", { amount: 55n, claimable: null, vaults: [{ ...current, amount: null }, legacy] }],
    ["a vault amount that is a number", { vaults: [current, { ...legacy, amount: 55 }] }],
    ["a state that does not exist", { state: "stale" }],
    ["a reason that does not exist", { state: "unknown", reason: "toString" }],
    ["a reason of the other state", { state: "unavailable", reason: "frozen" }],
  ];
  for (const [what, change] of cases) {
    const { vault } = view({ vault: vaultRead({ balance: { ...VAULT_BALANCE, ...change } as LaunchLabClaimRead }) });
    assert.deepEqual(vault, unknown("malformed-read"), what);
  }
  for (const balance of [null, undefined, 7, {}, { ...VAULT_BALANCE, vaults: null }, { ...VAULT_BALANCE, vaults: { 0: current, 1: legacy } }]) {
    assert.deepEqual(view({ vault: vaultRead({ balance: balance as LaunchLabClaimRead }) }).vault, unknown("malformed-read", null));
  }
  for (const slot of [undefined, null, -1, 1.5, Number.NaN, String(READ_SLOT)]) {
    assert.deepEqual(view({ vault: vaultRead({ slot: slot as number }) }).vault, unknown("malformed-read", null), String(slot));
  }
});

test("a malformed or contradictory record gives two unknown lines", () => {
  const { curve, migration, successorPool } = GRADUATED;
  const cases: [string, unknown][] = [
    ["nothing", null], ["text", "graduated"], ["empty", {}],
    ["another cluster", { ...GRADUATED, cluster: "mainnet-beta" }],
    ["another program", { ...GRADUATED, curve: { ...curve, programId: other(1) } }],
    ["an unknown status", { ...GRADUATED, curve: { ...curve, status: "graduated" } }],
    ["an unknown status before the migration", { ...GRADUATED, curve: { ...curve, status: "graduated", slot: MIGRATION.slot - 1 } }],
    ["a creator that is no address", { ...GRADUATED, curve: { ...curve, creator: "creator" } }],
    ["no base mint", { ...GRADUATED, curve: { ...curve, baseMint: "" } }],
    ["no curve address", { ...GRADUATED, curve: { ...curve, address: undefined } }],
    ["no curve slot", { ...GRADUATED, curve: { ...curve, slot: null } }],
    ["no migration", { ...GRADUATED, migration: undefined }],
    ["a migration state that does not exist", { ...GRADUATED, migration: { ...migration, state: "pending" } }],
    ["a pool seen without a migration slot", {
      ...GRADUATED, migration: { ...migration, slot: null }, successorPool: { state: "observed", slot: READ_SLOT },
    }],
    ["no pool in the migration", { ...GRADUATED, migration: { ...migration, poolId: undefined } }],
    ["no LP mint in the migration", { ...GRADUATED, migration: { ...migration, lpMint: undefined } }],
    ["no AmmConfig in the migration", { ...GRADUATED, migration: { ...migration, ammConfig: undefined } }],
    ["no migration slot", { ...GRADUATED, migration: { ...migration, slot: -1 } }],
    ["a pool seen at no slot", { ...GRADUATED, successorPool: { ...successorPool, state: "observed" } }],
    ["an open curve after its migration", { ...GRADUATED, curve: { ...curve, status: "funding" } }],
  ];
  for (const [what, graduation] of cases) {
    assert.deepEqual(view({ graduation: graduation as LaunchLabGraduationRecord }), {
      label: "devnet-scaled: not Config A", launch: null, vault: unknown("invalid-record", null), pool: unknown("invalid-record", null),
    }, what);
  }
  for (const input of [null, undefined, 7]) {
    assert.equal(viewLaunchClaimOverview(input as unknown as LaunchClaimOverviewInput).pool.state, "unknown");
  }
});

test("each field is read once, and hostile objects are only unknown", () => {
  const reads: Record<string, number> = {};
  /** Every own field becomes a getter that answers truly once and then with `later`. */
  const once = <T extends object>(name: string, value: T, later: Partial<T>): T => {
    const out = {};
    for (const [key, field] of Object.entries(value)) {
      const label = name + "." + key;
      reads[label] = 0;
      Object.defineProperty(out, key, { enumerable: true, get: () => (reads[label] += 1) === 1 ? field : (later as Record<string, unknown>)[key] });
    }
    return out as T;
  };
  const input = once("input", {
    graduation: once("record", GRADUATED, {}),
    vault: once("vault", vaultRead(), {}),
    pool: once("pool", poolRead(), { data: poolBytes({ fees0: 1n }), slot: 1 }),
    asOfSlot: AS_OF,
  }, { asOfSlot: 0 });
  const overview = viewLaunchClaimOverview(input);
  assert.deepEqual([overview.vault, overview.pool], [VAULT_LINE, observedPool(QUOTE_FEES)]);
  assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), []);

  const throwing = Object.defineProperty({ ...poolRead() }, "data", { enumerable: true, get: () => { throw new Error("secret text"); } });
  const hostile: [string, unknown][] = [
    ["a getter that throws", throwing],
    ["a proxy", new Proxy(poolRead(), {})],
    ["fields on the prototype only", Object.create(poolRead())],
    ["bytes that only claim to be a Uint8Array", { ...poolRead(), data: Object.create(Uint8Array.prototype) }],
  ];
  for (const [what, pool] of hostile) {
    const result = view({ pool: pool as LaunchClaimPoolRead });
    assert.deepEqual([result.pool, result.vault], [unknown("malformed-read", null), VAULT_LINE], what);
  }
  // A length that lies cannot make a cut account whole.
  const cut = Object.defineProperty(poolBytes().slice(0, 397), "length", { value: 637 });
  assert.deepEqual(view({ pool: poolRead({ data: cut }) }).pool, unknown("malformed-read"));
});

test("the view changes nothing that it is given", () => {
  const pool = poolRead();
  const vault = vaultRead();
  const [poolBefore, vaultBefore] = [structuredClone(pool), structuredClone(vault)];
  const first = view({ pool, vault });
  assert.deepEqual([pool, vault], [poolBefore, vaultBefore]);
  // The answer keeps its amounts when the caller reuses the buffer.
  pool.data.fill(0);
  assert.deepEqual(first.pool, observedPool(QUOTE_FEES));
  assert.deepEqual(view({ pool }).pool, unknown("malformed-read"));
});
