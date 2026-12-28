// fl-history-nontrade-01: the history journals, checkpoints and recovers non-trade earnings like any other
// F5 operation. A direct session is the reference for every outcome and balance. Synthetic test profile
// only: no fee amount, rate or split changes. Nothing here is cleared for real funds.
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { deserialize, serialize } from "node:v8";
import assert from "node:assert/strict";
import { ClockRollback } from "../src/clock.js";
import { exact } from "../src/exact.js";
import { DAY } from "../src/holders.js";
import { importSnapshot, openDurableHistory, openHistory, recoverDurableHistory, restoreHistory,
  type Command } from "../src/replay.js";
import { ledgerContract, type Earning, type Lot, type Policy } from "../src/session.js";
import type { NonTradeEarning, TradeEarning } from "../src/trade-earning.js";
import { claim, collection, delivery, direction, earning, grant, matrix, nonTradeEarning, occurrence,
  openSimulation, policy, price } from "./fixtures.synthetic.js";

const nonTrade = (e: unknown): Command => ({ kind: "accrueNonTradeEarning", args: [e as NonTradeEarning] });
const trade = (e: unknown): Command => ({ kind: "accrue", args: [e as TradeEarning] });
const collect = (units: bigint): Command => ({ kind: "collect", args: [collection(units)] });
const third = { ...nonTradeEarning(1n, 3n), ...occurrence("grant") };
const fiveThirds = { ...nonTradeEarning(5n, 3n), ...occurrence("rebate") };
/** The first period. Bob holds the only unit outside the excluded pool, so he takes the whole holder pool. */
const closing: Command = { kind: "close", args: [{ synthetic: true, project: "P", mint: "M", earningsComplete: true,
  complete: true, start: 0n, end: DAY, supply: 6n, excludedOwners: ["pool"], transfers: [], accounts: [
    { id: "b", owner: "Bob", opening: 1n, closing: 1n }, { id: "p", owner: "pool", opening: 5n, closing: 5n }] }] };

/** Everything a history and a direct session share. Only the journal head differs by design. */
function accounting<T extends { sourceJournalHead: string }>({ sourceJournalHead: _head, ...state }: T) {
  return state;
}
const rows = (lots: readonly Lot[]) => lots.map(l => [l.source, l.instruction, l.purpose, l.kind, l.earned]);

/** The reference: a direct session under the same policy and clock, with the outcome names of a history. */
function reference(p: Policy, now: () => bigint) {
  const session = openSimulation(p, now);
  const append = ({ kind, args }: Command) => {
    try { (session[kind] as (...values: unknown[]) => unknown)(...args); return "accepted"; } catch { return "refused"; }
  };
  return { append, state: () => accounting(session.snapshot()) };
}

/** Both detached restores of a history. Each must give the live state and head back. */
function restores(p: Policy, now: () => bigint, history: Pick<ReturnType<typeof openHistory>, "snapshot" | "checkpoint">) {
  const state = history.snapshot(), c = history.checkpoint();
  const restored = [restoreHistory(p, c.bytes, c.head, now, matrix), importSnapshot(p, state, c, c.head, now, matrix)];
  for (const h of restored) {
    assert.deepEqual(h.snapshot(), state);
    assert.equal(h.checkpoint().head, c.head);
  }
  return restored;
}

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const wire = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => typeof v === "bigint" ? { integer: v.toString() } : v);
/**
 * Frames exactly as main wrote them at 17701f289, before the operation existed there. An unknown operation was refused
 * without a clock read, so its frame carries the last recorded time: 0, unless `extra` names another.
 */
function oldJournal(parent: string, records: readonly (readonly [Command, "accepted" | "refused"])[], extra = {}) {
  let head = parent, text = "";
  for (const [command, outcome] of records) {
    const frame = wire({ ...ledgerContract, parent: head, kind: "command", payload: wire(command), time: 0n, outcome, ...extra }) + "\n";
    head = sha256(frame);
    text += frame;
  }
  return { bytes: Buffer.from(text), head };
}

describe("F5 history books non-trade earnings", () => {
  // Alice takes half of each earning at once. The pool half goes to Bob when the period closes.
  const p = policy([direction("Alice", 500000n), direction("pool", 500000n, "holder-pool")]), now = () => DAY;
  const [alice, bob] = [claim(1n), claim(1n, "Bob")];
  const payouts: Command[] = [alice, bob].flatMap((r): Command[] => [
    { kind: "reserve", args: [r, price, grant(r)] }, { kind: "handoff", args: [r, price, grant(r)] },
    { kind: "settle", args: [delivery(1n, r.beneficiaryId)] }]);

  it("one third and five thirds match a direct session until every unit is paid", () => {
    const h = openHistory(p, now, matrix), direct = reference(p, now);
    const step = (command: Command) => {
      assert.equal(h.append(command), "accepted", command.kind);
      assert.equal(direct.append(command), "accepted", command.kind);
      assert.deepEqual(accounting(h.snapshot()), direct.state());
    };
    step(nonTrade(third));
    step(nonTrade(fiveThirds));
    const [a, b] = [third.effectId, fiveThirds.effectId];
    const booked = h.snapshot();
    assert.deepEqual(rows(booked.lots), [
      [a, "Alice", "creator", "non-trade", exact(1n, 6n)], [a, "pool", "holder-pool", "non-trade", exact(1n, 6n)],
      [b, "Alice", "creator", "non-trade", exact(5n, 6n)], [b, "pool", "holder-pool", "non-trade", exact(5n, 6n)]]);
    // The repeat is journaled as a retry and books nothing.
    const frames = h.checkpoint().bytes.length;
    step(nonTrade(third));
    step(nonTrade(fiveThirds));
    assert.ok(h.checkpoint().bytes.length > frames);
    assert.deepEqual(accounting(h.snapshot()), accounting(booked));

    // The fractions add up to two whole units. Both are collected, claimed and paid, and nothing is left.
    for (const command of [collect(2n), closing, ...payouts]) step(command);
    const paid = h.snapshot();
    assert.deepEqual(rows(paid.lots.filter(l => l.instruction === "Bob")),
      [[a, "Bob", "holder", "non-trade", exact(1n, 6n)], [b, "Bob", "holder", "non-trade", exact(5n, 6n)]]);
    assert.ok(paid.lots.every(l => l.kind === "non-trade" && l.remaining.numerator === 0n && l.locked.numerator === 0n));
    assert.deepEqual([paid.held, paid.receipts.map(r => r.spendableCredit)], [false, [1n, 1n]]);

    // A restored writer still knows both earnings, so a late retry books nothing.
    for (const restored of restores(p, now, h)) {
      for (const e of [third, fiveThirds]) assert.equal(restored.append(nonTrade(e)), "accepted");
      assert.deepEqual(accounting(restored.snapshot()), accounting(paid));
    }
  });

  it("a checkpoint restores at every prefix of the journal", () => {
    const h = openHistory(p, now, matrix);
    for (const command of [nonTrade(third), nonTrade(third), nonTrade(fiveThirds), trade({ ...earning(4n), ...occurrence("fill") })]) {
      assert.equal(h.append(command), "accepted");
      restores(p, now, h);
    }
    assert.deepEqual(h.snapshot().lots.map(l => l.kind), ["trade", "trade", "non-trade", "non-trade", "non-trade", "non-trade"]);
  });

  it("durable recovery from a save plus its tail matches at every single cut", () => {
    const commands = [nonTrade(third), nonTrade(third), nonTrade(fiveThirds), collect(2n),
      closing, ...payouts];
    const direct = reference(p, now);
    for (const command of commands) assert.equal(direct.append(command), "accepted");
    for (let cut = 0; cut <= commands.length; cut++) {
      const h = openDurableHistory(p, now, matrix);
      for (const command of commands.slice(0, cut)) assert.equal(h.append(command), "accepted");
      const image = h.save();
      for (const command of commands.slice(cut)) assert.equal(h.append(command), "accepted");
      const tail = h.tailSince(image.head);
      const recover = (bytes: Uint8Array = tail.bytes, head = tail.head) =>
        recoverDurableHistory(p, image.bytes, image.digest, bytes, head, now, matrix, matrix);
      const recovered = recover();
      assert.deepEqual(recovered.snapshot(), h.snapshot());
      assert.deepEqual(accounting(recovered.snapshot()), direct.state());
      // The image or the tail brings the effect identity back. A retry then books nothing.
      for (const e of [third, fiveThirds]) assert.equal(recovered.append(nonTrade(e)), "accepted");
      assert.deepEqual(accounting(recovered.snapshot()), direct.state());

      // A tail that relabels an earning, or drops its frame, does not recover.
      const text = tail.bytes.toString();
      const relabelled = text.replace('\\"kind\\":\\"accrueNonTradeEarning\\"', '\\"kind\\":\\"accrue\\"');
      assert.equal(relabelled !== text, cut < 3);
      if (cut < 3) {
        assert.throws(() => recover(Buffer.from(relabelled)), /inconsistent frame/);
        assert.throws(() => recover(Buffer.from(text.slice(text.indexOf("\n") + 1))), /inconsistent frame/);
      }
    }
  });

  it("seeded mixes keep exact totals per kind across restarts", () => {
    const split = policy([direction("Alice", 500000n), direction("Bob", 500000n)]);
    const unit = 420n; // Every share below is a whole number of 1/420 units.
    for (let seed = 1; seed <= 60; seed++) {
      let rng = seed;
      const next = (n: number) => (rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) % n;
      let time = 0n;
      let h = openHistory(split, () => time, matrix);
      const direct = reference(split, () => time);
      const expected = { trade: 0n, "non-trade": 0n };
      const sent: Command[] = [];
      for (let step = 0; step < 12; step++) {
        time += BigInt(next(3));
        if (next(4) === 0) [h] = restores(split, () => time, h);
        const n = BigInt(next(50)), d = [1n, 2n, 3n, 5n, 7n][next(5)];
        const at = { ...occurrence("mix-" + step), occurrence: time };
        const retry = sent.length > 0 && next(4) === 0;
        const kind = next(2) === 0 ? "trade" : "non-trade";
        const command = retry ? sent[next(sent.length)] : kind === "trade" ? trade({ ...earning(n), ...at }) :
          nonTrade({ ...nonTradeEarning(n, d), ...at });
        if (!retry) {
          expected[kind] += kind === "trade" ? n * unit : n * unit / d;
          sent.push(command);
        }
        assert.deepEqual([h.append(command), direct.append(command)], ["accepted", "accepted"], "seed " + seed);
      }
      const { lots } = h.snapshot();
      assert.deepEqual(accounting(h.snapshot()), direct.state(), "seed " + seed);
      for (const kind of ["trade", "non-trade"] as const) for (const owner of ["Alice", "Bob"]) {
        const total = lots.filter(l => l.kind === kind && l.instruction === owner)
          .reduce((sum, l) => sum + l.earned.numerator * unit / l.earned.denominator, 0n);
        assert.equal(total * 2n, expected[kind], "seed " + seed + " " + kind + " " + owner);
      }
    }
  });
});

describe("F5 history keeps the two earning paths apart", () => {
  const p = policy(), now = () => 3n;

  it("each refused earning matches the direct session and leaves nothing behind", () => {
    const { trade: witness, ...bare } = earning(4n);
    const refused: [string, Command][] = [
      // A witness on the non-trade path. JSON has no form for the last three, and the key still counts.
      ["witnessed", nonTrade(earning(4n))], ["fraction with a witness", nonTrade({ ...third, trade: witness })],
      ["null witness", nonTrade({ ...bare, trade: null })], ["empty witness", nonTrade({ ...bare, trade: {} })],
      ["undefined witness", nonTrade({ ...bare, trade: undefined })],
      ["function witness", nonTrade({ ...bare, trade: () => witness })], ["symbol witness", nonTrade({ ...bare, trade: Symbol("w") })],
      // No usable witness on the trade path.
      ["unwitnessed", trade(bare)], ["unwitnessed fraction", trade(third)], ["undefined on accrue", trade({ ...bare, trade: undefined })],
      ["null on accrue", trade({ ...bare, trade: null })],
      // The same evidence and amount rules as every other effect.
      ["unfinalized", nonTrade({ ...bare, finalized: false })], ["unmatched", nonTrade({ ...bare, verdict: "unknown" })],
      ["other project", nonTrade({ ...bare, project: "Q" })], ["other asset", nonTrade({ ...bare, asset: { ...bare.asset, assetId: "B" } })],
      ["other effect id", nonTrade({ ...bare, effectId: "earn" })], ["failed", nonTrade({ ...bare, manifest: { ...bare.manifest, succeeded: false } })],
      ["future", nonTrade({ ...bare, occurrence: 4n })], ["before zero", nonTrade({ ...bare, occurrence: -1n })],
      ["number time", nonTrade({ ...bare, occurrence: 0 })], ["zero denominator", nonTrade({ ...bare, creator: { numerator: 1n, denominator: 0n } })],
      ["negative", nonTrade({ ...bare, creator: { numerator: -1n, denominator: 3n } })],
      ["number amount", nonTrade({ ...bare, creator: { numerator: 1, denominator: 3n } })],
      ["no amount", nonTrade({ ...bare, creator: undefined })], ["no earning", { kind: "accrueNonTradeEarning", args: [] } as unknown as Command]];
    const h = openHistory(p, now, matrix);
    const empty = openHistory(p, now, matrix).snapshot();
    for (const [label, command] of refused) {
      const direct = reference(p, now);
      assert.equal(direct.append(command), "refused", label);
      assert.equal(h.append(command), "refused", label);
      assert.deepEqual(accounting(h.snapshot()), accounting(empty), label);
      assert.deepEqual(accounting(h.snapshot()), direct.state(), label);
    }
    // Every refusal replays as a refusal, and none of them claimed the physical effect.
    for (const writer of [h, ...restores(p, now, h)]) {
      assert.equal(writer.append(nonTrade(bare)), "accepted");
      assert.deepEqual(rows(writer.snapshot().lots), [[bare.effectId, "Alice", "creator", "non-trade", exact(4n)]]);
    }
  });

  it("serialization never changes what the ledger reads", () => {
    const { trade: witness, ...bare } = earning(4n);
    /** Its class serializes to something else. A structured copy reads the real fields. */
    class Custom {
      readonly #json: unknown;
      constructor(real: object, json: unknown) { Object.assign(this, real); this.#json = json; }
      toJSON() { return this.#json; }
    }
    const amount = (creator: unknown) => ({ ...bare, creator });
    const four = { integer: "4" }, one = { integer: "1" }, zero = { integer: "0" };
    const later = { ...bare, ...occurrence("later") };
    const throwing = Object.defineProperty({ ...bare }, "creator", { enumerable: true, get() { throw new Error("unreadable"); } });
    // Each list is sent in order to a history and to a direct session.
    const sent: [label: string, outcomes: string, held: boolean, earnings: unknown[]][] = [
      // The witness is there, whatever the object says about itself.
      ["own toJSON hides the witness", "refused", false, [{ ...bare, trade: witness, toJSON: () => bare }]],
      ["class toJSON hides the witness", "refused", false, [new Custom({ ...bare, trade: witness }, bare)]],
      ["class toJSON hides an undefined witness", "refused", false, [new Custom({ ...bare, trade: undefined }, bare)]],
      // The journal's own form of an integer is not an integer.
      ["encoded numerator", "refused", false, [amount({ numerator: four, denominator: 1n })]],
      ["encoded denominator", "refused", false, [amount({ numerator: 4n, denominator: one })]],
      ["encoded time", "refused", false, [{ ...bare, occurrence: zero }]],
      ["invalid encoded numerator", "refused", false, [amount({ numerator: { integer: "x" }, denominator: 1n })]],
      ["nested encoded numerator", "refused", false, [amount({ numerator: { integer: 4n }, denominator: 1n })]],
      // A boxed value is not the value. JSON would unwrap it.
      ["boxed flag", "refused", false, [{ ...bare, finalized: Object(true) }]],
      ["boxed manifest flag", "refused", false, [{ ...bare, manifest: { ...bare.manifest, complete: Object(true) } }]],
      ["boxed verdict", "refused", false, [{ ...bare, verdict: Object("matched") }]],
      ["boxed amount", "refused", false, [amount({ numerator: Object(4n), denominator: 1n })]],
      // Neither can be copied, so a direct session refuses both.
      ["proxy", "refused", false, [new Proxy({ ...bare }, {})]], ["unreadable field", "refused", false, [throwing]],
      // Contradictory evidence holds the scope, however its amount looks.
      ["mismatch with an encoded amount", "refused refused", true, [{ ...amount({ numerator: four, denominator: 1n }), verdict: "mismatched" }, later]],
      ["mismatch with an undefined note", "refused refused", true, [{ ...bare, verdict: "mismatched", note: undefined }, later]],
      // A good earning books its real amount, and its retry books nothing.
      ["class toJSON inflates the amount", "accepted accepted", false,
        [new Custom(bare, amount({ numerator: 1_000_000n, denominator: 1n })), bare]],
      ["undefined note", "accepted accepted", false, [{ ...bare, note: undefined }, bare]],
      ["undefined trade key inside the manifest", "accepted accepted", false,
        [{ ...bare, manifest: { ...bare.manifest, trade: undefined } }, bare]],
      ["date note", "accepted accepted", false, [{ ...bare, note: new Date(0) }, { ...bare, note: new Date(0) }]],
      ["another date", "accepted refused", true, [{ ...bare, note: new Date(0) }, { ...bare, note: new Date(1) }]],
      ["encoded notes", "accepted accepted", false, [1, 2].map(() => ({ ...bare, note: [four, { integer: "x" }] }))]];
    for (const [label, outcomes, held, earnings] of sent) {
      const h = openHistory(p, now, matrix), direct = reference(p, now), d = openDurableHistory(p, now, matrix);
      const image = d.save();
      for (const writer of [direct, h, d]) assert.equal(earnings.map(e => writer.append(nonTrade(e))).join(" "), outcomes, label);
      const { lots, ...state } = h.snapshot();
      assert.equal(state.held, held, label);
      assert.deepEqual(rows(lots), outcomes.startsWith("accepted") ? [[bare.effectId, "Alice", "creator", "non-trade", exact(4n)]] : [], label);
      assert.deepEqual(accounting(h.snapshot()), direct.state(), label);
      restores(p, now, h);
      const saved = d.save(), tail = d.tailSince(image.head), none = d.tailSince(saved.head);
      for (const [from, rest] of [[image, tail], [saved, none]] as const) {
        const recovered = recoverDurableHistory(p, from.bytes, from.digest, rest.bytes, rest.head, now, matrix, matrix);
        assert.deepEqual(accounting(recovered.snapshot()), direct.state(), label);
      }
    }
  });

  it("a command that becomes a non-trade earning only when serialized is refused", () => {
    let reads = 0;
    const disguised = [{ kind: "collect", args: [], toJSON: () => nonTrade(third) },
      { get kind() { return reads++ === 0 ? "collect" : "accrueNonTradeEarning"; }, args: [third] }, null];
    const h = openHistory(p, now, matrix);
    for (const command of disguised) assert.equal(h.append(command as unknown as Command), "refused");
    for (const writer of [h, ...restores(p, now, h)]) {
      assert.deepEqual([writer.snapshot().held, writer.snapshot().lots], [false, []]);
    }
  });

  it("an operation that the history does not know stays refused, live and restored", () => {
    const h = openHistory(p, now, matrix);
    const before = accounting(h.snapshot());
    const kinds = ["accrueNonTrade", "accruenontradeearning", "AccrueNonTradeEarning", "accrueNonTradeEarning ", "forActor", "snapshot",
      "balance", "canClaim", "constructor", "toString", "__proto__", "", null, undefined, 1];
    for (const kind of kinds) {
      assert.equal(h.append({ kind, args: [third] } as unknown as Command), "refused", String(kind));
      assert.deepEqual(accounting(h.snapshot()), before, String(kind));
    }
    for (const restored of restores(p, now, h)) assert.deepEqual(accounting(restored.snapshot()), before);
  });

  it("one physical effect sent under both kinds holds the scope across every restore", () => {
    const whole = nonTradeEarning(5n), fill = earning(5n);
    const other = { ...third, ...occurrence("later") };
    for (const [first, second, kind] of [[nonTrade(whole), trade(fill), "non-trade"], [trade(fill), nonTrade(whole), "trade"]] as const) {
      const h = openHistory(p, now, matrix), direct = reference(p, now);
      assert.deepEqual([h.append(first), direct.append(first)], ["accepted", "accepted"]);
      assert.equal(h.snapshot().held, false);
      assert.deepEqual([h.append(second), direct.append(second)], ["refused", "refused"]);
      const held = h.snapshot();
      assert.deepEqual([held.held, rows(held.lots)], [true, [[whole.effectId, "Alice", "creator", kind, exact(5n)]]]);
      assert.deepEqual(accounting(held), direct.state());
      const blocked = (writer: { append: typeof h.append; snapshot: typeof h.snapshot }) => {
        for (const command of [nonTrade(other), trade({ ...fill, ...occurrence("fill-2") }), collect(5n)]) {
          assert.equal(writer.append(command), "refused");
        }
        assert.deepEqual(accounting(writer.snapshot()), accounting(held));
      };
      for (const restored of restores(p, now, h)) blocked(restored);
      // The conflict sits in the tail, then in the image.
      for (const cut of [1, 2]) {
        const d = openDurableHistory(p, now, matrix);
        let image = d.save();
        for (const [i, command] of [first, second].entries()) {
          d.append(command);
          if (i + 1 === cut) image = d.save();
        }
        const tail = d.tailSince(image.head);
        const recovered = recoverDurableHistory(p, image.bytes, image.digest, tail.bytes, tail.head, now, matrix, matrix);
        assert.deepEqual(recovered.snapshot(), d.snapshot());
        blocked(recovered);
      }
    }
  });

  it("a non-trade earning for a closed period holds the scope across every restore", () => {
    const day = () => DAY;
    const h = openHistory(p, day, matrix), direct = reference(p, day);
    for (const command of [nonTrade(third), closing, nonTrade(third)]) {
      assert.deepEqual([h.append(command), direct.append(command)], ["accepted", "accepted"]);
    }
    assert.equal(h.snapshot().held, false);
    assert.deepEqual([h.append(nonTrade(fiveThirds)), direct.append(nonTrade(fiveThirds))], ["refused", "refused"]);
    for (const writer of [h, ...restores(p, day, h)]) {
      assert.deepEqual(accounting(writer.snapshot()), direct.state());
      assert.deepEqual([writer.snapshot().held, writer.snapshot().lots.map(l => l.earned)], [true, [exact(1n, 3n)]]);
    }
  });

  it("a clock rollback stops the booking and a changing field books one journaled value", () => {
    let time = 5n;
    const h = openHistory(p, () => time, matrix);
    assert.equal(h.append(nonTrade(third)), "accepted");
    time = 4n;
    assert.throws(() => h.append(nonTrade(fiveThirds)), ClockRollback);
    time = 5n;
    assert.deepEqual(rows(h.snapshot().lots), [[third.effectId, "Alice", "creator", "non-trade", exact(1n, 3n)]]);
    assert.deepEqual(h.snapshot().clockIncidents, [{ observed: 4n, highWaterMark: 5n }]);
    let reads = 0;
    const changing = Object.defineProperty({ ...fiveThirds }, "creator", { enumerable: true,
      get: (): Earning["creator"] => reads++ === 0 ? fiveThirds.creator : { numerator: 1_000_000n, denominator: 1n } });
    assert.equal(h.append(nonTrade(changing)), "accepted");
    assert.deepEqual(h.snapshot().lots.map(l => l.earned), [exact(1n, 3n), exact(5n, 3n)]);
    restores(p, () => time, h);
  });
});

describe("journals written before the history knew non-trade earnings", () => {
  const p = policy(), now = () => 0n;
  const start = openHistory(p, now, matrix).checkpoint().head;
  const mismatch = nonTrade({ ...third, verdict: "mismatched" });
  type Records = Parameters<typeof oldJournal>[1];
  const restore = (j: ReturnType<typeof oldJournal>) => restoreHistory(p, j.bytes, j.head, now, matrix);
  /** The first refusal would book today, the second would hold the scope, and the third stays a refusal. */
  const refusals: Records = [[nonTrade(third), "refused"], [mismatch, "refused"], [nonTrade(earning(4n)), "refused"]];
  const records: Records = [[trade(earning(5n)), "accepted"], ...refusals, [trade({ ...earning(2n), ...occurrence("fill") }), "accepted"]];

  /**
   * Every durable save that the old writer could make along these records, with the tail to the last one. A refusal
   * never changed its state, so an image holds the state of the accepted records and the head of all of them.
   */
  function saves(all: Records) {
    const journal = (n: number) => oldJournal(start, all.slice(0, n), { evidence: [] });
    const { bytes: whole, head } = journal(all.length);
    return Array.from({ length: all.length + 1 }, (_, cut) => {
      const writer = openDurableHistory(p, now, matrix), at = journal(cut);
      for (const [command, outcome] of all.slice(0, cut)) if (outcome === "accepted") assert.equal(writer.append(command), outcome);
      const image = serialize({ ...deserialize(writer.save().bytes), head: at.head });
      return () => recoverDurableHistory(p, image, sha256(image), whole.subarray(at.bytes.length), head, now, matrix, matrix);
    });
  }

  it("an old refusal restores to one state from every save position", () => {
    const booked = [["fill", 2n], ["earn", 5n]].map(([label, n]) =>
      [occurrence(label as string).effectId, "Alice", "creator", "trade", exact(n as bigint)]).sort();
    for (const recover of saves(records)) {
      const recovered = recover();
      assert.equal(recovered.snapshot().sourceJournalHead, oldJournal(start, records, { evidence: [] }).head);
      assert.deepEqual([recovered.snapshot().held, rows(recovered.snapshot().lots).sort()], [false, booked]);
      // The effect was never booked, so it books once now. The contradictory evidence holds the scope once it is read.
      const later = nonTrade({ ...fiveThirds, verdict: "mismatched" });
      assert.deepEqual([nonTrade(third), nonTrade(third), later].map(recovered.append), ["accepted", "accepted", "refused"]);
      const { held, lots } = recovered.snapshot();
      assert.deepEqual([held, rows(lots.filter(l => l.kind === "non-trade"))],
        [true, [[third.effectId, "Alice", "creator", "non-trade", exact(1n, 3n)]]]);
    }
  });

  it("an old refusal restores unchanged from its journal and from its detached snapshot", () => {
    for (const record of refusals) {
      const old = oldJournal(start, [record]);
      // The snapshot that the old writer saved: nothing booked, and nothing held.
      const snapshot = { ...openHistory(p, now, matrix).snapshot(), sourceJournalHead: old.head };
      const detached = { ...ledgerContract, sourceJournalHead: old.head, head: old.head, highWaterMark: 0n, bytes: old.bytes };
      for (const h of [restore(old), importSnapshot(p, snapshot, detached, old.head, now, matrix)]) {
        assert.deepEqual(h.snapshot(), snapshot);
        assert.deepEqual(h.checkpoint().bytes, old.bytes);
      }
    }
    // The old caller could still book that effect as a trade. The non-trade kind then contradicts it.
    const both = restore(oldJournal(start, [[nonTrade(nonTradeEarning(5n)), "refused"], [trade(earning(5n)), "accepted"]]));
    assert.deepEqual([both.snapshot().held, both.snapshot().lots.map(l => l.kind)], [false, ["trade"]]);
    assert.equal(both.append(nonTrade(nonTradeEarning(5n))), "refused");
    assert.equal(both.snapshot().held, true);
  });

  it("an old refusal for a closed period leaves the scope open", () => {
    const h = openHistory(p, () => DAY, matrix);
    assert.equal(h.append(closing), "accepted");
    const c = h.checkpoint(), tail = oldJournal(c.head, [[nonTrade(third), "refused"]], { time: DAY });
    const restored = restoreHistory(p, Buffer.concat([c.bytes, tail.bytes]), tail.head, () => DAY, matrix);
    assert.deepEqual(accounting(restored.snapshot()), accounting(h.snapshot()));
    assert.deepEqual([restored.append(nonTrade(third)), restored.snapshot().held], ["refused", true]);
  });

  it("only a dispatched record books, and only a non-trade record carries that mark", () => {
    const h = openHistory(p, now, matrix);
    assert.deepEqual([nonTrade(third), mismatch].map(h.append), ["accepted", "refused"]);
    const dispatched = oldJournal(start, [[nonTrade(third), "accepted"], [mismatch, "refused"]], { dispatched: true });
    assert.deepEqual(h.checkpoint().bytes, dispatched.bytes);
    assert.deepEqual(restore(dispatched).snapshot(), h.snapshot());
    const collected: Records = [[collect(1n), "accepted"]];
    for (const wrong of [oldJournal(start, [[nonTrade(third), "accepted"]]), oldJournal(start, collected, { dispatched: true }),
      oldJournal(start, [[nonTrade(third), "refused"]], { dispatched: true }),
      ...["true", 1, false, null].map(dispatched => oldJournal(start, [[nonTrade(third), "refused"]], { dispatched }))]) {
      assert.throws(() => restore(wrong), /inconsistent frame/);
    }
  });

  it("an accepted record of another operation is written, restored and retried as before", () => {
    const received = collection(3n);
    // JSON drops these keys, so the old writer booked this collection without them.
    const sent = { ...received, trade: undefined, manifest: { ...received.manifest, trade: undefined } };
    const command: Command = { kind: "collect", args: [sent] };
    const old = oldJournal(start, [[command, "accepted"]]);
    const h = openHistory(p, now, matrix);
    assert.equal(h.append(command), "accepted");
    assert.deepEqual(h.checkpoint().bytes, old.bytes);
    for (const writer of [restore(old), ...saves([[command, "accepted"]]).map(recover => recover())]) {
      const before = accounting(writer.snapshot());
      for (const retry of [command, collect(3n)]) assert.equal(writer.append(retry), "accepted");
      assert.deepEqual(accounting(writer.snapshot()), before);
      assert.deepEqual([before.held, before.journal.length], [false, 1]);
    }
  });
});
