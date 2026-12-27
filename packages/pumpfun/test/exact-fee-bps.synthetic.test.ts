import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { concatBytes, fromHex, PublicKey } from "@bark/solana";
import { AccountDecodeError, decodeGlobalConfig } from "../src/accounts.js";
import { decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import {
  decodeCompleteEvent, decodeCreateEvent, decodePostCompleteBuyEvent, decodePumpEvent, decodeTradeEvent,
  EventDecodeError, TRADE_EVENT_V1_BODY_LENGTH,
} from "../src/events.js";
import type { VenuePause } from "../src/layout.js";
import { parsePumpLogs } from "../src/parse.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { TRADE_CAPTURE } from "./fixtures.js";
import { DRIFT_FIXTURES } from "./fixtures/decoder-drift.synthetic.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

// The trade and global records are the recorded mainnet bytes with one eight-byte word replaced, and
// the other events are zero-filled bodies. Every patched record is synthetic: no such value was observed.
// Offsets come from the layout tables in docs/pumpfun.md and events.ts, not from the decoder.
const synthetic = { synthetic: true, address: new PublicKey(DRIFT_FIXTURES.address) } as const;
const sell = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex));
const globalAccount = Buffer.from(fromHex(TRADE_CAPTURE.globalHex));
const zeroEvent = (discriminator: string, body: number) => Buffer.concat([Buffer.from(discriminator, "hex"), Buffer.alloc(body)]);
const create = zeroEvent(DISCRIMINATORS.createEvent, 264);
const complete = zeroEvent(DISCRIMINATORS.completeEvent, 136);
const postComplete = zeroEvent(DISCRIMINATORS.postCompleteBuyEvent, 232);

/** Where an event body starts, after its discriminator. */
const BODY = 8;

type Kind = "u64" | "i64";
interface Field { readonly name: string; readonly label: string; readonly offset: number; readonly kind: Kind }
interface Row {
  readonly bytes: Buffer;
  readonly decode: (data: Uint8Array) => object;
  readonly error: typeof EventDecodeError | typeof AccountDecodeError;
  readonly fields: readonly Field[];
}

const field = (name: string, label: string, offset: number, kind: Kind): Field => ({ name, label, offset, kind });

/** Every decoded word that becomes a public `number`, by record. */
const RECORDS: Readonly<Record<string, Row>> = {
  TradeEvent: {
    bytes: sell, decode: decodeTradeEvent, error: EventDecodeError,
    fields: [
      field("timestamp", "TradeEvent timestamp", BODY + 81, "i64"),
      field("feeBasisPoints", "TradeEvent fee_basis_points", BODY + 153, "u64"),
      field("creatorFeeBasisPoints", "TradeEvent creator_fee_basis_points", BODY + 201, "u64"),
      field("lastUpdateTimestamp", "TradeEvent last_update_timestamp", BODY + 242, "i64"),
      field("cashbackFeeBasisPoints", "TradeEvent cashback_fee_basis_points", BODY + 259, "u64"),
      field("buybackFeeBasisPoints", "TradeEvent buyback_fee_basis_points", BODY + 275, "u64"),
      field("holderRewardsBps", "TradeEvent holder_rewards_bps", BODY + 351, "u64"),
    ],
  },
  CreateEvent: {
    bytes: create, decode: decodeCreateEvent, error: EventDecodeError,
    fields: [field("timestamp", "CreateEvent timestamp", BODY + 140, "i64")],
  },
  CompleteEvent: {
    bytes: complete, decode: decodeCompleteEvent, error: EventDecodeError,
    fields: [field("timestamp", "CompleteEvent timestamp", BODY + 96, "i64")],
  },
  PostCompleteBuyEvent: {
    bytes: postComplete, decode: decodePostCompleteBuyEvent, error: EventDecodeError,
    fields: [field("timestamp", "PostCompleteBuyEvent timestamp", BODY + 128, "i64")],
  },
  Global: {
    bytes: globalAccount, decode: data => decodeGlobalConfig(synthetic.address, data), error: AccountDecodeError,
    fields: [
      field("feeBasisPoints", "Global account fee_basis_points", 105, "u64"),
      field("creatorFeeBasisPoints", "Global account creator_fee_basis_points", 154, "u64"),
      field("buybackBasisPoints", "Global account buyback_basis_points", 997, "u64"),
    ],
  },
};

// Written as literals, so the expected number never goes through the conversion under test.
const SAFE: Readonly<Record<Kind, ReadonlyArray<readonly [bigint, number]>>> = {
  u64: [[0n, 0], [1n, 1], [10_000n, 10_000], [9_007_199_254_740_991n, Number.MAX_SAFE_INTEGER]],
  i64: [[0n, 0], [-1n, -1], [1_794_147_030n, 1_794_147_030],
    [9_007_199_254_740_991n, Number.MAX_SAFE_INTEGER], [-9_007_199_254_740_991n, Number.MIN_SAFE_INTEGER]],
};
const UNSAFE: Readonly<Record<Kind, readonly bigint[]>> = {
  u64: [2n ** 53n, 2n ** 53n + 1n, 2n ** 63n, 2n ** 64n - 1n],
  i64: [2n ** 53n, 2n ** 53n + 1n, 2n ** 63n - 1n, -(2n ** 53n), -(2n ** 53n) - 1n, -(2n ** 63n)],
};

function withWord(bytes: Uint8Array, offset: number, value: bigint): Buffer {
  const copy = Buffer.from(bytes);
  copy.writeBigUInt64LE(BigInt.asUintN(64, value), offset);
  return copy;
}

/** The exact refusal: its class, the field it names and the undamaged integer. */
const refusal = (error: typeof EventDecodeError | typeof AccountDecodeError, label: string, value: bigint) =>
  (thrown: unknown): boolean => thrown instanceof error && thrown.message === `${label} is not a safe integer: ${value}`;

describe("synthetic exact fee rates and timestamps", () => {
  for (const [record, { bytes, decode, error, fields }] of Object.entries(RECORDS)) {
    it(`${record}: a safe word decodes to its exact number and changes no other field`, () => {
      assert.equal(synthetic.synthetic, true);
      const before = decode(bytes);
      for (const { name, offset, kind } of fields) {
        for (const [value, expected] of SAFE[kind]) {
          assert.deepEqual(decode(withWord(bytes, offset, value)), { ...before, [name]: expected }, `${name} ${value}`);
        }
      }
    });

    it(`${record}: an unsafe word is refused with the record's decode error`, () => {
      for (const { label, offset, kind } of fields) {
        for (const value of UNSAFE[kind]) {
          const patched = withWord(bytes, offset, value);
          assert.throws(() => decode(patched), refusal(error, label, value), `${label} ${value}`);
          if (error === EventDecodeError) {
            assert.throws(() => decodePumpEvent(patched), refusal(error, label, value), `dispatched ${label} ${value}`);
          }
        }
      }
    });
  }

  it("keeps the recorded rates and times", () => {
    const trade = decodeTradeEvent(sell);
    assert.ok(trade.layout !== "v1");
    assert.deepEqual(
      [trade.timestamp, trade.feeBasisPoints, trade.creatorFeeBasisPoints, trade.cashbackFeeBasisPoints, trade.buybackFeeBasisPoints],
      [1_794_147_029, 95, 30, 0, 5_000],
    );
    const config = decodeGlobalConfig(synthetic.address, globalAccount);
    assert.deepEqual([config.feeBasisPoints, config.creatorFeeBasisPoints, config.buybackBasisPoints], [95, 5, 5_000]);
  });

  it("leaves amounts, reserves and bigint rates exact at the top of the u64 range", () => {
    const top = 2n ** 64n - 1n;
    const cases: ReadonlyArray<readonly [Buffer, (data: Uint8Array) => object, ReadonlyArray<readonly [string, number]>]> = [
      [sell, decodeTradeEvent, [
        ["solAmount", BODY + 32], ["tokenAmount", BODY + 40], ["virtualSolReserves", BODY + 89], ["realTokenReserves", BODY + 113],
        ["fee", BODY + 161], ["creatorFee", BODY + 209], ["cashback", BODY + 267], ["buybackFee", BODY + 283], ["holderRewards", BODY + 359],
      ]],
      [create, decodeCreateEvent, [["virtualTokenReserves", BODY + 148], ["creatorFeeBps", BODY + 254]]],
      [postComplete, decodePostCompleteBuyEvent, [["baseOut", BODY + 136], ["feeBasisPoints", BODY + 152], ["creatorFeeBasisPoints", BODY + 168]]],
      [globalAccount, data => decodeGlobalConfig(synthetic.address, data), [["tokenTotalSupply", 97], ["poolMigrationFee", 146], ["maxConfigurableCreatorFeeBps", 1046]]],
    ];
    for (const [bytes, decode, words] of cases) {
      const before = decode(bytes);
      for (const [name, offset] of words) {
        assert.deepEqual(decode(withWord(bytes, offset, top)), { ...before, [name]: top }, name);
      }
    }
  });

  it("v1 trade: the timestamp is checked, while rates it never reports refuse nothing", () => {
    const v1 = sell.subarray(0, BODY + TRADE_EVENT_V1_BODY_LENGTH);
    const before = decodeTradeEvent(v1);
    assert.equal(before.layout, "v1");
    const label = "TradeEvent timestamp";
    assert.throws(() => decodeTradeEvent(withWord(v1, BODY + 81, 2n ** 53n)), refusal(EventDecodeError, label, 2n ** 53n));
    for (const offset of [BODY + 153, BODY + 201]) {
      assert.deepEqual(decodeTradeEvent(withWord(v1, offset, 2n ** 64n - 1n)), before);
    }
  });

  it("an unsafe event in a batch is counted as unreadable and its neighbours survive", () => {
    const line = (bytes: Uint8Array) => "Program data: " + Buffer.from(bytes).toString("base64");
    for (const damaged of [withWord(sell, BODY + 153, 2n ** 53n + 1n), withWord(sell, BODY + 81, 2n ** 53n + 1n)]) {
      const logs = syntheticPumpTrace.frame(line(sell), line(damaged), line(sell));
      const decoded = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: logs } });
      assert.deepEqual([decoded.trades.length, decoded.unreadable], [2, 1]);
      const parsed = parsePumpLogs(logs, { signature: "synthetic", slot: 1 });
      assert.deepEqual([parsed.trades.length, parsed.unreadable], [2, 1]);
    }
  });
});

// Owner pick A8 (8 Dec 2026): drift on a mainnet read pauses the venue, whatever bytes now sit in the rate slots.
describe("synthetic unsafe global rate on the A8 read path", () => {
  const unsafe = 2n ** 64n - 1n;
  const rateRefusal = refusal(AccountDecodeError, "Global account fee_basis_points", unsafe);
  const drifted = withWord(concatBytes(DRIFT_FIXTURES.newGlobal, Uint8Array.of(0xab)), 105, unsafe);
  const known = withWord(globalAccount, 105, unsafe);

  it("a drifted account still pauses the venue on mainnet", () => {
    const pausedVenues: { pumpfun?: VenuePause } = {};
    const paused = (error: unknown) =>
      error instanceof AccountDecodeError && error.message === "pump.fun unavailable: venue program changed";
    assert.throws(() => decodeGlobalConfig(synthetic.address, drifted, { network: "mainnet", pausedVenues }), paused);
    assert.deepEqual(pausedVenues.pumpfun?.evidence, { kind: "account", address: synthetic.address.toBase58() });
    // The pause outranks the rate: a known layout read later reports the pause too.
    assert.throws(() => decodeGlobalConfig(synthetic.address, known, { network: "mainnet", pausedVenues }), paused);
  });

  it("without drift, or off mainnet, only the rate is refused and nothing is paused", () => {
    const pausedVenues: { pumpfun?: VenuePause } = {};
    assert.throws(() => decodeGlobalConfig(synthetic.address, known, { network: "mainnet", pausedVenues }), rateRefusal);
    assert.throws(() => decodeGlobalConfig(synthetic.address, drifted, { network: "devnet", pausedVenues }), rateRefusal);
    assert.throws(() => decodeGlobalConfig(synthetic.address, drifted), rateRefusal);
    assert.deepEqual(pausedVenues, {});
  });
});
