import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { exactPlan, label, nativePorts, type Receipt } from "../src/coordinator.synthetic.js";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "../src/destination.js";
import {
  summarizeMigrationPlanReadiness, type MigrationJournalEntry, type MigrationPlanReadiness, type MigrationPlanReadinessInput,
} from "../src/plan-readiness-audit.js";
import { fixture } from "./fixture.synthetic.js";

type Scenario = ReturnType<typeof fixture>;
function audit(s: Scenario, changes: Partial<MigrationPlanReadinessInput> = {}) {
  return summarizeMigrationPlanReadiness({
    binding: s.binding, plan: s.plan, fill: s.fill, journal: s.journal, destination: s.ports.destination, ...changes,
  });
}
const codes = (r: MigrationPlanReadiness) => r.findings.map(f => f.code);
const brief = (r: MigrationPlanReadiness) => [r.status, r.next.action, r.next.node, r.holds.map(h => h.code).join("+")];
function dispatch(s: Scenario) {
  for (const phase of ["reserve", "sign", "simulation", "send"]) assert.equal(s.step(), phase);
}
function close(s: Scenario, node: string) {
  dispatch(s);
  s.observe(node);
  assert.equal(s.step(), "close");
  s.clear();
}
function graduated() {
  const s = fixture();
  close(s, "install");
  close(s, "migrate");
  assert.equal(s.step(), "graduate");
  return s;
}
// Changes a stored receipt and its post-effect copy together.
function retouch(entry: MigrationJournalEntry, change: Partial<Receipt>) {
  Object.assign(entry.receipt!, change);
  if (entry.postEffect) Object.assign(entry.postEffect.receipt, change);
}
const BLOCKED_NONE = { action: "none", node: null };
const UNASSESSED = ["F7-protection", "availability", "later-node-observation", "pinned-plan"];

test("R01 ready plan pins the full report", () => {
  const s = fixture();
  assert.deepEqual(audit(s), {
    synthetic: true, status: "ready", next: { action: "reserve", node: "install" }, plan: "exact", fill: "eligible",
    destination: { source: "supplied", verdict: "synthetic-bound", nativeDefault: "denied" },
    journal: { length: 0, replay: "consistent", closed: [], node: "install", spent: 0n, graduated: false },
    findings: [], holds: [], unassessed: UNASSESSED,
  });
  assert.equal(s.step(), "reserve");
  // A ready report leaves F7 and availability to the coordinator, which may refuse.
  for (const [swap, outcome] of [
    [(p: Scenario["ports"]) => { p.protected = () => "unqualified"; }, "F7-unqualified"],
    [(p: Scenario["ports"]) => { p.availability = () => "paused"; }, "action-unavailable"],
  ] as const) {
    const g = fixture();
    swap(g.ports);
    assert.deepEqual([audit(g).status, audit(g).unassessed], ["ready", UNASSESSED]);
    assert.equal(g.step(), outcome);
  }
});

test("R02 real coordinator walk from empty to graduated", () => {
  const s = fixture();
  const seen = [brief(audit(s))];
  for (const node of ["install", "migrate"]) {
    for (const phase of ["reserve", "sign", "simulation", "send"]) {
      assert.equal(s.step(), phase);
      seen.push(brief(audit(s)));
    }
    s.observe(node);
    assert.equal(s.step(), "close");
    s.clear();
    seen.push(brief(audit(s)));
  }
  assert.equal(s.step(), "graduate");
  const done = audit(s);
  seen.push(brief(done));
  const open = "local-reservation-open";
  assert.deepEqual(seen, [
    ["ready", "reserve", "install", ""],
    ["held", "sign", "install", open], ["held", "simulation", "install", open],
    ["held", "send", "install", open], ["held", "await-receipt", "install", open],
    ["ready", "reserve", "migrate", ""],
    ["held", "sign", "migrate", open], ["held", "simulation", "migrate", open],
    ["held", "send", "migrate", open], ["held", "await-receipt", "migrate", open],
    ["held", "graduate", "migrate", "completion-unassessed"],
    ["graduated", "none", null, ""],
  ]);
  assert.deepEqual(done.journal, { length: 11, replay: "consistent", closed: ["install", "migrate"], node: null, spent: 6n, graduated: true });
  assert.equal(s.step(), "graduated");
});

test("R03 native default and odd destinations fail closed", () => {
  const s = fixture();
  const native = audit(s, { destination: undefined });
  assert.equal(native.status, "blocked");
  assert.deepEqual(native.destination, { source: "native-default", verdict: "denied", nativeDefault: "denied" });
  assert.deepEqual(native.findings, [{ code: "destination-denied", node: null, at: null, detail: "F10 destination denied the rights" }]);
  assert.deepEqual(native.next, BLOCKED_NONE);
  const ports: [FeeDestinationPort, string, string][] = [
    [new DenyByDefaultFeeDestination(), "denied", "destination-denied"],
    [{ assess: () => "bound" as never }, "unrecognised", "destination-unrecognised"],
    [{ assess: () => Promise.resolve("synthetic-bound") as never }, "unrecognised", "destination-unrecognised"],
    [{ assess: () => { throw Error("port down"); } }, "unavailable", "destination-unavailable"],
  ];
  for (const [destination, verdict, code] of ports) {
    const r = audit(s, { destination });
    assert.deepEqual([r.status, r.destination.source, r.destination.verdict, codes(r)], ["blocked", "supplied", verdict, [code]]);
  }
  delete s.ports.destination;
  assert.equal(s.step(), "F10-denied");
});

test("R04 a permissive native default blocks even when the coordinator admits", () => {
  const s = fixture();
  const original = DenyByDefaultFeeDestination.prototype.assess;
  try {
    for (const swap of [() => "synthetic-bound", () => { throw Error("patched"); }]) {
      DenyByDefaultFeeDestination.prototype.assess = swap as never;
      const supplied = audit(s);
      assert.deepEqual([supplied.status, supplied.destination.nativeDefault, codes(supplied)],
        ["blocked", "not-denied", ["destination-default-not-deny"]]);
    }
    DenyByDefaultFeeDestination.prototype.assess = (() => "synthetic-bound") as never;
    const native = audit(s, { destination: undefined });
    assert.deepEqual([native.destination.verdict, codes(native)], ["synthetic-bound", ["destination-default-not-deny"]]);
    delete s.ports.destination;
    // The coordinator alone would now reserve; the audit refuses that posture.
    assert.equal(s.step(), "reserve");
  } finally {
    DenyByDefaultFeeDestination.prototype.assess = original;
  }
  // Object.freeze(nativePorts) is shallow, so the instance itself can be patched.
  const t = fixture();
  try {
    (nativePorts.destination as { assess: unknown }).assess = () => "synthetic-bound";
    for (const destination of [t.ports.destination, undefined]) {
      const r = audit(t, { destination });
      assert.deepEqual([r.status, r.destination.nativeDefault, codes(r)], ["blocked", "not-denied", ["destination-default-not-deny"]]);
    }
    delete t.ports.destination;
    assert.equal(t.step(), "reserve");
  } finally {
    delete (nativePorts.destination as { assess?: unknown }).assess;
  }
  assert.equal(audit(fixture()).status, "ready");
});

test("R05 fill evidence keeps missing, pending and ineligible apart", () => {
  const s = fixture();
  const missing = audit(s, { fill: undefined });
  assert.deepEqual([missing.status, missing.fill, missing.plan, codes(missing)], ["blocked", "missing", "unchecked", ["fill-missing"]]);
  s.plan.terminalPrice = [2n, 5n];
  const both = audit(s, { fill: undefined });
  assert.deepEqual([both.plan, codes(both)], ["incomplete", ["fill-missing", "plan-terminal-price-mismatch"]]);
  const cases: [Partial<typeof s.fill>, string, string][] = [
    [{ ready: null }, "fill-not-ready", "readiness is still pending"],
    [{ ready: false }, "fill-not-ready", "fill is marked not ready"],
    [{ finalizedMatched: false }, "fill-not-finalized", "fill is not finalized and matched"],
    [{ genesis: "other" as never }, "fill-unlabelled", "fill lacks the synthetic label"],
    [{ sold: 1n << 64n }, "fill-amount-invalid", "fill figures must be u64 integers"],
    [{ sold: 799n }, "fill-sale-incomplete", "sold 799 of target 800"],
    [{ threshold: 101n }, "fill-reserve-below-threshold", "reserve 100 under threshold 101"],
    [{ cap: 10n }, "fill-debit-over-cap", "debit 11 against cap 10"],
    [{ output: 5n }, "fill-output-mismatch", "output 5 expected 4"],
  ];
  for (const [change, code, detail] of cases) {
    const r = audit(fixture(), { fill: { ...fixture().fill, ...change } });
    assert.deepEqual([r.status, r.fill, r.plan, r.findings.map(f => [f.code, f.detail])], ["blocked", "ineligible", "unchecked", [[code, detail]]]);
  }
  // Parity with the coordinator on the M01 grid of fill evidence.
  for (const ready of [null, false, true]) for (const sold of [799n, 800n, 801n])
    for (const reserve of [99n, 100n, 101n]) for (const finalizedMatched of [true, false]) {
      const g = fixture();
      Object.assign(g.fill, { ready, sold, reserve, finalizedMatched });
      g.plan.reserves[1].gross = reserve;
      g.plan.reserves[1].residual = reserve - 98n;
      const r = audit(g);
      const outcome = g.step();
      assert.equal(r.fill === "eligible", outcome !== "ineligible");
      assert.equal(r.status === "ready", outcome === "reserve");
    }
});

test("R06 plan completeness names each failing exactPlan clause", () => {
  const cases: [(s: Scenario) => void, string, ...string[]][] = [
    [s => { s.plan.fixedSupply++; }, "plan-supply-mismatch"],
    [s => { s.plan.reserves[1].gross++; s.plan.reserves[1].residual++; }, "plan-quote-reserve-mismatch"],
    [s => { s.plan.terminalPrice = [2n, 5n]; }, "plan-terminal-price-mismatch"],
    [s => { s.plan.reserves[0].residual--; }, "plan-reserve-partition-mismatch"],
    [s => { s.plan.reserves[1].deductions[0]!.ordinal = "0.1"; }, "plan-deductions-invalid"],
    [s => { s.plan.reserves[1].deductions[0]!.ordinal = "01"; }, "plan-deductions-invalid"],
    [s => { s.plan.reserves[0].deductions[0]!.asset = "quote"; }, "plan-deductions-invalid"],
    [s => { s.plan.nodes = ["install", "install"]; }, "plan-nodes-invalid"],
    [s => { s.plan.nodes = []; }, "plan-nodes-invalid"],
    [s => { s.plan.payer = ""; }, "plan-cost-invalid"],
    // A cap under the maximum also leaves no room for the first reservation.
    [s => { s.plan.cap = 3n; }, "plan-cost-invalid", "cost-cap-exhausted"],
    [s => { s.plan.cap = 1n << 64n; }, "plan-cost-invalid"],
    [s => { s.plan.reserves[1].asset = "base"; s.plan.reserves[1].deductions[0]!.asset = "base"; }, "plan-assets-invalid"],
    [s => { (s.plan as { genesis: string }).genesis = "other"; }, "plan-unlabelled"],
  ];
  for (const [mutate, code, ...also] of cases) {
    const s = fixture();
    mutate(s);
    assert.equal(exactPlan(s.plan, s.fill), false, code);
    const r = audit(s);
    assert.deepEqual([r.status, r.plan, codes(r), r.next], ["blocked", "incomplete", [code, ...also], BLOCKED_NONE], code);
    assert.equal(s.step(), "plan-conflict", code);
  }
  // exactPlan accepts this plan; the coordinator's separate base-mint check refuses it.
  const s = fixture();
  s.plan.reserves[0].asset = "other-mint";
  s.plan.reserves[0].deductions[0]!.asset = "other-mint";
  assert.equal(exactPlan(s.plan, s.fill), true);
  assert.deepEqual([audit(s).plan, codes(audit(s))], ["incomplete", ["plan-base-mint-mismatch"]]);
  assert.equal(s.step(), "plan-conflict");
});

test("R07 an unqualified plan blocks and leaves replay unchecked", () => {
  const s = fixture();
  close(s, "install");
  const r = audit(s, { plan: "unqualified" });
  assert.deepEqual([r.status, r.plan, codes(r), r.next], ["blocked", "unqualified", ["plan-unqualified"], BLOCKED_NONE]);
  assert.deepEqual(r.journal, { length: 5, replay: "unchecked", closed: [], node: null, spent: 3n, graduated: false });
  const fresh = fixture();
  fresh.ports.plan = () => "unqualified";
  assert.equal(fresh.step(), "F6-unqualified");
});

test("R08 incomplete journal states report holds and failures", () => {
  // A restarted worker meets an open reservation, then an unknown result.
  const crash = fixture();
  assert.equal(crash.step(), "reserve");
  crash.restart();
  assert.deepEqual(brief(audit(crash)), ["held", "sign", "install", "local-reservation-open"]);
  assert.equal(crash.step(), "exposure-held");
  crash.observe("install", { outcome: "unknown" });
  assert.equal(crash.step(), "exposure-held");
  assert.deepEqual(audit(crash).holds.map(h => [h.code, h.at]), [["local-reservation-open", 0], ["exposure-uncertain", 1]]);
  assert.deepEqual(audit(crash).next, { action: "await-receipt", node: "install" });
  crash.observe("install");
  assert.equal(crash.step(), "close");
  assert.deepEqual(brief(audit(crash)), ["ready", "reserve", "migrate", ""]);

  const external = fixture();
  external.observe("install", { actor: "external" });
  assert.equal(external.step(), "observe-external");
  assert.deepEqual(brief(audit(external)), ["held", "await-receipt", "install", "external-observation-open"]);
  assert.equal(external.step(), "close");
  external.clear();
  const after = audit(external);
  assert.deepEqual([...brief(after), after.journal.spent], ["ready", "reserve", "migrate", "", 0n]);

  const failed = fixture();
  dispatch(failed);
  failed.observe("install", { outcome: "finalized-no-success", cost: 2n });
  assert.equal(failed.step(), "failure");
  const stuck = audit(failed);
  assert.deepEqual([stuck.status, stuck.findings.map(f => [f.code, f.node, f.at]), stuck.holds, stuck.journal.spent],
    ["blocked", [["journal-node-failed", "install", 4]], [], 2n]);
  assert.equal(failed.step(), "failed");

  const undone = fixture();
  dispatch(undone);
  undone.observe("install", { outcome: "proven-no-dispatch", cost: 0n });
  assert.equal(undone.step(), "no-dispatch");
  undone.clear();
  assert.deepEqual(brief(audit(undone)), ["ready", "reserve", "install", ""]);
  assert.equal(undone.step(), "reserve");

  const unproven = fixture();
  unproven.ports.postEffect = () => undefined;
  close(unproven, "install");
  const blocked = audit(unproven);
  assert.deepEqual([blocked.status, blocked.findings.map(f => [f.code, f.node, f.at]), blocked.next],
    ["blocked", [["post-effect-unproven", "install", 4]], BLOCKED_NONE]);
  assert.equal(unproven.step(), "F7-unqualified");

  // Every node closed, but the last close carries a foreign occurrence.
  const wrong = fixture();
  close(wrong, "install");
  dispatch(wrong);
  wrong.observe("migrate", { occurrence: "other-tx" });
  assert.equal(wrong.step(), "close");
  wrong.clear();
  const mismatch = audit(wrong);
  assert.deepEqual([mismatch.status, mismatch.findings.map(f => [f.code, f.node, f.at]), mismatch.holds.map(h => h.code), mismatch.next],
    ["blocked", [["graduation-occurrence-mismatch", "migrate", 9]], ["completion-unassessed"], BLOCKED_NONE]);
  assert.equal(wrong.step(), "completion-held");
});

test("R09 the next reservation must fit the remaining cost cap", () => {
  const s = fixture();
  s.plan.cap = 6n;
  assert.equal(audit(s).status, "ready");
  close(s, "install");
  const r = audit(s);
  assert.deepEqual(r.findings, [{ code: "cost-cap-exhausted", node: "migrate", at: null, detail: "spent 3 plus 4 exceeds cap 6" }]);
  assert.equal(s.step(), "cap-exhausted");
});

test("R10 tampered checkpoints fail at the first impossible entry", () => {
  const s = graduated();
  assert.equal(audit(s).status, "graduated");
  const base = s.journal.checkpoint();
  const uncertain = { ...label, phase: "uncertain" as const, node: "install" };
  const cases: [string, (cp: MigrationJournalEntry[]) => void, number, string][] = [
    ["drop reserve", cp => { cp.splice(0, 1); }, 0, "sign must follow reserve"],
    ["swap stages", cp => { cp.splice(1, 2, cp[2]!, cp[1]!); }, 1, "simulation must follow sign"],
    ["cost over max", cp => retouch(cp[4]!, { cost: 5n }), 4, "local cost or payer outside plan"],
    ["foreign payer", cp => retouch(cp[4]!, { payer: "another" }), 4, "local cost or payer outside plan"],
    ["stale reservation", cp => retouch(cp[4]!, { reservation: 1 }), 4, "local result without its reservation"],
    ["reused occurrence", cp => retouch(cp[9]!, { occurrence: "install-tx" }), 9, "occurrence already settled"],
    ["wrong last occurrence", cp => retouch(cp[9]!, { occurrence: "other-tx" }), 10, "graduate without the migration occurrence"],
    ["skip a node", cp => { cp.unshift(cp.splice(5, 1)[0]!); }, 0, "entry for a node that is not current"],
    ["after graduate", cp => { cp.push(structuredClone(cp[10]!)); }, 11, "entry follows graduate"],
    ["early graduate", cp => { cp.splice(9, 1); }, 9, "graduate before every node closed"],
    ["receipt on reserve", cp => { cp[0]!.receipt = cp[4]!.receipt; }, 0, "receipt not allowed for this phase"],
    ["receipt dropped", cp => { delete cp[4]!.receipt; }, 4, "receipt missing for this phase"],
    ["rights drift", cp => { (cp[4]!.postEffect!.rightsAfter as { project: string }).project = "other"; }, 4,
      "post-effect does not match its receipt"],
    ["foreign binding", cp => retouch(cp[4]!, { binding: { ...s.binding, mint: "other" } }), 4, "receipt is not bound to this node"],
    ["foreign receipt label", cp => retouch(cp[4]!, { genesis: "other" as never }), 4, "receipt is not bound to this node"],
    ["receipt for next node", cp => retouch(cp[4]!, { node: "migrate" }), 4, "receipt is not bound to this node"],
    ["post-effect label", cp => { (cp[4]!.postEffect as { genesis: string }).genesis = "other"; }, 4,
      "post-effect does not match its receipt"],
    ["post-effect cost", cp => { cp[4]!.postEffect!.receipt.cost = 2n; }, 4, "post-effect does not match its receipt"],
    ["repeated uncertain", cp => { cp.splice(1, 0, uncertain, uncertain); }, 2, "uncertain entry repeated"],
    ["double reservation", cp => { cp.splice(1, 0, structuredClone(cp[0]!)); }, 1, "reserve while exposure is open"],
    ["matched failure", cp => { cp[4]!.phase = "failure"; }, 4, "outcome does not fit phase"],
    ["unsuccessful close", cp => retouch(cp[4]!, { outcome: "finalized-no-success" }), 4, "outcome does not fit phase"],
    ["foreign cost asset", cp => retouch(cp[4]!, { costAsset: "other" }), 4, "receipt cost or asset is invalid"],
    ["cost beyond u64", cp => retouch(cp[4]!, { cost: 1n << 64n }), 4, "receipt cost or asset is invalid"],
    ["post-effect on reserve", cp => { cp[0]!.postEffect = null; }, 0, "post-effect key does not fit this phase"],
    ["post-effect key dropped", cp => { delete cp[4]!.postEffect; }, 4, "post-effect key does not fit this phase"],
    ["unproven first close", cp => { cp[4]!.postEffect = null; }, 5, "reserve after an unproven post-effect"],
    ["unproven last close", cp => { cp[9]!.postEffect = null; }, 10, "graduate after an unproven post-effect"],
    ["graduate on first node", cp => { cp[10]!.node = "install"; }, 10, "graduate names another node"],
  ];
  for (const [name, tamper, at, detail] of cases) {
    const cp = structuredClone(base);
    tamper(cp);
    const r = audit(s, { journal: cp });
    assert.deepEqual([r.status, r.journal.replay, r.findings.map(f => [f.code, f.at, f.detail]), r.next],
      ["blocked", "inconsistent", [["journal-transition-invalid", at, detail]], BLOCKED_NONE], name);
  }
  // The same history replays against the plan given: a smaller cap makes the second reserve impossible.
  const capped = audit(s, { plan: { ...s.plan, cap: 6n } });
  assert.deepEqual(capped.findings.map(f => [f.code, f.at, f.detail]), [["journal-transition-invalid", 5, "reserve beyond the cost cap"]]);
});

test("R11 invalid inputs report invalid with every verdict unchecked", () => {
  const s = fixture();
  const cp = () => structuredClone(graduated().journal.checkpoint());
  const holes = ["install", "migrate"];
  delete holes[0];
  const cases: [string, unknown, [string, number | null][]][] = [
    ["null input", null, [["input-invalid", null]]],
    ["devnet binding", { binding: { ...s.binding, profile: "devnet" } }, [["input-binding-invalid", null]]],
    ["live mode", { binding: { ...s.binding, rights: { ...s.binding.rights, mode: "live" } } }, [["input-binding-invalid", null]]],
    ["same pools", { binding: { ...s.binding, rights: { ...s.binding.rights, successor: "curve" } } }, [["input-binding-invalid", null]]],
    ["unknown route", { binding: { ...s.binding, route: "other" } }, [["input-binding-invalid", null]]],
    ["mainnet rights", { binding: { ...s.binding, rights: { ...s.binding.rights, genesis: "mainnet" } } }, [["input-binding-invalid", null]]],
    ["empty mint", { binding: { ...s.binding, mint: "" } }, [["input-binding-invalid", null]]],
    ["number gross", { plan: { ...s.plan, reserves: [{ ...s.plan.reserves[0], gross: 40 }, s.plan.reserves[1]] } }, [["input-plan-invalid", null]]],
    ["one reserve", { plan: { ...s.plan, reserves: [s.plan.reserves[0]] } }, [["input-plan-invalid", null]]],
    ["sparse nodes", { plan: { ...s.plan, nodes: holes } }, [["input-plan-invalid", null]]],
    ["text fill", { fill: "fill" }, [["input-fill-invalid", null]]],
    ["object journal", { journal: {} }, [["input-journal-invalid", null]]],
    ["unknown phase", { journal: [{ ...label, phase: "settle", node: "install" }] }, [["input-journal-invalid", 0]]],
    ["devnet entry", { journal: [{ ...label, profile: "devnet", phase: "reserve", node: "install" }] }, [["input-journal-invalid", 0]]],
    ["number cost", { journal: cp().map((e, i) => i === 4 ? { ...e, receipt: { ...e.receipt, cost: 3 } } : e) }, [["input-journal-invalid", 4]]],
    ["no assess", { destination: {} }, [["input-destination-invalid", null]]],
    ["two problems", { binding: { ...s.binding, genesis: "mainnet" }, destination: { assess: "denied" } },
      [["input-binding-invalid", null], ["input-destination-invalid", null]]],
  ];
  for (const [name, change, expected] of cases) {
    const input = change === null ? null : { binding: s.binding, plan: s.plan, fill: s.fill, journal: s.journal, ...(change as object) };
    const r = summarizeMigrationPlanReadiness(input as never);
    assert.deepEqual([r.status, r.next, r.plan, r.fill, r.destination, r.holds, r.unassessed], ["invalid", BLOCKED_NONE, "unchecked",
      "unchecked", { source: "unchecked", verdict: "unchecked", nativeDefault: "unchecked" }, [], UNASSESSED], name);
    assert.deepEqual(r.journal, { length: null, replay: "unchecked", closed: [], node: null, spent: null, graduated: false }, name);
    assert.deepEqual(r.findings.map(f => [f.code, f.at]), expected, name);
  }
});

test("R12 seeded walks: coordinator journals always replay and agree", () => {
  const kinds = ["step", "probe", "local", "unknown", "undo", "external", "fail", "stray", "clear", "restart", "lose"] as const;
  let probes = 0, ready = 0;
  fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom(...kinds), fc.constantFrom("install", "migrate")), { maxLength: 30 }), actions => {
    const s = fixture();
    for (const [kind, node] of actions) {
      if (kind === "step") s.step();
      else if (kind === "probe") {
        s.clear();
        const before = audit(s);
        const outcome = s.step();
        probes++;
        if (before.status === "ready") ready++;
        assert.equal(before.status === "ready", outcome === "reserve");
        assert.equal(before.status === "graduated", outcome === "graduated");
      }
      else if (kind === "local") s.observe(node);
      else if (kind === "unknown") s.observe(node, { outcome: "unknown" });
      else if (kind === "undo") s.observe(node, { outcome: "proven-no-dispatch", cost: 0n });
      else if (kind === "external") s.observe(node, { actor: "external" });
      else if (kind === "fail") s.observe(node, { outcome: "finalized-no-success", cost: 2n });
      else if (kind === "stray") s.observe(node, { reservation: 99 });
      else if (kind === "clear") s.clear();
      else if (kind === "restart") s.restart();
      else s.ports.postEffect = () => undefined;
      const r = audit(s);
      assert.equal(r.journal.replay, "consistent", r.findings.map(f => f.detail).join("; "));
      assert.notEqual(r.status, "invalid");
    }
  }), { seed: 20261222, numRuns: 400, randomType: "xorshift128plus" });
  // The walk must reach both sides of the parity check.
  assert.ok(ready > 0 && ready < probes);
});

test("R13 the audit is pure, repeatable and frozen", () => {
  const s = fixture();
  close(s, "install");
  const meddler: FeeDestinationPort = {
    assess(contract: RightsContract) { (contract as { project: string }).project = "mutated"; return "synthetic-bound"; },
  };
  const before = structuredClone({ binding: s.binding, plan: s.plan, fill: s.fill, journal: s.journal.checkpoint() });
  const first = audit(s, { destination: meddler });
  const again = audit(s, { destination: meddler });
  assert.deepEqual(first, again);
  assert.equal(first.destination.verdict, "synthetic-bound");
  assert.deepEqual({ binding: s.binding, plan: s.plan, fill: s.fill, journal: s.journal.checkpoint() }, before);
  assert.deepEqual(audit(s, { journal: s.journal.checkpoint() }), audit(s));
  for (const part of [first, first.next, first.destination, first.journal, first.journal.closed, first.findings, first.holds, first.unassessed])
    assert.equal(Object.isFrozen(part), true);
  assert.equal(Object.isFrozen(s.plan.nodes) || Object.isFrozen(s.binding.rights), false);
  const blocked = audit(s, { destination: undefined });
  assert.equal(Object.isFrozen(blocked.findings[0]), true);
  assert.throws(() => { (blocked.findings as unknown[]).push("x"); }, TypeError);
});

test("R14 exposure rules hold on short hand-built journals", () => {
  // Source journals written by the real coordinator.
  const outsider = fixture();
  outsider.observe("install", { actor: "external" });
  assert.equal(outsider.step(), "observe-external");
  assert.equal(outsider.step(), "close");
  const outside = outsider.journal.checkpoint();
  const mixed = fixture();
  assert.equal(mixed.step(), "reserve");
  mixed.observe("install", { actor: "external" });
  assert.equal(mixed.step(), "observe-external");
  const overlap = mixed.journal.checkpoint();
  const undone = fixture();
  dispatch(undone);
  undone.observe("install", { outcome: "proven-no-dispatch", cost: 0n });
  assert.equal(undone.step(), "no-dispatch");
  const withdrawn = undone.journal.checkpoint();
  const failed = fixture();
  dispatch(failed);
  failed.observe("install", { outcome: "finalized-no-success", cost: 2n });
  assert.equal(failed.step(), "failure");
  const ended = failed.journal.checkpoint();
  const localClose = graduated().journal.checkpoint()[4]!;
  assert.deepEqual([localClose.phase, localClose.receipt?.actor, localClose.receipt?.reservation], ["close", "local", 0]);
  for (const source of [outside, overlap, withdrawn, ended])
    assert.equal(audit(fixture(), { journal: source }).journal.replay, "consistent");
  assert.deepEqual(brief(audit(fixture(), { journal: overlap })),
    ["held", "await-receipt", "install", "local-reservation-open+external-observation-open"]);

  const reserve = { ...label, phase: "reserve" as const, node: "install" };
  const uncertain = { ...label, phase: "uncertain" as const, node: "install" };
  const copy = (...parts: MigrationJournalEntry[]) => structuredClone(parts);
  const touched = (list: readonly MigrationJournalEntry[], at: number, change: Partial<Receipt> | null) => {
    const cp = structuredClone([...list]);
    if (change === null) cp[at]!.postEffect = null;
    else retouch(cp[at]!, change);
    return cp;
  };
  const cases: [string, MigrationJournalEntry[], number, string][] = [
    ["reserve over uncertainty", copy(uncertain, reserve), 1, "reserve while exposure is open"],
    ["reserve over observation", copy(outside[0]!, reserve), 1, "reserve while exposure is open"],
    ["local observation", touched(outside.slice(0, 1), 0, { actor: "local" }), 0, "observation is not external"],
    ["reserved observation", touched(outside.slice(0, 1), 0, { reservation: 0 }), 0, "observation is not external"],
    ["second observation", copy(outside[0]!, outside[0]!), 1, "second external observation"],
    ["unreserved no-dispatch", copy(withdrawn[4]!), 0, "no-dispatch without its reservation"],
    ["second no-dispatch", copy(...withdrawn, withdrawn[4]!), 5, "no-dispatch without its reservation"],
    ["stale no-dispatch", touched(withdrawn, 4, { reservation: 1 }), 4, "no-dispatch without its reservation"],
    ["external no-dispatch", touched(withdrawn, 4, { actor: "external" }), 4, "no-dispatch without its reservation"],
    ["costly no-dispatch", touched(withdrawn, 4, { cost: 1n }), 4, "no-dispatch receipt is not proven"],
    ["matched no-dispatch", touched(withdrawn, 4, { outcome: "matched" }), 4, "no-dispatch receipt is not proven"],
    ["no-dispatch payer", touched(withdrawn, 4, { payer: "another" }), 4, "no-dispatch receipt is not proven"],
    ["no-dispatch asset", touched(withdrawn, 4, { costAsset: "other" }), 4, "no-dispatch receipt is not proven"],
    ["external over reservation", copy(...overlap, outside[1]!), 2, "external result over a local reservation"],
    ["local after observation", copy(...overlap, localClose), 2, "local result after external observation"],
    ["external without observation", copy(outside[1]!), 0, "external result without its observation"],
    ["external other occurrence", touched(outside, 1, { occurrence: "other-tx" }), 1, "external result without its observation"],
    ["external with reservation", touched(outside, 1, { reservation: 0 }), 1, "external result without its observation"],
    ["unproven observation", touched(outside, 0, null), 1, "external result after an unproven post-effect"],
    ["uncertain after failure", copy(...ended, uncertain), 5, "entry after node failure"],
  ];
  for (const [name, journal, at, detail] of cases) {
    const r = audit(fixture(), { journal });
    assert.deepEqual([r.status, r.journal.replay, r.findings.map(f => [f.code, f.node, f.at, f.detail]), r.next],
      ["blocked", "inconsistent", [["journal-transition-invalid", "install", at, detail]], BLOCKED_NONE], name);
  }
});
