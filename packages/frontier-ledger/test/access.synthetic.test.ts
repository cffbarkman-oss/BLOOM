import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { openSimulation, policy, claim, collection, delivery, earning, grant, nonTradeEarning, price, direction, occurrence } from "./fixtures.synthetic.js";
import type { LedgerActor } from "../src/session.js";

const roles = ["holder", "creator", "operator", "observer", "period-verifier", "reservation", "dispatcher", "reconciler", "expense-controller"] as const;
const permitted = {
  accrue: "observer", accrueNonTradeEarning: "observer", collect: "observer", close: "period-verifier", reserve: "reservation",
  reserveBatch: "reservation", handoff: "dispatcher", settle: "reconciler", release: "reconciler",
  reserveExpenses: "expense-controller", recordExpense: "reconciler"
} as const;
const actor = (role: LedgerActor["role"], subject = "Alice"): LedgerActor =>
  ({ role, subject, project: "P", version: "v1", issued: 0n, expires: 100000n });

function fixture() {
  const ledger = openSimulation({...policy([direction("Alice",500000n),direction("Bob",500000n)]),
    operatingBudget: { intent: "cost", destination: "fees", maximum: 1n }}, () => 86400n);
  ledger.accrue(earning(100n));
  ledger.collect({...collection(100n), operating: 1n, grossDebit: 101n});
  return ledger;
}
describe("synthetic F5 project authority", () => {
  for (const role of roles) for (const name of Object.keys(permitted) as (keyof typeof permitted)[]) {
    it(role + " / " + name, () => {
      const ledger = fixture();
      const session = ledger.forActor(() => actor(role));
      const r = claim(2n), g = grant(r);
      if (["handoff","settle","release"].includes(name)) ledger.reserve(r,price,g);
      if (name === "recordExpense") ledger.reserveExpenses("cost");
      const calls = {
        accrue: () => session.accrue({...earning(1n), ...occurrence("second")}),
        accrueNonTradeEarning: () => session.accrueNonTradeEarning({...nonTradeEarning(1n, 3n), ...occurrence("third")}),
        collect: () => session.collect({...collection(1n), ...occurrence("second")}),
        close: () => session.close({synthetic:true, complete:true, project:"P", mint:"M", earningsComplete:true,
          start:0n,end:86400n,excludedOwners:["pool"],accounts:[],transfers:[],supply:0n}),
        reserve: () => session.reserve(r,price,g),
        reserveBatch: () => session.reserveBatch([{request:r,price,grant:g}]),
        handoff: () => session.handoff(r,price,g),
        settle: () => session.settle(delivery(2n)),
        release: () => session.release({...delivery(0n),exposure:"permanently-closed",outcome:"verified-no-effect"}),
        reserveExpenses: () => session.reserveExpenses("cost"),
        recordExpense: () => session.recordExpense({...delivery(1n),claimKey:"cost",destination:"fees"})
      };
      if (permitted[name] === role) calls[name]();
      else {
        const before = ledger.snapshot();
        assert.throws(calls[name], /ledger authority/);
        assert.deepEqual(ledger.snapshot(),before);
      }
    });
  }
  it("rechecks authority for writes and isolates historical observations from new grants", () => {
    const ledger = fixture();
    const r = claim(2n), g = grant(r);
    let identity: LedgerActor | undefined = actor("reservation");
    const handle = ledger.forActor(()=>identity);
    handle.reserve(r,price,g);
    const before = ledger.snapshot();
    for (const invalid of [undefined, {...actor("dispatcher"),expires:86400n},
      {...actor("dispatcher"),version:"old"}, {...actor("dispatcher"),project:"other"}]) {
      identity = invalid;
      assert.throws(()=>handle.handoff(r,price,g),/ledger authority/);
      assert.deepEqual(ledger.snapshot(),before);
    }
    identity = actor("reconciler");
    assert.throws(()=>handle.settle({...delivery(2n), project:"other"}), /outside project/);
    assert.deepEqual(ledger.snapshot(),before);
    handle.settle(delivery(2n));
    assert.equal(ledger.forActor(()=>actor("holder")).claimStatus(r.id).status,"delivery-observed");
  });
  it("filters before paginating and exposes detached projections only", () => {
    const ledger = fixture();
    for (const [id, who] of [["one","Alice"],["two","Bob"],["three","Alice"]]) {
      const r = {...claim(1n,who), id, idempotencyKey:id};
      ledger.reserve(r,price,grant(r));
    }
    const holder = ledger.forActor(() => actor("holder"));
    const creator = ledger.forActor(() => actor("creator"));
    const ops = ledger.forActor(() => actor("operator"));
    assert.deepEqual(holder.page(0,1).claims.map(c=>c.id),["one"]);
    assert.deepEqual(holder.page(1,1).claims.map(c=>c.id),["three"]);
    assert.equal(holder.page(1,1).next,null);
    assert.deepEqual(holder.snapshot(),{synthetic:true,profile:"test",project:"P",kind:"claims",claims:[
      {id:"one",amount:1n,status:"reserved"},{id:"three",amount:1n,status:"reserved"}]});
    holder.page(0,1).claims[0].id = "changed";
    assert.equal(holder.page(0,1).claims[0].id,"one");
    assert.equal(holder.claimStatus("two").status,"unknown");
    assert.deepEqual(holder.claimStatus("two"),holder.claimStatus("missing"));
    assert.equal(creator.claimStatus("two").status,"reserved");
    for (const role of roles.filter(role => role !== "creator" && role !== "holder")) {
      const handle = ledger.forActor(() => actor(role));
      assert.throws(()=>handle.claimStatus("one"),/ledger authority/);
      assert.throws(()=>handle.page(0,1),/ledger authority/);
      if (role !== "operator") assert.throws(()=>handle.snapshot(),/ledger authority/);
    }
    assert.equal(creator.page(0,8).claims.length,3);
    assert.deepEqual(ops.snapshot(),{synthetic:true,profile:"test",project:"P",kind:"aggregate",claimCount:3,reserved:3n});
    assert.throws(()=>ops.page(0,1),/ledger authority/);
    let identity: LedgerActor | undefined = actor("holder");
    const handle = ledger.forActor(()=>identity);
    for (const invalid of [{...actor("creator"),project:"other"}, {...actor("holder"),version:"old"},
      {...actor("holder"),expires:86400n},{...actor("holder"),issued:86401n},undefined]) {
      identity = invalid;
      assert.throws(()=>handle.page(1,1),/ledger authority/);
      assert.throws(()=>handle.snapshot(),/ledger authority/);
    }
  });
});
