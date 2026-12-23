import assert from "node:assert/strict";
import test from "node:test";
import { label, MigrationJournal } from "../src/coordinator.synthetic.js";
import { DenyByDefaultFeeDestination } from "../src/destination.js";
import { fixture } from "./fixture.synthetic.js";

type Scenario = ReturnType<typeof fixture>;

// Nodes close by receipt. Deduction legs reconcile against the final proof.
function dispatch(s: Scenario, node: string) {
  for (const phase of ["reserve", "sign", "simulation", "send"]) {
    assert.equal(s.step(), phase, node);
    assert.equal(s.journal.checkpoint().at(-1)?.node, node);
  }
}

function close(s: Scenario, node: string) {
  dispatch(s, node);
  s.observe(node, { occurrence: node === "migrate" ? "migration" : node + "-tx" });
  assert.equal(s.step(), "close");
  s.clear();
}

function expectPrefix(s: Scenario, nodes: readonly string[]) {
  const entries = s.journal.checkpoint();
  assert.deepEqual(entries.filter(e => e.phase === "close").map(e => e.node), nodes);
  assert.equal(entries.some(e => e.phase === "graduate"), false);
  assert.equal(s.journal.deliver(() => assert.fail("premature graduation marker")), false);
}

function expectGraduation(s: Scenario) {
  expectPrefix(s, s.plan.nodes);
  assert.equal(s.step(), "graduate");
  const entries = s.journal.checkpoint();
  s.restart();
  assert.equal(s.step(), "graduated");
  assert.deepEqual(s.journal.checkpoint(), entries);
  assert.equal(entries.filter(e => e.phase === "graduate").length, 1);
  const markers: unknown[] = [];
  assert.equal(s.journal.deliver(marker => markers.push(marker)), true);
  assert.deepEqual(markers, [{
    ...label, project: "project", mint: "base", curve: "curve", pool: "pool", occurrence: "migration",
  }]);
}

test("native destination denies missing and apparently complete rights", () => {
  const port = new DenyByDefaultFeeDestination();
  // Untyped callers can omit the contract entirely.
  for (const args of [[], [undefined], [null], [{}], [fixture().binding.rights]]) {
    assert.equal(Reflect.apply(port.assess, port, args), "denied");
  }
});

test("neither fee stream can redirect the reviewed destination", () => {
  for (const pool of ["curve", "pool"]) {
    for (const destination of ["", "operator", "unreviewed"]) {
      const s = fixture();
      const rights = s.binding.rights;
      rights.streams.find(stream => stream.pool === pool)!.authorizedDestination = destination;
      assert.equal(new DenyByDefaultFeeDestination().assess(rights), "denied");
      assert.equal(s.ports.destination!.assess(rights), "denied");
      const journal = MigrationJournal.ledger()(s.binding);
      assert.equal(journal.worker(s.ports)(s.binding), "F10-denied");
      assert.deepEqual(journal.checkpoint(), []);
    }
  }
});

test("losing destination approval blocks both reservation and final delivery", () => {
  for (const count of [0, 1, 2]) {
    const s = fixture();
    const prefix = s.plan.nodes.slice(0, count);
    for (const node of prefix) close(s, node);
    delete s.ports.destination;
    const before = s.journal.checkpoint();
    s.restart();
    assert.equal(s.step(), "F10-denied");
    assert.deepEqual(s.journal.checkpoint(), before);
    expectPrefix(s, prefix);
  }
});

test("external observation cannot bypass destination approval on restart", () => {
  const s = fixture();
  close(s, "install");
  s.observe("migrate", { actor: "external" });
  assert.equal(s.step(), "observe-external");
  const pending = s.journal.checkpoint();
  const approved = s.ports.destination;
  delete s.ports.destination;
  s.restart();
  assert.equal(s.step(), "F10-denied");
  assert.deepEqual(s.journal.checkpoint(), pending);
  expectPrefix(s, ["install"]);
  s.ports.destination = approved;
  assert.equal(s.step(), "close");
  expectGraduation(s);
});

test("diverted rights after the last close block graduation across restart", () => {
  const s = fixture();
  close(s, "install");
  dispatch(s, "migrate");
  const rightsAfter = structuredClone(s.binding.rights);
  rightsAfter.streams[1].authorizedDestination = "operator";
  s.ports.postEffect = receipt => ({ ...label, receipt, rightsAfter });
  s.observe("migrate");
  assert.equal(s.step(), "close");
  assert.equal(s.journal.checkpoint().at(-1)?.postEffect, null);
  s.restart();
  assert.equal(s.step(), "F7-unqualified");
  expectPrefix(s, s.plan.nodes);
});

const nodes = ["install", "fund", "migrate"] as const;

function atDispatch(index: number) {
  const s = fixture();
  s.plan.nodes = nodes;
  s.plan.cap = 3n * s.plan.maxCost;
  s.ports.completion = () => assert.fail("requested proof with an open node");
  for (const node of nodes.slice(0, index)) close(s, node);
  dispatch(s, nodes[index]);
  return s;
}

test("a finalized failure at any node stops the entire migration", () => {
  for (const [index, node] of nodes.entries()) {
    const s = atDispatch(index);
    s.observe(node, { outcome: "finalized-no-success", occurrence: node + "-failed" });
    assert.equal(s.step(), "failure");
    const failed = s.journal.checkpoint();
    assert.equal(failed.at(-1)?.node, node);
    s.restart();
    s.observe(node);
    assert.equal(s.step(), "failed");
    assert.deepEqual(s.journal.checkpoint(), failed);
    expectPrefix(s, nodes.slice(0, index));
  }
});

test("a timeout at any node holds exposure without redispatch", () => {
  for (const [index, node] of nodes.entries()) {
    const s = atDispatch(index);
    // Missing evidence after send models a timeout.
    const sent = s.journal.checkpoint();
    assert.equal(s.step(), "exposure-held");
    assert.deepEqual(s.journal.checkpoint(), sent);
    s.observe(node, { outcome: "unknown", occurrence: node + "-pending" });
    assert.equal(s.step(), "exposure-held");
    const held = s.journal.checkpoint();
    assert.equal(held.at(-1)?.phase, "uncertain");
    s.clear();
    s.restart();
    assert.equal(s.step(), "exposure-held");
    assert.deepEqual(s.journal.checkpoint(), held);
    expectPrefix(s, nodes.slice(0, index));
  }
});

test("mismatched receipts never close the first, middle or last node", () => {
  for (const [index, node] of nodes.entries()) {
    for (const change of [{ node: "foreign" }, { reservation: -1 }, { payer: "other" }, { costAsset: "base" }]) {
      const s = atDispatch(index);
      s.observe(node, { occurrence: node + "-tx" });
      const receipt = s.ports.observe(s.binding, node)!;
      // Inject the mismatch past the fixture's node filter.
      s.ports.observe = () => ({ ...receipt, ...change });
      assert.equal(s.step(), "exposure-held");
      assert.equal(s.journal.checkpoint().at(-1)?.phase, "uncertain");
      s.restart();
      assert.equal(s.step(), "exposure-held");
      expectPrefix(s, nodes.slice(0, index));
    }
  }
});

test("a late match completes exactly the missing node after recovery", () => {
  const s = atDispatch(1);
  s.observe("fund", { outcome: "unknown", occurrence: "fund-tx" });
  assert.equal(s.step(), "exposure-held");
  expectPrefix(s, ["install"]);
  s.restart();
  s.observe("fund", { occurrence: "fund-tx" });
  assert.equal(s.step(), "close");
  s.clear();
  close(s, "migrate");
  s.ports.completion = () => s.proof;
  assert.deepEqual(s.journal.checkpoint().filter(e => e.phase === "reserve").map(e => e.node), nodes);
  expectGraduation(s);
});

test("the final receipt must name the bound migration occurrence", () => {
  const s = atDispatch(2);
  s.observe("migrate", { occurrence: "other-migration" });
  assert.equal(s.step(), "close");
  s.restart();
  assert.equal(s.step(), "completion-held");
  expectPrefix(s, nodes);
});

test("a replay cannot transfer credit to a fresh reservation", () => {
  for (const relabel of [false, true]) {
    const s = fixture();
    close(s, "install");
    const first = s.journal.checkpoint().at(-1)!.receipt!;
    dispatch(s, "migrate");
    const observe = s.ports.observe;
    s.observe("migrate", { occurrence: first.occurrence });
    if (!relabel) s.ports.observe = () => structuredClone(first);
    for (let attempt = 0; attempt < 2; attempt++) {
      s.restart();
      assert.equal(s.step(), "exposure-held");
      expectPrefix(s, ["install"]);
    }
    s.ports.observe = observe;
    s.observe("migrate");
    assert.equal(s.step(), "close");
    assert.deepEqual(s.journal.checkpoint().filter(e => e.receipt).map(e => e.receipt?.occurrence),
      ["install-tx", "migration"]);
    expectGraduation(s);
  }
});

test("mid-flight binding edits cannot reopen or advance the journal", () => {
  const s = fixture();
  close(s, "install");
  dispatch(s, "migrate");
  const original = structuredClone(s.binding);
  // Mutate the caller's original object to catch shared nested references.
  const stream = s.binding.rights.streams[1];
  const beforeEdit = s.journal.checkpoint();
  stream.authorizedDestination = "operator";
  assert.equal(s.step(), "binding-conflict");
  assert.deepEqual(s.journal.checkpoint(), beforeEdit);
  stream.authorizedDestination = original.rights.streams[1].authorizedDestination;
  const redirected = structuredClone(original);
  redirected.rights.streams[1].authorizedDestination = "operator";
  for (const changed of [
    { ...original, mint: "other" },
    { ...original, route: "launchlab-cpmm" as const },
    { ...original, rights: { ...original.rights, successor: "other" } },
    redirected,
  ]) {
    const before = s.journal.checkpoint();
    assert.throws(() => s.open(changed), /shared migration binding conflict/);
    const worker = s.journal.worker(s.ports);
    assert.equal(worker(changed), "binding-conflict");
    assert.deepEqual(s.journal.checkpoint(), before);
    s.observe("migrate", { binding: changed });
    assert.equal(s.step(), "exposure-held");
    expectPrefix(s, ["install"]);
    s.clear();
  }
  s.observe("migrate");
  assert.equal(s.step(), "close");
  expectGraduation(s);
});

test("replaying the last receipt cannot append a second graduation", () => {
  const s = fixture();
  for (const node of s.plan.nodes) close(s, node);
  const last = s.journal.checkpoint().at(-1)!.receipt!;
  s.ports.observe = () => structuredClone(last);
  expectGraduation(s);
  const before = s.journal.checkpoint();
  assert.equal(s.open(structuredClone(s.binding)).worker(s.ports)(s.binding), "graduated");
  assert.deepEqual(s.journal.checkpoint(), before);
});

const maxUnits = (1n << 64n) - 1n;

test("both routes conserve outputs and residuals through full graduation", () => {
  for (const route of ["dbc-damm-v2", "launchlab-cpmm"] as const) {
    for (const supply of [806n, (1n << 53n) + 1n, maxUnits]) {
      const s = fixture(route);
      const [base, quote] = s.plan.reserves;
      // F4 supplies cumulative sold. Only the terminal fill permits reservation.
      let sold = 0n;
      for (const output of [301n, 495n, 4n]) {
        sold += output;
        s.fill.sold = sold;
        s.fill.output = output;
        s.fill.expectedOutput = output;
        if (sold < s.fill.target) {
          assert.equal(s.step(), "ineligible");
          assert.deepEqual(s.journal.checkpoint(), []);
        }
      }
      s.plan.fixedSupply = supply;
      s.plan.otherAllocation = 3n;
      base.gross = supply - sold - s.plan.otherAllocation;
      base.net = base.gross - 2n;
      s.fill.reserve = supply;
      quote.gross = s.fill.reserve;
      quote.net = base.net;
      quote.residual = 800n;
      quote.deductions = [
        ...quote.deductions,
        { asset: "quote", recipient: "quote-second", ordinal: "0.3", units: 2n },
      ];
      s.plan.terminalPrice = [1n, 1n];
      s.proof.nativeSpot = [2n, 2n];
      // Independent quote calculation includes both deductions.
      const credit = supply - 800n - 3n - 2n;
      s.proof.deductions = structuredClone([...base.deductions, ...quote.deductions]);

      for (const node of s.plan.nodes) close(s, node);
      for (const wrong of [[credit - 1n, credit], [credit, credit + 1n]] as const) {
        s.proof.initial = wrong;
        assert.equal(s.step(), "completion-held");
        expectPrefix(s, s.plan.nodes);
      }
      s.proof.initial = [credit, credit];
      expectGraduation(s);
      assert.equal(sold, s.fill.target);
      for (const [i, reserve] of s.plan.reserves.entries()) {
        const legs = s.proof.deductions.filter(leg => leg.asset === reserve.asset);
        const initial = s.proof.initial[i];
        assert.equal(initial, reserve.net);
        assert.ok(initial > 0n && reserve.residual >= 0n && legs.every(leg => leg.units >= 0n));
        const total = initial + reserve.residual + legs.reduce((sum, leg) => sum + leg.units, 0n);
        assert.equal(total, reserve.gross);
        if (i === 0) assert.equal(total + sold + s.plan.otherAllocation, supply);
        else assert.equal(total, s.fill.reserve);
      }
    }
  }
});

test("balanced partitions still require exact supply and fill reserve", () => {
  for (const side of ["supply", "reserve"]) {
    const s = fixture();
    if (side === "supply") s.plan.fixedSupply++;
    else s.fill.reserve++;
    assert.equal(s.step(), "plan-conflict");
    assert.deepEqual(s.journal.checkpoint(), []);
  }
});

test("one missing or extra unit blocks admission independently per asset", () => {
  for (const index of [0, 1]) {
    for (const delta of [-1n, 1n]) {
      const s = fixture();
      s.plan.reserves[index].residual += delta;
      assert.equal(s.step(), "plan-conflict");
      assert.deepEqual(s.journal.checkpoint(), []);
    }
  }
});

test("negative residuals and deductions fail even when gross balances", () => {
  for (const index of [0, 1]) {
    for (const negativeResidual of [true, false]) {
      const s = fixture();
      const reserve = s.plan.reserves[index];
      const difference = reserve.gross - reserve.net;
      reserve.residual = negativeResidual ? -1n : difference + 1n;
      reserve.deductions[0].units = negativeResidual ? difference + 1n : -1n;
      assert.equal(s.step(), "plan-conflict");
      assert.deepEqual(s.journal.checkpoint(), []);
    }
  }
});

test("invalid completing outputs cannot start migration", () => {
  for (const output of [-1n, 0n, 3n, 5n, maxUnits + 1n]) {
    const s = fixture();
    s.fill.output = output;
    if (output <= 0n || output > maxUnits) s.fill.expectedOutput = output;
    assert.equal(s.step(), "ineligible");
    assert.deepEqual(s.journal.checkpoint(), []);
  }
});

test("balanced replacements cannot change pinned fill or reserve partitions", () => {
  for (const replaceFill of [true, false]) {
    const s = fixture();
    close(s, "install");
    if (replaceFill) {
      s.fill.output++;
      s.fill.expectedOutput++;
    } else {
      const quote = s.plan.reserves[1];
      quote.residual--;
      quote.deductions[0].units++;
    }
    s.restart();
    assert.equal(s.step(), "plan-conflict");
    expectPrefix(s, ["install"]);
  }
});

test("every deduction must match even when per-asset totals agree", () => {
  const s = fixture();
  const quote = s.plan.reserves[1];
  quote.deductions = [
    { ...quote.deductions[0], units: 2n },
    { asset: "quote", recipient: "quote-second", ordinal: "0.3", units: 1n },
  ];
  const expected = structuredClone(s.plan.reserves.flatMap(r => r.deductions));
  for (const node of s.plan.nodes) close(s, node);
  const closed = s.journal.checkpoint();
  for (const [index, leg] of expected.entries()) {
    for (const deductions of [
      expected.filter((_, i) => i !== index),
      [...expected, leg],
      expected.map((entry, i) => i === index ? { ...entry, recipient: "operator" } : entry),
    ]) {
      s.proof.deductions = deductions;
      s.restart();
      assert.equal(s.step(), "completion-held", leg.ordinal);
      assert.deepEqual(s.journal.checkpoint(), closed);
      expectPrefix(s, s.plan.nodes);
    }
  }
  const [base, first, second] = expected;
  s.proof.deductions = [base, { ...first, units: 1n }, { ...second, units: 2n }];
  assert.equal(s.step(), "completion-held");
  expectPrefix(s, s.plan.nodes);
  s.proof.deductions = expected;
  expectGraduation(s);
});
