import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  decodeDammV2ConfigFees, observeVenueFees, VENUE_FEE_FIELD_NAMES, VenueFeeConfigError,
  type FeeReading, type VenueFeeAccountKind,
} from "../src/venue-fee-configs.js";

// venue-fee-config-type1-unavailable (#326 follow-up).
// A type-1 (dynamic) DAMM v2 Config holds no pool fees.
// The program writes no fee into it (DAMM:state/config.rs:326-336).
// Each pool made from it stores its own fees.
// So its fee fields read "unavailable", never an observed 0.
// Each has a reason and points to the DAMM v2 Pool.
// A static config (type 0) reads exactly as before.
// Recorded bytes: venue-fee-configs.devnet.json (devnet, finalized, 17 Dec 2026).
// Synthetic buffers change one recorded byte, and their comments say so.
// Each assertion names the mutation that makes it fail.

interface RecordedAccount {
  id: string;
  kind: VenueFeeAccountKind;
  slot: number;
  dataSha256: string;
  storedSha256?: string;
  dataHex: string;
}
const DEVNET = JSON.parse(readFileSync(new URL("../../test/fixtures/venue-fee-configs.devnet.json", import.meta.url), "utf8")) as {
  recorded: boolean; synthetic: boolean; cluster: string; commitment: string; accounts: RecordedAccount[];
};
const SYNTHETIC = JSON.parse(readFileSync(new URL("../../test/fixtures/venue-fee-configs.synthetic.json", import.meta.url), "utf8")) as {
  synthetic: boolean; dbcPoolConfigs: { id: string; synthetic: boolean; dataHex: string; dataSha256: string }[];
};

type Readings = Record<string, FeeReading<unknown>>;

/** config_type of a DAMM v2 Config (DAMM:state/config.rs:194). */
const TYPE_AT = 202;
/** Devnet dynamic config, index 20006: type byte 1 and no fee bytes set. */
const DYNAMIC = "damm-v2-config-customizable";
/** Devnet static config, index 20000, with a 25 bps cliff. */
const STATIC = "damm-v2-config-fixed-bps-25";
/** Devnet DAMM v2 Pool of WSOL and devnet USDC. A pool does not record its config, so it stands for any pool. */
const POOL = "damm-v2-pool-wsol-usdc-customizable";
const CREATOR = "set by the pool creator";
const PROGRAM = "set by the program for each pool";
/**
 * Every DAMM v2 Config field except configType, with the reason its reading must carry.
 * The creator's parameters set four of them.
 * The protocol and referral percents are program constants (DAMM:params/fee_parameters.rs:96-97).
 */
const WITHHELD: Readonly<Record<string, string>> = {
  baseFee: CREATOR,
  dynamicFee: CREATOR,
  protocolFeePercent: PROGRAM,
  referralFeePercent: PROGRAM,
  compoundingFeeBps: CREATOR,
  collectFeeMode: CREATOR,
};
const NO_PERIODS = { numberOfPeriod: 0n, periodFrequency: 0n, reductionFactor: 0n };

function hexBytes(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

/** A recorded account's bytes and read slot, after a digest check. An edited fixture fails here first. */
function recorded(id: string): { bytes: Uint8Array; slot: number } {
  const entry = DEVNET.accounts.find((item) => item.id === id);
  assert.ok(entry, "fixture " + id);
  const bytes = hexBytes(entry.dataHex);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.storedSha256 ?? entry.dataSha256, id + " digest");
  return { bytes, slot: entry.slot };
}

function readConfig(bytes: Uint8Array | undefined, slot: number | undefined): Readings {
  return observeVenueFees("damm-v2-config", bytes, slot) as Readings;
}

/** What a type-1 config must read. Each fee field is withheld with its reason. configType is observed as 1. */
function unavailableAt(slot: number): Readings {
  return {
    ...Object.fromEntries(Object.entries(WITHHELD).map(([name, reason]) => [
      name, { state: "unavailable", reason, readFrom: "damm-v2-pool", slot },
    ])),
    configType: { state: "observed", value: 1, slot },
  } as Readings;
}

function observedAt(slot: number, values: Record<string, unknown>): Readings {
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { state: "observed", value, slot }])) as Readings;
}

function refused(run: () => unknown, code: string, label: string): void {
  assert.throws(run, (error: unknown) => error instanceof VenueFeeConfigError && error.code === code, label);
}

test("type 1: the recorded dynamic config reads unavailable, never 0 bps", () => {
  assert.equal(DEVNET.recorded, true);
  assert.equal(DEVNET.cluster, "devnet");
  const { bytes, slot } = recorded(DYNAMIC);
  // The program wrote this dynamic config: type byte 1, fee bytes all 0.
  assert.equal(bytes[TYPE_AT], 1);
  assert.ok(bytes.subarray(72, TYPE_AT).every((byte) => byte === 0), "bytes 72 to 201 are 0");
  const reading = readConfig(bytes, slot);
  // Mutation: the type-1 branch removed (the #326 finding: observed 0).
  assert.deepEqual(reading, unavailableAt(slot));
  // Mutation: a field dropped, added or moved.
  assert.deepEqual(Object.keys(reading), [...VENUE_FEE_FIELD_NAMES["damm-v2-config"]]);
  for (const [name, field] of Object.entries(reading)) {
    // Mutation: a withheld field with a value, or an unfrozen reading.
    assert.equal(Object.hasOwn(field, "value"), name === "configType", name + " value key");
    assert.ok(Object.isFrozen(field), name + " frozen");
  }
  assert.ok(Object.isFrozen(reading), "readings frozen");
});

test("type 1 withholds non-zero fee bytes too (synthetic)", () => {
  const { bytes, slot } = recorded(STATIC);
  const dynamicType = bytes.slice();
  dynamicType[TYPE_AT] = 1; // synthetic: static 25 bps fee bytes, dynamic type byte
  // The decoder still returns the stored bytes. Only the reading withholds them.
  assert.equal(decodeDammV2ConfigFees(dynamicType).baseFee.cliffFeeNumerator, 2_500_000n);
  // Mutation: withholding keyed on zero values, not on the type byte.
  assert.deepEqual(readConfig(dynamicType, slot), unavailableAt(slot));
});

test("type 0: static configs stay observed, a zero fee included", () => {
  const { bytes, slot } = recorded(STATIC);
  // Values read separately from the recorded bytes, as in AUD-144: a 25 bps cliff and the dynamic fee on.
  // Mutation: a static config withheld, or any field read differently.
  assert.deepEqual(readConfig(bytes, slot), observedAt(slot, {
    baseFee: { baseFeeMode: 0, cliffFeeNumerator: 2_500_000n, ...NO_PERIODS },
    dynamicFee: {
      initialized: 1, maxVolatilityAccumulator: 14_460_000n, variableFeeControl: 239n, binStep: 1n, filterPeriod: 10n,
      decayPeriod: 120n, reductionFactor: 5_000n,
    },
    protocolFeePercent: 20n, referralFeePercent: 20n, compoundingFeeBps: 0n, collectFeeMode: 1, configType: 0,
  }));
  const dynamic = recorded(DYNAMIC);
  const staticType = dynamic.bytes.slice();
  staticType[TYPE_AT] = 0; // synthetic: dynamic zero fee bytes, static type byte
  // A static type reads observed whatever it stores, 0 included. Mutation: withholding keyed on zero values.
  assert.deepEqual(readConfig(staticType, dynamic.slot), observedAt(dynamic.slot, {
    baseFee: { baseFeeMode: 0, cliffFeeNumerator: 0n, ...NO_PERIODS },
    dynamicFee: {
      initialized: 0, maxVolatilityAccumulator: 0n, variableFeeControl: 0n, binStep: 0n, filterPeriod: 0n,
      decayPeriod: 0n, reductionFactor: 0n,
    },
    protocolFeePercent: 0n, referralFeePercent: 0n, compoundingFeeBps: 0n, collectFeeMode: 0, configType: 0,
  }));
});

test("bad type bytes, bad slots and missing reads are never unavailable", () => {
  const { bytes, slot } = recorded(DYNAMIC);
  for (const type of [2, 255]) {
    const undefinedType = bytes.slice();
    undefinedType[TYPE_AT] = type; // synthetic: a type byte the pinned program does not define
    // Mutation: an undefined type byte read as dynamic or static.
    refused(() => readConfig(undefinedType, slot), "value", "type byte " + String(type));
  }
  for (const badSlot of [undefined, -1, 1.5, Number.NaN]) {
    // Mutation: no slot check on the dynamic path.
    refused(() => readConfig(bytes, badSlot), "slot", "slot " + String(badSlot));
  }
  // Mutation: short dynamic config bytes read as withheld, not refused.
  refused(() => readConfig(bytes.subarray(0, bytes.length - 1), slot), "size", "327 bytes");
  // No bytes: every field is unknown, configType included (F5).
  const unread = readConfig(undefined, undefined);
  for (const name of VENUE_FEE_FIELD_NAMES["damm-v2-config"]) {
    // Mutation: a missing read reported as withheld or observed.
    assert.deepEqual(unread[name], { state: "unknown" }, name);
  }
});

test("readFrom names the Pool, which observes every withheld field", () => {
  const config = recorded(DYNAMIC);
  const pool = recorded(POOL);
  const reading = readConfig(config.bytes, config.slot);
  for (const name of Object.keys(WITHHELD)) {
    const field = reading[name];
    assert.ok(field.state === "unavailable", name + " withheld");
    // Follow the pointer: the kind it names has a field of the same name, observed from the pool's own bytes.
    // Mutation: a pointer to a kind that does not hold the fee, such as the config itself.
    const there = (observeVenueFees(field.readFrom, pool.bytes, pool.slot) as Readings)[name];
    assert.equal(there.state, "observed", name + " in the pool");
  }
  // The recorded pool's own fees: a 10 bps cliff, 20% to the protocol.
  // The cliff is 1,000,000 over 1e9.
  const fees = observeVenueFees("damm-v2-pool", pool.bytes, pool.slot);
  assert.deepEqual(fees.baseFee, {
    state: "observed", value: { baseFeeMode: 0, cliffFeeNumerator: 1_000_000n, ...NO_PERIODS }, slot: pool.slot,
  });
  assert.deepEqual(fees.protocolFeePercent, { state: "observed", value: 20n, slot: pool.slot });
});

test("only the dynamic config reads unavailable among all fixtures", () => {
  assert.equal(SYNTHETIC.synthetic, true);
  const cases: [string, VenueFeeAccountKind, Uint8Array, number][] = [
    ...DEVNET.accounts.map((entry): [string, VenueFeeAccountKind, Uint8Array, number] => [
      entry.id, entry.kind, recorded(entry.id).bytes, entry.slot,
    ]),
    // Synthetic DBC buffers have no read slot: they use 0.
    ...SYNTHETIC.dbcPoolConfigs.map((sample): [string, VenueFeeAccountKind, Uint8Array, number] => [
      sample.id, "dbc-pool-config", hexBytes(sample.dataHex), 0,
    ]),
  ];
  // Seven recorded devnet accounts and three synthetic DBC buffers: every fixture of the module.
  assert.equal(cases.length, 10);
  const withheldIds: string[] = [];
  for (const [id, kind, bytes, slot] of cases) {
    const states = Object.values(observeVenueFees(kind, bytes, slot) as Readings).map((field) => field.state);
    assert.ok(states.every((state) => state === "observed" || state === "unavailable"), id);
    if (states.includes("unavailable")) withheldIds.push(id);
  }
  // Mutation: the withholding applied to another kind or to a static config, or not applied at all.
  assert.deepEqual(withheldIds, [DYNAMIC]);
});
