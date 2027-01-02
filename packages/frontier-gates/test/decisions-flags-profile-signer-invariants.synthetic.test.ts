import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import test, { type TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import type { FrontierQuestion } from "@bark/frontier";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { OwnerDecisionPending, requireAssumption, requireDecision } from "../src/decisions.js";
import { anyFlagEnabled, flagEnabled } from "../src/flags.js";
import { generateTestSigner } from "../src/keys.js";
import { summarizeGateProfilePolicy, type GateRegisters } from "../src/profile-policy-audit.js";

const planning = "ASSUME-Q03-ZERO-FEE-PLANNING";
const claims = "DECISION-Q03-EARNED-CLAIMS";

test("requireDecision keeps G6 closed for absent and purported approvals", () => {
  const inputs = [undefined, null, false, 0, "", " ", "approved", { question: "Q03", approved: true }];
  for (const input of inputs) {
    assert.throws(() => requireDecision(input as FrontierQuestion), OwnerDecisionPending);
  }
});

test("two registered Q03 assumptions confer separate restrictions and no approval", () => {
  const fee = requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING");
  const earned = requireAssumption("DECISION-Q03-EARNED-CLAIMS");
  assert.deepEqual([fee, earned].map(row => [row.id, row.question, row.status, row.profile]), [
    [planning, "Q03", "assumed", "test"], [claims, "Q03", "assumed", "test"],
  ]);
  assert.equal(fee.value, "Zero fees for F1 planning only");
  assert.match(fee.restriction, /Quotes marked provisional/);
  assert.equal(earned.restriction, "Synthetic fee sheet only.");
  for (const row of [fee, earned]) {
    assert.equal(Object.isFrozen(row), true);
    assert.throws(() => requireDecision(row.question), OwnerDecisionPending);
  }
});

// Both synthetic assumptions share a question. Each needs its own owner record.
const row = { id: planning, question: "Q03", decision: "plan", profiles: ["test", "localnet"],
  source: "synthetic", assumed: "zero", restriction: "planning only" };
const record = { question: "Q03", status: "answered", source: "synthetic", answeredOn: "2026-12-22", fenceRelease: false };
const owner = { id: "plan", qid: "Q03", status: "answered", source: "Charlie via T3", date: "2026-12-22" };
const registers = {
  assumptions: [row, { ...row, id: claims, decision: "claims", assumed: "provisional" }],
  decisions: [record],
  ownerAnswers: [owner, { ...owner, id: "claims", status: "unanswered", note: "synthetic open question" }],
};

// Keep registered literal call sites. Substitute synthetic rows only during a fresh module load.
let instance = 0;
async function gatesWith(t: TestContext, fixture: GateRegisters) {
  const original = JSON.parse;
  const stub = t.mock.method(JSON, "parse", (...args: Parameters<typeof JSON.parse>) => {
    const data = original(...args);
    if (Array.isArray(data) && data.some(entry => entry?.id === planning)) return fixture.assumptions;
    if (Array.isArray(data?.decisions)) {
      if (data.decisions.some((entry: { question?: string }) => entry.question === "Q03")) return { decisions: fixture.decisions };
      if (data.decisions.some((entry: { qid?: string }) => entry.qid === "Q03")) return { decisions: fixture.ownerAnswers };
    }
    return data;
  });
  try {
    const url = new URL("../src/decisions.js?policy=" + ++instance, import.meta.url);
    return await import(url.href) as typeof import("../src/decisions.js");
  } finally {
    stub.mock.restore();
  }
}

test("requireAssumption never borrows a sibling's owner evidence", async t => {
  const gates = await gatesWith(t, registers);
  assert.equal(gates.requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING").value, "zero");
  assert.equal(gates.requireAssumption("DECISION-Q03-EARNED-CLAIMS").value, "provisional");
  for (const status of [undefined, null, false, 0, "", "approved"]) {
    const fixture = { ...registers, ownerAnswers: [{ ...owner, status }, registers.ownerAnswers[1]] };
    const broken = await gatesWith(t, fixture);
    assert.throws(() => broken.requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING"), OwnerDecisionPending, "status=" + status);
    assert.equal(broken.requireAssumption("DECISION-Q03-EARNED-CLAIMS").value, "provisional");
    const summary = summarizeGateProfilePolicy({ profile: "test", registers: fixture, assumptions: [planning, claims] });
    assert.deepEqual(summary.blockers, [{ check: "assumption", subject: planning, reason: "owner-answer-unrecorded" }]);
    assert.equal(summary.admitted, false);
  }
});

test("requireAssumption needs exact catalog and owner matches", async t => {
  const control = registers.assumptions[1];
  const sibling = registers.ownerAnswers[1];
  const cases: [GateRegisters, string][] = [
    [{ ...registers, assumptions: [control] }, "not-registered"],
    [{ ...registers, assumptions: [{ ...row, id: [planning] }, control] }, "not-registered"],
    [{ ...registers, ownerAnswers: [{ ...owner, qid: "Q04" }, sibling] }, "owner-answer-missing"],
    [{ ...registers, ownerAnswers: [{ ...owner, source: "agent" }, sibling] }, "owner-answer-unrecorded"],
  ];
  for (const [fixture, reason] of cases) {
    const gates = await gatesWith(t, fixture);
    assert.throws(() => gates.requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING"),
      { name: "OwnerDecisionPending", message: "Assumption unavailable" });
    assert.equal(gates.requireAssumption("DECISION-Q03-EARNED-CLAIMS").value, "provisional");
    const summary = summarizeGateProfilePolicy({ profile: "test", registers: fixture, assumptions: [claims, planning] });
    assert.deepEqual(summary.blockers, [{ check: "assumption", subject: planning, reason }]);
    assert.equal(summary.admitted, false);
  }
});

test("a missing or ambiguous release state blocks both Q03 assumptions", async t => {
  for (const fenceRelease of [undefined, null, 0, "", "false", true]) {
    const fixture = { ...registers, decisions: [{ ...record, fenceRelease }] };
    const gates = await gatesWith(t, fixture);
    const label = "fenceRelease=" + fenceRelease;
    assert.throws(() => gates.requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING"), OwnerDecisionPending, label);
    assert.throws(() => gates.requireAssumption("DECISION-Q03-EARNED-CLAIMS"), OwnerDecisionPending, label);
    const summary = summarizeGateProfilePolicy({ profile: "test", registers: fixture, assumptions: [claims, planning] });
    assert.deepEqual(summary.blockers, [claims, planning].map(subject =>
      ({ check: "assumption", subject, reason: "fence-released" })));
    assert.equal(summary.admitted, false);
  }
});

test("a truthy owner or decision date that is no string fails both gates", async t => {
  const input = { profile: "test", assumptions: [planning], registers };
  assert.equal((await gatesWith(t, registers)).requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING").value, "zero");
  assert.equal(summarizeGateProfilePolicy(input).admitted, true);
  for (const date of [true, 20261222, ["2026-12-22"], { day: "2026-12-22" }, " "]) {
    const fixture = { ...registers, ownerAnswers: [{ ...owner, date }] };
    const gates = await gatesWith(t, fixture);
    assert.throws(() => gates.requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING"), OwnerDecisionPending, JSON.stringify(date));
    assert.throws(() => gates.requireDecision("Q03"), OwnerDecisionPending);
    assert.deepEqual(summarizeGateProfilePolicy({ ...input, registers: fixture }).blockers,
      [{ check: "assumption", subject: planning, reason: "owner-answer-unrecorded" }]);
  }
  const invalid = { ...registers, decisions: [{ ...record, answeredOn: true }] };
  const broken = await gatesWith(t, invalid);
  assert.throws(() => broken.requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING"), OwnerDecisionPending);
  assert.deepEqual(summarizeGateProfilePolicy({ ...input, registers: invalid }).blockers,
    [{ check: "assumption", subject: planning, reason: "decision-record-incomplete" }]);
});

// Each worker loads a new flag snapshot with just the supplied settings.
function snapshot(profile: string, flags: Readonly<Record<string, string>>): Promise<unknown> {
  const script = `import { parentPort, workerData } from "node:worker_threads";
    const at = file => new URL(file, workerData);
    const result = {};
    try {
      const { flagEnabled, anyFlagEnabled } = await import(at("flags.js"));
      result.bits = [flagEnabled("F01"), flagEnabled("F08"), flagEnabled("F17"), anyFlagEnabled];
    } catch (error) { result.invalid = error.message; }
    try { await import(at("index.js")); result.root = "loads"; }
    catch (error) { result.root = [error.name, error.message]; }
    const { generateTestSigner } = await import(at("keys.js"));
    try { generateTestSigner(); result.signer = "generated"; } catch (error) { result.signer = error.message; }
    parentPort.postMessage(result);`;
  const settings = Object.fromEntries(Object.entries(flags).map(([item, value]) => ["BARK_FRONTIER_" + item, value]));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(script)), {
      workerData: new URL("../src/", import.meta.url).href, execArgv: [], env: { BARK_FRONTIER_PROFILE: profile, ...settings },
    });
    let reply: unknown;
    worker.once("error", reject);
    worker.once("message", value => { reply = value; });
    worker.once("exit", code => {
      if (code === 0 && reply !== undefined) resolve(reply);
      else reject(new Error("Snapshot failed, exit " + code));
    });
  });
}

test("flagEnabled and anyFlagEnabled stay boolean across isolated snapshots", async () => {
  const off = Object.freeze({ F08: "off", F01: "off" });
  const on = { F17: "test", ...off, F01: "test" };
  const pending = ["OwnerDecisionPending", "Owner decision and independent review required for Q08"];
  assert.deepEqual(await snapshot("test", off), { signer: "generated", bits: [false, false, false, false], root: "loads" });
  assert.deepEqual(await snapshot("test", on), { signer: "generated", bits: [true, false, true, true], root: pending });
  assert.equal(summarizeGateProfilePolicy({ profile: "test", flags: off }).admitted, true);
  assert.deepEqual(summarizeGateProfilePolicy({ profile: "test", flags: on }).flags, [
    { item: "F01", verdict: "enabled", reason: null },
    { item: "F08", verdict: "disabled", reason: null },
    { item: "F17", verdict: "enabled", reason: null },
  ]);
  assert.deepEqual([flagEnabled("F01"), flagEnabled("F08"), flagEnabled("F17"), anyFlagEnabled], [false, false, false, false]);
  assert.throws(() => flagEnabled("true"), /Unknown frontier item/);
  assert.deepEqual(on, { F17: "test", F08: "off", F01: "test" });
});

test("truthy strings abort the flag import before the owner check", async () => {
  for (const value of ["false", "true", "0", "1"]) {
    const flags = Object.freeze({ F01: "test", F08: value });
    const invalid = "Invalid flag for F08";
    assert.deepEqual(await snapshot("test", flags), { signer: "generated", invalid, root: ["Error", invalid] });
    const summary = summarizeGateProfilePolicy({ profile: "test", flags });
    assert.equal(summary.admitted, false);
    assert.deepEqual(summary.blockers, [
      { check: "flag", subject: "F08", reason: "invalid-value" },
      { check: "root", subject: null, reason: "invalid-flag" },
    ]);
  }
});

test("an enabled flag never grants test signer access outside test", async () => {
  for (const profile of ["localnet", "devnet"]) {
    const flags = Object.freeze({ F08: profile });
    assert.deepEqual(await snapshot(profile, flags), { signer: "Test profile required", bits: [false, true, false, true],
      root: ["OwnerDecisionPending", "Owner decision and independent review required for Q08"] });
    assert.deepEqual(summarizeGateProfilePolicy({ profile, flags }).root, { verdict: "refused", reason: "owner-decision-pending" });
  }
});

test("generateTestSigner exposes only a frozen capability and canonical public address", () => {
  const a = generateTestSigner();
  const b = generateTestSigner();
  assert.ok(a.publicKey !== b.publicKey);
  for (const signer of [a, b]) {
    assert.deepEqual(Reflect.ownKeys(signer).sort(), ["publicKey", "sign"]);
    assert.equal(Object.isFrozen(signer), true);
    assert.equal(typeof signer.sign, "function");
    const bytes = decodeBase58(signer.publicKey);
    assert.equal(bytes.length, 32);
    assert.ok(encodeBase58(bytes) === signer.publicKey);
  }
});

test("synthetic signatures bind one signer to the exact byte view", () => {
  const signers = [generateTestSigner(), generateTestSigner()];
  const keys = signers.map(({ publicKey }) => createPublicKey({ format: "jwk",
    key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(decodeBase58(publicKey)).toString("base64url") } }));
  const backing = Uint8Array.of(9, 0, 255, 128, 0, 7);
  const message = backing.subarray(1, 5);
  const original = message.slice();
  for (const [i, signer] of signers.entries()) {
    const proof = signer.sign(message);
    assert.equal(proof.length, 64);
    assert.deepEqual(backing, Uint8Array.of(9, 0, 255, 128, 0, 7));
    assert.equal(verify(null, original, keys[i], proof), true);
    assert.equal(verify(null, original, keys[1 - i], proof), false);
    assert.equal(verify(null, backing, keys[i], proof), false);
    assert.equal(verify(null, Uint8Array.of(0, 254, 128, 0), keys[i], proof), false);
  }
});

test("synthetic signatures are repeatable and share no writable bytes", () => {
  const signer = generateTestSigner();
  for (const message of [new Uint8Array(), Uint8Array.of(0), Uint8Array.of(0, 1, 0)]) {
    const first = signer.sign(message);
    const second = signer.sign(message.slice());
    assert.ok(first.equals(second));
    first[0] ^= 1;
    assert.ok(!first.equals(second));
    assert.ok(second.equals(signer.sign(message)));
  }
});

test("the audit distinguishes missing records from pending authorization", () => {
  const input = { profile: "test", assumptions: [planning], flags: { F01: "off" } };
  const missing = summarizeGateProfilePolicy(input);
  assert.equal(missing.admitted, false);
  assert.deepEqual(missing.blockers, [{ check: "assumption", subject: planning, reason: "registers-unavailable" }]);
  const complete = summarizeGateProfilePolicy({ ...input, registers });
  assert.equal(complete.admitted, true);
  assert.deepEqual(complete.assumptions, [{ id: planning, question: "Q03", verdict: "assumed", reason: null }]);
  const pending = summarizeGateProfilePolicy({ ...input, registers, decisions: ["Q03"] });
  assert.equal(pending.admitted, false);
  assert.deepEqual(pending.assumptions, complete.assumptions);
  assert.deepEqual(pending.decisions, [{ question: "Q03", verdict: "pending", reason: "owner-decision-pending" }]);
  assert.deepEqual(pending.blockers, [{ check: "decision", subject: "Q03", reason: "owner-decision-pending" }]);
});

test("the audit preserves repeated requests and refuses missing evidence in order", () => {
  const input = { profile: "test", decisions: ["Q03", false, "Q03"], assumptions: [claims, planning, claims],
    flags: Object.freeze({ F17: "test", F01: "off" }) };
  const result = summarizeGateProfilePolicy(input);
  assert.equal(result.admitted, false);
  assert.deepEqual(result.blockers, [
    { check: "decision", subject: "Q03", reason: "owner-decision-pending" },
    { check: "decision", subject: null, reason: "unknown-question" },
    { check: "decision", subject: "Q03", reason: "owner-decision-pending" },
    ...[claims, planning, claims].map(subject => ({ check: "assumption", subject, reason: "registers-unavailable" })),
    { check: "root", subject: null, reason: "owner-decision-pending" },
  ]);
  const supplied = summarizeGateProfilePolicy({ ...input, registers });
  assert.deepEqual(supplied.blockers, result.blockers.filter(blocker => blocker.check !== "assumption"));
  assert.equal(supplied.admitted, false);
  assert.deepEqual(summarizeGateProfilePolicy(input), result);
});

test("the audit never coerces a purported ID or flag into authorization", () => {
  const impostor = { [Symbol.toPrimitive]() { throw new Error("unexpected coercion"); } };
  const ids = [undefined, null, false, 0, "", [planning], impostor, planning + " "];
  const flags = Object.freeze({ F17: impostor, F08: false, F01: ["test"] });
  const result = summarizeGateProfilePolicy({ profile: "test", registers, assumptions: ids, flags });
  assert.equal(result.admitted, false);
  assert.deepEqual(result.assumptions, [null, null, null, null, "", null, null, planning + " "].map(id =>
    ({ id, question: null, verdict: "refused", reason: "not-registered" })));
  assert.deepEqual(result.flags, ["F01", "F08", "F17"].map(item => ({ item, verdict: "refused", reason: "invalid-value" })));
  assert.deepEqual(result.root, { verdict: "refused", reason: "invalid-flag" });
});

test("only own flag entries matter and reserved names remain visible blockers", () => {
  const flags = Object.freeze(Object.setPrototypeOf(
    { F08: "off", constructor: "test", ["__proto__"]: "test" }, { F01: "test" }));
  const summary = summarizeGateProfilePolicy({ profile: "test", flags });
  assert.equal(summary.admitted, false);
  assert.deepEqual(summary.root, { verdict: "loads", reason: null });
  assert.deepEqual(summary.flags, [
    { item: "F08", verdict: "disabled", reason: null },
    { item: "__proto__", verdict: "refused", reason: "unknown-item" },
    { item: "constructor", verdict: "refused", reason: "unknown-item" },
  ]);
  assert.deepEqual(summary.blockers, ["__proto__", "constructor"].map(subject =>
    ({ check: "flag", subject, reason: "unknown-item" })));
});

test("profile changes reclassify the same flags and scoped assumption independently", () => {
  const input = { registers, assumptions: [planning], flags: Object.freeze({ F08: "test" }), nodeTestWorker: true };
  const run = (profile: unknown) => summarizeGateProfilePolicy({ ...input, profile });
  const worker = run(undefined);
  assert.deepEqual(worker.profile, { value: "test", source: "node-test-worker", verdict: "admitted", reason: null });
  assert.deepEqual(worker.blockers, [{ check: "root", subject: null, reason: "owner-decision-pending" }]);
  const invalid = [
    { check: "flag", subject: "F08", reason: "invalid-value" },
    { check: "root", subject: null, reason: "invalid-flag" },
  ];
  assert.deepEqual(run("localnet").blockers, invalid);
  assert.deepEqual(run("devnet").blockers, [{ check: "assumption", subject: planning, reason: "profile-not-in-scope" }, ...invalid]);
  assert.deepEqual(run(false).blockers, [
    { check: "profile", subject: null, reason: "unsupported" },
    { check: "assumption", subject: planning, reason: "profile-refused" },
    { check: "flag", subject: "F08", reason: "profile-refused" },
    { check: "root", subject: null, reason: "profile-refused" },
  ]);
  assert.deepEqual(run(undefined), worker);
  assert.equal(summarizeGateProfilePolicy({ ...input, profile: "localnet", flags: { F08: "off" } }).admitted, true);
});
