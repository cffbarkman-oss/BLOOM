import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeBase58, encodeBase58, findProgramAddress, PublicKey } from "@bark/solana";
import type { RpcAccountInfo } from "@bark/solana";
import { buildCpmmCreatorFeeCollection, buildLaunchLabCreatorClaim } from "../src/creator-claim-ix.js";
import type {
  CpmmCreatorFeeIxRequest, CreatorClaimInstruction, CreatorClaimIxErrorCode, CreatorClaimIxRequest,
} from "../src/creator-claim-ix.js";
import { LAUNCH_CLAIM_MAX_SLOT_AGE, viewLaunchClaimOverview } from "../src/launch-claim-overview.js";
import type { LaunchClaimOverview, LaunchClaimOverviewInput, LaunchClaimPoolRead } from "../src/launch-claim-overview.js";
import { launchLabFeeVaultAddresses, readLaunchLabClaimBalance } from "../src/launchlab-claim-read.js";
import { observeLaunchLabGraduation } from "../src/launchlab-graduation-observe.js";
import type { LaunchLabGraduationRecord } from "../src/launchlab-graduation-observe.js";
import { RAYDIUM_CPMM_PROGRAM_ID } from "../src/raydium-cpmm.js";
import { decodeRaydiumLaunchPool, RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Two kinds of input. None is fetched here.
// - RECORDED: a finalized devnet claim_creator_fee, a graduation with its curve account, two creator fee vaults.
// - SYNTHETIC: balances and the successor pool account. Real readers turn them into the overview under test.

interface Recorded { role: string; address: string; signer: boolean; writable: boolean }
interface Fixture {
  recordedAccounts: { id: string; address: string; owner: string; dataHex: string }[];
  recordedInstructions: { name: string; transaction: string; slot: number; dataHex: string; accounts: Recorded[] }[];
}
const fixture = JSON.parse(readFileSync(join(process.cwd(),
  "packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json"), "utf8")) as Fixture;

function only<T>(rows: readonly T[]): T {
  assert.equal(rows.length, 1);
  return rows[0];
}
const recordedAccount = (id: string) => only(fixture.recordedAccounts.filter(row => row.id === id));
const recordedInstruction = (name: string) => only(fixture.recordedInstructions.filter(row => row.name === name));
const hex = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, "hex"));
const other = (fill: number): string => encodeBase58(new Uint8Array(32).fill(fill));
const pda = (program: string, ...seeds: (string | Uint8Array)[]): string =>
  findProgramAddress(seeds, new PublicKey(program)).address.toBase58();
const discriminator = (name: string): Uint8Array =>
  Uint8Array.from(createHash("sha256").update("global:" + name).digest().subarray(0, 8));

const LAUNCHLAB = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";
const CPMM = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const SYSTEM = "11111111111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";
const U64_MAX = 0xffff_ffff_ffff_ffffn;

const CURVE = recordedAccount("migrated_pool");
const MIGRATION = recordedInstruction("migrate_to_cpswap");
const CLAIM = recordedInstruction("claim_creator_fee");
const role = (name: string, row = MIGRATION): string => only(row.accounts.filter(item => item.role === name)).address;
const CREATOR = role("launch_creator");
const BASE_MINT = role("base_mint");
const POOL = role("cpswap_pool");
const QUOTE_FEES = 12_345_678_901n;
const SLOT = MIGRATION.slot + 1_000;

const ataOf = (wallet: string, mint: string): string =>
  pda(ATA_PROGRAM, decodeBase58(wallet), decodeBase58(SPL_TOKEN), decodeBase58(mint));
const vaultsOf = (owner: string, kind: "creator" | "platform" = "creator") =>
  launchLabFeeVaultAddresses({ programId: LAUNCHLAB, kind, owner, quoteMint: WSOL });

interface PoolParts {
  poolCreator: string; vault0: string; vault1: string; mint0: string; mint1: string; program0: string; program1: string;
  creatorFeeOn: number; fees0: bigint; fees1: bigint;
}

/** SYNTHETIC. The CPMM PoolState that the recorded migration would leave, at the offsets of states/pool.rs. */
function poolBytes(change: Partial<PoolParts> = {}): Uint8Array {
  const parts: PoolParts = {
    poolCreator: CREATOR, vault0: role("cpswap_quote_vault"), vault1: role("cpswap_base_vault"), mint0: WSOL, mint1: BASE_MINT,
    program0: SPL_TOKEN, program1: SPL_TOKEN, creatorFeeOn: 0, fees0: QUOTE_FEES, fees1: 7n, ...change,
  };
  const data = Buffer.alloc(637);
  data.set(hex("f7ede3f5d7c3de46"), 0);
  const addresses = [role("cpswap_config"), parts.poolCreator, parts.vault0, parts.vault1, role("cpswap_lp_mint"),
    parts.mint0, parts.mint1, parts.program0, parts.program1];
  addresses.forEach((address, at) => data.set(decodeBase58(address), 8 + 32 * at));
  data[389] = parts.creatorFeeOn;
  data[390] = 1;
  data.writeBigUInt64LE(parts.fees0, 397);
  data.writeBigUInt64LE(parts.fees1, 405);
  return Uint8Array.from(data);
}
const BASE_FIRST = { mint0: BASE_MINT, mint1: WSOL, vault0: role("cpswap_base_vault"), vault1: role("cpswap_quote_vault") };

const poolRead = (data: Uint8Array): LaunchClaimPoolRead => ({ address: POOL, owner: CPMM, slot: SLOT, commitment: "finalized", data });

/** SYNTHETIC. A wrapped SOL account of the creator fee vault authority. State 2 is frozen. */
function vaultAccount(amount: bigint, state = 1): RpcAccountInfo {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(WSOL), 0);
  data.set(decodeBase58(vaultsOf(CREATOR).authority), 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = state;
  data.writeUInt32LE(1, 109);
  return { data: [data.toString("base64"), "base64"], executable: false, lamports: Number(amount), owner: SPL_TOKEN, rentEpoch: 0, space: 165 };
}

function graduationOf(creator = CREATOR, migrated = true): LaunchLabGraduationRecord {
  const data = hex(CURVE.dataHex);
  data.set(decodeBase58(creator), creatorOffset());
  if (!migrated) data[17] = 1;
  const { transaction: signature, slot } = MIGRATION;
  const accounts = MIGRATION.accounts.map(row => row.address);
  const instructions = [{ programId: LAUNCHLAB, slot, signature, data: hex(MIGRATION.dataHex), accounts }];
  const migration = { signature, slot, commitment: "finalized" as const, succeeded: true, signers: [role("payer")], instructions };
  const curve = { address: CURVE.address, owner: CURVE.owner, slot: SLOT, data };
  return observeLaunchLabGraduation(migrated ? { curve, migration } : { curve });
}

/** Where the recorded curve account holds its creator. Found in the bytes, without a decoder. */
function creatorOffset(): number {
  const at = Buffer.from(CURVE.dataHex, "hex").indexOf(Buffer.from(decodeBase58(CREATOR)));
  assert.ok(at > 0);
  return at;
}

interface Balances { current?: RpcAccountInfo | Error; legacy?: RpcAccountInfo | Error }

/** The overview that the real readers give. The vaults are the ones of `creator`. */
async function overviewOf(balances: Balances, change: Partial<LaunchClaimOverviewInput> = {}, creator = CREATOR): Promise<LaunchClaimOverview> {
  const vaults = vaultsOf(creator);
  const answers = new Map([[vaults.current, balances.current], [vaults.legacy, balances.legacy]]);
  const balance = await readLaunchLabClaimBalance({
    getAccountInfo: address => {
      const answer = answers.get(address);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer ?? null);
    },
  }, { programId: LAUNCHLAB, kind: "creator", owner: creator, quoteMint: WSOL });
  return viewLaunchClaimOverview({
    graduation: graduationOf(creator), vault: { slot: SLOT, commitment: "finalized", balance }, pool: poolRead(poolBytes()), asOfSlot: SLOT, ...change,
  });
}
const OVERVIEW = await overviewOf({ current: vaultAccount(700n), legacy: vaultAccount(55n) });
const poolOverview = (data: Uint8Array) => overviewOf({ current: vaultAccount(700n) }, { pool: poolRead(data) });

const vaultClaim = (change: object = {}): CreatorClaimInstruction =>
  buildLaunchLabCreatorClaim({ programId: LAUNCHLAB, overview: OVERVIEW, recipient: CREATOR, asOfSlot: SLOT, ...change } as CreatorClaimIxRequest);
const poolClaim = (change: object = {}): CreatorClaimInstruction => buildCpmmCreatorFeeCollection({
  programId: CPMM, overview: OVERVIEW, recipient: CREATOR, asOfSlot: SLOT, poolData: poolBytes(), ...change,
} as CpmmCreatorFeeIxRequest);
const BUILDERS = [["vault", vaultClaim], ["pool", poolClaim]] as const;

function refused(build: () => unknown, code: CreatorClaimIxErrorCode, what: string): void {
  assert.throws(build, { name: "CreatorClaimIxError", code }, what);
}
const withLine = (place: "vault" | "pool", change: object): LaunchClaimOverview => ({ ...OVERVIEW, [place]: { ...OVERVIEW[place], ...change } });
const keys = (ix: CreatorClaimInstruction): string[] => ix.accounts.map(row => row.pubkey);

test("the LaunchLab claim equals the recorded devnet claim", async () => {
  const creator = role("creator", CLAIM);
  const overview = await overviewOf({ current: vaultAccount(1n) }, {}, creator);
  assert.equal(overview.vault.state, "observed");
  assert.deepEqual(vaultClaim({ overview, recipient: creator }), {
    programId: LAUNCHLAB,
    accounts: CLAIM.accounts.map(row => ({ pubkey: row.address, isSigner: row.signer, isWritable: row.writable })),
    data: hex(CLAIM.dataHex),
  });
  assert.deepEqual(hex(CLAIM.dataHex), discriminator("claim_creator_fee"));
});

test("the LaunchLab claim uses the current vault, never the legacy one", async () => {
  // The recorded creator has both vault addresses on record.
  const { creator } = decodeRaydiumLaunchPool(hex(recordedAccount("trade_pool").dataHex));
  const [current, legacy] = [recordedAccount("creator_fee_vault").address, recordedAccount("creator_fee_vault_legacy").address];
  const full = await overviewOf({ current: vaultAccount(700n), legacy: vaultAccount(55n) }, {}, creator);
  assert.deepEqual(full.vault, { state: "observed", slot: SLOT, amount: 755n, claimable: 700n });
  const claim = vaultClaim({ overview: full, recipient: creator });
  assert.equal(claim.accounts[2].pubkey, current);
  assert.ok(!keys(claim).includes(legacy));

  // Fees that sit only in the legacy vault cannot be claimed. A drill names the current vault as well.
  const left = await overviewOf({ legacy: vaultAccount(55n) }, {}, creator);
  refused(() => vaultClaim({ overview: left, recipient: creator }), "nothing-to-claim", "legacy only");
  const drill = vaultClaim({ overview: left, recipient: creator, zeroDrill: true });
  assert.equal(drill.accounts[2].pubkey, current);
  assert.ok(!keys(drill).includes(legacy));
});

test("the CPMM collection names the recorded pool and the creator's own token accounts", async () => {
  const entry = (pubkey: string, isWritable = false, isSigner = false) => ({ pubkey, isSigner, isWritable });
  const expected = (mints: [string, string], vaults: [string, string]) => ({
    programId: CPMM,
    accounts: [
      entry(CREATOR, true, true), entry(role("cpswap_authority")), entry(POOL, true), entry(role("cpswap_config")),
      entry(vaults[0], true), entry(vaults[1], true), entry(mints[0]), entry(mints[1]),
      entry(ataOf(CREATOR, mints[0]), true), entry(ataOf(CREATOR, mints[1]), true),
      entry(SPL_TOKEN), entry(SPL_TOKEN), entry(ATA_PROGRAM), entry(SYSTEM),
      entry(pda(CPMM, "creator_fee_share", decodeBase58(CREATOR), decodeBase58(role("cpswap_config")))),
    ],
    data: discriminator("collect_creator_fee"),
  });
  const [quoteVault, baseVault] = [role("cpswap_quote_vault"), role("cpswap_base_vault")];
  assert.deepEqual(poolClaim(), expected([WSOL, BASE_MINT], [quoteVault, baseVault]));
  // The same pool with its tokens in the other order.
  const swapped = poolBytes({ ...BASE_FIRST, fees0: 7n, fees1: QUOTE_FEES });
  const overview = await poolOverview(swapped);
  assert.deepEqual(poolClaim({ overview, poolData: swapped }), expected([BASE_MINT, WSOL], [baseVault, quoteVault]));
});

test("a claimable amount of 0 is refused before building, unless zeroDrill is set", async () => {
  const empty = poolBytes({ fees0: 0n, fees1: 0n });
  const overview = await overviewOf({ current: vaultAccount(0n) }, { pool: poolRead(empty) });
  assert.deepEqual([overview.vault.state, overview.pool.state], ["observed", "observed"]);
  for (const zeroDrill of [undefined, false]) {
    refused(() => vaultClaim({ overview, zeroDrill }), "nothing-to-claim", "vault");
    refused(() => poolClaim({ overview, poolData: empty, zeroDrill }), "nothing-to-claim", "pool");
    // The refusal comes before the pool account is looked at.
    refused(() => poolClaim({ overview, poolData: null, zeroDrill }), "nothing-to-claim", "no pool data");
  }
  // The drill is the real instruction, byte for byte.
  assert.deepEqual(vaultClaim({ overview, zeroDrill: true }), vaultClaim());
  assert.deepEqual(poolClaim({ overview, poolData: empty, zeroDrill: true }), poolClaim());
});

test("a drill is refused when fees would move", async () => {
  for (const [what, build] of BUILDERS) {
    refused(() => build({ zeroDrill: true }), "drill-not-zero", what);
    assert.deepEqual(build({ zeroDrill: false }), build());
    for (const zeroDrill of [1, 0, "true", null, {}]) refused(() => build({ zeroDrill }), "invalid-request", what);
  }
  // One unit on either side of the pool makes a claim, and it stops a drill.
  for (const fees of [{ fees0: 1n, fees1: 0n }, { fees0: 0n, fees1: 1n }, { fees0: U64_MAX, fees1: U64_MAX }]) {
    const poolData = poolBytes(fees);
    const overview = await poolOverview(poolData);
    assert.deepEqual(poolClaim({ overview, poolData }), poolClaim());
    refused(() => poolClaim({ overview, poolData, zeroDrill: true }), "drill-not-zero", String(fees.fees0));
  }
});

test("a recipient other than the creator's own wallet is refused", () => {
  const recipients: [string, unknown][] = [
    ["another wallet", other(3)], ["another wallet's token account", ataOf(other(3), WSOL)], ["the creator's token account", ataOf(CREATOR, WSOL)],
    ["the fee vault", vaultsOf(CREATOR).current], ["the pool", POOL], ["the platform wallet", role("platform_nft_owner")],
    ["a space", CREATOR + " "], ["lower case", CREATOR.toLowerCase()], ["a String object", new String(CREATOR)], ["a list", [CREATOR]],
    ["key bytes", decodeBase58(CREATOR)], ["nothing", ""], ["null", null], ["left out", undefined],
  ];
  for (const [what, recipient] of recipients) {
    for (const [place, build] of BUILDERS) refused(() => build({ recipient }), "wrong-recipient", place + ": " + what);
  }
});

test("a partial or unknown vault read is refused, even in a zero drill", async () => {
  const good = vaultAccount(700n);
  const vault = (change: object) => ({ vault: { slot: SLOT, commitment: "finalized", balance: {}, ...change } }) as Partial<LaunchClaimOverviewInput>;
  const cases: [string, LaunchClaimOverview][] = [
    ["only the current vault was read", await overviewOf({ current: good, legacy: new Error("down") })],
    ["only the legacy vault was read", await overviewOf({ current: new Error("down"), legacy: good })],
    ["a frozen vault", await overviewOf({ current: vaultAccount(700n, 2) })],
    ["no vault at all", await overviewOf({})],
    ["not read", await overviewOf({ current: good }, { vault: null })],
    ["a malformed read", await overviewOf({ current: good }, vault({}))],
    ["stale when it was viewed", await overviewOf({ current: good }, { asOfSlot: SLOT + LAUNCH_CLAIM_MAX_SLOT_AGE + 1 })],
    ["another creator's vault", await overviewOf({ current: good }, { graduation: graduationOf() }, other(3))],
    // No reader gives these lines: observed, but without a whole amount.
    ["no claimable amount", withLine("vault", { claimable: undefined })],
    ["no total amount", withLine("vault", { amount: undefined })],
    ["a number", withLine("vault", { claimable: 700 })],
    ["below 0", withLine("vault", { claimable: -1n })],
    ["above u64", withLine("vault", { claimable: U64_MAX + 1n, amount: U64_MAX + 1n })],
    ["more claimable than there is", withLine("vault", { claimable: 756n })],
    ["no slot", withLine("vault", { slot: null })],
    ["an unknown state", withLine("vault", { state: "live" })],
    ["no line", { ...OVERVIEW, vault: undefined } as unknown as LaunchClaimOverview],
  ];
  for (const [what, overview] of cases) {
    for (const zeroDrill of [undefined, true]) refused(() => vaultClaim({ overview, zeroDrill }), "claim-not-observed", what);
  }
});

test("a partial or unknown pool read is refused, even in a zero drill", async () => {
  const from = (pool: Partial<LaunchClaimPoolRead> | null, change: Partial<LaunchClaimOverviewInput> = {}) =>
    overviewOf({ current: vaultAccount(700n) }, { pool: pool && { ...poolRead(poolBytes()), ...pool }, ...change });
  const cases: [string, LaunchClaimOverview][] = [
    ["not read", await from(null)],
    ["not finalized", await from({ commitment: "confirmed" })],
    ["cut before the fee counters", await from({ data: poolBytes().slice(0, 397) })],
    ["fees that contradict the fee mode", await from({ data: poolBytes({ creatorFeeOn: 1 }) })],
    ["the mainnet CPMM program", await from({ owner: RAYDIUM_CPMM_PROGRAM_ID })],
    ["another pool account", await from({ address: other(4) })],
    ["stale when it was viewed", await from({}, { asOfSlot: SLOT + LAUNCH_CLAIM_MAX_SLOT_AGE + 1 })],
    ["not graduated", await from({}, { graduation: graduationOf(CREATOR, false) })],
    ["no quote amount", withLine("pool", { accruedQuote: undefined })],
    ["no base amount", withLine("pool", { accruedBase: undefined })],
    ["a number", withLine("pool", { accruedBase: 7 })],
    ["below 0", withLine("pool", { accruedQuote: -1n })],
    ["no slot", withLine("pool", { slot: undefined })],
  ];
  for (const [what, overview] of cases) {
    for (const zeroDrill of [undefined, true]) refused(() => poolClaim({ overview, zeroDrill }), "claim-not-observed", what);
  }
});

test("an unreadable place does not lock the other one", async () => {
  const noPool = await overviewOf({ current: vaultAccount(700n) }, { pool: null });
  assert.deepEqual(vaultClaim({ overview: noPool }), vaultClaim());
  const noVault = await overviewOf({ current: new Error("down") });
  assert.deepEqual(poolClaim({ overview: noVault }), poolClaim());
});

test("an overview that was kept too long is refused", () => {
  for (const [what, build] of BUILDERS) {
    assert.deepEqual(build({ asOfSlot: SLOT + LAUNCH_CLAIM_MAX_SLOT_AGE }), build());
    for (const asOfSlot of [SLOT + LAUNCH_CLAIM_MAX_SLOT_AGE + 1, SLOT - 1, -1, Number.NaN, Number.POSITIVE_INFINITY, SLOT + 0.5,
      String(SLOT), BigInt(SLOT), null, undefined]) {
      refused(() => build({ asOfSlot }), "stale-read", what + " at " + String(asOfSlot));
    }
  }
});

test("a CPMM claim for a pool with another creator is refused", async () => {
  const poolData = poolBytes({ poolCreator: other(8) });
  const overview = await poolOverview(poolData);
  assert.equal(overview.pool.state, "other-creator");
  // Neither creator can be paid through it. A drill changes nothing.
  for (const change of [{}, { zeroDrill: true }]) refused(() => poolClaim({ overview, poolData, ...change }), "other-creator", "overview");
  refused(() => poolClaim({ overview, poolData, recipient: other(8) }), "wrong-recipient", "the pool's creator");
  // The overview says this creator, but the account names another one.
  refused(() => poolClaim({ poolData }), "other-creator", "pool account");
  // The launch creator can still claim the vault.
  assert.deepEqual(vaultClaim({ overview }), vaultClaim());
});

test("mainnet and every other program id are refused", () => {
  const ids: unknown[] = [RAYDIUM_LAUNCHLAB_PROGRAM_ID, RAYDIUM_CPMM_PROGRAM_ID, role("lock_program"), SYSTEM, other(3), "", null, undefined];
  for (const programId of [...ids, CPMM, LAUNCHLAB + " ", new String(LAUNCHLAB)]) refused(() => vaultClaim({ programId }), "wrong-program", String(programId));
  for (const programId of [...ids, LAUNCHLAB, CPMM + " ", new String(CPMM)]) refused(() => poolClaim({ programId }), "wrong-program", String(programId));
});

test("the pool account must be the one behind the overview", () => {
  const vaultFor = (mint: string): string => pda(CPMM, "pool_vault", decodeBase58(POOL), decodeBase58(mint));
  assert.deepEqual([vaultFor(WSOL), vaultFor(BASE_MINT)], [role("cpswap_quote_vault"), role("cpswap_base_vault")]);
  const turned = { fees0: 7n, fees1: QUOTE_FEES };
  const cases: [string, unknown, CreatorClaimIxErrorCode][] = [
    ["nothing", undefined, "invalid-pool"], ["base64 text", Buffer.from(poolBytes()).toString("base64"), "invalid-pool"],
    ["a list", [...poolBytes()], "invalid-pool"], ["one byte short", poolBytes().slice(0, 636), "invalid-pool"],
    ["the curve account", hex(CURVE.dataHex), "invalid-pool"], ["an unknown fee mode", poolBytes({ creatorFeeOn: 3 }), "invalid-pool"],
    ["another base mint", poolBytes({ mint1: other(5) }), "pool-mismatch"], ["another quote mint", poolBytes({ mint0: other(5) }), "pool-mismatch"],
    // These vaults fit their mints, and the fees fit the order that is left. So only the mints are wrong.
    ["another base mint with its own vault", poolBytes({ ...turned, mint1: other(5), vault1: vaultFor(other(5)) }), "pool-mismatch"],
    ["the quote mint twice", poolBytes({ ...turned, mint1: WSOL, vault1: vaultFor(WSOL) }), "pool-mismatch"],
    ["another first vault", poolBytes({ vault0: other(6) }), "pool-mismatch"], ["another second vault", poolBytes({ vault1: other(6) }), "pool-mismatch"],
    ["the vaults swapped", poolBytes({ vault0: BASE_FIRST.vault0, vault1: BASE_FIRST.vault1 }), "pool-mismatch"],
    ["one unit more quote", poolBytes({ fees0: QUOTE_FEES + 1n }), "pool-mismatch"], ["other base fees", poolBytes({ fees1: 0n }), "pool-mismatch"],
    ["the two fees swapped", poolBytes(turned), "pool-mismatch"],
    ["Token-2022 quote", poolBytes({ program0: TOKEN_2022 }), "unqualified-token-program"],
    ["Token-2022 base", poolBytes({ program1: TOKEN_2022 }), "unqualified-token-program"],
  ];
  for (const [what, poolData, code] of cases) refused(() => poolClaim({ poolData }), code, what);
  // The right bytes under another pool address.
  const moved = (pool: unknown) => ({ overview: { ...OVERVIEW, launch: { ...OVERVIEW.launch, pool } } });
  refused(() => poolClaim(moved(other(4))), "pool-mismatch", "another address");
  for (const pool of [null, undefined, "pool", 7]) refused(() => poolClaim(moved(pool)), "invalid-overview", String(pool));
});

test("no claim touches a platform vault or pays anyone else", async () => {
  const platform = vaultsOf(role("platform_config"), "platform");
  const banned = [platform.current, platform.legacy, platform.authority, role("platform_config"), role("platform_nft_owner"), vaultsOf(CREATOR).legacy];
  const payout = new Map([[vaultClaim(), [3]], [poolClaim(), [8, 9]]]);
  for (const [ix, accounts] of payout) {
    assert.deepEqual(keys(ix).filter(key => banned.includes(key)), []);
    assert.notDeepEqual(ix.data, discriminator("claim_platform_fee_from_vault"));
    assert.deepEqual(ix.accounts.filter(row => row.isSigner).map(row => row.pubkey), [CREATOR]);
    const own = [ataOf(CREATOR, WSOL), ataOf(CREATOR, BASE_MINT)];
    assert.deepEqual(accounts.map(at => keys(ix)[at]), own.slice(0, accounts.length));
  }
});

test("an overview without a valid devnet launch is refused", () => {
  const overviews: [string, unknown][] = [
    ["nothing", null], ["text", "overview"], ["empty", {}], ["another label", { ...OVERVIEW, label: "mainnet" }],
    ["an invalid record", viewLaunchClaimOverview({} as LaunchClaimOverviewInput)],
    ...["creator", "baseMint", "quoteMint"].flatMap(key => [undefined, "0", other(3).slice(1), 7].map((value): [string, unknown] =>
      [key + " " + String(value), { ...OVERVIEW, launch: { ...OVERVIEW.launch, [key]: value } }])),
  ];
  for (const [what, overview] of overviews) {
    for (const [place, build] of BUILDERS) refused(() => build({ overview }), "invalid-overview", place + ": " + what);
  }
});

test("each field is read once, and hostile requests are refused without echoing them", () => {
  const request = { programId: CPMM, overview: OVERVIEW, recipient: CREATOR, asOfSlot: SLOT, poolData: poolBytes(), zeroDrill: false };
  const later = { programId: RAYDIUM_CPMM_PROGRAM_ID, overview: null, recipient: other(3), asOfSlot: 0, poolData: null, zeroDrill: true };
  const reads: string[] = [];
  const once = {};
  for (const [key, value] of Object.entries(request)) {
    const get = () => {
      reads.push(key);
      return reads.filter(seen => seen === key).length === 1 ? value : later[key as keyof typeof later];
    };
    Object.defineProperty(once, key, { enumerable: true, get });
  }
  assert.deepEqual(buildCpmmCreatorFeeCollection(once as CpmmCreatorFeeIxRequest), poolClaim());
  assert.deepEqual(reads.sort(), Object.keys(request).sort());

  // A length that lies does not make a cut account whole.
  const cut = Object.defineProperty(poolBytes().slice(0, 400), "length", { value: 637 });
  refused(() => poolClaim({ poolData: cut }), "invalid-pool", "length");
  for (const [what, hostile] of [
    ["a getter that throws", Object.defineProperty({ ...request }, "recipient", { enumerable: true, get: () => { throw new Error("secret text"); } })],
    ["a proxy", new Proxy(request, {})], ["a function in it", { ...request, sign: () => true }],
  ] as const) {
    assert.throws(() => buildCpmmCreatorFeeCollection(hostile as CpmmCreatorFeeIxRequest), (error: Error & { code?: string; cause?: unknown }) => {
      assert.deepEqual([error.name, error.code, error.cause], ["CreatorClaimIxError", "invalid-request", undefined], what);
      return !error.message.includes("secret");
    });
  }
  for (const nothing of [null, undefined, 7, "claim", Object.create(request)]) {
    refused(() => buildCpmmCreatorFeeCollection(nothing as CpmmCreatorFeeIxRequest), "wrong-program", "no own fields");
  }
});

test("the instruction is frozen, owns its bytes and leaves the request as it was", () => {
  const poolData = poolBytes();
  const before = structuredClone(OVERVIEW);
  for (const build of [() => vaultClaim(), () => poolClaim({ poolData })]) {
    const first = build();
    assert.ok(Object.isFrozen(first) && Object.isFrozen(first.accounts) && first.accounts.every(Object.isFrozen));
    const clean = structuredClone(first);
    first.data.fill(255);
    assert.deepEqual(build(), clean);
  }
  assert.deepEqual([OVERVIEW, poolData], [before, poolBytes()]);
});
