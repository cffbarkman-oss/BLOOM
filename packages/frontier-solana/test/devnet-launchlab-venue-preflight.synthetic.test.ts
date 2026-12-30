// synthetic: true
// The LaunchLab venue preflight against made-up devnet state. Offline: `rpc`, `fetchImpl`, `wait` and `now` are
// injected. No test opens a socket, reads a key, signs or sends. Nothing here ran on devnet.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

type Field = readonly [at: number, type: string, value: string];
interface Layout { address: string; program: "launchLab" | "cpmm"; size: number; discriminator: string; fields: Record<string, Field> }
interface Held { owner: string; executable: boolean; lamports: number; data: Buffer }
interface Check { id: string; verdict: string; reason: string; slot: number | null }
// The report is plain JSON. The assertions below state its shape, so no type repeats it.
type Report = { status: string; exitCode: number; checks: Check[] } & Record<string, any>;
type Rpc = (method: string, params?: unknown[]) => Promise<unknown>;
interface Module {
  REPORT_SCHEMA: string; READ_METHODS: readonly string[]; REQUIRED_CHECKS: readonly string[]; RECORDED_BARK_PROFILE: null;
  REVIEWED_DEPLOYMENTS: Record<"launchLab" | "cpmm", { programId: string; programDataSlot: number; executableSha256: string }>;
  PROPOSED_CURVE: { supply: bigint; totalBaseSell: bigint; totalQuoteFundRaising: bigint };
  BOUNDS: Record<string, number>;
  readOnly(rpc: Rpc): Rpc;
  devnetTransport(options: { fetchImpl: unknown; wait: (ms: number) => Promise<void> }): Rpc;
  preflightLaunchLabVenue(options: Record<string, unknown>): Promise<Report>;
  main(argv: string[], environment: Record<string, unknown>, options?: Record<string, unknown>): Promise<number>;
}

const root = new URL("../../../../", import.meta.url);
const scriptUrl = new URL("scripts/frontier/devnet-launchlab-venue-preflight.mjs", root);
const preflight = await import(scriptUrl.href) as Module;
const { READ_METHODS, REQUIRED_CHECKS, REVIEWED_DEPLOYMENTS, PROPOSED_CURVE, BOUNDS } = preflight;
const fixture = JSON.parse(readFileSync(new URL("packages/frontier-solana/test/fixtures/devnet-launchlab-venue-preflight.synthetic.json", root), "utf8")) as {
  openingSlot: number; blockTime: number; wrappedSol: string; sdkDefaultPlatform: string; walletPlatform: string;
  programs: Record<"launchLab" | "cpmm", { address: string; programData: string; slot: number; code: string }>;
  barkProfile: Record<string, string>; accounts: Record<"globalConfig" | "ammConfig" | "platform" | "curve", Layout>;
  migration: { slot: number; networkFee: number; payerBefore: number; payerAfter: number; discriminator: string; accounts: string[] };
};

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const WALLET = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
const { openingSlot: OPENING, programs, accounts: layouts, barkProfile, migration } = fixture;
const KEEPER = migration.accounts[0];

// ---- Synthetic chain ----

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Base58, written here so that no expected byte comes from the code under test. */
function base58(data: Uint8Array): string {
  let value = BigInt("0x0" + Buffer.from(data).toString("hex")), text = "";
  for (; value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)] + text;
  return "1".repeat(data.findIndex(byte => byte !== 0) === -1 ? data.length : data.findIndex(byte => byte !== 0)) + text;
}
function bytes32(address: string): Buffer {
  let value = 0n;
  for (const letter of address) value = value * 58n + BigInt(ALPHABET.indexOf(letter));
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex");
}
const placeholder = (fill: number) => base58(Buffer.alloc(32, fill));

/** Encodes one account of the fixture. A patch replaces field values by name. */
function encode(layout: Layout, patch: Record<string, string> = {}): Held {
  for (const name of Object.keys(patch)) assert.ok(name in layout.fields, name);
  const data = Buffer.alloc(layout.size);
  data.write(layout.discriminator, 0, "hex");
  for (const [name, [at, type, value]] of Object.entries(layout.fields)) {
    const next = patch[name] ?? value;
    if (type === "u64") data.writeBigUInt64LE(BigInt(next), at);
    else if (type === "u16") data.writeUInt16LE(Number(next), at);
    else if (type === "u8") data.writeUInt8(Number(next), at);
    else if (type === "address") bytes32(next).copy(data, at);
    else data.write(next, at, "latin1");
  }
  return { owner: programs[layout.program].address, executable: false, lamports: 7_000_000, data };
}

function programdata(slot: number, code: string): Held {
  const header = Buffer.alloc(45);
  header.writeUInt32LE(3, 0);
  header.writeBigUInt64LE(BigInt(slot), 4);
  header[12] = 1;
  Buffer.alloc(32, 51).copy(header, 13);
  return { owner: LOADER, executable: false, lamports: 1, data: Buffer.concat([header, Buffer.from(code)]) };
}

interface Row { signature: string; slot: number; err: unknown; confirmationStatus?: string }
interface Chain {
  genesis: unknown; slot: number; blockTime: number | null; accounts: Record<string, Held | undefined>;
  history: Row[]; transactions: Record<string, unknown>;
}

const signatureOf = (n: number) => base58(Buffer.alloc(64, n));

/** A v0 transaction that holds one migrate_to_cpswap. A patch replaces instruction accounts by position. */
function migrationTx(n: number, slot: number, patch: Record<number, string> = {}) {
  const accounts = migration.accounts.map((address, at) => patch[at] ?? address);
  const names = [...new Set([accounts[0], placeholder(52), programs.launchLab.address, ...accounts])];
  return { slot, transaction: { signatures: [signatureOf(n), signatureOf(200)], message: { header: { numRequiredSignatures: 2 },
    accountKeys: names.slice(0, 3),
    instructions: [{ programIdIndex: 2, accounts: accounts.map(address => names.indexOf(address)), data: base58(Buffer.from(migration.discriminator, "hex")) }] } },
  meta: { err: null, fee: migration.networkFee, innerInstructions: [{ index: 0, instructions: [] }],
    preBalances: names.map((_, at) => at === 0 ? migration.payerBefore : 1), postBalances: names.map((_, at) => at === 0 ? migration.payerAfter : 1),
    loadedAddresses: { writable: names.slice(3, 10), readonly: names.slice(10) } } };
}

/** A devnet where every check passes. Each test changes what it is about. */
function chain(): Chain {
  const held: Chain["accounts"] = { [KEEPER]: { owner: placeholder(0), executable: false, lamports: 90_000_000_000, data: Buffer.alloc(0) } };
  for (const layout of Object.values(layouts)) held[layout.address] = encode(layout);
  for (const { address, programData, slot, code } of Object.values(programs)) {
    held[address] = { owner: LOADER, executable: true, lamports: 1, data: Buffer.concat([Buffer.from([2, 0, 0, 0]), bytes32(programData)]) };
    held[programData] = programdata(slot, code);
  }
  return { genesis: DEVNET, slot: OPENING, blockTime: fixture.blockTime, accounts: held,
    history: [{ signature: signatureOf(1), slot: migration.slot, err: null, confirmationStatus: "finalized" }],
    transactions: { [signatureOf(1)]: migrationTx(1, migration.slot) } };
}

interface Options { dataSlice?: { offset: number; length: number }; filters?: { dataSize?: number; memcmp?: { offset: number; bytes: string } }[] }
type Call = [method: string, params: unknown[]];

/** Answers read methods as a devnet node would. Every other method fails the test that sent it. */
function node(state: Chain, calls: Call[] = []): Rpc {
  const reply = (account: Held | undefined, { dataSlice }: Options = {}) => account === undefined ? null : { owner: account.owner, executable: account.executable,
    lamports: account.lamports, data: [(dataSlice ? account.data.subarray(dataSlice.offset, dataSlice.offset + dataSlice.length) : account.data).toString("base64"), "base64"] };
  const at = (value: unknown) => ({ context: { slot: state.slot }, value });
  return async (method, params = []) => {
    calls.push([method, params]);
    const [first, options] = params as [never, Options];
    switch (method) {
      case "getGenesisHash": return state.genesis;
      case "getSlot": return state.slot;
      case "getBlockTime": return state.blockTime;
      case "getAccountInfo": return at(reply(state.accounts[first], options));
      case "getMultipleAccounts": return at((first as string[]).map(address => reply(state.accounts[address], options)));
      case "getProgramAccounts": return at(Object.entries(state.accounts).flatMap(([pubkey, account]) => account !== undefined && account.owner === first
        && options.filters!.every(({ dataSize, memcmp }) => dataSize !== undefined ? account.data.length === dataSize
          : base58(account.data.subarray(memcmp!.offset, memcmp!.offset + (memcmp!.bytes.length < 3 ? 1 : 32))) === memcmp!.bytes)
        ? [{ pubkey, account: reply(account, options) }] : []));
      case "getSignaturesForAddress": return first === KEEPER ? state.history : [];
      case "getTransaction": return state.transactions[first] ?? null;
      default: return assert.fail("a method outside the read list was called: " + method);
    }
  };
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const pins = { launchLab: { ...REVIEWED_DEPLOYMENTS.launchLab, executableSha256: sha256(programs.launchLab.code) },
  cpmm: { ...REVIEWED_DEPLOYMENTS.cpmm, executableSha256: sha256(programs.cpmm.code) } };
const now = () => fixture.blockTime * 1000 + 5_000;

/** Runs the check on a chain, with the synthetic profile and pins unless a test replaces them. */
const check = (state: Chain, options: Record<string, unknown> = {}, calls?: Call[]) =>
  preflight.preflightLaunchLabVenue({ rpc: node(state, calls), now, profile: barkProfile, pins, ...options });
function changed(change: (state: Chain) => void): Chain {
  const state = chain();
  change(state);
  return state;
}
const withPlatform = (patch: Record<string, string>) => changed(state => { state.accounts[layouts.platform.address] = encode(layouts.platform, patch); });
const withGlobal = (patch: Record<string, string>) => changed(state => { state.accounts[layouts.globalConfig.address] = encode(layouts.globalConfig, patch); });
const withCurve = (patch: Record<string, string>) => changed(state => { state.accounts[layouts.curve.address] = encode(layouts.curve, patch); });

const verdict = (report: Report, id: string) => report.checks.find(row => row.id === id)!.verdict;
const reason = (report: Report, id: string) => report.checks.find(row => row.id === id)!.reason;
/** The checks that are not supported, each with its verdict. An empty object is a pass. */
const open = (report: Report) => Object.fromEntries(report.checks.filter(row => row.verdict !== "supported").map(row => [row.id, row.verdict]));
/** A nonpassing report: the exact open checks, the status and the exit code. */
function assertOpen(report: Report, expected: Record<string, string>, message?: string): void {
  assert.deepEqual(open(report), expected, message);
  assert.deepEqual([report.status, report.exitCode], ["not-passed", 2], message);
}
function assertPassed(report: Report, message?: string): void {
  assert.deepEqual(open(report), {}, message);
  assert.deepEqual([report.status, report.exitCode], ["passed", 0], message);
}
/** What stays unknown when no platform could be read. */
const NEEDS_PLATFORM = { "platform-identity": "unknown", "platform-zero-fee": "unknown", "platform-unrestricted": "unknown", "graduation-route": "unknown", "launch-instruction": "unknown" };

// ---- The passing case ----

test("a Bark zero-fee platform and a supported scaled curve pass with read methods only", async () => {
  const calls: Call[] = [];
  const report = await check(chain(), {}, calls);
  assert.deepEqual(report.checks.map(row => row.id), [...REQUIRED_CHECKS]);
  assertPassed(report);
  assert.equal(report.schema, "bark.launchlab-venue-preflight.v1");
  assert.equal(report.label, "devnet-scaled: not Config A");
  assert.deepEqual([report.cluster, report.genesisHash, report.openingSlot, report.closingSlot], ["devnet", DEVNET, OPENING, OPENING]);
  assert.deepEqual(report.proposal, { wallet: WALLET, requestedPlatform: null, globalConfig: layouts.globalConfig.address,
    curve: { supply: "1000000000000000", totalBaseSell: "793100000000000", totalQuoteFundRaising: "300000000" }, curveLabel: "devnet-scaled: not Config A" });
  assert.deepEqual([report.platform.address, report.platform.foundBy, report.platform.sdkDefault], [layouts.platform.address, "recorded administrator", false]);
  assert.equal(report.platform.fields.length, 19);
  assert.deepEqual([report.globalConfig.quoteMint, report.globalConfig.migrateToCpswapWallet, report.globalConfig.migrationAuthority.signer,
    report.globalConfig.minQuoteFundRaisingLamports], [fixture.wrappedSol, KEEPER, KEEPER, "100000000"]);
  assert.ok(report.curveRules.length > 0 && report.curveRules.every((row: Check) => row.verdict === "supported"));

  // The keeper evidence is one past migration. The report names its slot, curve and cost.
  assert.match(report.keeper.guarantee, /^none:/);
  assert.match(reason(report, "keeper-history"), /not a guarantee/);
  assert.equal(report.keeper.precedents, 1);
  assert.deepEqual(report.keeper.history.migrations, [{ signature: signatureOf(1).slice(0, 8) + "..." + signatureOf(1).slice(-8), slot: migration.slot,
    curve: layouts.curve.address, platformConfig: layouts.curve.fields.platform_config[2], globalConfig: layouts.globalConfig.address,
    supply: "1000000000000000", totalBaseSell: "793100000000000", target: "300000000", payerCost: "164880000", networkFee: "14300",
    scaled: true, payer: KEEPER }]);
  assert.ok(!JSON.stringify(report).includes(signatureOf(1)), "a full signature reached the report");

  // Venue fees are disclosed apart from the Bark fee, and migration costs are named.
  assert.match(report.venueFees.note, /not by Bark/);
  assert.equal(report.venueFees.launchLabGlobalConfig.tradeFeeRate.value, "2500");
  assert.equal(report.venueFees.cpmmAmmConfig.tradeFeeRate.value, "2500");
  assert.equal(report.migrationCosts.migrateFee.value, "0");
  assert.equal(report.migrationCosts.createPoolFee.value, "150000000");
  assert.deepEqual([report.migrationCosts.keeperCost.minLamports, report.migrationCosts.keeperCost.maxLamports], ["164880000", "164880000"]);

  // Read methods only, genesis first, and every read is finalized and not older than the opening slot.
  assert.equal(calls[0][0], "getGenesisHash");
  for (const [method, params] of calls) {
    assert.ok(READ_METHODS.includes(method), method);
    if (method === "getGenesisHash" || method === "getBlockTime") continue;
    const options = params.at(-1) as { commitment?: string; minContextSlot?: number };
    assert.equal(options.commitment, "finalized", method);
    if (method !== "getSlot" && method !== "getTransaction") assert.equal(options.minContextSlot, OPENING, method);
  }
});

test("an explicit platform address passes like the recorded administrator does", async () => {
  const report = await check(chain(), { platformConfig: layouts.platform.address });
  assertPassed(report);
  assert.equal(report.platform.foundBy, "given address");
});

test("the read list and the pinned deployments are the reviewed ones", () => {
  assert.ok(Object.isFrozen(READ_METHODS) && Object.isFrozen(REQUIRED_CHECKS) && Object.isFrozen(REVIEWED_DEPLOYMENTS));
  assert.deepEqual([...READ_METHODS].filter(method => !method.startsWith("get")), []);
  assert.deepEqual([REVIEWED_DEPLOYMENTS.launchLab.programDataSlot, REVIEWED_DEPLOYMENTS.launchLab.executableSha256],
    [535460444, "254eca2ed3932f828810c6782f4ce78c24863da7ca26a125b305cf08725d0924"]);
  // The rehearsal plan pins the same two deployments. A refresh of one must refresh the other.
  const plan = readFileSync(new URL("docs/frontier/devnet-plan.launchlab.draft.json", root), "utf8");
  for (const pin of Object.values(REVIEWED_DEPLOYMENTS)) for (const value of [pin.programId, String(pin.programDataSlot), pin.executableSha256])
    assert.ok(plan.includes(value), value);
});

// ---- The platform ----

test("a missing platform does not pass, whether it was given, recorded or searched for", async () => {
  const state = changed(next => { delete next.accounts[layouts.platform.address]; });
  for (const platformConfig of [null, layouts.platform.address]) {
    const report = await check(state, { platformConfig });
    assertOpen(report, { "platform-account": "unsupported", ...NEEDS_PLATFORM });
    assert.equal(report.platform.state, "absent");
  }
  // Without a recorded administrator, finding nothing proves nothing: someone else may administer it.
  const searched = await check(state, { profile: null });
  assertOpen(searched, { "platform-account": "unknown", ...NEEDS_PLATFORM });
  assert.match(reason(searched, "platform-account"), /cannot be ruled out/);
});

test("the SDK default platform is refused, even when its bytes copy the Bark profile", async () => {
  const state = changed(next => { next.accounts[fixture.sdkDefaultPlatform] = encode(layouts.platform); });
  for (const profile of [barkProfile, null]) {
    const report = await check(state, { profile, platformConfig: fixture.sdkDefaultPlatform });
    assertOpen(report, { "platform-identity": "unsupported" });
    assert.equal(report.platform.sdkDefault, true);
    assert.match(reason(report, "platform-identity"), /SDK default platform/);
  }
});

test("each stored platform field decides the check it belongs to", async () => {
  const other = placeholder(61);
  const identity = { "platform-identity": "unsupported" };
  // The launch builder also checks most fee and restriction fields by itself, too. The *Only rows are this check alone.
  const launch = { "launch-instruction": "unsupported" };
  const feeOnly = { "platform-zero-fee": "unsupported" }, limitOnly = { "platform-unrestricted": "unsupported" };
  const fee = { ...feeOnly, ...launch }, limit = { ...limitOnly, ...launch };
  const cases: [field: string, value: string, expected: Record<string, string>][] = [
    ["platform_fee_wallet", other, identity], ["platform_nft_wallet", other, identity], ["platform_vesting_wallet", other, identity],
    ["name", "Another platform", identity], ["web", "another web text", identity], ["img", "another image text", identity],
    ["fee_rate", "1", fee], ["creator_fee_rate", "1", fee], ["platform_scale", "1", fee], ["creator_scale", "1", fee], ["burn_scale", "999999", fee],
    ["platform_vesting_scale", "1", fee], ["platform_cp_creator", other, fee], ["transfer_fee_extension_auth", other, feeOnly],
    ["restrict_global_config", "1", limit], ["restrict_curve_param", "1", limit], ["curve_rule_manager", other, limitOnly], ["padding", "1", limitOnly],
    ["cpswap_config", other, { "graduation-route": "unsupported" }], ["epoch", "9", {}],
  ];
  assert.deepEqual(cases.map(([field]) => field).sort(), Object.keys(layouts.platform.fields).sort());
  for (const [field, value, expected] of cases) {
    const report = await check(withPlatform({ [field]: value }));
    assert.deepEqual(open(report), expected, field);
    assert.equal(report.status, field === "epoch" ? "passed" : "not-passed", field);
  }
});

test("an account that is no LaunchLab PlatformConfig is unsupported and shows no fields", async () => {
  const good = encode(layouts.platform);
  const cases: [string, Held, RegExp][] = [
    ["owner", { ...good, owner: programs.cpmm.address }, /wrong-owner/],
    ["size", { ...good, data: good.data.subarray(0, 943) }, /wrong-size/],
    ["discriminator", { ...good, data: Buffer.concat([Buffer.alloc(8, 9), good.data.subarray(8)]) }, /wrong-discriminator/],
  ];
  for (const [name, account, why] of cases) {
    const report = await check(changed(state => { state.accounts[layouts.platform.address] = account; }));
    assertOpen(report, { "platform-account": "unsupported", ...NEEDS_PLATFORM }, name);
    assert.match(reason(report, "platform-account"), why);
    assert.deepEqual(report.platform.fields, []);
  }
});

test("with no recorded administrator the owner stays unknown, however good the platform looks", async () => {
  assert.equal(preflight.RECORDED_BARK_PROFILE, null);
  // The defaults of the repository: only the transport, the clock and the synthetic code hashes are injected.
  const report = await preflight.preflightLaunchLabVenue({ rpc: node(chain()), now, pins, platformConfig: layouts.platform.address });
  assertOpen(report, { "platform-identity": "unknown" });
  assert.match(reason(report, "platform-identity"), /records no Bark platform administrator/);
  // A zero-fee platform of the rehearsal wallet itself is found, and it is still no proof of a Bark platform.
  const own = await check(changed(state => { state.accounts[fixture.walletPlatform] = encode(layouts.platform); }), { profile: null });
  assertOpen(own, { "platform-identity": "unknown" });
  assert.deepEqual([own.platform.address, own.platform.administrator, own.platform.foundBy], [fixture.walletPlatform, WALLET, "bounded discovery"]);
});

test("a copy of the Bark profile under another administrator is not the Bark platform", async () => {
  const copy = placeholder(62);
  const report = await check(changed(state => { state.accounts[copy] = encode(layouts.platform); }), { platformConfig: copy });
  assertOpen(report, { "platform-identity": "unsupported" });
  assert.match(reason(report, "platform-identity"), /platform_admin/);
});

test("discovery lists platforms that pay the wallet and never picks one of several", async () => {
  const paying = (count: number) => changed(state => {
    for (let n = 0; n < count; n++) state.accounts[placeholder(100 + n)] = encode(layouts.platform, { platform_fee_wallet: WALLET });
  });
  const one = await check(paying(1), { profile: null });
  assertOpen(one, { "platform-identity": "unknown" });
  assert.deepEqual(one.platform.candidates, [{ address: placeholder(100), basis: "pays its fees to the rehearsal wallet" }]);
  const several = await check(paying(BOUNDS.discoveredPlatforms), { profile: null });
  assertOpen(several, { "platform-account": "unknown", ...NEEDS_PLATFORM });
  assert.deepEqual([several.platform.address, several.platform.candidates.length], [null, 10]);
  const tooMany = await check(paying(BOUNDS.discoveredPlatforms + 1), { profile: null });
  assertOpen(tooMany, { "platform-account": "unknown", ...NEEDS_PLATFORM });
  assert.match(reason(tooMany, "platform-account"), /more candidates than the bound/);
  // A node that ignores the wallet filter returns the platforms of other people.
  const answer = node(chain());
  const ignored = await check(chain(), { profile: null, rpc: async (method: string, [first, options]: [unknown, Options]) => answer(method,
    [first, method === "getProgramAccounts" && options.dataSlice ? { ...options, filters: [{ dataSize: layouts.platform.size }] } : options]) });
  assertOpen(ignored, { "platform-account": "unknown", ...NEEDS_PLATFORM });
  assert.match(reason(ignored, "platform-account"), /ignored the filter/);
});

// ---- The curve and the GlobalConfig ----

test("curve amounts outside the published rules or Bark's limit are unsupported", async () => {
  const curve = (patch: Partial<Module["PROPOSED_CURVE"]>) => check(chain(), { curve: { ...PROPOSED_CURVE, ...patch } });
  // The keeper precedent has a 0.3 SOL target, so a smaller proposal also loses its precedent.
  const low = await curve({ totalQuoteFundRaising: 99_999_999n });
  assert.equal(verdict(low, "graduation-target"), "unsupported");
  assert.match(reason(low, "graduation-target"), /below min_quote_fund_raising/);
  const high = await curve({ totalQuoteFundRaising: 500_000_001n });
  assert.equal(verdict(high, "graduation-target"), "unsupported");
  assert.match(reason(high, "graduation-target"), /above Bark's 0.5 SOL limit/);
  assertPassed(await curve({ totalQuoteFundRaising: 500_000_000n }));

  const rules: [string, Partial<Module["PROPOSED_CURVE"]>, RegExp][] = [
    ["supply", { supply: 9_999_999_999_999n, totalBaseSell: 7_931_000_000_000n }, /min_base_supply/],
    ["sold", { totalBaseSell: 199_999_999_999_999n }, /min_base_sell_rate/],
    ["left", { totalBaseSell: 800_000_000_000_001n }, /min_base_migrate_rate/],
    ["reserves", { totalBaseSell: 500_000_000_000_000n }, /virtual reserves/],
  ];
  for (const [name, patch, rule] of rules) {
    const report = await curve(patch);
    assert.equal(verdict(report, "curve-parameters"), "unsupported", name);
    assert.match(reason(report, "curve-parameters"), rule, name);
    assert.deepEqual([report.status, report.exitCode], ["not-passed", 2], name);
  }
  // Exactly on each limit is still inside it.
  assertPassed(await curve({ supply: 10_000_000_000_000n, totalBaseSell: 7_931_000_000_000n }));
  assertPassed(await curve({ totalBaseSell: 800_000_000_000_000n }));
});

test("the GlobalConfig values decide, and a gap only rounding can close is unknown", async () => {
  assertOpen(await check(withGlobal({ min_quote_fund_raising: "300000001" })), { "graduation-target": "unsupported" });
  assertPassed(await check(withGlobal({ min_quote_fund_raising: "300000000" })));
  assertOpen(await check(withGlobal({ min_base_supply: "1000000001" })), { "curve-parameters": "unsupported" });
  // The migrate fee comes out of the raise, so a large one leaves the curve without a valid price.
  assertOpen(await check(withGlobal({ migrate_fee: "299000000" })), { "curve-parameters": "unsupported" });
  // 20.69% of a supply of 10,000,000,000,001 units is 2,069,000,000,000.2069 units. The pool gets the
  // amount rounded down, so only a program that also rounds down accepts it.
  const curve = { supply: 10_000_000_000_001n, totalBaseSell: 7_931_000_000_001n, totalQuoteFundRaising: 300_000_000n };
  const report = await check(withGlobal({ min_base_migrate_rate: "206900" }), { curve });
  assertOpen(report, { "curve-parameters": "unknown" });
  assert.equal(report.curveRules.find((row: Check & { rule: string }) => row.rule.includes("migrate_rate")).limit, "2069000000001");
});

test("an unusable GlobalConfig is unsupported, and curve and keeper stay unknown", async () => {
  const good = encode(layouts.globalConfig);
  const cases: [string, Held | undefined, RegExp][] = [
    ["absent", undefined, /no account exists/], ["owner", { ...good, owner: programs.cpmm.address }, /does not own/],
    ["bytes", { ...good, data: good.data.subarray(0, 370) }, /not a GlobalConfig/],
    ["quote mint", encode(layouts.globalConfig, { quote_mint: placeholder(63) }), /seeds of its own address/],
    ["index", encode(layouts.globalConfig, { index: "1" }), /seeds of its own address/],
    ["curve type", encode(layouts.globalConfig, { curve_type: "1" }), /seeds of its own address/],
  ];
  for (const [name, account, why] of cases) {
    const report = await check(changed(state => { state.accounts[layouts.globalConfig.address] = account; }));
    assertOpen(report, { "global-config": "unsupported", "graduation-target": "unknown", "curve-parameters": "unknown",
      "launch-instruction": "unknown", "keeper-history": "unknown" }, name);
    assert.match(reason(report, "global-config"), why, name);
  }
});

test("a CPMM AmmConfig that cannot be read blocks the graduation route", async () => {
  const good = encode(layouts.ammConfig);
  for (const account of [undefined, { ...good, owner: programs.launchLab.address }, { ...good, data: good.data.subarray(0, 235) }]) {
    const report = await check(changed(state => { state.accounts[layouts.ammConfig.address] = account; }));
    assertOpen(report, { "graduation-route": "unsupported" });
    // An unread venue fee is unknown. It is never shown as 0.
    assert.equal(report.migrationCosts.createPoolFee.state, "unknown");
    assert.equal(report.migrationCosts.createPoolFee.value, undefined);
  }
});

test("a CPMM AmmConfig that has switched off pool creation blocks the graduation route", async () => {
  // CPMM refuses initialize_with_permission while the flag is set, so the curve could not graduate.
  for (const flag of ["1", "2", "255"]) {
    const report = await check(changed(state => { state.accounts[layouts.ammConfig.address] = encode(layouts.ammConfig, { disable_create_pool: flag }); }));
    assertOpen(report, { "graduation-route": "unsupported" }, flag);
    assert.match(reason(report, "graduation-route"), /pool creation is disabled/, flag);
    // The account was read, so its fee stays observed.
    assert.deepEqual([report.migrationCosts.createPoolFee.state, report.migrationCosts.createPoolFee.value], ["observed", "150000000"], flag);
  }
});

// ---- The keeper ----

const withHistory = (rows: Row[], transactions: Record<string, unknown>) => changed(state => Object.assign(state, { history: rows, transactions }));
const row = (n: number, slot = migration.slot, err: unknown = null): Row => ({ signature: signatureOf(n), slot, err });

test("keeper history that is missing, partial or malformed is unknown, never a pass", async () => {
  const good = migrationTx(1, migration.slot), one = signatureOf(1);
  const { transaction, meta } = good;
  const key = (patch: object) => ({ ...good, transaction: { ...transaction, message: { ...transaction.message, ...patch } } });
  const mismatch = /missing or does not match its listing/, malformed = /instruction is malformed/, unreadable = /keeper migration is unreadable/;
  const cases: [string, Row[], Record<string, unknown>, RegExp][] = [
    ["a missing transaction", [row(1)], {}, mismatch],
    ["one missing transaction of two", [row(2), row(1)], { [one]: good }, mismatch],
    ["another transaction", [row(1)], { [one]: migrationTx(2, migration.slot) }, mismatch],
    ["another slot", [row(1)], { [one]: migrationTx(1, migration.slot - 1) }, mismatch],
    ["a failed transaction listed as successful", [row(1)], { [one]: { ...good, meta: { ...meta, err: { InstructionError: [0, "Custom"] } } } }, mismatch],
    ["no meta", [row(1)], { [one]: { ...good, meta: null } }, mismatch],
    ["no balances", [row(1)], { [one]: { ...good, meta: { ...meta, preBalances: null } } }, /unreadable balance/],
    ["no inner instructions and no migration", [row(1)], { [one]: { ...key({ instructions: [] }), meta: { ...meta, innerInstructions: null } } }, /inner instructions/],
    ["an index outside the account list", [row(1)], { [one]: key({ instructions: [{ programIdIndex: 2, accounts: [99], data: "1" }] }) }, malformed],
    ["data that is not base58", [row(1)], { [one]: key({ instructions: [{ programIdIndex: 2, accounts: [], data: "0" }] }) }, malformed],
    ["a migration with too few accounts", [row(1)], { [one]: key({ instructions: [{ ...transaction.message.instructions[0], accounts: [0, 1] }] }) }, /too few accounts/],
    ["an unknown migration layout", [row(1)], { [one]: migrationTx(1, migration.slot, { 13: placeholder(64) }) }, unreadable],
    ["no signer", [row(1)], { [one]: key({ header: { numRequiredSignatures: 0 } }) }, /keeper transaction is malformed/],
    ["a repeated signature", [row(1), row(1)], { [one]: good }, /signature repeats/],
    ["a row without a slot", [{ ...row(1), slot: "x" as never }], { [one]: good }, /malformed row/],
    ["a row that is not finalized", [{ ...row(1), confirmationStatus: "confirmed" }], { [one]: good }, /malformed row/],
    ["no list", null as never, {}, /malformed list/],
  ];
  for (const [name, rows, transactions, why] of cases) {
    const report = await check(withHistory(rows, transactions));
    assertOpen(report, { "keeper-history": "unknown" }, name);
    assert.match(reason(report, "keeper-history"), why, name);
  }
  // The curve is absent, belongs to another program, or is not migrated after its own migration.
  for (const [state, why] of [[changed(next => { delete next.accounts[layouts.curve.address]; }), /curve is unreadable/],
    [changed(next => { next.accounts[layouts.curve.address]!.owner = programs.cpmm.address; }), /curve is unreadable/], [withCurve({ status: "0" }), unreadable]] as const) {
    const report = await check(state);
    assertOpen(report, { "keeper-history": "unknown" });
    assert.match(reason(report, "keeper-history"), why);
  }
  for (const method of ["getSignaturesForAddress", "getTransaction"]) {
    const answer = node(chain());
    const report = await check(chain(), { rpc: async (name: string, params: unknown[]) => {
      if (name === method) throw new Error("synthetic outage");
      return answer(name, params);
    } });
    assertOpen(report, { "keeper-history": "unknown" }, method);
    assert.match(reason(report, "keeper-history"), new RegExp(method + " failed"));
    assert.equal(report.migrationCosts.keeperCost.state, "unknown");
  }
});

test("a keeper with no recent precedent at or below the proposed target is unknown", async () => {
  const old = OPENING - BOUNDS.precedentAgeSlots;
  const cases: [string, Chain][] = [
    ["no transactions", withHistory([], {})],
    ["only failed transactions", withHistory([row(1, migration.slot, { InstructionError: [0, "Custom"] })], {})],
    ["only transactions before the reviewed deployment", withHistory([row(1, programs.launchLab.slot)], {})],
    ["a target above the proposal", withCurve({ total_quote_fund_raising: "300000001", real_quote: "300000001" })],
    ["a target above the scaled limit", withCurve({ total_quote_fund_raising: "85000000000", real_quote: "85000000000" })],
    ["a small target in another quote token", withCurve({ quote_mint: placeholder(63) })],
    ["another GlobalConfig", withCurve({ global_config: placeholder(65) })],
    ["one slot too old", changed(state => Object.assign(state, { history: [row(1, old - 1)], transactions: { [signatureOf(1)]: migrationTx(1, old - 1) },
      accounts: { ...state.accounts, [programs.launchLab.programData]: programdata(old - 2, programs.launchLab.code) } }))],
  ];
  for (const [name, state] of cases) {
    const slot = state.accounts[programs.launchLab.programData]!.data.readBigUInt64LE(4);
    const report = await check(state, { pins: { ...pins, launchLab: { ...pins.launchLab, programDataSlot: Number(slot) } } });
    assertOpen(report, { "keeper-history": "unknown" }, name);
    assert.equal(report.keeper.precedents, 0, name);
    assert.match(reason(report, "keeper-history"), /no recent migration of a curve this small/, name);
  }
  // Another wallet paid and signed. The program refuses that, so it says nothing about this keeper.
  const stranger = migrationTx(1, migration.slot, { 0: placeholder(66) });
  assertOpen(await check(withHistory([row(1)], { [signatureOf(1)]: stranger })), { "keeper-history": "unknown" });
});

test("a curve the keeper left waiting outweighs its past migrations", async () => {
  const waiting = (patch: Record<string, string>) => changed(state => {
    state.accounts[placeholder(67)] = encode(layouts.curve, { status: "1", ...patch });
  });
  const report = await check(waiting({}));
  assertOpen(report, { "keeper-history": "unknown" });
  assert.deepEqual([report.keeper.precedents, report.keeper.awaiting.scaledCurves], [1, [placeholder(67)]]);
  // A waiting curve above the scaled limit, or on another config, is not evidence about this one.
  assertPassed(await check(waiting({ total_quote_fund_raising: "85000000000" })));
  assertPassed(await check(waiting({ global_config: placeholder(65) })));
  // A failed search, a node that ignores the filters, and too many curves are all unknown.
  const many = changed(state => { for (let n = 0; n <= BOUNDS.awaitingCurves; n++) state.accounts[placeholder(100 + n)] = encode(layouts.curve, { status: "1" }); });
  const answer = node(chain()), full = node(many);
  const cases: [Rpc, RegExp][] = [[async () => { throw new Error("synthetic outage"); }, /getProgramAccounts failed/],
    [async (method, [program, options] = []) => answer(method, [program, { ...options as Options, filters: [{ dataSize: layouts.curve.size }] }]), /ignored the filter/],
    [full, /more curves await migration than the bound/]];
  for (const [search, why] of cases) {
    const unknown = await check(chain(), { rpc: async (method: string, params: unknown[]) => (method === "getProgramAccounts" ? search : answer)(method, params) });
    assertOpen(unknown, { "keeper-history": "unknown" });
    assert.match(reason(unknown, "keeper-history"), why);
  }
});

test("a keeper that cannot pay is unknown, and an unset keeper is unsupported", async () => {
  const funds = (lamports: number) => changed(state => { state.accounts[KEEPER]!.lamports = lamports; });
  assertPassed(await check(funds(164_880_000)));
  const poor = await check(funds(164_879_999));
  assertOpen(poor, { "keeper-history": "unknown" });
  assert.match(reason(poor, "keeper-history"), /less SOL than one migration cost/);
  assertOpen(await check(changed(state => { delete state.accounts[KEEPER]; })), { "keeper-history": "unknown" });
  const calls: Call[] = [];
  const unset = await check(withGlobal({ migrate_to_cpswap_wallet: placeholder(0) }), {}, calls);
  assertOpen(unset, { "keeper-history": "unsupported" });
  assert.ok(!calls.some(([method]) => method === "getSignaturesForAddress"));
});

test("keeper reads stay inside their bounds and report the covered range", async () => {
  const rows = Array.from({ length: 30 }, (_, at) => row(at + 1, migration.slot - at));
  const state = changed(next => {
    next.history = [row(90, migration.slot + 1, { InstructionError: [0, "Custom"] }), ...rows];
    next.transactions = Object.fromEntries(rows.map(({ signature, slot }, at) => [signature, migrationTx(at + 1, slot)]));
  });
  const calls: Call[] = [];
  const report = await check(state, {}, calls);
  assertPassed(report);
  assert.equal(calls.filter(([method]) => method === "getTransaction").length, BOUNDS.inspectedTransactions);
  const { listedTransactions, failedTransactions, inspectedTransactions, reachesDeployment, fromSlot, toSlot } = report.keeper.history;
  assert.deepEqual({ listedTransactions, failedTransactions, inspectedTransactions, reachesDeployment, fromSlot, toSlot }, { listedTransactions: 31,
    failedTransactions: 1, inspectedTransactions: 25, reachesDeployment: false, fromSlot: migration.slot - 24, toSlot: migration.slot });
});

// ---- Deployments and freshness ----

test("another LaunchLab deployment makes every layout result unknown without any decoding", async () => {
  const { programData, slot, code } = programs.launchLab;
  const cases: [string, Held | undefined, string][] = [
    ["slot", programdata(slot + 1, code), "unsupported"], ["code", programdata(slot, code + "!"), "unsupported"],
    ["absent", undefined, "unknown"], ["owner", { ...programdata(slot, code), owner: placeholder(68) }, "unknown"],
    ["no code", programdata(slot, ""), "unknown"],
  ];
  const layoutBound = REQUIRED_CHECKS.filter(id => !["cluster", "freshness", "launchlab-deployment", "cpmm-deployment"].includes(id));
  for (const [name, account, expected] of cases) {
    const calls: Call[] = [];
    const report = await check(changed(state => { state.accounts[programData] = account; }), {}, calls);
    const seen = open(report);
    assert.equal(seen["launchlab-deployment"], expected, name);
    for (const id of layoutBound) assert.equal(seen[id], "unknown", name + " " + id);
    assert.equal(report.status, "not-passed", name);
    assert.ok(!calls.some(([method]) => ["getProgramAccounts", "getSignaturesForAddress", "getTransaction"].includes(method)), name);
    assert.deepEqual([report.platform.state, report.globalConfig.state, report.keeper.state], ["unknown", "unknown", "unknown"], name);
  }
  const report = await check(chain(), { pins: REVIEWED_DEPLOYMENTS });
  assert.deepEqual([report.deployments.launchLab.reviewedSlot, report.deployments.launchLab.programDataSlot, report.deployments.launchLab.executableSha256],
    [535460444, 535460444, sha256(code)]);
});

test("another CPMM deployment makes the graduation route unknown", async () => {
  const { programData, slot, code } = programs.cpmm;
  const report = await check(changed(state => { state.accounts[programData] = programdata(slot + 1, code); }));
  assertOpen(report, { "cpmm-deployment": "unsupported", "graduation-route": "unknown" });
  assert.equal(report.migrationCosts.createPoolFee.state, "unknown");
});

/** Runs the check while the chain changes just before the closing read, which slices both programdata accounts. */
function changedAtClose(change: (state: Chain) => void, broken = false): Promise<Report> {
  const state = chain(), answer = node(state);
  return check(state, { rpc: async (method: string, params: [string[], Options]) => {
    if (method === "getMultipleAccounts" && params[1].dataSlice?.length === 45) {
      change(state);
      if (broken) throw new Error("synthetic outage");
    }
    return answer(method, params);
  } });
}

test("a program deployed again during the run voids the earlier results", async () => {
  const { programData, slot, code } = programs.launchLab;
  const report = await changedAtClose(state => { state.accounts[programData] = programdata(slot + 9, code); });
  assert.equal(verdict(report, "launchlab-deployment"), "unsupported");
  assert.match(reason(report, "launchlab-deployment"), /deployed again during this run/);
  for (const id of ["platform-account", "platform-zero-fee", "curve-parameters", "keeper-history"]) assert.equal(verdict(report, id), "unknown", id);
  const unread = await changedAtClose(() => {}, true);
  for (const id of ["freshness", "launchlab-deployment", "cpmm-deployment"]) assert.equal(verdict(unread, id), "unknown", id);
  assert.equal(unread.status, "not-passed");
});

test("stale, slow or unreadable slots never pass", async () => {
  const only = (report: Report) => Object.entries(open(report)).filter(([, value]) => value !== "unknown");
  for (const seconds of [-301, 301]) {
    const report = await check(chain(), { now: () => (fixture.blockTime + seconds) * 1000 });
    assert.equal(verdict(report, "freshness"), "unknown", String(seconds));
    assert.deepEqual([report.status, only(report)], ["not-passed", []]);
  }
  assertPassed(await check(chain(), { now: () => (fixture.blockTime + 300) * 1000 }));
  const slow = await changedAtClose(state => { state.slot += BOUNDS.runSlots + 1; });
  assertOpen(slow, { freshness: "unknown" });
  assertPassed(await changedAtClose(state => { state.slot += BOUNDS.runSlots; }));
  // A node that falls behind between two reads. The second reply is older than the first.
  const behind = await changedAtClose(state => { state.slot -= 1; });
  assert.equal(verdict(behind, "freshness"), "unknown");
  assert.match(reason(behind, "freshness"), /stale reply/);
  const answer = node(chain());
  for (const method of ["getSlot", "getBlockTime", "getAccountInfo", "getMultipleAccounts"]) {
    for (const bad of [null, "x", { value: null }]) {
      const report = await check(chain(), { rpc: async (name: string, params: unknown[]) => name === method ? bad : answer(name, params) });
      assert.deepEqual([report.status, only(report)], ["not-passed", []], method);
    }
  }
});

// ---- Boundary, transport and command ----

test("any genesis but devnet is refused after one call and nothing else is read", async () => {
  for (const genesis of [MAINNET, TESTNET, "made-up", 7]) {
    const calls: Call[] = [];
    const report = await check(changed(state => { state.genesis = genesis; }), {}, calls);
    assert.deepEqual([report.status, report.exitCode, report.cluster], ["refused", 3, "unknown"], String(genesis));
    assert.equal(verdict(report, "cluster"), "unsupported");
    assert.deepEqual(calls, [["getGenesisHash", []]]);
    assert.ok(report.checks.slice(1).every(entry => entry.verdict === "unknown"));
  }
  const unread = await check(chain(), { rpc: async () => { throw new Error("synthetic outage"); } });
  assert.deepEqual([unread.status, unread.exitCode, verdict(unread, "cluster")], ["not-passed", 2, "unknown"]);
});

test("write, signing and airdrop methods are refused before any transport", async () => {
  const forbidden = ["sendTransaction", "sendRawTransaction", "simulateTransaction", "requestAirdrop", "signTransaction", "getgenesishash",
    "GETSLOT", "getSlot ", "", "constructor", "__proto__", undefined, null, ["getSlot"]] as string[];
  let reached = 0;
  const wrapped = preflight.readOnly(async () => { reached++; return 1; });
  const live = preflight.devnetTransport({ fetchImpl: async () => { reached++; return new Response("{}"); }, wait: async () => { reached++; } });
  for (const method of forbidden) for (const rpc of [wrapped, live])
    await assert.rejects(rpc(method, []), { name: "Refused" }, String(method));
  assert.equal(reached, 0);
  assert.equal(await wrapped("getSlot", []), 1);
  // A refusal inside the given transport ends the run. It does not count as a failed read.
  const answer = node(chain());
  await assert.rejects(check(chain(), { rpc: (method: string, params: unknown[]) => method === "getSlot" ? wrapped("requestAirdrop") : answer(method, params) }), { name: "Refused" });
});

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown; text?: string; redirected?: boolean };
/** A fetch that returns the given replies in order, then repeats the last one. */
function fetching(replies: Reply[]) {
  const seen: { url: string; init: RequestInit }[] = [], waits: number[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    const { status = 200, headers = {}, body, text, redirected = false } = replies[Math.min(seen.length, replies.length - 1)];
    seen.push({ url, init });
    return Object.defineProperty(new Response(text ?? JSON.stringify(body), { status, headers }), "redirected", { value: redirected });
  };
  return { seen, waits, rpc: preflight.devnetTransport({ fetchImpl, wait: async ms => { waits.push(ms); } }) };
}
const good = { body: { jsonrpc: "2.0", id: 1, result: 540000000 } };

test("the transport posts to the fixed devnet endpoint only and follows no redirect", async () => {
  const { seen, waits, rpc } = fetching([good]);
  assert.equal(await rpc("getSlot", [{ commitment: "finalized" }]), 540000000);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://api.devnet.solana.com");
  const { method, redirect, credentials, headers, body, signal } = seen[0].init;
  assert.deepEqual({ method, redirect, credentials, headers }, { method: "POST", redirect: "error", credentials: "omit", headers: { "content-type": "application/json" } });
  assert.deepEqual(JSON.parse(body as string), { jsonrpc: "2.0", id: 1, method: "getSlot", params: [{ commitment: "finalized" }] });
  assert.ok(signal instanceof AbortSignal);
  assert.ok(waits.length === 1 && waits[0] > 0, "each request is paced");
  await assert.rejects(fetching([{ ...good, redirected: true }]).rpc("getSlot"), /redirected/);
});

test("a busy or lagging node is asked again, but any other failure is final", async () => {
  const busy = { status: 429, headers: { "retry-after": "10" }, text: "busy" }, lagging = { body: { jsonrpc: "2.0", id: 1, error: { code: -32016 } } };
  const recovered = fetching([busy, { status: 503, text: "down" }, lagging, good]);
  assert.equal(await recovered.rpc("getSlot"), 540000000);
  assert.equal(recovered.seen.length, 4);
  // Odd entries are the pauses after a failure. The first one honours retry-after.
  assert.deepEqual(recovered.waits.filter((_, at) => at % 2 === 1), [10_000, 4_000, 8_000]);
  const never = fetching([busy]);
  await assert.rejects(never.rpc("getSlot"), /HTTP 429/);
  assert.equal(never.seen.length, 5);
  const final: [Reply, RegExp][] = [
    [{ status: 403, text: "no" }, /HTTP 403/], [{ body: { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "bad" } } }, /RPC error -32602/],
    [{ text: "<html>" }, /no valid response/], [{ body: { jsonrpc: "2.0", id: 2, result: 1 } }, /not a JSON-RPC reply/], [{ body: [] }, /not a JSON-RPC reply/],
    [{ body: { jsonrpc: "2.0", id: 1 } }, /no result/], [{ text: " ".repeat(32 * 1024 * 1024 + 1) }, /too large/],
  ];
  for (const [reply, why] of final) {
    const { seen, rpc } = fetching([reply]);
    await assert.rejects(rpc("getSlot"), why);
    assert.equal(seen.length, 1, String(why));
  }
});

/** Runs main on a synthetic node behind a fake fetch. */
async function run(state: Chain, argv: string[] = [], environment: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  const printed: string[] = [], notes: string[] = [], methods: string[] = [], answer = node(state);
  const code = await preflight.main(argv, environment, { now, wait: async () => {}, print: (line: string) => printed.push(line), note: (line: string) => notes.push(line),
    fetchImpl: async (_url: string, init: RequestInit) => {
      const { method, params } = JSON.parse(init.body as string) as { method: string; params: unknown[] };
      methods.push(method);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: await answer(method, params) }));
    }, ...options });
  return { code, printed, notes: notes.join("\n"), methods };
}

test("the command exits 0 on a pass, 2 on an open check and 3 on another cluster", async () => {
  const passed = await run(chain(), [], {}, { profile: barkProfile, pins });
  assert.equal(passed.code, 0);
  assert.equal(passed.printed.length, 1);
  assertPassed(JSON.parse(passed.printed[0]) as Report);
  assert.match(passed.notes, /SUPPORTED +keeper-history: .*\n.*no guarantee of a future migration/);
  assert.ok(passed.methods.every(method => READ_METHODS.includes(method)));

  // As shipped: the synthetic code hash is not the reviewed one, and no administrator is recorded.
  const shipped = await run(chain(), ["--platform", layouts.platform.address]);
  assert.equal(shipped.code, 2);
  const report = JSON.parse(shipped.printed[0]) as Report;
  assert.deepEqual([report.status, report.proposal.requestedPlatform], ["not-passed", layouts.platform.address]);

  const other = await run(changed(state => { state.genesis = MAINNET; }));
  assert.deepEqual([other.code, other.methods], [3, ["getGenesisHash"]]);
});

test("the command refuses endpoint overrides and unknown options without a request", async () => {
  for (const environment of [{ mainnetRead: "1" }, { rpcUrl: "https://api.devnet.solana.com" }, { devnetRpc: "http://127.0.0.1:8899" }]) {
    const refused = await run(chain(), [], environment);
    assert.deepEqual([refused.code, refused.printed, refused.methods], [3, [], []]);
    assert.match(refused.notes, /^REFUSED: /);
  }
  const address = layouts.platform.address;
  for (const argv of [["--url", "https://api.devnet.solana.com"], ["--url", address], ["--send"], ["--platform"], ["--platform", "0" + address.slice(1)], [address],
    ["--platform", address, "--platform", address]]) {
    const usage = await run(chain(), argv);
    assert.deepEqual([usage.code, usage.printed, usage.methods], [1, [], []], argv.join(" "));
    assert.match(usage.notes, /^Usage: /);
  }
  // 32 base58 letters pass the option shape, but they are no 32-byte address.
  const invalid = await run(chain(), ["--platform", "z".repeat(32)]);
  assert.deepEqual([invalid.code, invalid.printed, invalid.methods], [1, [], []]);
});

test("malformed inputs throw instead of being checked", async () => {
  for (const curve of [{ ...PROPOSED_CURVE, supply: 1 }, { ...PROPOSED_CURVE, totalBaseSell: 0n }, { ...PROPOSED_CURVE, totalQuoteFundRaising: 2n ** 64n }])
    await assert.rejects(check(chain(), { curve }), TypeError);
  await assert.rejects(check(chain(), { wallet: 5 }), TypeError);
  await assert.rejects(check(chain(), { wallet: "short" }));
});

/** A child process whose fetch ends it with exit code 9, so any request is visible. */
function child(environment: Record<string, string>, ...args: string[]) {
  const trap = "data:text/javascript," + encodeURIComponent("globalThis.fetch = () => process.exit(9);");
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", trap, ...args], { encoding: "utf8", env: environment });
  return { status, stdout, stderr };
}

test("importing the checker has no side effect, and the script refuses before any request", () => {
  const { pathname } = scriptUrl;
  const names = "const module = await import(process.argv[1]); console.log(typeof module.preflightLaunchLabVenue);";
  assert.deepEqual(child({}, "--input-type=module", "-e", names, scriptUrl.href), { status: 0, stdout: "function\n", stderr: "" });
  // Without a frontier profile the cluster guard cannot load, so nothing is asked.
  const unset = child({}, pathname);
  assert.deepEqual([unset.status, unset.stdout], [3, ""]);
  assert.match(unset.stderr, /^REFUSED: /);
  for (const name of ["BARK_MAINNET_READ", "BARK_RPC_URL", "BARK_DEVNET_RPC"]) {
    const refused = child({ BARK_FRONTIER_PROFILE: "devnet", [name]: "1" }, pathname);
    assert.deepEqual([refused.status, refused.stdout], [3, ""], name);
    assert.match(refused.stderr, /^REFUSED: /, name);
  }
  assert.equal(child({ BARK_FRONTIER_PROFILE: "devnet" }, pathname, "--send").status, 1);
  // The trap works: with everything in order, the first thing the script does is ask for the genesis hash.
  assert.equal(child({ BARK_FRONTIER_PROFILE: "devnet" }, pathname).status, 9);
});
