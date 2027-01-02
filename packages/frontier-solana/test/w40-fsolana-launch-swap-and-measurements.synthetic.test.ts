import assert from "node:assert/strict";
import test from "node:test";
import { controls } from "../src/conduct.js";
import { inspectLaunchSwap, launchLab } from "../src/instruction-data.js";
import { researchReport, serializeReport, type RecordedTrade } from "../src/measurement.js";
import { intents, trades, window } from "./fixtures/opening.synthetic.js";

const indices = Array.from({ length: 18 }, (_, i) => i);
const max = (1n << 64n) - 1n;

function buyBytes() {
  const bytes = Buffer.alloc(32);
  bytes.write("faea0d7bd59c13ec", "hex");
  bytes.writeBigUInt64LE(max, 8);
  bytes.writeBigUInt64LE(1n, 16);
  return bytes;
}

test("synthetic swaps reject coercible non-byte inputs before decoding", () => {
  const bytes = buyBytes();
  const wide = Array.from(bytes, byte => byte + 256);
  const forged = Object.setPrototypeOf([...bytes], Uint8Array.prototype);
  const inputs = {
    array: [...bytes], wide, uint16: Uint16Array.from(wide), int8: Int8Array.from(bytes),
    clamped: Uint8ClampedArray.from(bytes), floats: Float64Array.from(bytes, byte => byte + 0.5),
    view: new DataView(bytes.buffer), buffer: bytes.buffer, forged, proxy: new Proxy(bytes, {}),
    like: { ...bytes, length: 32 }, null: null, undefined,
  };
  for (const [label, input] of Object.entries(inputs)) {
    assert.deepEqual(inspectLaunchSwap(launchLab, input as Uint8Array, indices), { status: "unsupported" }, label);
  }
});

test("synthetic swaps read only the bytes inside the view", () => {
  const slab = Buffer.alloc(40, 255);
  slab.set(buyBytes(), 3);
  const before = Buffer.from(slab);
  for (const bytes of [slab.subarray(3, 35), new Uint8Array(slab.buffer, slab.byteOffset + 3, 32)]) {
    const swap = inspectLaunchSwap(launchLab, bytes, indices);
    assert.equal(swap.status, "documented");
    assert.equal(swap.verification, "unverified");
    assert.equal(swap.action, "buy_exact_in");
    assert.deepEqual(swap.amounts, { amountIn: max, minimumAmountOut: 1n });
    assert.equal(swap.shareFeeRate, 0n);
    assert.deepEqual(swap.accounts.map(account => account.accountIndex), indices);
  }
  assert.deepEqual(slab, before);
  const zeroes = Object.assign(new Uint8Array(32), { valueOf: buyBytes });
  assert.deepEqual(inspectLaunchSwap(launchLab, zeroes, indices), { status: "unsupported" });
  const short = Object.defineProperty(buyBytes().subarray(0, 31), "length", { value: 32 });
  assert.deepEqual(inspectLaunchSwap(launchLab, short, indices), { status: "unsupported" });
});

const claim = { ...intents[0], finalizedSignature: trades[0].projection.signature };
const clean = researchReport(window, [trades[0]], [claim]);
const unmatched = researchReport(window, trades, intents);
const unknown = researchReport({ ...window, complete: false }, [], []);
type Report = typeof clean;

function rejectEdit(report: Report, edit: (copy: Report) => void) {
  const original = serializeReport(report);
  for (const copy of [structuredClone(report), JSON.parse(original)] as Report[]) {
    edit(copy);
    const edited = structuredClone(copy);
    assert.throws(() => serializeReport(copy), TypeError);
    assert.deepEqual(copy, edited);
  }
  assert.equal(serializeReport(report), original);
}

test("synthetic measurement binds totals and both window boundaries", () => {
  assert.equal(clean.opening.totalUnits, 2n);
  assert.deepEqual(clean.opening.hhi, { numerator: 1n, denominator: 1n });
  // Another positive total would have exactly the same shares.
  rejectEdit(clean, copy => Object.assign(copy.opening, { totalUnits: 3n }));
  rejectEdit(clean, copy => Object.assign(copy.window, { endSlot: "111" }));
  rejectEdit(clean, copy => Object.assign(copy.window, { endSlot: window.startSlot }));
  rejectEdit(clean, copy => Object.assign(copy.window, { startSlot: window.startSlot - 1n }));
  rejectEdit(unknown, copy => Object.assign(copy.opening, { totalUnits: "0" }));
  const large = researchReport(window, [{ ...trades[0], receipt: { ...trades[0].receipt!, spendableUnits: max } }], [claim]);
  assert.equal(JSON.parse(serializeReport(large)).opening.totalUnits, max.toString());
  rejectEdit(large, copy => Object.assign(copy.opening, { totalUnits: (max - 1n).toString() }));
});

test("synthetic shares require integral units and squared units", () => {
  const parsed = JSON.parse(serializeReport(unmatched));
  assert.equal(parsed.opening.totalUnits, "10");
  assert.equal(parsed.opening.topShare.denominator, "5");
  assert.equal(parsed.opening.hhi.denominator, "50");
  for (const totalUnits of ["11", "15"]) {
    const changed = { ...parsed, opening: { ...parsed.opening, totalUnits } };
    assert.throws(() => serializeReport(changed), /Inconsistent F11 opening measurements/);
  }
});

test("synthetic measurements use one snapshot of the half-open window", () => {
  let reads = 0;
  const input = { ...window, extra: { synthetic: true }, get endSlot() { return ++reads === 1 ? 101n : 110n; } };
  const report = researchReport(input, [trades[0], trades[1]], [claim]);
  assert.equal(reads, 1);
  assert.equal(Object.isFrozen(input.extra), false);
  assert.equal(report.window.endSlot, 101n);
  assert.equal(report.opening.totalUnits, 2n);
  assert.equal(serializeReport(report), serializeReport(researchReport({ ...window, endSlot: 101n }, [trades[0]], [claim])));
  for (const endSlot of [110, "110", undefined]) {
    assert.throws(() => researchReport({ ...window, endSlot } as never, [], []), /Invalid opening window/);
  }
});

test("synthetic verdicts require complete evidence and every original issue", () => {
  assert.equal(clean.verdict, "clean");
  assert.equal(unknown.verdict, "incomplete");
  assert.deepEqual(unknown.issues, []);
  assert.equal(unknown.opening.status, "unknown");
  assert.equal(unmatched.issues.length, 8);
  rejectEdit(clean, copy => Object.assign(copy, { verdict: "incomplete" }));
  for (const report of [unknown, unmatched]) {
    rejectEdit(report, copy => Object.assign(copy, { verdict: "clean" }));
  }
  for (const index of [0, unmatched.issues.length - 1]) {
    rejectEdit(unmatched, copy => copy.issues.splice(index, 1));
  }
  rejectEdit(unmatched, copy => Object.assign(copy, { issues: [], verdict: "clean" }));
  const stale = researchReport(window, [{ ...trades[0], evidenceStatus: "stale" }], []);
  assert.equal(stale.opening.status, "unknown");
  assert.equal(stale.issues.length, 1);
  rejectEdit(stale, copy => Object.assign(copy, { issues: [] }));
});

test("synthetic comparisons require every candidate and pair", () => {
  assert.equal(Object.isFrozen(controls), true);
  assert.equal(unmatched.comparisons.length, 4);
  for (const report of [clean, unmatched, unknown]) {
    rejectEdit(report, copy => Object.assign(copy, { comparisons: [] }));
    rejectEdit(report, copy => copy.comparisons.splice(1, 1));
    rejectEdit(report, copy => { copy.comparisons[2] = copy.comparisons[0]; });
  }
  rejectEdit(unmatched, copy => copy.comparisons[0].pairs.pop());
  rejectEdit(unmatched, copy => Object.assign(copy.baseline.assigned, { intents: "4" }));
});

test("synthetic serialization checks measurements before and after JSON hooks", () => {
  const original = JSON.parse(serializeReport(clean));
  const edited = { ...original.opening, totalUnits: "3" };
  const hidden = { ...edited, toJSON: () => original.opening };
  const injected = { ...original.opening, toJSON: () => edited };
  for (const opening of [hidden, injected]) {
    assert.throws(() => serializeReport({ ...original, opening }), TypeError);
  }
  const truncated = { ...unmatched, toJSON: () => ({ ...unmatched, issues: [], verdict: "clean" }) };
  assert.throws(() => serializeReport(truncated), TypeError);
  const substitute = { ...unmatched, toJSON: () => clean };
  assert.throws(() => serializeReport(substitute), TypeError);
});

test("synthetic reports require their own measurement digest after detachment", () => {
  const json = serializeReport(clean);
  const parsed = JSON.parse(json);
  assert.equal(parsed.schemaVersion, "3");
  assert.match(parsed.measurementDigest, /^[a-f0-9]{64}$/);
  assert.equal(serializeReport(parsed), json);
  delete parsed.measurementDigest;
  assert.throws(() => serializeReport(parsed), TypeError);
  assert.throws(() => serializeReport({ ...parsed, measurementDigest: unmatched.measurementDigest }), TypeError);
  assert.throws(() => serializeReport({ ...parsed, schemaVersion: "2" }), TypeError);
});

test("synthetic issue order uses code units across collations and permutations", t => {
  const signatures = ["Z", "a", "e\u0301", "é"];
  const records = signatures.map((signature, i): RecordedTrade => ({
    ...trades[0], projection: { ...trades[0].projection, signature, slot: 101 + i },
  }));
  records.push({ ...trades[0], projection: { ...trades[0].projection, signature: "Z" } });
  const assignments = signatures.map(id => ({ ...intents[0], id }));
  const before = structuredClone({ records, assignments });
  const report = researchReport(window, records, assignments);
  const expected = [
    ["Z", 100], ["Z", 101], ["a", 102], ["e\u0301", 103], ["é", 104],
    ...signatures.map(id => [id, null]),
  ];
  assert.deepEqual(report.issues.map(row => row.kind === "unmatched-position"
    ? [row.signature, row.slot] : [row.intent, null]), expected);
  const json = serializeReport(report);
  t.mock.method(String.prototype, "localeCompare", () => { throw Error("Unexpected host collation"); });
  const reversed = researchReport(window, [...records].reverse(), [...assignments].reverse());
  assert.equal(serializeReport(reversed), json);
  assert.equal(serializeReport(JSON.parse(json)), json);
  assert.deepEqual({ records, assignments }, before);
});

test("synthetic issue keys must be strings before sorting", () => {
  const malformed = { ...trades[0], projection: { ...trades[0].projection, signature: 5 } };
  const report = researchReport(window, [malformed as never], []);
  assert.equal(report.opening.status, "unknown");
  assert.equal(report.verdict, "incomplete");
  assert.deepEqual(report.issues, []);
  assert.throws(() => researchReport(window, [], [{ ...claim, id: 5 } as never]), /Invalid intent evidence/);
});
