// rev12-w-010 (owner decision of 17 Dec 2026): F5 books a trade earning only with its creator-leg witness,
// checked against the reviewed sheet in force at the trade time by the trunk rule (owner pick A2). Exact
// non-trade amounts have their own entry point and kind. Synthetic test profile only; no fee amount, rate
// or split changes, and nothing here is cleared for real funds.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { exact } from "../src/exact.js";
import { DAY } from "../src/holders.js";
import { openHistory, restoreHistory } from "../src/replay.js";
import type { LedgerActor, Policy } from "../src/session.js";
import { checkFeeSheets, checkTradeEarning, creatorLegUnits, type NonTradeEarning, type ReviewedFeeSheet,
  type TradeEarning } from "../src/trade-earning.js";
import { collection, direction, earning, feeSheet, matrix, nonTradeEarning, occurrence, openSimulation,
  policy } from "./fixtures.synthetic.js";

type Sheet = ReviewedFeeSheet["sheet"];
// frontier-fees `waterfall`, the trunk rule itself, loaded from its build output as an independent oracle here.
type Waterfall = (gross: bigint, sheet: Sheet) => { readonly rows: readonly { category: string; units: bigint }[] };
const trunkRule = async () => (await import(new URL("../../../frontier-fees/dist/src/waterfall.js",
  import.meta.url).href) as { waterfall: Waterfall }).waterfall;

function sheet(version: string, ...stages: (readonly (readonly [string, bigint])[])[]): Sheet {
  return { synthetic: true, provisional: true, profile: "test", version,
    stages: stages.map(stage => stage.map(([category, bps]) => ({ category, bps }))) };
}
// The planning rates of the reviewed fixture sheet in frontier-fees (60/3/5/12 bps, under review, not approved).
const planning = sheet("planning", [["service", 60n], ["creator", 3n], ["restrictedSupport", 5n], ["venueOrLp", 12n]]);
const zero = sheet("zero", [["service", 0n], ["creator", 0n], ["restrictedSupport", 0n], ["venueOrLp", 0n]]);
const maximum = (1n << 64n) - 1n;
// One reviewed sheet in force from 0, or a second one in force from trade time 1000.
const reviewed = (first: Sheet, second?: Sheet): Policy => ({ ...policy(),
  feeSheets: [{ effective: 0n, sheet: first }, ...second ? [{ effective: 1000n, sheet: second }] : []] });
function trade(units: bigint, notional: bigint, creatorBps: bigint, label: string): TradeEarning {
  return { ...earning(units), ...occurrence(label), trade: { notional, creatorBps } };
}
const observer = (): LedgerActor =>
  ({ role: "observer", subject: "observer", project: "P", version: "v1", issued: 0n, expires: 100000n });
const unwitnessed = (units: bigint) => {
  const { trade: _witness, ...rest } = earning(units);
  return rest as unknown as TradeEarning;
};

describe("rev12-w-010 creator-leg witness and the separate non-trade path", () => {
  it("a trade without its creator-leg witness is refused before anything at all is recorded", () => {
    const session = openSimulation(policy(), () => 10n);
    const before = session.snapshot();
    const shapes: [unknown, RegExp][] = [
      [unwitnessed(5n), /missing creator-leg witness/],
      [{ ...earning(5n), trade: undefined }, /missing creator-leg witness/],
      [{ ...earning(5n), trade: null }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: "500" }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: {} }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: { notional: 500n } }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: { creatorBps: 100n } }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: { notional: 500, creatorBps: 100n } }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: { notional: 500n, creatorBps: 100 } }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: { notional: -500n, creatorBps: 100n } }, /invalid creator-leg witness/],
      [{ ...earning(5n), trade: { notional: maximum + 1n, creatorBps: 100n } }, /invalid creator-leg witness/]];
    for (const [shape, reason] of shapes) {
      assert.throws(() => session.accrue(shape as TradeEarning), reason);
      assert.deepEqual(session.snapshot(), before);
    }
    assert.throws(() => session.forActor(observer).accrue(unwitnessed(5n)), /missing creator-leg witness/);
    assert.deepEqual(session.snapshot(), before);
    // A refusal claims nothing: the same physical effect with its witness then books once.
    session.accrue(earning(5n));
    session.accrue(earning(5n));
    assert.deepEqual(session.snapshot().lots.map(l => [l.instruction, l.kind, l.earned]), [["Alice", "trade", exact(5n)]]);

    // A split that cannot be applied books an earning as pending. A refused trade never reaches that fallback path.
    const unsplit = openSimulation(policy([direction("Alice", 400000n)]), () => 10n);
    const initial = unsplit.snapshot();
    assert.throws(() => unsplit.accrue(unwitnessed(5n)), /missing creator-leg witness/);
    assert.throws(() => unsplit.accrue(trade(5n, 500n, 3n, "earn")), /reviewed sheet rate/);
    assert.throws(() => unsplit.accrue(trade(6n, 500n, 100n, "earn")), /trunk rule amount/);
    assert.deepEqual(unsplit.snapshot(), initial);
    unsplit.accrue(earning(5n));
    assert.deepEqual(unsplit.snapshot().lots.map(l => [l.purpose, l.kind, l.earned]), [["pending", "trade", exact(5n)]]);
  });

  it("the witness rate must be the creator rate of the reviewed sheet in force at trade time", () => {
    const later = sheet("later", [["service", 0n], ["creator", 50n], ["restrictedSupport", 0n], ["venueOrLp", 12n]]);
    const session = openSimulation(reviewed(feeSheet, later), () => 2000n);
    const before = session.snapshot();
    // 9,999 bps is the finding's example of a rate taken from the event itself.
    for (const [time, bps] of [[999n, 50n], [1000n, 100n], [1500n, 100n], [0n, 9_999n], [999n, 3n], [1000n, 0n]] as const) {
      assert.throws(() => session.accrue({ ...trade(2n, 200n, bps, "rate-" + time + "-" + bps), occurrence: time }),
        /creator rate is not the reviewed sheet rate/);
    }
    assert.deepEqual(session.snapshot(), before);
    session.accrue({ ...trade(2n, 200n, 100n, "old-sheet"), occurrence: 999n });
    session.accrue({ ...trade(1n, 200n, 50n, "new-sheet"), occurrence: 1000n });
    assert.deepEqual(session.snapshot().lots.map(l => [l.source, l.earned]),
      [[occurrence("new-sheet").effectId, exact(1n)], [occurrence("old-sheet").effectId, exact(2n)]]);
  });

  it("the creator leg must be whole units and exactly the trunk rule's creator row", async () => {
    const waterfall = await trunkRule();
    const creator = (notional: bigint, s: Sheet) => waterfall(notional, s).rows.find(row => row.category === "creator")!.units;
    const session = openSimulation(reviewed(planning), () => 10n);
    const before = session.snapshot();
    // The live rule credits 3 of a 9,999 notional, one unit above A66's floor of 2 (finding rev12-w-001's table).
    assert.equal(creator(9_999n, planning), 3n);
    assert.doesNotThrow(() => checkTradeEarning({ notional: 9_999n, creatorBps: 3n }, exact(2n)));
    for (const units of [0n, 2n, 4n]) {
      assert.throws(() => session.accrue(trade(units, 9_999n, 3n, "amount-" + units)), /creator leg is not the trunk rule amount/);
    }
    for (const [numerator, denominator, reason] of [[7n, 2n, /not whole units/], [10n, 3n, /not whole units/],
      [3n, 0n, /invalid unsigned fraction/], [-3n, 1n, /invalid unsigned fraction/]] as const) {
      assert.throws(() => session.accrue({ ...trade(3n, 9_999n, 3n, "fraction"), creator: { numerator, denominator } }), reason);
    }
    assert.deepEqual(session.snapshot(), before);
    session.accrue(trade(3n, 9_999n, 3n, "live"));
    // A whole value written as a reducible fraction is the same amount of units.
    session.accrue({ ...trade(3n, 10_000n, 3n, "reducible"), creator: { numerator: 6n, denominator: 2n } });
    // The largest notional the trunk rule prices.
    const top = creator(maximum, planning);
    assert.throws(() => session.accrue(trade(top + 1n, maximum, 3n, "top")), /trunk rule amount/);
    session.accrue(trade(top, maximum, 3n, "top"));
    assert.deepEqual(session.snapshot().lots.map(l => l.earned), [exact(3n), exact(3n), exact(top)]);

    // Along a sweep the session books the trunk amount and refuses one unit either side of it.
    for (const s of [planning, sheet("sweep", [["service", 0n], ["creator", 2_500n], ["venueOrLp", 37n]])]) {
      const sweep = openSimulation(reviewed(s), () => 10n);
      const rate = s.stages.flat().find(row => row.category === "creator")!.bps;
      for (let notional = 0n; notional <= 20_000n; notional += 37n) {
        const units = creator(notional, s);
        assert.throws(() => sweep.accrue(trade(units + 1n, notional, rate, "over-" + notional)), /trunk rule amount/);
        if (units > 0n) assert.throws(() => sweep.accrue(trade(units - 1n, notional, rate, "under-" + notional)), /trunk rule amount/);
        sweep.accrue(trade(units, notional, rate, "exact-" + notional));
      }
    }
  });

  it("a 0% sheet still books: zero creator legs add no lot or journal row, and positive ones are refused", () => {
    const venueOnly = sheet("venue-only", [["service", 0n], ["creator", 0n], ["restrictedSupport", 0n], ["venueOrLp", 12n]]);
    for (const s of [zero, venueOnly]) {
      const session = openSimulation(reviewed(s), () => 10n);
      for (const notional of [0n, 1n, 9_999n, 10_000n, maximum]) {
        session.accrue(trade(0n, notional, 0n, s.version + "-" + notional));
        session.accrue(trade(0n, notional, 0n, s.version + "-" + notional));
        assert.throws(() => session.accrue(trade(1n, notional, 0n, "positive-" + notional)), /creator leg is not the trunk rule amount/);
        assert.throws(() => session.accrue(trade(0n, notional, 3n, "rate-" + notional)), /creator rate is not the reviewed sheet rate/);
      }
      session.collect(collection(0n));
      // Z44 of the zero-fee spec: a zero amount creates no lot and adds no journal row.
      const state = session.snapshot();
      assert.deepEqual([state.lots, state.journal, state.held], [[], [], false]);
    }
  });

  it("the creator row matches frontier-fees waterfall on every sheet shape, 0% sheets included", async () => {
    const waterfall = await trunkRule();
    const shapes = [feeSheet, planning, zero,
      sheet("sequential", [["service", 60n], ["creator", 3n], ["restrictedSupport", 5n]], [["venueOrLp", 12n]]),
      sheet("creator-later", [["venueOrLp", 25n], ["service", 0n]], [["restrictedSupport", 7n], ["creator", 33n]]),
      sheet("ties", [["service", 7n], ["restrictedSupport", 7n], ["creator", 7n], ["venueOrLp", 7n]]),
      sheet("ties-creator-first", [["creator", 7n], ["service", 7n], ["venueOrLp", 7n]]),
      sheet("creator-only", [["creator", 9_999n]]),
      sheet("near-whole-basis", [["service", 4_999n], ["creator", 4_999n], ["venueOrLp", 1n]]),
      sheet("three-stages", [["service", 1n]], [["creator", 2_500n], ["venueOrLp", 2_499n]], [["restrictedSupport", 9_000n]])];
    const notionals: bigint[] = [];
    for (let n = 0n; n <= 4_000n; n++) notionals.push(n);
    let seed = 20261217n;
    for (let k = 0; k < 400; k++) notionals.push(seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n));
    for (let power = 10n; power < maximum; power *= 10n) notionals.push(power - 1n, power, power + 1n);
    notionals.push(maximum - 1n, maximum);
    for (const s of shapes) {
      checkFeeSheets([{ effective: 0n, sheet: s }]);
      for (const notional of notionals) {
        const expected = waterfall(notional, s).rows.find(row => row.category === "creator")!.units;
        assert.equal(creatorLegUnits(notional, s), expected, s.version + " at " + notional);
      }
    }
  });

  it("non-trade earnings book exact fractions through their own entry point and stay apart in the reports", () => {
    const session = openSimulation(policy([direction("Alice", 500000n), direction("pool", 500000n, "holder-pool")]), () => DAY);
    session.accrueNonTradeEarning({ ...nonTradeEarning(1n, 7n), ...occurrence("grant") });
    session.forActor(observer).accrueNonTradeEarning({ ...nonTradeEarning(2n, 3n), ...occurrence("rebate") });
    session.accrue({ ...earning(4n), ...occurrence("trade") });
    const rows = (lots: ReturnType<typeof session.snapshot>["lots"]) => lots.map(l => [l.source, l.instruction, l.kind, l.earned]);
    const [grant, rebate, fill] = ["grant", "rebate", "trade"].map(label => occurrence(label).effectId);
    assert.deepEqual(rows(session.snapshot().lots), [
      [grant, "Alice", "non-trade", exact(1n, 14n)], [grant, "pool", "non-trade", exact(1n, 14n)],
      [rebate, "Alice", "non-trade", exact(1n, 3n)], [rebate, "pool", "non-trade", exact(1n, 3n)],
      [fill, "Alice", "trade", exact(2n)], [fill, "pool", "trade", exact(2n)]]);
    // Holder lots derived at close keep the kind of the pool they come from.
    session.close({ synthetic: true, project: "P", mint: "M", earningsComplete: true, complete: true, start: 0n, end: DAY,
      supply: 6n, excludedOwners: ["pool"], transfers: [], accounts: [
        { id: "b", owner: "Bob", opening: 1n, closing: 1n }, { id: "p", owner: "pool", opening: 5n, closing: 5n }] });
    assert.deepEqual(rows(session.snapshot().lots.filter(l => l.instruction === "Bob")), [
      [grant, "Bob", "non-trade", exact(1n, 14n)], [rebate, "Bob", "non-trade", exact(1n, 3n)], [fill, "Bob", "trade", exact(2n)]]);
  });

  it("a trade earning cannot be booked through the non-trade path", () => {
    const session = openSimulation(policy(), () => 10n);
    const before = session.snapshot();
    for (const witnessed of [earning(5n), { ...nonTradeEarning(5n), trade: undefined },
      { ...nonTradeEarning(5n, 3n), trade: { notional: 500n, creatorBps: 100n } }]) {
      assert.throws(() => session.accrueNonTradeEarning(witnessed as unknown as NonTradeEarning), /trade earning on the non-trade path/);
      assert.throws(() => session.forActor(observer).accrueNonTradeEarning(witnessed as unknown as NonTradeEarning),
        /trade earning on the non-trade path/);
    }
    assert.deepEqual(session.snapshot(), before);
    // A trade, once booked, cannot come back without its witness: the conflicting reading holds the session.
    session.accrue(earning(5n));
    assert.throws(() => session.accrueNonTradeEarning(unwitnessed(5n) as unknown as NonTradeEarning), /conflicting physical effect/);
    assert.deepEqual([session.snapshot().held, session.snapshot().lots.map(l => [l.kind, l.earned])], [true, [["trade", exact(5n)]]]);
    // A physical effect booked as a non-trade earning cannot later be booked as a trade too.
    const other = openSimulation(policy(), () => 10n);
    other.accrueNonTradeEarning(nonTradeEarning(5n));
    assert.throws(() => other.accrue(earning(5n)), /conflicting physical effect/);
    assert.deepEqual([other.snapshot().held, other.snapshot().lots.map(l => [l.kind, l.earned])], [true, [["non-trade", exact(5n)]]]);
  });

  it("the reviewed fee schedule is checked when the session opens", () => {
    const open = (feeSheets: unknown) => () => openSimulation({ ...policy(), feeSheets } as Policy, () => 1n);
    const b = { ...feeSheet, version: "b" }, c = { ...feeSheet, version: "c" };
    for (const missing of [undefined, null, []]) assert.throws(open(missing), /missing reviewed fee sheet/);
    for (const schedule of [[{ effective: 1n, sheet: feeSheet }], [{ effective: 0, sheet: feeSheet }], [null],
      [{ effective: 0n, sheet: feeSheet }, { effective: 0n, sheet: b }],
      [{ effective: 0n, sheet: feeSheet }, { effective: 5n, sheet: b }, { effective: 4n, sheet: c }]]) {
      assert.throws(open(schedule), /invalid fee sheet schedule/);
    }
    for (const broken of [null, { ...feeSheet, synthetic: false }, { ...feeSheet, provisional: false },
      { ...feeSheet, profile: "devnet" }, { ...feeSheet, version: " " }, { ...feeSheet, stages: [] }, { ...feeSheet, stages: [[]] },
      { ...feeSheet, stages: [[{ category: "creator", bps: 3 }]] }, { ...feeSheet, stages: [[null]] },
      sheet("no-creator", [["service", 0n], ["venueOrLp", 12n]]), sheet("twice", [["creator", 1n]], [["creator", 2n]]),
      sheet("blank", [["creator", 1n], [" ", 0n]]), sheet("negative", [["creator", 1n], ["service", -1n]]),
      sheet("whole-basis", [["creator", 5_000n], ["service", 5_000n]])]) {
      assert.throws(open([{ effective: 0n, sheet: broken }]), /: invalid fee sheet$/);
    }
    assert.throws(open([{ effective: 0n, sheet: feeSheet }, { effective: 1n, sheet: feeSheet }]), /: invalid fee sheet$/);
    // A 0% sheet, a staged sheet and the frontier-fees fixture shape (with its extra rates field) all open fine.
    for (const valid of [zero, sheet("staged", [["creator", 3n]], [["service", 0n]]), { ...planning, rates: { creator: "3" } }]) {
      assert.doesNotThrow(open([{ effective: 0n, sheet: valid }]));
    }
  });

  it("history replays the witness and records a witness-less trade as refused", () => {
    const p = policy(), now = () => 3n;
    const h = openHistory(p, now, matrix);
    assert.equal(h.append({ kind: "accrue", args: [unwitnessed(4n)] }), "refused");
    assert.equal(h.append({ kind: "accrue", args: [{ ...earning(4n), trade: { notional: 400n, creatorBps: 3n } }] }), "refused");
    assert.equal(h.append({ kind: "accrue", args: [earning(4n)] }), "accepted");
    const state = h.snapshot(), checkpoint = h.checkpoint();
    assert.deepEqual(state.lots.map(l => [l.kind, l.earned]), [["trade", exact(4n)]]);
    assert.deepEqual(restoreHistory(p, checkpoint.bytes, checkpoint.head, now, matrix).snapshot(), state);
  });

  it("an earning is read once, so a field that changes between reads cannot book an unchecked value", () => {
    const later = sheet("later", [["service", 0n], ["creator", 50n], ["restrictedSupport", 0n], ["venueOrLp", 12n]]);
    const witnessed: TradeEarning = { ...trade(3n, 300n, 100n, "read-once"), occurrence: 999n };
    const fraction: NonTradeEarning = { ...nonTradeEarning(1n, 7n), ...occurrence("read-once"), occurrence: 999n };
    const huge = { numerator: 1_000_000n, denominator: 1n };
    // A getter gives the plain value for its first reads, then a different one, as in the review's repro.
    const cases = [[witnessed, "creator", huge], [witnessed, "occurrence", 1500n], [fraction, "creator", huge]] as const;
    for (const [plain, field, swapped] of cases) for (const actor of [false, true]) for (let reads = 1; reads <= 10; reads++) {
      const session = openSimulation(reviewed(feeSheet, later), () => 2000n);
      const handle = actor ? session.forActor(observer) : session;
      const submit = (e: TradeEarning | NonTradeEarning) =>
        plain === fraction ? handle.accrueNonTradeEarning(e as NonTradeEarning) : handle.accrue(e as TradeEarning);
      let count = 0;
      const changing = Object.defineProperty({ ...plain }, field, { enumerable: true, get: () => count++ < reads ? plain[field] : swapped });
      const before = session.snapshot();
      try { submit(changing); } catch { assert.deepEqual(session.snapshot(), before); }
      // Refused with nothing recorded, or booked as one consistent reading: the plain earning is then a duplicate or books afresh.
      submit(plain);
      const state = session.snapshot();
      assert.deepEqual([state.held, state.lots.map(l => [l.occurred, l.kind, l.earned])],
        [false, [[999n, plain === fraction ? "non-trade" : "trade", plain === fraction ? exact(1n, 7n) : exact(3n)]]],
        field + " changing after " + reads + " reads" + (actor ? " on the actor handle" : ""));
    }
  });
});
