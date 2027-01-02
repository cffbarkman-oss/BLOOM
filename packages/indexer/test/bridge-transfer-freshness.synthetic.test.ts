/**
 * Bridge observations: which of them a recovery view may call current.
 *
 * Synthetic only. The transfers are made up and have the shape of `BridgeObservations` from @bark/lifecycle. The clock
 * is passed in. No network, no keys, no chain data, and nothing sleeps.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  bridgeTransferFreshness,
  type BridgeFreshnessUnknownReason,
  type BridgeTransferFreshness,
  type RecordedBridgeObservation,
} from "../src/bridge-transfer-freshness.js";

const NOW = Date.parse("2027-01-15T08:00:00.000Z");
const MAX_AGE = 60_000;
const LIMITS = { nowMs: NOW, maxAgeMs: MAX_AGE };

/** Every field of a `BridgeTransferIdentity`, also those that the label does not read. */
const TRANSFER = {
  provider: "debridge-dln",
  transferId: "order-1",
  sourceAsset: { kind: "chainAsset", chain: "solana:devnet", assetId: "mint-of-the-source", decimals: 6 },
  destinationAsset: { kind: "chainAsset", chain: "eip155:84532", assetId: "token-of-the-destination", decimals: 6 },
  sender: "account-of-the-sender",
  recipient: "account-of-the-recipient",
};

const at = (ms: number) => new Date(ms).toISOString();

/** An observation that looked for a payment and saw none. */
function observed(observedAt: unknown, transfer: unknown = TRANSFER) {
  return {
    status: "observed",
    value: { transfer, payment: null },
    evidence: { id: "evidence-1", source: "synthetic reader", observedAt },
  };
}

/** A real record is decoded data of any shape, so the tests pass one as unknown. */
function label(observation: unknown, limits = LIMITS, transfer: unknown = TRANSFER): BridgeTransferFreshness {
  return bridgeTransferFreshness(transfer as typeof TRANSFER, observation as RecordedBridgeObservation, limits);
}

function assertUnknown(actual: BridgeTransferFreshness, reason: BridgeFreshnessUnknownReason, maxAgeMs = MAX_AGE): void {
  assert.deepEqual(actual, { state: "unknown", reason, observedAtMs: null, ageMs: null, maxAgeMs });
}

describe("the age of a bridge observation", () => {
  test("a recent observation is fresh", () => {
    assert.deepEqual(label(observed("2027-01-15T07:59:30.250Z")),
      { state: "fresh", reason: null, observedAtMs: NOW - 29_750, ageMs: 29_750, maxAgeMs: MAX_AGE });
  });

  test("an old observation is stale and keeps its age", () => {
    assert.deepEqual(label(observed("2027-01-15T07:00:00Z")),
      { state: "stale", reason: null, observedAtMs: NOW - 3_600_000, ageMs: 3_600_000, maxAgeMs: MAX_AGE });
    assert.equal(label(observed("2017-01-15T07:00:00Z")).state, "stale");
  });

  test("the limit itself is fresh and one millisecond more is stale", () => {
    assert.equal(label(observed(at(NOW - MAX_AGE))).state, "fresh");
    assert.equal(label(observed(at(NOW - MAX_AGE - 1))).state, "stale");
  });

  test("a limit of zero leaves only the present millisecond", () => {
    const limits = { nowMs: NOW, maxAgeMs: 0 };
    assert.equal(label(observed(at(NOW)), limits).state, "fresh");
    assert.equal(label(observed(at(NOW - 1)), limits).state, "stale");
  });

  test("one recorded observation goes from unknown to fresh to stale as the clock runs, and never back", () => {
    const record = observed(at(NOW));
    const states = Array.from({ length: 9 }, (_, step) => label(record, { nowMs: NOW - 2 + step, maxAgeMs: 3 }).state);
    assert.deepEqual(states, ["unknown", "unknown", "fresh", "fresh", "fresh", "fresh", "stale", "stale", "stale"]);
  });

  test("the zone of the record counts, and not its local digits", () => {
    assert.equal(label(observed("2027-01-15T09:59:59+02:00")).ageMs, 1_000);
    // These digits look ten minutes old. In their zone the moment lies almost five hours ahead.
    assertUnknown(label(observed("2027-01-15T07:50:00-05:00")), "time-in-future");
  });
});

describe("a missing observation", () => {
  test("nothing recorded is missing, not fresh and not unknown", () => {
    for (const nothing of [null, undefined]) {
      assert.deepEqual(label(nothing),
        { state: "missing", reason: null, observedAtMs: null, ageMs: null, maxAgeMs: MAX_AGE });
    }
  });

  test("it is missing at any time and under any limit", () => {
    assert.equal(label(null, { nowMs: Number.NaN, maxAgeMs: MAX_AGE }).state, "missing");
    assert.equal(label(null, { nowMs: NOW, maxAgeMs: Number.MAX_SAFE_INTEGER }).state, "missing");
  });
});

describe("an observation without an age to rely on", () => {
  test("a future timestamp is unknown, even one millisecond ahead", () => {
    for (const ahead of [1, 1_000, 86_400_000]) assertUnknown(label(observed(at(NOW + ahead))), "time-in-future");
    assertUnknown(label(observed("9999-12-31T23:59:59.999Z")), "time-in-future");
  });

  test("no limit makes a future timestamp fresh", () => {
    const limits = { nowMs: NOW, maxAgeMs: Number.MAX_SAFE_INTEGER };
    assertUnknown(label(observed(at(NOW + 1)), limits), "time-in-future", Number.MAX_SAFE_INTEGER);
  });

  test("a failed read and an unknown one keep their own reasons", () => {
    assertUnknown(label({ status: "unknown" }), "not-known");
    assertUnknown(label({ status: "unavailable", reason: "timeout at a provider" }), "unavailable");
    // A recent time next to a failed read does not make it an observation.
    assertUnknown(label({ ...observed(at(NOW)), status: "unavailable" }), "unavailable");
    assertUnknown(label({ ...observed(at(NOW)), status: "unknown" }), "not-known");
  });

  test("a recent observation of another transfer is unknown", () => {
    const others: readonly Readonly<Record<string, unknown>>[] = [
      { provider: "mayan-swift" },
      { transferId: "order-2" },
      { transferId: "ORDER-1" },
      { sourceAsset: { ...TRANSFER.sourceAsset, chain: "solana:localnet" } },
      { destinationAsset: { ...TRANSFER.destinationAsset, chain: "eip155:97" } },
      { sourceAsset: TRANSFER.destinationAsset, destinationAsset: TRANSFER.sourceAsset },
    ];
    for (const other of others) {
      assertUnknown(label(observed(at(NOW), { ...TRANSFER, ...other })), "other-transfer");
    }
  });

  test("the transfer that the view shows decides, and not the record", () => {
    const record = observed(at(NOW));
    assert.equal(label(record).state, "fresh");
    assertUnknown(label(record, LIMITS, { ...TRANSFER, transferId: "order-2" }), "other-transfer");
  });

  test("a time that is not one exact moment is unknown", () => {
    const times: readonly unknown[] = [
      undefined, null, "", "yesterday", NOW, BigInt(NOW), new Date(NOW), [at(NOW)],
      "2027-01-15", "2027-01-15T07:59:30", "2027-01-15 07:59:30Z", "2027-01-15T07:59Z",
      " 2027-01-15T07:59:30Z", "2027-01-15T07:59:30Z\n",
      "2027-13-01T00:00:00Z", "2027-01-32T00:00:00Z", "2027-01-14T24:00:00Z", "2027-01-15T07:59:60Z",
      "2027-01-15T07:59:30+24:00", "1970-01-01T00:00:00.000Z", "1969-12-31T23:59:59Z", "0000-01-01T00:00:00Z",
    ];
    for (const time of times) assertUnknown(label(observed(time)), "time-unknown");
  });

  test("a day that is not in the calendar never counts as a later one", () => {
    const limits = { nowMs: Date.parse("2027-03-02T00:00:30Z"), maxAgeMs: MAX_AGE };
    // Date.parse reads this as 2 March, 30 seconds before the clock.
    assertUnknown(label(observed("2027-02-30T00:00:00Z"), limits), "time-unknown");
    assert.equal(label(observed("2027-03-02T00:00:00Z"), limits).state, "fresh");
    const leap = { nowMs: Date.parse("2028-02-29T00:00:30Z"), maxAgeMs: MAX_AGE };
    assert.equal(label(observed("2028-02-29T00:00:00Z"), leap).state, "fresh");
  });

  test("a clock that gives no time makes nothing fresh", () => {
    for (const nowMs of [Number.NaN, Infinity, -Infinity, 0, -1, NOW + 0.5, String(NOW), BigInt(NOW), null, undefined]) {
      assertUnknown(label(observed(at(NOW)), { nowMs: nowMs as number, maxAgeMs: MAX_AGE }), "clock-unknown");
    }
  });
});

describe("records that cannot be trusted", () => {
  test("anything that is no observation is unknown and does not throw", () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const { status, value, evidence } = observed(at(NOW));
    const records: readonly unknown[] = [
      false, 0, "", "fresh", at(NOW), [], {}, () => observed(at(NOW)), revoked.proxy,
      { status: "fresh", value, evidence }, { status: ["observed"], value, evidence }, { value, evidence },
      { status, evidence }, { status, value: null, evidence }, { status, value: { transfer: null }, evidence },
      ...["provider", "transferId", "sourceAsset", "destinationAsset"].flatMap((name) =>
        [undefined, null, "", 1].map((bad) => observed(at(NOW), { ...TRANSFER, [name]: bad }))),
    ];
    for (const record of records) assertUnknown(label(record), "malformed");
    assertUnknown(label({ status, value }), "time-unknown");
  });

  test("an inherited field and a getter count as absent, and no getter runs", () => {
    const record = observed(at(NOW));
    const refuse = () => assert.fail("a getter of the record ran");
    assertUnknown(label(Object.create(record)), "malformed");
    assertUnknown(label(Object.defineProperty({ ...record }, "status", { get: refuse })), "malformed");
    assertUnknown(label({ ...record, evidence: Object.create(record.evidence) }), "time-unknown");
    assertUnknown(label({ ...record, evidence: Object.defineProperty({}, "observedAt", { get: refuse }) }), "time-unknown");
  });

  test("a record that changes its answer is read once", () => {
    let reads = 0;
    const evidence = new Proxy({ observedAt: "" }, {
      getOwnPropertyDescriptor: () => {
        reads += 1;
        return { value: at(reads === 1 ? NOW - MAX_AGE - 1 : NOW), configurable: true, enumerable: true, writable: true };
      },
    });
    assert.equal(label({ ...observed(at(NOW)), evidence }).state, "stale");
    assert.equal(reads, 1);
  });

  test("limits that change their answer are read once", () => {
    const reads = { nowMs: 0, maxAgeMs: 0 };
    const limits = {
      get nowMs() { return (reads.nowMs += 1) === 1 ? NOW : NOW - 3_600_000; },
      get maxAgeMs() { return (reads.maxAgeMs += 1) === 1 ? MAX_AGE : Number.MAX_SAFE_INTEGER; },
    };
    const { state, maxAgeMs } = label(observed(at(NOW - 3_600_000)), limits);
    assert.deepEqual({ state, maxAgeMs, reads }, { state: "stale", maxAgeMs: MAX_AGE, reads: { nowMs: 1, maxAgeMs: 1 } });
  });

  test("the label is frozen plain data and repeats no text of the record", () => {
    const secretive = { status: "unavailable", reason: "text-of-the-provider" };
    const labels = [label(observed(at(NOW))), label(observed("2001-01-01T00:00:00Z")), label(null), label(secretive),
      label(observed("text-of-the-provider")), label(observed(at(NOW), { ...TRANSFER, transferId: "text-of-the-provider" }))];
    assert.deepEqual(labels.map(({ state }) => state), ["fresh", "stale", "missing", "unknown", "unknown", "unknown"]);
    for (const each of labels) {
      assert.ok(Object.isFrozen(each));
      assert.deepEqual(JSON.parse(JSON.stringify(each)), each);
      assert.doesNotMatch(JSON.stringify(each), /text-of-the-provider|order-1|account-of/);
    }
  });
});

describe("the caller's own input", () => {
  test("a limit that is no whole number of milliseconds is refused", () => {
    for (const maxAgeMs of [Number.NaN, Infinity, -1, 0.5, "60000", null, undefined]) {
      for (const record of [observed(at(NOW)), null]) {
        assert.throws(() => label(record, { nowMs: NOW, maxAgeMs: maxAgeMs as number }), RangeError);
      }
    }
  });

  test("a transfer without its names is refused, and its text is not repeated", () => {
    const transfers: readonly unknown[] = [null, undefined, "order-1", {},
      ...Object.keys(TRANSFER).slice(0, 4).map((name) => ({ ...TRANSFER, [name]: undefined }))];
    for (const transfer of transfers) {
      for (const record of [observed(at(NOW)) as RecordedBridgeObservation, null]) {
        assert.throws(() => bridgeTransferFreshness(transfer as typeof TRANSFER, record, LIMITS), (error: unknown) =>
          error instanceof TypeError && /^transfer must name/.test(error.message) && !error.message.includes("order-1"));
      }
    }
  });
});

test("the module has no way to make an RPC call", () => {
  const code = readFileSync(new URL("../src/bridge-transfer-freshness.js", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(code, /export function bridgeTransferFreshness/);
  // It imports nothing, so no RPC client is in reach. The rest are the network globals and ways to wait for a reply.
  assert.doesNotMatch(code, /\b(?:import|require|globalThis|process|async|await|Promise)\b/);
  assert.doesNotMatch(code, /\b(?:fetch|WebSocket|XMLHttpRequest|EventSource)\b/);
});
