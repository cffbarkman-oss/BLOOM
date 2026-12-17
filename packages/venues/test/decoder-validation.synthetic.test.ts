import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import {
  BackpackVenue, parseBackpackAssets, parseBackpackTicker, perpBasis,
  resolvePreferred, resolveToken, resolveWithOverrides,
} from "../src/backpack.js";
import { parseDexScreenerPairs, summariseDexVenues } from "../src/dexscreener-pairs.js";
import { GoPlusVenue, securityFactors } from "../src/goplus.js";
import { moonshotSold } from "../src/moonshot.js";
import { isStale, PythVenue } from "../src/pyth.js";
import { VenueUnavailableError } from "../src/types.js";
import {
  decodeCpmmAmmConfigFees, decodeDammV2ConfigFees, decodeDammV2PoolFees, decodeDbcPoolConfigFees,
  decodeLaunchLabGlobalConfigFees, decodeLaunchLabPlatformConfigFees, observeVenueFees,
  VENUE_FEE_ACCOUNTS, VENUE_FEE_FIELD_NAMES, VenueFeeConfigError, type VenueFeeAccountKind,
} from "../src/venue-fee-configs.js";

// venue-fee-live-read: fixtures and helpers for the fee-config subtests inside AUD-144 below.
// Recorded bytes: devnet, finalized, keyless getAccountInfo on 17 Dec 2026. Synthetic bytes are labelled synthetic.
type Fields = Record<string, unknown>;
type Width = "u8" | "u16" | "u32" | "u64";
interface LayoutField {
  field: string;
  offset: number;
  type: Width | "address";
  source: string;
  values?: number[];
  probe?: number[];
}
interface DevnetAccount {
  id: string;
  kind: VenueFeeAccountKind;
  address: string;
  programId: string;
  slot: number;
  finality: string;
  observedAt: string;
  dataLength: number;
  dataSha256: string;
  storedSha256?: string;
  redacted?: { from: number; to: number };
  dataHex: string;
}
interface DbcSample {
  id: string;
  synthetic: boolean;
  values: Fields;
  context: (LayoutField & { value: string | number })[];
  dataHex: string;
  dataSha256: string;
}
const FEE_DEVNET = JSON.parse(readFileSync(new URL("../../test/fixtures/venue-fee-configs.devnet.json", import.meta.url), "utf8")) as {
  recorded: boolean; synthetic: boolean; cluster: string; commitment: string; accounts: DevnetAccount[];
};
const FEE_SYNTHETIC = JSON.parse(readFileSync(new URL("../../test/fixtures/venue-fee-configs.synthetic.json", import.meta.url), "utf8")) as {
  synthetic: boolean; recorded: boolean; layouts: Record<VenueFeeAccountKind, { from: string; fields: LayoutField[] }>; dbcPoolConfigs: DbcSample[];
};
const FEE_KINDS: readonly VenueFeeAccountKind[] = [
  "dbc-pool-config", "damm-v2-config", "damm-v2-pool", "launchlab-global-config", "launchlab-platform-config", "cpmm-amm-config",
];
const FEE_DECODE = {
  "dbc-pool-config": decodeDbcPoolConfigFees,
  "damm-v2-config": decodeDammV2ConfigFees,
  "damm-v2-pool": decodeDammV2PoolFees,
  "launchlab-global-config": decodeLaunchLabGlobalConfigFees,
  "launchlab-platform-config": decodeLaunchLabPlatformConfigFees,
  "cpmm-amm-config": decodeCpmmAmmConfigFees,
} as const;
const decodeFees = (kind: VenueFeeAccountKind, bytes: Uint8Array): Fields => FEE_DECODE[kind](bytes) as unknown as Fields;
// Devnet owners: docs/frontier/claims-ledger.md:83-84 (LaunchLab, CPMM); METEORA_DAMM_V2_PROGRAM_ID in packages/bags.
const FEE_DEVNET_OWNER: Partial<Record<VenueFeeAccountKind, string>> = {
  "damm-v2-config": "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
  "damm-v2-pool": "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
  "launchlab-global-config": "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
  "launchlab-platform-config": "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
  "cpmm-amm-config": "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
};
const DEFAULT_ADDRESS = "11111111111111111111111111111111";
const CPMM_CONFIG_0 = "5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy";
const noPeriods = { numberOfPeriod: 0n, periodFrequency: 0n, reductionFactor: 0n };
const dynamicOff = {
  initialized: 0, maxVolatilityAccumulator: 0n, variableFeeControl: 0n, binStep: 0n, filterPeriod: 0n, decayPeriod: 0n, reductionFactor: 0n,
};
// Values read separately from the recorded bytes; they match LD sections 2 and 4 where stated.
const FEE_RECORDED: Record<string, Fields> = {
  "launchlab-global-config-wsol": { tradeFeeRate: 2_500n, migrateFee: 0n, maxShareFeeRate: 10_000n },
  "launchlab-platform-config-zero": {
    feeRate: 0n, creatorFeeRate: 0n, platformScale: 0n, creatorScale: 0n, burnScale: 1_000_000n, platformVestingScale: 0n,
    platformCpCreator: DEFAULT_ADDRESS, cpswapConfig: CPMM_CONFIG_0,
  },
  "launchlab-platform-config-raydium-default": {
    feeRate: 2_500n, creatorFeeRate: 2_500n, platformScale: 0n, creatorScale: 100_000n, burnScale: 900_000n, platformVestingScale: 0n,
    platformCpCreator: DEFAULT_ADDRESS, cpswapConfig: CPMM_CONFIG_0,
  },
  "cpmm-amm-config-0": {
    tradeFeeRate: 2_500n, protocolFeeRate: 120_000n, fundFeeRate: 40_000n, creatorFeeRate: 2_500n, creatorFeeShareRate: 0n,
    createPoolFee: 150_000_000n,
  },
  "damm-v2-config-fixed-bps-25": {
    baseFee: { baseFeeMode: 0, cliffFeeNumerator: 2_500_000n, ...noPeriods },
    dynamicFee: {
      initialized: 1, maxVolatilityAccumulator: 14_460_000n, variableFeeControl: 239n, binStep: 1n, filterPeriod: 10n,
      decayPeriod: 120n, reductionFactor: 5_000n,
    },
    protocolFeePercent: 20n, referralFeePercent: 20n, compoundingFeeBps: 0n, collectFeeMode: 1, configType: 0,
  },
  "damm-v2-config-customizable": {
    baseFee: { baseFeeMode: 0, cliffFeeNumerator: 0n, ...noPeriods }, dynamicFee: dynamicOff,
    protocolFeePercent: 0n, referralFeePercent: 0n, compoundingFeeBps: 0n, collectFeeMode: 0, configType: 1,
  },
  "damm-v2-pool-wsol-usdc-customizable": {
    baseFee: { baseFeeMode: 0, cliffFeeNumerator: 1_000_000n, ...noPeriods },
    dynamicFee: {
      initialized: 1, maxVolatilityAccumulator: 100_000n, variableFeeControl: 2_000_000n, binStep: 1n, filterPeriod: 10n,
      decayPeriod: 120n, reductionFactor: 5_000n,
    },
    protocolFeePercent: 20n, referralFeePercent: 20n, compoundingFeeBps: 0n, collectFeeMode: 0, feeVersion: 0,
  },
};
const FEE_WIDTH: Record<Width, number> = { u8: 1, u16: 2, u32: 4, u64: 8 };
// Sentinels have distinct non-zero bytes, so a read at a wrong offset or width cannot match.
const FEE_SENTINEL: Record<Width, bigint> = { u8: 0xa5n, u16: 0xa5b6n, u32: 0xa5b6c7d8n, u64: 0xa5b6c7d8e9fa0b1cn };

function feeBytes(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

function feeHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function feeSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function feeAccount(id: string): DevnetAccount {
  const entry = FEE_DEVNET.accounts.find((item) => item.id === id);
  assert.ok(entry, "fixture " + id);
  return entry;
}

/** The account each kind's probes start from: a recorded devnet account, or the all-distinct DBC sample. */
function feeProbeBase(kind: VenueFeeAccountKind): Uint8Array {
  const id = {
    "dbc-pool-config": "dbc-pool-config-all-fields-distinct",
    "damm-v2-config": "damm-v2-config-fixed-bps-25",
    "damm-v2-pool": "damm-v2-pool-wsol-usdc-customizable",
    "launchlab-global-config": "launchlab-global-config-wsol",
    "launchlab-platform-config": "launchlab-platform-config-raydium-default",
    "cpmm-amm-config": "cpmm-amm-config-0",
  }[kind];
  const sample = FEE_SYNTHETIC.dbcPoolConfigs.find((item) => item.id === id);
  return feeBytes(sample ? sample.dataHex : feeAccount(id).dataHex);
}

function writeLe(bytes: Uint8Array, at: number, width: number, value: bigint): void {
  for (let index = 0; index < width; index += 1) bytes[at + index] = Number((value >> BigInt(8 * index)) & 0xffn);
}

function pathValue(value: Fields, path: string): unknown {
  return path.split(".").reduce<unknown>((node, part) => (node as Fields)[part], value);
}

function withField(value: Fields, path: string, next: unknown): Fields {
  const [head, ...rest] = path.split(".");
  return { ...value, [head]: rest.length ? withField((value[head] ?? {}) as Fields, rest.join("."), next) : next };
}

function leafPaths(value: Fields, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, item]) => (item !== null && typeof item === "object"
    ? leafPaths(item as Fields, prefix + key + ".")
    : [prefix + key]));
}

function refusedFee(run: () => unknown, code: string, label: string): void {
  assert.throws(run, (error: unknown) => error instanceof VenueFeeConfigError && error.code === code, label);
}

test("AUD-135: a Pyth observation requires complete, representable price and uncertainty", async () => {
  const valid = { price: "12345", conf: "0", expo: -2, publish_time: 1_000 };
  const venueFor = (price: unknown) => new PythVenue({
    fetch: async () => Response.json({ synthetic: true, parsed: [{ id: "abc", price }] }),
  });
  const [observed] = await venueFor(valid).latestPrices(["abc"]);
  assert.equal(observed.price, 123.45);
  assert.equal(observed.confidence, 0);
  assert.equal(isStale(observed, 60, 1_030), false);
  for (const change of [
    { conf: undefined }, { conf: "" }, { conf: "-1" }, { conf: 10 },
    { price: "" }, { price: "0" }, { price: "1.2" }, { price: 12345 },
    { expo: 309 }, { expo: -324 }, { expo: 0.5 }, { expo: undefined },
    { publish_time: undefined }, { publish_time: -1 }, { publish_time: 1.5 },
  ]) {
    await assert.rejects(venueFor({ ...valid, ...change }).latestPrices(["abc"]), VenueUnavailableError);
  }
});

test("AUD-136: agreeing prices from two venues measure zero spread", () => {
  const identity = { chainId: "solana", baseToken: { address: "A" }, quoteToken: { address: "B" } };
  const parsed = parseDexScreenerPairs([
    { synthetic: true, ...identity, dexId: "a", pairAddress: "p1", priceUsd: "10" },
    { synthetic: true, ...identity, dexId: "b", pairAddress: "p2", priceUsd: "10" },
  ]);
  const { spread } = summariseDexVenues(parsed.pairs);
  assert.deepEqual(spread, { low: 10, high: 10, lowVenue: "a", highVenue: "b", ratio: 1 });
  assert.equal(summariseDexVenues(parsed.pairs.slice(0, 1)).spread, null);
});

test("AUD-137: Moonshot's read-only sold-share report requires consistent inventory", () => {
  assert.deepEqual(moonshotSold({ totalSupply: 100n, curveAmount: 0n }), { soldBps: 10_000, soldPpm: 1_000_000 });
  assert.deepEqual(moonshotSold({ totalSupply: 100n, curveAmount: 100n }), { soldBps: 0, soldPpm: 0 });
  assert.throws(() => moonshotSold({ totalSupply: 0n, curveAmount: 0n }));
  assert.throws(() => moonshotSold({ totalSupply: 100n, curveAmount: 101n }), RangeError);
  assert.throws(() => moonshotSold({ totalSupply: 100n, curveAmount: -1n }), RangeError);
});

test("AUD-142: Backpack ticker identity must match both requested basis instruments", async () => {
  const spot = parseBackpackTicker({ synthetic: true, symbol: "ABC_USDC", lastPrice: "100" });
  const perp = parseBackpackTicker({ synthetic: true, symbol: "ABC_USDC_PERP", lastPrice: "100" });
  const base = "ABC";
  const quote = "USDC";
  const matching = new BackpackVenue({
    fetch: async (input) => Response.json(String(input).endsWith("ABC_USDC_PERP") ? perp : spot),
  });
  assert.equal((await matching.basis(base, quote)).basisBps, 0);
  assert.throws(() => perpBasis(spot.symbol, perp, perp.symbol, spot), VenueUnavailableError);
  const misrouted = new BackpackVenue({ fetch: async () => Response.json(spot) });
  await assert.rejects(misrouted.basis(base, quote), VenueUnavailableError);
  await assert.rejects(misrouted.ticker(perp.symbol), VenueUnavailableError);
});

test("AUD-143: blank Backpack registry contracts cannot resolve as known addresses", () => {
  const payload = [
    { synthetic: true, symbol: "ABC", tokens: [
      { blockchain: "Solana", contractAddress: "" },
      { blockchain: " ", contractAddress: "address" },
      { blockchain: "Ethereum", contractAddress: "  " },
      { blockchain: "Base", contractAddress: "valid-address" },
    ] },
    { synthetic: true, symbol: "NATIVE", tokens: [] },
  ];
  const { assets, skipped } = parseBackpackAssets(payload);
  assert.equal(skipped, 3);
  assert.deepEqual(assets[0].tokens, [{ blockchain: "Base", contractAddress: "valid-address" }]);
  assert.equal(resolveToken(assets, "ABC", "solana").status, "missing");
  assert.equal(resolveToken(assets, "NATIVE", "solana").status, "missing");
  const preferred = resolvePreferred(assets, "ABC");
  assert.equal(preferred.status === "found" ? preferred.contractAddress : null, "valid-address");
  const override = resolveWithOverrides(assets, "ABC", undefined, { ABC: "solana" });
  assert.equal(override.status === "found" ? override.contractAddress : null, "valid-address");
  // The public helpers also accept assets directly, rather than only parsed registries.
  const direct = [{ symbol: "ABC", displayName: "ABC", coingeckoId: null, tokens: payload[0].tokens }];
  assert.equal(resolveToken(direct, "ABC", "solana").status, "missing");
  const preferredDirect = resolvePreferred(direct, "ABC");
  assert.equal(preferredDirect.status === "found" ? preferredDirect.contractAddress : null, "valid-address");
  const overrideDirect = resolveWithOverrides(direct, "ABC", undefined, { ABC: "solana" });
  assert.equal(overrideDirect.status === "found" ? overrideDirect.contractAddress : null, "valid-address");
});

test("AUD-144: GoPlus holder counts accept only nonnegative safe integers", async (t) => {
  for (const [input, expected] of [
    [null, null], [undefined, null], ["", null], [" ", null], [-1, null], [1.5, null], ["1.5", null],
    [2 ** 53, null], ["9007199254740992", null], ["1e2", null], ["10\n", null], [true, null],
    ["abc", null], [0, 0], ["0", 0], ["123", 123], [123, 123],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  ] as const) {
    const venue = new GoPlusVenue({
      fetch: async () => Response.json({ synthetic: true, result: { m: { holder_count: input } } }),
    });
    const result = await venue.tokenSecurity("m");
    assert.notEqual(result, null);
    assert.equal(result?.holderCount, expected, "holder_count " + String(input));
  }
  // CLAUDE-decoders-011: an absent or malformed transfer fee or hook is unknown (null).
  // Only an observed empty value means "none", and an observed value is kept as reported.
  const revoked = { status: "0", authority: [] };
  const read = async (fields: Record<string, unknown>) => {
    const venue = new GoPlusVenue({
      fetch: async () => Response.json({ synthetic: true, result: { m: {
        mintable: revoked, freezable: revoked, closable: revoked, balance_mutable_authority: revoked,
        trusted_token: 1, ...fields,
      } } }),
    });
    const result = await venue.tokenSecurity("m");
    assert.ok(result !== null && result !== undefined);
    return result;
  };
  const absent = await read({});
  assert.equal(absent.transferFee, null);
  assert.equal(absent.transferHook, null);
  for (const malformed of [null, "", "fee", 0, 1, true, []]) {
    assert.equal((await read({ transfer_fee: malformed })).transferFee, null, "transfer_fee " + JSON.stringify(malformed));
  }
  for (const malformed of [null, "", "hook", 0, 1, true, {}, { length: 1 }]) {
    assert.equal((await read({ transfer_hook: malformed })).transferHook, null, "transfer_hook " + JSON.stringify(malformed));
  }
  const none = await read({ transfer_fee: {}, transfer_hook: [] });
  assert.deepEqual(none.transferFee, {});
  assert.deepEqual(none.transferHook, []);
  assert.deepEqual(securityFactors(none).map(({ id, severity }) => [id, severity]), [
    ["mint-authority", 0], ["freeze-authority", 0], ["close-authority", 0], ["balance-authority", 0],
  ]);
  const fee = { synthetic: true, rate: "1" };
  const hook = [{ synthetic: true, address: "hook-program" }];
  const present = await read({ transfer_fee: fee, transfer_hook: hook });
  assert.deepEqual(present.transferFee, fee);
  assert.deepEqual(present.transferHook, hook);
  assert.deepEqual(securityFactors(present).slice(4).map(({ id, severity }) => [id, severity]), [
    ["transfer-fee", 0.5], ["transfer-hook", 0.7],
  ]);

  // venue-fee-live-read: the same rule for venue fee configs. An unread fee is "unknown", never 0 (F5).
  // Each assertion names the mutation of src/venue-fee-configs.ts that makes it fail.
  await t.test("venue fee configs: sizes and Anchor discriminators match the account names", () => {
    // Mutation: a kind added, dropped or renamed in either table.
    assert.deepEqual(Object.keys(VENUE_FEE_ACCOUNTS), FEE_KINDS);
    assert.deepEqual(Object.keys(VENUE_FEE_FIELD_NAMES), FEE_KINDS);
    const sizes = [1_048, 328, 1_112, 371, 944, 236];
    for (const [index, kind] of FEE_KINDS.entries()) {
      const spec = VENUE_FEE_ACCOUNTS[kind];
      // Mutation: a discriminator that is not the first 8 bytes of sha256("account:" + account name).
      assert.equal(spec.discriminator, createHash("sha256").update("account:" + spec.account).digest("hex").slice(0, 16), kind);
      // Mutation: any other size constant. The recorded accounts have exactly these lengths.
      assert.equal(spec.size, sizes[index], kind);
      assert.ok(Object.isFrozen(spec) && Object.isFrozen(VENUE_FEE_FIELD_NAMES[kind]), kind + " frozen");
    }
    assert.ok(Object.isFrozen(VENUE_FEE_ACCOUNTS) && Object.isFrozen(VENUE_FEE_FIELD_NAMES));
  });

  await t.test("venue fee configs: recorded devnet bytes decode to the values read", () => {
    assert.equal(FEE_DEVNET.recorded, true);
    assert.equal(FEE_DEVNET.synthetic, false);
    assert.equal(FEE_DEVNET.cluster, "devnet");
    assert.equal(FEE_DEVNET.commitment, "finalized");
    assert.deepEqual(FEE_DEVNET.accounts.map((entry) => entry.id).sort(), Object.keys(FEE_RECORDED).sort());
    for (const entry of FEE_DEVNET.accounts) {
      const bytes = feeBytes(entry.dataHex);
      // Mutation of the fixture: bytes edited after recording, or a redaction reaching fee bytes.
      assert.equal(feeSha256(bytes), entry.storedSha256 ?? entry.dataSha256, entry.id + " digest");
      assert.equal(bytes.length, entry.dataLength, entry.id + " length");
      assert.equal(entry.programId, FEE_DEVNET_OWNER[entry.kind], entry.id + " owner");
      assert.equal(entry.finality, "finalized", entry.id);
      assert.ok(Number.isSafeInteger(entry.slot) && entry.slot > 0, entry.id + " slot");
      assert.match(entry.observedAt, /^2026-12-17T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u, entry.id);
      // Mutation: a field read at a wrong offset or width, or a fee held as a constant.
      assert.deepEqual(decodeFees(entry.kind, bytes), FEE_RECORDED[entry.id], entry.id);
    }
    for (const entry of FEE_DEVNET.accounts.filter((item) => item.redacted)) {
      // Platform name, web and img text (bytes 112 to 688) is stored as zeros, and both digests are kept.
      assert.deepEqual([entry.redacted?.from, entry.redacted?.to], [112, 688], entry.id);
      assert.ok(feeBytes(entry.dataHex).subarray(112, 688).every((byte) => byte === 0), entry.id + " redacted text");
      assert.notEqual(entry.storedSha256, entry.dataSha256, entry.id);
    }
  });

  await t.test("venue fee configs: each decoded field reads its own bytes", () => {
    for (const kind of FEE_KINDS) {
      const base = feeProbeBase(kind);
      const before = decodeFees(kind, base);
      const fields = FEE_SYNTHETIC.layouts[kind].fields;
      // Mutation: a decoded field with no probe row, so its offset would go unproven.
      assert.deepEqual(leafPaths(before).sort(), fields.map((entry) => entry.field).sort(), kind + " probe coverage");
      for (const entry of fields) {
        const trials: [unknown, (bytes: Uint8Array) => void][] = [];
        if (entry.type === "address") {
          const raw = Uint8Array.from({ length: 32 }, (_, index) => 0xc0 + index);
          trials.push([encodeBase58(raw), (bytes) => bytes.set(raw, entry.offset)]);
        } else if (entry.values) {
          for (const value of entry.probe ?? entry.values) trials.push([value, (bytes) => { bytes[entry.offset] = value; }]);
        } else {
          const width = entry.type;
          trials.push([FEE_SENTINEL[width], (bytes) => writeLe(bytes, entry.offset, FEE_WIDTH[width], FEE_SENTINEL[width])]);
        }
        for (const [value, write] of trials) {
          const bytes = base.slice();
          write(bytes);
          // Mutation: the field read at another offset or width, or another field reading it.
          assert.deepEqual(decodeFees(kind, bytes), withField(before, entry.field, value), kind + " " + entry.field + " at " + entry.offset);
        }
      }
    }
  });

  await t.test("venue fee configs: bytes outside the fee fields do not change a reading", () => {
    for (const kind of FEE_KINDS) {
      const base = feeProbeBase(kind);
      const used = new Uint8Array(base.length).fill(1, 0, 8);
      for (const entry of FEE_SYNTHETIC.layouts[kind].fields) {
        used.fill(1, entry.offset, entry.offset + (entry.type === "address" ? 32 : FEE_WIDTH[entry.type]));
      }
      const noisy = base.map((byte, at) => (used[at] === 1 ? byte : 0x5a));
      // Mutation: a decoder that reads a byte outside its listed fields, such as padding or platform text.
      assert.deepEqual(decodeFees(kind, noisy), decodeFees(kind, base), kind);
    }
  });

  await t.test("venue fee configs: DAMM v2 rate limiter and market-cap base fees", () => {
    for (const [kind, at] of [["damm-v2-config", 72], ["damm-v2-pool", 8]] as const) {
      const bytes = feeProbeBase(kind);
      const cliffFeeNumerator = (decodeFees(kind, bytes).baseFee as Fields).cliffFeeNumerator;
      writeLe(bytes, at + 14, 2, 0x1234n);
      writeLe(bytes, at + 16, 4, 0x5678_9abcn);
      writeLe(bytes, at + 20, 4, 0x0fed_cba9n);
      writeLe(bytes, at + 24, 8, 0x1122_3344_5566_7788n);
      const read = (mode: number) => {
        bytes[at + 8] = mode;
        return decodeFees(kind, bytes).baseFee;
      };
      // Mutation: rate-limiter fields read at other offsets (DAMM:base_fee/fee_rate_limiter.rs:57-60).
      assert.deepEqual(read(2), {
        baseFeeMode: 2, cliffFeeNumerator, feeIncrementBps: 0x1234n, maxLimiterDuration: 0x5678_9abcn, maxFeeBps: 0x0fed_cba9n,
        referenceAmount: 0x1122_3344_5566_7788n,
      }, kind + " mode 2");
      for (const mode of [3, 4]) {
        // Mutation: market-cap scheduler fields read at other offsets (DAMM:base_fee/fee_market_cap_scheduler.rs:60-63).
        assert.deepEqual(read(mode), {
          baseFeeMode: mode, cliffFeeNumerator, numberOfPeriod: 0x1234n, sqrtPriceStepBps: 0x5678_9abcn,
          schedulerExpirationDuration: 0x0fed_cba9n, reductionFactor: 0x1122_3344_5566_7788n,
        }, kind + " mode " + mode);
      }
      for (const mode of [0, 1]) {
        // Mutation: period_frequency read as a u32; it is the u64 at +16 (DAMM:base_fee/fee_time_scheduler.rs:58).
        assert.deepEqual(read(mode), {
          baseFeeMode: mode, cliffFeeNumerator, numberOfPeriod: 0x1234n, periodFrequency: 0x0fed_cba9_5678_9abcn,
          reductionFactor: 0x1122_3344_5566_7788n,
        }, kind + " mode " + mode);
      }
    }
  });

  await t.test("venue fee configs: DBC buffers rebuild from the report values", () => {
    assert.equal(FEE_SYNTHETIC.synthetic, true);
    assert.equal(FEE_SYNTHETIC.recorded, false);
    const layout = FEE_SYNTHETIC.layouts["dbc-pool-config"].fields;
    assert.deepEqual(FEE_SYNTHETIC.dbcPoolConfigs.map((sample) => sample.id), [
      "dbc-pool-config-48yNN4-report", "dbc-pool-config-13Q8Ba-report", "dbc-pool-config-all-fields-distinct",
    ]);
    for (const sample of FEE_SYNTHETIC.dbcPoolConfigs) {
      assert.equal(sample.synthetic, true, sample.id);
      const built = new Uint8Array(VENUE_FEE_ACCOUNTS["dbc-pool-config"].size);
      built.set(feeBytes(VENUE_FEE_ACCOUNTS["dbc-pool-config"].discriminator), 0);
      let expected: Fields = {};
      for (const entry of layout) {
        const raw = pathValue(sample.values, entry.field);
        const typed = entry.type === "address" || entry.values ? raw : BigInt(raw as string);
        expected = withField(expected, entry.field, typed);
        if (entry.type === "address") built.set(decodeBase58(raw as string), entry.offset);
        else writeLe(built, entry.offset, FEE_WIDTH[entry.type], BigInt(raw as string | number));
      }
      for (const entry of sample.context) {
        if (entry.type === "address") built.set(decodeBase58(String(entry.value)), entry.offset);
        else writeLe(built, entry.offset, FEE_WIDTH[entry.type], BigInt(entry.value));
      }
      // Mutation (of the fixture): stored bytes that are not the layout table applied to the listed values.
      assert.equal(feeHex(built), sample.dataHex, sample.id + " bytes");
      assert.equal(feeSha256(built), sample.dataSha256, sample.id + " digest");
      // Mutation: any DBC fee field decoded at an offset other than the IDL walk's.
      assert.deepEqual(decodeFees("dbc-pool-config", built), expected, sample.id);
    }
    // The two report rows differ in the creator's trading share: 0% on 48yNN4, 100% on 13Q8Ba (MR section 2.2).
    const share = (id: string) => decodeDbcPoolConfigFees(feeBytes(
      FEE_SYNTHETIC.dbcPoolConfigs.find((sample) => sample.id === id)?.dataHex ?? "",
    )).creatorTradingFeePercentage;
    assert.deepEqual([share("dbc-pool-config-48yNN4-report"), share("dbc-pool-config-13Q8Ba-report")], [0n, 100n]);
  });

  await t.test("venue fee configs: wrong length, discriminator or enum byte is refused", () => {
    for (const kind of FEE_KINDS) {
      const base = feeProbeBase(kind);
      const decode = (bytes: Uint8Array) => decodeFees(kind, bytes);
      // Mutation: a length check that accepts shorter, longer or empty data.
      refusedFee(() => decode(base.subarray(0, base.length - 1)), "size", kind + " short");
      refusedFee(() => decode(Uint8Array.from([...base, 0])), "size", kind + " long");
      refusedFee(() => decode(new Uint8Array(0)), "size", kind + " empty");
      for (let at = 0; at < 8; at += 1) {
        const bytes = base.slice();
        bytes[at] ^= 0xff;
        // Mutation: a discriminator check that skips one of its 8 bytes.
        refusedFee(() => decode(bytes), "discriminator", kind + " discriminator byte " + at);
      }
      for (const other of FEE_KINDS.filter((item) => item !== kind)) {
        const bytes = base.slice();
        bytes.set(feeBytes(VENUE_FEE_ACCOUNTS[other].discriminator), 0);
        // Mutation: a decoder that accepts another account type at this length.
        refusedFee(() => decode(bytes), "discriminator", kind + " with the " + other + " discriminator");
      }
      // Mutation: a plain array or hex string accepted as account data.
      refusedFee(() => decode([...base] as unknown as Uint8Array), "bytes", kind + " array");
      refusedFee(() => decode(feeHex(base) as unknown as Uint8Array), "bytes", kind + " string");
      for (const entry of FEE_SYNTHETIC.layouts[kind].fields.filter((item) => item.values)) {
        for (const value of [Math.max(...(entry.values ?? [])) + 1, 255]) {
          const bytes = base.slice();
          bytes[entry.offset] = value;
          // Mutation: an enum or flag byte accepted that the pinned program does not define.
          refusedFee(() => decode(bytes), "value", kind + " " + entry.field + " " + value);
        }
      }
      // Mutation: ignoring byteOffset, as new DataView(data.buffer) does, misreads a view into a larger buffer.
      const padded = new Uint8Array(base.length + 7);
      padded.set(base, 3);
      assert.deepEqual(decode(padded.subarray(3, 3 + base.length)), decode(base), kind + " view at byte offset 3");
      assert.deepEqual(decode(Buffer.from(base)), decode(base), kind + " Buffer");
    }
  });

  await t.test("venue fee configs: undefined bytes are unknown and read bytes carry their slot", () => {
    for (const kind of FEE_KINDS) {
      const names: string[] = [...VENUE_FEE_FIELD_NAMES[kind]];
      for (const slot of [undefined, 533_980_491, -1]) {
        const unknown = observeVenueFees(kind, undefined, slot) as Fields;
        // Mutation: a missing read giving 0, a default, a partial field list, or a result that depends on the slot.
        assert.deepEqual(Object.keys(unknown), names, kind + " unknown fields");
        for (const name of names) assert.deepEqual(unknown[name], { state: "unknown" }, kind + " " + name);
        assert.ok(Object.isFrozen(unknown), kind + " frozen");
      }
      const base = feeProbeBase(kind);
      const decoded = decodeFees(kind, base);
      // Mutation: a field list that is out of step with what the decoder builds.
      assert.deepEqual(Object.keys(decoded), names, kind + " decoder fields");
      // Mutation: a reading that drops the slot, alters the value, or omits a field.
      assert.deepEqual(observeVenueFees(kind, base, 533_980_491), Object.fromEntries(names.map((name) => [
        name, { state: "observed", value: decoded[name], slot: 533_980_491 },
      ])), kind + " observed");
      for (const slot of [0, Number.MAX_SAFE_INTEGER]) {
        assert.deepEqual((observeVenueFees(kind, base, slot) as Fields)[names[0]], { state: "observed", value: decoded[names[0]], slot });
      }
      for (const slot of [undefined, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "1" as unknown as number]) {
        // Mutation: a reading kept with a missing, negative, fractional, unsafe or non-number slot value.
        refusedFee(() => observeVenueFees(kind, base, slot), "slot", kind + " slot " + String(slot));
      }
      // Mutation: malformed bytes reported as unknown instead of refused.
      refusedFee(() => observeVenueFees(kind, base.subarray(1), 1), "size", kind + " malformed");
    }
    for (const kind of ["dbc", "toString", "__proto__", "constructor", undefined]) {
      // Mutation: an unknown kind, or a key inherited from Object.prototype, accepted as a kind.
      refusedFee(() => observeVenueFees(kind as unknown as VenueFeeAccountKind, undefined, undefined), "kind", "kind " + String(kind));
    }
    // An observed zero is a fact and stays distinct from unknown: the zero platform's fee rate (LD section 4).
    const zero = feeBytes(feeAccount("launchlab-platform-config-zero").dataHex);
    assert.deepEqual(observeVenueFees("launchlab-platform-config", zero, 533_980_497).feeRate, { state: "observed", value: 0n, slot: 533_980_497 });
    assert.deepEqual(observeVenueFees("launchlab-platform-config", undefined, undefined).feeRate, { state: "unknown" });
  });
});
