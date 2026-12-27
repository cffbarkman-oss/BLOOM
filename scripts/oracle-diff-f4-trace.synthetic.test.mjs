import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Journal } from "../packages/frontier-reconcile/dist/src/journal.synthetic.js";
import { compareTraceImplementation as compare } from "./oracle-diff-f4-trace.mjs";
import { runF4Diff } from "./oracle-diff-f4.mjs";

const asset = '["simulation","Q",0]';
const resource = payer => JSON.stringify([payer, "simulation", "Q", 0]);
const reserve = (attempt = "a", fields = {}) => ({
  kind: "reserve", attempt, operation: "op-" + attempt, milestone: "fund-" + attempt,
  message: "mock-message-" + attempt, consent: "grant-" + attempt, resources: ["launch-" + attempt, "payer-" + attempt],
  hold: 13n, expected: 10n, cap: 40n, maxAttempts: 3n, partial: null, residualOf: null, ...fields,
});
const expose = (attempt = "a") => ({ kind: "expose", attempt });
const proof = (fields = {}) => ({
  kind: "proof", basis: "chain-success", actual: 13n, delivered: 10n, qualified: true, scopeMatches: true,
  complete: true, finalized: true, noFurtherEffect: true, contradiction: false, ...fields,
});
const failed = proof({ basis: "chain-failure", actual: 3n, delivered: 0n });
const prevented = proof({ basis: "no-dispatch", finalized: false, actual: 0n, delivered: 0n });
const observe = (id, fact = proof(), attempt = "a") => ({ kind: "observe", attempt, id, fact });
const progress = status => observe(status, { kind: "progress", status });
const retry = (id, fields = {}) => reserve(id, {
  operation: "op-a", milestone: "fund-a", resources: ["payer-a", "launch-a"], ...fields,
});
const restart = { kind: "restart" };
const invalidate = { kind: "invalidate-journal" };
const decisions = rows => rows.map(row => row.decision);
const leg = (index, to, amount, from = "payer-a") => ({ index, from, to, amount, asset });

test("ambiguous or absent resource roles never reserve a subset", async () => {
  for (const resources of [[], ["launch-a"], ["payer-a"], ["launch-", "payer-a"],
    ["launch-a", "launch-b"], ["payer-a", "payer-b"], ["launch-a", "payer-a", "payer-a"],
    ["launch-a", "payer-a", "payer-b"], ["launch-b", "payer-a", "launch-a"]]) {
    const rows = await compare([reserve("a", { resources }), reserve(), expose(), observe("end")]);
    assert.deepEqual(decisions(rows), ["unavailable", "unavailable", "denied", "denied"], resources.join(","));
    assert.match(rows[0].reason, /no paired-transfer fixture/);
    assert.deepEqual(rows.at(-1).attempts, []);
    assert.deepEqual(rows.at(-1).storeReservations, []);
    assert.deepEqual(rows.at(-1).storeReconcileCalls, []);
  }
});

test("proof flags require explicit booleans even for no-dispatch", async () => {
  for (const field of ["scopeMatches", "qualified", "finalized", "complete", "noFurtherEffect", "contradiction"]) {
    for (const fact of [proof(), { ...prevented }]) {
      fact[field] = field === "contradiction" ? 0 : "false";
      const commands = [reserve(), ...(fact.basis === "no-dispatch" ? [] : [expose()]), observe("bad", fact)];
      await assert.rejects(compare(commands), /invalid F4 trace command/, field);
    }
  }
});

test("delivery aliases cannot preload a later witness or implicate another attempt", async () => {
  const collision = "confirmed-delivery-5";
  for (const attempt of ["a", "b"]) {
    const rows = await compare([reserve(), reserve("b"), expose(), expose("b"), progress("confirmed"),
      observe("confirmed", proof()), observe(collision, failed, attempt)]);
    const closed = rows[5];
    assert.equal(closed.decision, "closed");
    assert.deepEqual(closed.attempts[0].facts.map(f => f.witness.execution), ["unknown", "success"]);
    assert.notEqual(closed.attempts[0].facts[1].id, collision);
    assert.deepEqual(closed.quarantinedAttempts, []);
    assert.equal(rows[6].decision, attempt === "a" ? "incident" : "closed");
    assert.deepEqual(rows[6].quarantinedAttempts, attempt === "a" ? ["a"] : []);
  }
});

test("delivery aliases stay within the journal identity limit", async () => {
  const id = "x".repeat(510);
  const rows = await compare([reserve(), expose(), observe(id, { kind: "progress", status: "confirmed" }), observe(id, proof())]);
  assert.deepEqual(decisions(rows), ["reserved", "exposed", "observed", "closed"]);
  assert.ok(rows.at(-1).attempts[0].facts[1].id.length <= 512);
});

test("rolled-back evidence never adds delivered units twice to gross", async () => {
  const rows = await compare([reserve(), expose(), observe("unexpected", { ...failed, actual: 5n, delivered: 2n })]);
  const last = rows.at(-1);
  assert.equal(last.decision, "incident");
  assert.deepEqual(last.storePosts, [{ id: "a", amounts: [5n] }]);
  assert.deepEqual(last.attempts[0].facts.at(-1).witness.movements,
    [leg("2", "launch-a-cost-sink", 3n), leg("0", "launch-a-vault", 2n)]);
});

test("every required field must be present on the packet itself", async () => {
  for (const command of [reserve(), expose(), observe("ok"), { kind: "revoke", resource: "payer-a" },
    progress("confirmed"), observe("negative", prevented)]) {
    for (const field of Object.keys(command)) {
      const bad = { ...command };
      delete bad[field];
      await assert.rejects(compare([bad]), /invalid F4 trace command/, field);
    }
    for (const field of Object.keys(command.fact ?? {})) {
      const fact = { ...command.fact };
      delete fact[field];
      await assert.rejects(compare([reserve(), observe("bad", fact)]), /invalid F4 trace command/, field);
    }
  }
});

test("reject malformed inputs before any journal session", async t => {
  const create = t.mock.method(Journal, "create");
  for (const input of [undefined, null, {}, "reserve", [], Array(1)]) {
    await assert.rejects(compare(input), /invalid F4 trace/);
  }
  const inherited = Object.create(proof());
  const accessor = { ...proof(), get qualified() { throw Error("not a data field"); } };
  const sparse = ["launch-a", , "payer-a"];
  sparse.extra = "masked hole";
  for (const command of [null, 1, {}, { kind: "other" }, { ...restart, attempt: "a" },
    { kind: "revoke", resource: "" }, expose(null), observe(" "), observe("x".repeat(513)), observe("bad", null),
    observe("ok", proof(), null), observe("ok", proof(), ""), observe("ok", proof(), " a"),
    observe("bad", inherited), observe("bad", accessor), progress("pending"), observe("bad", { kind: "final" }),
    observe("bad", { kind: "final", status: "confirmed" }), observe("bad", { ...proof(), kind: "progress" }),
    observe("bad", proof({ basis: "timeout" })), observe("bad", proof({ message: "mock-message-b" })),
    reserve(""), reserve("a", { operation: " " }), reserve("a", { consent: 1 }), reserve("a", { message: {} }),
    reserve("a", { milestone: null }), reserve("a", { residualOf: "" }), reserve("a", { resources: "launch-a" }),
    reserve("a", { resources: [null, "payer-a"] }), reserve("a", { resources: sparse }),
    reserve("a", { resources: ["launch-a", " payer-a"] }), reserve("a", { partial: 10n }),
    reserve("a", { partial: 0n }), reserve("a", { expected: 0n }), reserve("a", { maxAttempts: 0n })]) {
    await assert.rejects(compare([reserve(), command]), /invalid F4 trace command at index 1/);
  }
  for (const value of [-1n, 2n ** 64n, 0, 0.1, NaN, "13", { bigint: "13" }, undefined]) {
    for (const field of ["hold", "expected", "partial", "maxAttempts", "cap"]) {
      await assert.rejects(compare([reserve("a", { [field]: value })]), /invalid F4 trace command/, field);
    }
    for (const field of ["actual", "delivered"]) {
      await assert.rejects(compare([reserve(), expose(), observe("bad", proof({ [field]: value }))]),
        /invalid F4 trace command/, field);
    }
  }
  assert.equal(create.mock.callCount(), 0);
});

test("single and split plans conserve exact u64 gross through settlement", async () => {
  const max = 2n ** 64n - 1n;
  for (const [hold, expected] of [[1n, 1n], [max, max - 1n], [max, 1n]]) {
    const commands = [reserve("a", { resources: ["payer-a", "launch-a"], hold, expected, cap: max }),
      expose(), observe("final", proof({ actual: hold, delivered: expected }))];
    const original = structuredClone(commands);
    const rows = await compare(commands);
    assert.deepEqual(commands, original);
    assert.deepEqual(await compare(commands), rows);
    assert.deepEqual(decisions(rows), ["reserved", "exposed", "closed"]);
    const plan = [leg("0", "launch-a-vault", expected)];
    if (hold !== expected) plan.push(leg("1", "launch-a-nonprincipal", hold - expected));
    const last = rows[2], [attempt] = last.attempts;
    assert.deepEqual(attempt.pairedManifest, plan);
    assert.equal(attempt.partialManifest, null);
    assert.equal(attempt.resolution, "matched-success");
    assert.equal(attempt.posted, hold);
    assert.deepEqual(attempt.facts[0].witness, {
      synthetic: true, profile: "test", genesis: "synthetic-f4", ref: "final",
      binding: "synthetic-f4-oracle-policy", message: "mock-message-a",
      source: "synthetic-independent-ledger", observedAt: 1n, slot: 1n, decoder: "synthetic-transfer-v1",
      requested: "finalized", tx: "mock-tx-a", block: "mock-block-a", commitment: "finalized", complete: true,
      branch: "full", preLiquidity: null, execution: "success", exposure: "closed", footprint: "transfers-only",
      movements: plan, balances: [{ account: "payer-a", asset, opening: hold, closing: 0n },
        ...plan.map(m => ({ account: m.to, asset, opening: 0n, closing: m.amount }))],
    });
    assert.deepEqual(last.storeReconcileCalls, [{ synthetic: true, profile: "test", type: "terminal",
      operation: "op-a", key: "a", outcome: "success", actual: [{ resource: resource("payer-a"), units: hold }] }]);
    assert.deepEqual(last.storePosts, [{ id: "a", amounts: [hold] }]);
    assert.deepEqual(rows[1].storePosts, []);
  }
});

test("snapshot inputs and ignore field order on replay", async () => {
  const final = proof();
  const reversed = row => Object.fromEntries(Object.entries(row).reverse());
  const commands = [reserve(), reversed(reserve("a", { resources: ["payer-a", "launch-a"] })),
    expose(), observe("final", final), restart, observe("final", reversed(final))];
  const pending = compare(commands);
  commands[0].resources[1] = "later";
  final.contradiction = true;
  commands.length = 0;
  const rows = await pending;
  assert.deepEqual(decisions(rows), ["reserved", "denied", "exposed", "closed", "restarted", "duplicate"]);
  assert.equal(rows[1].reason, "authority unavailable");
  assert.deepEqual(rows[5].attempts, rows[3].attempts);
  assert.equal(rows[5].storeReconcileCalls.length, 1);
});

test("a partial manifest never supplies its own liquidity evidence", async () => {
  const rows = await compare([reserve("a", { partial: 6n }), expose(), observe("partial", proof({ actual: 6n, delivered: 6n }))]);
  const [attempt] = rows[2].attempts;
  assert.deepEqual(attempt.partialManifest, [leg("0", "launch-a-vault", 6n)]);
  assert.equal(attempt.facts[0].witness.branch, "full");
  assert.equal(attempt.facts[0].witness.preLiquidity, null);
  assert.equal(attempt.rawOutcome, "finalized-unreconciled");
  assert.equal(attempt.posted, null);
});

test("bind each project, payer and observation independently across interleaved commands", async t => {
  const create = t.mock.method(Journal, "create");
  const b = reserve("b", { resources: ["payer-b", "launch-b"], expected: 7n, hold: 7n });
  const commands = [observe("early"), expose("unknown"), reserve(), b, expose("b"), expose(),
    observe("foreign", proof({ scopeMatches: false })), observe("hint", proof({ qualified: false })),
    observe("b-final", proof({ actual: 7n, delivered: 7n }), "b"), observe("a-final")];
  const rows = await compare(commands);
  assert.deepEqual(decisions(rows), ["denied", "denied", "reserved", "reserved", "exposed", "exposed",
    "observed", "observed", "closed", "closed"]);
  assert.deepEqual(rows[7].attempts, rows[5].attempts);
  const [{ observations }] = create.mock.calls[0].arguments;
  assert.deepEqual(observations.map(w => [w.ref, w.message, w.binding, w.source]), [
    ["early", "mock-message-a", "synthetic-f4-oracle-policy", "synthetic-independent-ledger"],
    ["foreign", "mock-message-a", "other-binding", "synthetic-independent-ledger"],
    ["hint", "mock-message-a", "synthetic-f4-oracle-policy", "unqualified-synthetic-hint"],
    ["b-final", "mock-message-b", "synthetic-f4-oracle-policy", "synthetic-independent-ledger"],
    ["a-final", "mock-message-a", "synthetic-f4-oracle-policy", "synthetic-independent-ledger"],
  ]);
  assert.deepEqual(rows[8].attempts[0], rows[5].attempts[0]);
  const last = rows.at(-1);
  assert.deepEqual(last.attempts.map(a => [a.attempt, a.consent, a.message, a.operation, a.posted]),
    [["a", "grant-a", "mock-message-a", "op-a", 13n], ["b", "grant-b", "mock-message-b", "op-b", 7n]]);
  assert.deepEqual(last.attempts[1].pairedManifest, [leg("0", "launch-b-vault", 7n, "payer-b")]);
  for (const a of last.attempts) {
    const [fact] = a.facts;
    assert.equal(fact.id, a.attempt + "-final");
    assert.equal(fact.witness.message, a.message);
    assert.deepEqual(fact.witness.movements, a.pairedManifest);
    assert.deepEqual(a.resources, [{ resource: resource("payer-" + a.attempt), version: 0n }]);
    assert.deepEqual(a.posting.actual, [{ resource: a.resources[0].resource, units: a.posted }]);
  }
  assert.deepEqual(last.storePosts, [{ id: "b", amounts: [7n] }, { id: "a", amounts: [13n] }]);
});

test("an invalid fixture stays pinned and a duplicate message is a catalog denial", async () => {
  const rows = await compare([reserve("a", { hold: 9n }), reserve(), reserve("b"),
    reserve("c", { message: "mock-message-b" }), reserve("c"), reserve("b", { hold: 12n }), expose("c")]);
  assert.deepEqual(decisions(rows), ["unavailable", "unavailable", "reserved", "denied", "denied", "unavailable", "denied"]);
  assert.equal(rows[3].reason, "SUT catalog: duplicate plan identity");
  assert.match(rows[5].limitations.at(-1), /changed proposal/);
  assert.deepEqual(rows.at(-1).storeReservations, ["b"]);
});

test("retry links stay within one operation, milestone, project and payer", async t => {
  const create = t.mock.method(Journal, "create");
  const rows = await compare([reserve(), expose(), observe("failure", failed), retry("b", { resources: ["launch-a", "payer-b"] }),
    retry("c", { resources: ["launch-c", "payer-a"] }), retry("d"), observe("prevented", prevented, "d"),
    retry("e"), retry("f", { milestone: "other-step" }), retry("g", { operation: "other-op" }),
    reserve("h", { operation: "op-a", residualOf: "a" })]);
  assert.deepEqual(decisions(rows), ["reserved", "exposed", "closed", "unavailable", "unavailable",
    "reserved", "closed", "reserved", "denied", "denied", "unavailable"]);
  const [{ plans }] = create.mock.calls[0].arguments;
  assert.deepEqual(plans.map(p => [p.id, p.retryOf]),
    [["a", undefined], ["d", "a"], ["e", "d"], ["f", undefined], ["g", undefined]]);
  assert.deepEqual(rows[2].attempts[0].facts[0].witness.movements, [leg("2", "launch-a-cost-sink", 3n)]);
  assert.deepEqual(rows.at(-1).storeReconcileCalls.map(t => [t.key, t.outcome, t.actual[0].units]),
    [["a", "failed", 3n], ["d", "no-effect", 0n]]);
  assert.deepEqual(rows.at(-1).storeReservations, ["a", "d", "e"]);
  assert.equal(rows[8].reason, "shared effect fence");
});

test("absent or impossible execution amounts never manufacture a terminal debit", async () => {
  for (const basis of ["chain-success", "chain-failure"]) {
    for (const fields of [{ actual: null }, { delivered: null }, { actual: 9n }, { complete: false }]) {
      const rows = await compare([reserve(), expose(), observe("gap", proof({ basis, ...fields }))]);
      const [a] = rows[2].attempts;
      assert.equal(a.facts.at(-1).witness.complete, false);
      assert.equal(a.posted, null);
      assert.deepEqual(rows[2].storeReconcileCalls, []);
    }
  }
});

test("no-dispatch requires scope, qualification, completeness and zero effect", async () => {
  for (const fields of [{ scopeMatches: false }, { qualified: false }, { complete: false },
    { noFurtherEffect: false }, { actual: null }, { delivered: null }, { actual: 1n }, { delivered: 1n }]) {
    const [before, after] = await compare([reserve(), observe("none", { ...prevented, ...fields })]);
    assert.equal(after.decision, "unavailable");
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.storeReconcileCalls, []);
  }
});

test("unsupported evidence, open exposure and no-dispatch stay distinct", async () => {
  const rows = await compare([reserve(), progress("timeout"), progress("missing"), progress("expiry"),
    observe("history", { ...prevented, basis: "negative-history" }), observe("wrong", { ...prevented, contradiction: true }),
    observe("none", prevented), observe("again", prevented), invalidate, restart]);
  assert.deepEqual(decisions(rows), ["reserved", "unavailable", "unavailable", "unavailable", "unavailable",
    "unavailable", "closed", "duplicate", "invalidated", "unavailable"]);
  for (const row of rows.slice(1, 6)) {
    assert.deepEqual(row.attempts, rows[0].attempts);
    assert.match(row.limitations.at(-1), /no SUT event port|negative-history|no-dispatch port/);
  }
  assert.equal(rows[8].attempts[0].resolution, "proven-no-dispatch");
  assert.deepEqual(rows[9].storePosts, [{ id: "a", amounts: [0n] }]);
  assert.equal(rows[9].storeReconcileCalls.length, 1);

  const exposed = await compare([reserve(), expose(), observe("none", prevented),
    observe("pending", proof({ noFurtherEffect: false }))]);
  assert.equal(exposed[2].reason, "exposure cannot be excluded");
  assert.equal(exposed[3].attempts[0].rawOutcome, "finalized-unreconciled");
  assert.deepEqual(exposed[3].storePosts, []);
});

test("contradictions retain the first posting and quarantine only implicated resources", async () => {
  const commands = [reserve(), expose(), observe("same"), observe("same", failed), observe("same", failed),
    reserve("b", { resources: ["launch-b", "payer-a"] }), reserve("c"), invalidate, restart, expose("c")];
  const rows = await compare(commands);
  assert.deepEqual(decisions(rows), ["reserved", "exposed", "closed", "incident", "duplicate", "denied",
    "reserved", "invalidated", "unavailable", "unavailable"]);
  assert.equal(rows[2].attempts[0].facts.length, 1);
  assert.match(rows[4].limitations.at(-1), /unique fixture ref/);
  assert.equal(rows[5].reason, "shared effect fence");
  assert.deepEqual(rows[7].frozenResources, ["launch-a", "payer-a"]);
  assert.equal(rows[7].intact, false);
  assert.equal(rows[7].reason, "journal continuity failure");
  assert.equal(rows[7].attempts[0].resolution, "mismatched");
  assert.equal(rows[7].attempts[1].resolution, "unresolved");
  assert.deepEqual(rows[9].attempts, rows[6].attempts);
  assert.deepEqual(rows[9].storeReconcileCalls, rows[2].storeReconcileCalls);
});

test("confirmed progress after an incident still reports an incident", async () => {
  const rows = await compare([reserve(), expose(), observe("wrong", proof({ contradiction: true })), progress("confirmed")]);
  assert.deepEqual(decisions(rows), ["reserved", "exposed", "incident", "incident"]);
});

test("a real evidence ID collision quarantines both attempts without reposting", async () => {
  const rows = await compare([reserve(), reserve("b"), expose(), expose("b"),
    observe("same"), observe("same", proof(), "b")]);
  assert.deepEqual(decisions(rows), ["reserved", "reserved", "exposed", "exposed", "closed", "incident"]);
  const last = rows.at(-1);
  assert.deepEqual(last.quarantinedAttempts, ["a", "b"]);
  assert.deepEqual(last.frozenResources, ["launch-a", "launch-b", "payer-a", "payer-b"]);
  assert.deepEqual(last.attempts.map(a => [a.resolution, a.posted]), [["mismatched", 13n], ["mismatched", null]]);
  assert.deepEqual(last.storeReconcileCalls, rows[4].storeReconcileCalls);
  assert.deepEqual(last.storePosts, [{ id: "a", amounts: [13n] }]);
});

test("a one-unit shortfall and redirected transfers surface exact mismatches", async () => {
  for (const [fact, index, units, destination] of [
    [proof({ actual: 12n }), "1", -1n, "launch-a-nonprincipal"],
    [proof({ actual: 10n }), "1", -3n, "launch-a-nonprincipal"],
    [proof({ contradiction: true }), "0", null, "launch-a-wrong-recipient"],
    [{ ...failed, contradiction: true }, "2", null, "launch-a-wrong-sink"],
  ]) {
    const rows = await compare([reserve(), expose(), observe("wrong", fact)]);
    const [a] = rows[2].attempts;
    assert.equal(rows[2].decision, "incident");
    assert.equal(a.posted, fact.actual);
    assert.equal(a.posting.outcome, "incident");
    assert.equal(a.facts.at(-1).decision.differences.find(d => d.index === index).units, units);
    assert.equal(a.facts.at(-1).witness.movements.find(m => m.index === index).to, destination);
    assert.deepEqual(rows[2].quarantinedAttempts, ["a"]);
  }
});

test("one-leg overdraw posts the full debit as an incident", async () => {
  const rows = await compare([reserve("a", { hold: 10n }), expose(), observe("over", proof({ actual: 11n, delivered: 10n }))]);
  const [attempt] = rows[2].attempts;
  assert.equal(rows[2].decision, "incident");
  assert.equal(attempt.posted, 11n);
  assert.deepEqual(attempt.facts.at(-1).witness.movements,
    [leg("0", "launch-a-vault", 10n), leg("1", "launch-a-nonprincipal", 1n)]);
});

test("revocations fence the original project and payer even after restart", async () => {
  const revoke = resource => ({ kind: "revoke", resource });
  const rows = await compare([reserve(), revoke("payer-a"), restart, expose(), revoke("launch-b"),
    reserve("b"), reserve("c"), observe("release", prevented)]);
  assert.deepEqual(decisions(rows), ["reserved", "revoked", "restarted", "denied", "revoked", "denied", "reserved", "closed"]);
  assert.equal(rows[3].reason, "authority unavailable");
  assert.equal(rows[5].reason, "authority unavailable");
  assert.deepEqual(rows[7].revokedResources, ["launch-b", "payer-a"]);
  assert.deepEqual(rows[7].storeReservations, ["a", "c"]);
});

test("unknown journal errors propagate without becoming ordinary refusals", async t => {
  const reserveCall = t.mock.method(Journal.prototype, "reserve");
  for (const error of [Error("unexpected journal failure"), "shared effect fence"]) {
    reserveCall.mock.mockImplementationOnce(() => { throw error; });
    await assert.rejects(compare([reserve()]), caught => caught === error);
  }
  t.mock.method(Journal.prototype, "restart", () => { throw Error("unexpected recovery failure"); });
  await assert.rejects(compare([reserve(), invalidate]), /unexpected recovery failure/);
});

test("unknown outcomes never inherit a resolution from the object prototype", async t => {
  t.mock.method(Journal.prototype, "status", () => ({ outcome: "constructor" }));
  const [row] = await compare([reserve()]);
  assert.equal(row.attempts[0].resolution, "unavailable");
  assert.equal(row.attempts[0].rawOutcome, "constructor");
  assert.deepEqual(row.storePosts, []);
});

test("duplicate catalog probes require the precise rejection from the journal", async t => {
  const commands = [reserve(), reserve("b", { message: "mock-message-a" })];
  const create = t.mock.method(Journal, "create");
  create.mock.mockImplementationOnce(() => { throw Error("bad fixture"); });
  await assert.rejects(compare(commands), /bad fixture/);
  create.mock.mockImplementationOnce(() => { throw "duplicate plan identity"; });
  await assert.rejects(compare(commands), error => error === "duplicate plan identity");
  create.mock.mockImplementation(() => ({}));
  await assert.rejects(compare(commands), /duplicate-message catalog accepted/);
});

test("failed validation stops setup and denied funding leaves exposure fenced", async t => {
  const original = Journal.prototype.transition;
  const transition = t.mock.method(Journal.prototype, "transition", function (id, guard, ref) {
    if (guard === "beginFunding") return { allowed: false };
    return original.call(this, id, guard, ref);
  });
  transition.mock.mockImplementationOnce(() => ({ allowed: false }));
  await assert.rejects(compare([reserve()]), /failed validation setup/);
  const rows = await compare([reserve(), reserve(), expose()]);
  assert.deepEqual(decisions(rows), ["reserved", "duplicate", "denied"]);
  assert.equal(rows[0].reason, null);
  assert.match(rows[0].limitations.at(-1), /transition denied/);
  assert.equal(rows[2].reason, "stage fenced");
  const [empty] = await compare([invalidate]);
  assert.equal(empty.decision, "restarted");
  assert.match(empty.limitations.at(-1), /accepted missing tail/);
});

test("the test profile is required even after imports are cached", async () => {
  const before = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["devnet", "localnet", "TEST", ""]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      await assert.rejects(compare([reserve()]), /requires test profile/);
    }
  } finally {
    if (before === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = before;
  }
});

test("the complete F4 differential matches the recorded bytes", async () => {
  const expected = readFileSync(new URL("../docs/oracles/f4-diffs.synthetic.json", import.meta.url), "utf8");
  const rows = await runF4Diff();
  assert.ok(JSON.stringify(rows, null, 2) + "\n" === expected, "F4 report drift");
});
