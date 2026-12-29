// synthetic: true
// The devnet rehearsal record. Offline, with a stub genesis provider and made-up inputs.
// Nothing here ran on devnet or on a validator.
import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { openRehearsal, readRehearsal, recordStep, REHEARSAL_STEPS, signOffRehearsal,
  type Rehearsal, type StepReport } from "../src/devnet-rehearsal-harness.js";

// Public genesis hashes, written down here and not taken from the fence under test.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const LOCAL = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const RUN = "devnet-e2e-20261229T0930Z";
// The published SHA-256 test vector for the three bytes "abc".
const ABC = new TextEncoder().encode("abc");
const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const UNSIGNED = { name: "OwnerDecisionPending", message: "Rehearsal sign-off belongs to Charlie; the harness only records steps" };
const DENIED = { name: "ClusterNotAllowed" };
const ids = REHEARSAL_STEPS.map(row => row.step);

const reports = (hash: unknown) => ({ getGenesisHash: async () => hash as string });
const minute = (n: number) => `2026-12-29T09:${30 + n}:00.000Z`;
/** A valid passing report. A patch may break any field, so it is not typed. */
const report = (step: string, patch: Record<string, unknown> = {}) => ({ step, cluster: step.startsWith("L") ? "localnet" : "devnet",
  inputs: ABC, result: "passed", observedAt: minute(ids.indexOf(step)), ...patch }) as unknown as StepReport;
const record = (rehearsal: Rehearsal, step: string, patch: Record<string, unknown> = {}) =>
  recordStep(rehearsal, report(step, patch), reports(step.startsWith("L") ? LOCAL : DEVNET), LOCAL);
const resultOf = (rehearsal: Rehearsal, step: string) => rehearsal.steps.find(row => row.step === step)!.result;
const saved = (rehearsal: Rehearsal) => JSON.parse(JSON.stringify(rehearsal));

test("a new record lists all steps of the rehearsal script, each as not-run", async () => {
  const script = new URL("../../../../scripts/frontier/devnet-e2e-rehearsal.mjs", import.meta.url).href;
  const { STEPS } = await import(script) as { STEPS: { id: string; name: string; target: string }[] };
  assert.equal(STEPS.length, 16);
  assert.deepEqual(REHEARSAL_STEPS, STEPS.map(row => ({ step: row.id, name: row.name, cluster: row.target })));
  for (const value of [REHEARSAL_STEPS, ...REHEARSAL_STEPS]) assert.ok(Object.isFrozen(value));
  const fresh = openRehearsal(RUN);
  assert.deepEqual(fresh, { schema: "bark.devnet-rehearsal-record.v1", runId: RUN, signedOff: false,
    steps: STEPS.map(row => ({ step: row.id, name: row.name, cluster: row.target,
      label: row.target === "devnet" ? "devnet rehearsal: not production, not qualification evidence" : "localnet rehearsal: synthetic",
      inputsSha256: null, result: "not-run", observedAt: null })) });
});

test("a pass records step, cluster, inputs digest, result and time, and nothing else changes", async () => {
  const before = openRehearsal(RUN);
  const after = await record(before, "D5");
  assert.deepEqual(after.steps[8], { step: "D5", name: "launch", cluster: "devnet",
    label: "devnet rehearsal: not production, not qualification evidence",
    inputsSha256: ABC_SHA256, result: "passed", observedAt: "2026-12-29T09:38:00.000Z" });
  assert.deepEqual(after, { ...before, steps: before.steps.map((row, at) => at === 8 ? after.steps[8] : row) });
  assert.deepEqual(before, openRehearsal(RUN));
  for (const value of [after, after.steps, ...after.steps]) assert.ok(Object.isFrozen(value));
  assert.equal(resultOf(await record(before, "L1"), "L1"), "passed");
});

test("a failed or unknown step ends the run, stays on record and admits only the close-out", async () => {
  for (const result of ["failed", "unknown"]) {
    const ended = await record(await record(openRehearsal(RUN), "D5"), "D6", { result });
    assert.equal(resultOf(ended, "D6"), result);
    await assert.rejects(record(ended, "D6"), /never overwritten/);
    for (const later of ["D7", "D9", "D11"]) for (const next of ["passed", "failed", undefined])
      await assert.rejects(record(ended, later, { result: next }), /run ended at a failed or unknown step/);
    const closed = await record(ended, "D12");
    assert.deepEqual(closed.steps.map(row => row.result),
      ids.map(id => id === "D5" || id === "D12" ? "passed" : id === "D6" ? result : "not-run"));
  }
});

test("a missing result is not-run, and only the exact word passed is a pass", async () => {
  const fresh = openRehearsal(RUN);
  const { result: _, ...unanswered } = report("D9");
  for (const missing of [unanswered, report("D9", { result: undefined }), report("D9", { result: null })]) {
    const after = await recordStep(fresh, missing as StepReport, reports(DEVNET));
    assert.equal(resultOf(after, "D9"), "not-run");
    // The report itself is kept. No later one can turn it into a pass.
    assert.equal(after.steps[12].inputsSha256, ABC_SHA256);
    await assert.rejects(record(after, "D9"), /never overwritten/);
    assert.equal(resultOf(await record(after, "D10"), "D10"), "passed");
  }
  for (const word of ["", "pass", "PASSED", "passed ", "ok", "skipped", "signed-off", true, 1, 0, false, ["passed"], new String("passed")])
    await assert.rejects(record(fresh, "D9", { result: word }), /a result is passed, failed, unknown or not-run/);
});

test("mainnet is refused by label and by genesis hash", async () => {
  const fresh = openRehearsal(RUN);
  let reads = 0;
  const counted = { getGenesisHash: async () => { reads += 1; return DEVNET; } };
  for (const cluster of ["mainnet", "mainnet-beta", "testnet", "Devnet", "", null, undefined, ["devnet"], "localnet"])
    await assert.rejects(recordStep(fresh, report("D5", { cluster }), counted, LOCAL), DENIED);
  assert.equal(reads, 0);
  // The label says devnet and the endpoint does not.
  for (const hash of [MAINNET, TESTNET, LOCAL, "", DEVNET + " ", null, undefined, { toString: () => DEVNET }])
    await assert.rejects(recordStep(fresh, report("D5"), reports(hash), LOCAL), DENIED);
  await assert.rejects(recordStep(fresh, report("D5"), { getGenesisHash: () => Promise.reject(new Error("offline")) }), DENIED);
  // A public cluster is no localnet, even when named as the local pin. Nor is a validator without a pin.
  for (const [hash, pin] of [[MAINNET, MAINNET], [TESTNET, TESTNET], [DEVNET, DEVNET], [LOCAL, undefined], [LOCAL, DEVNET], [DEVNET, LOCAL]])
    await assert.rejects(recordStep(fresh, report("L3"), reports(hash), pin), DENIED);
  // A localnet result never fills a devnet step, nor the other way round.
  await assert.rejects(recordStep(fresh, report("D5", { cluster: "localnet" }), reports(LOCAL), LOCAL), DENIED);
  await assert.rejects(recordStep(fresh, report("L3", { cluster: "devnet" }), reports(DEVNET), LOCAL), DENIED);
});

test("the genesis hash is read again for every report", async () => {
  const answers = [DEVNET, MAINNET, DEVNET];
  const provider = { getGenesisHash: async () => answers.shift()! };
  const first = await recordStep(openRehearsal(RUN), report("D5"), provider);
  await assert.rejects(recordStep(first, report("D6"), provider), DENIED);
  assert.equal(resultOf(await recordStep(first, report("D6"), provider), "D6"), "passed");
  assert.equal(answers.length, 0);
});

test("a complete set of passes is still not signed off, and nothing can sign it off", async () => {
  let complete = openRehearsal(RUN);
  for (const id of ids) {
    complete = await record(complete, id);
    assert.equal(complete.signedOff, false);
  }
  assert.ok(complete.steps.every(row => row.result === "passed"));
  assert.throws(() => signOffRehearsal(complete), UNSIGNED);
  assert.throws(() => { (complete as { signedOff: boolean }).signedOff = true; }, TypeError);
  const fresh = openRehearsal(RUN);
  for (const signedOff of [true, "Charlie", 1, 0, null, undefined]) {
    assert.throws(() => readRehearsal({ ...complete, signedOff }), UNSIGNED);
    await assert.rejects(record({ ...fresh, signedOff } as unknown as Rehearsal, "D5"), UNSIGNED);
  }
  await assert.rejects(record(fresh, "D12", { signedOff: true }), /unlisted field/);
  assert.throws(() => readRehearsal({ ...complete, signedOffBy: "Charlie" }), /unlisted field/);
  for (const id of ["sign-off", "D13", "launch", "d5", "", undefined, 8, "__proto__"])
    await assert.rejects(recordStep(fresh, { ...report("D5"), step: id } as StepReport, reports(DEVNET)), /unknown step/);
});

test("steps are recorded once, in order and in time", async () => {
  const start = openRehearsal(RUN);
  const bought = await record(start, "D6", { observedAt: "2026-12-29T09:40:00.500Z" });
  for (const id of ["D6", "D5", "D0"]) await assert.rejects(record(bought, id, { observedAt: minute(20) }), /never overwritten/);
  await assert.rejects(record(bought, "D7", { observedAt: "2026-12-29T09:40:00.499Z" }), /before the run or the previous step/);
  assert.equal(resultOf(await record(bought, "D7", { observedAt: "2026-12-29T09:40:00.500Z" }), "D7"), "passed");
  // The run id fixes the first possible time. An older result is not carried into this run.
  await assert.rejects(record(start, "D0", { observedAt: "2026-12-29T09:29:59.999Z" }), /before the run or the previous step/);
  assert.equal(resultOf(await record(start, "D0", { observedAt: "2026-12-29T09:30:00.000Z" }), "D0"), "passed");
  for (const observedAt of ["2026-12-29", "2026-12-29T09:40:00Z", "2026-12-29T09:40:00.000+01:00", "2027-02-30T09:40:00.000Z",
    "2026-12-29T24:00:00.000Z", "2027-13-01T00:00:00.000Z", "+010000-01-01T00:00:00.000Z", " " + minute(5), minute(5) + "\n", Date.parse(minute(5)), new Date(minute(5)), null, undefined])
    await assert.rejects(record(start, "D5", { observedAt }), /a time is a UTC instant/);
  for (const runId of ["", "devnet-e2e-20261229T0930", "devnet-e2e-20260230T0930Z", "devnet-e2e-20261229T2460Z", "mainnet-e2e-20261229T0930Z",
    RUN + "\n", " " + RUN, undefined, [RUN]]) assert.throws(() => openRehearsal(runId as string), /a run id looks like/);
});

test("inputs are bytes, and only their digest is kept", async () => {
  const fresh = openRehearsal(RUN);
  for (const inputs of [new Uint8Array(), "abc", [97, 98, 99], ABC.buffer, null, undefined])
    await assert.rejects(record(fresh, "D5", { inputs }), /input bytes are required/);
  const text = "synthetic-input-marker";
  const after = await record(fresh, "D5", { inputs: Buffer.from(text) });
  assert.match(after.steps[8].inputsSha256!, /^[0-9a-f]{64}$/);
  assert.notEqual(after.steps[8].inputsSha256, ABC_SHA256);
  assert.ok(!JSON.stringify(after).includes(text));
});

test("changes made while the genesis hash is awaited do not reach the record", async () => {
  const rehearsal = saved(openRehearsal(RUN));
  const inputs = Uint8Array.from(ABC);
  const changing = { ...report("D6", { inputs, result: "failed" }) } as Record<string, unknown>;
  const provider = { getGenesisHash: async () => {
    inputs.fill(0);
    Object.assign(changing, { step: "D12", result: "passed", observedAt: minute(15) });
    Object.assign(rehearsal, { runId: "devnet-e2e-20270101T0000Z", signedOff: true });
    rehearsal.steps[8].result = "passed";
    return DEVNET;
  } };
  const after = await recordStep(rehearsal, changing as unknown as StepReport, provider);
  assert.equal(rehearsal.signedOff, true);
  assert.deepEqual(after, await record(openRehearsal(RUN), "D6", { result: "failed" }));
  // A field that answers differently each time is read once.
  let turn = 0;
  const flipping = Object.defineProperty({ ...report("D6") }, "result", { enumerable: true, get: () => ["failed", "passed"][turn++] });
  assert.equal(resultOf(await recordStep(openRehearsal(RUN), flipping, reports(DEVNET)), "D6"), "failed");
  assert.equal(turn, 1);
});

test("a saved record reads back unchanged and a forged record is not accepted", async () => {
  let rehearsal = openRehearsal(RUN);
  assert.deepEqual(readRehearsal(saved(rehearsal)), rehearsal);
  rehearsal = await record(await record(await record(rehearsal, "L1"), "D5"), "D6", { result: undefined });
  const back = readRehearsal(saved(rehearsal));
  assert.deepEqual(back, rehearsal);
  for (const value of [back, back.steps, ...back.steps]) assert.ok(Object.isFrozen(value));
  assert.deepEqual(await record(saved(rehearsal), "D7"), await record(rehearsal, "D7"));

  const launch = 8, sell = 10;
  const row = (index: number, patch: Record<string, unknown>) => (wire: { steps: Record<string, unknown>[] }) => { Object.assign(wire.steps[index], patch); };
  const forged: [RegExp, (wire: any) => unknown][] = [
    // A pass that nobody reported, or that lacks its evidence.
    [/needs an inputs digest/, row(sell, { result: "passed" })],
    [/needs an inputs digest/, row(sell, { result: "failed" })],
    [/needs an inputs digest/, row(sell, { result: "passed", observedAt: minute(12) })],
    [/a time is a UTC instant/, row(sell, { result: "passed", inputsSha256: ABC_SHA256 })],
    [/a time is a UTC instant/, row(sell, { inputsSha256: ABC_SHA256 })],
    [/needs an inputs digest/, row(sell, { observedAt: minute(12) })],
    [/needs an inputs digest/, row(launch, { inputsSha256: ABC_SHA256.toUpperCase() })],
    [/needs an inputs digest/, row(launch, { inputsSha256: ABC_SHA256.slice(1) })],
    [/a result is passed/, row(launch, { result: "skipped" })],
    [/a result is passed/, row(launch, { result: null })],
    [/required field is missing/, wire => delete wire.steps[launch].result],
    // Another cluster, step, label or order.
    [/devnet or localnet only/, row(launch, { cluster: "mainnet-beta" })],
    [/devnet or localnet only/, row(launch, { cluster: "localnet" })],
    [/out of place or relabelled/, row(launch, { label: "production" })],
    [/out of place or relabelled/, row(launch, { name: "buy" })],
    [/out of place or relabelled/, row(launch, { step: "D6" })],
    [/out of place or relabelled/, wire => wire.steps.splice(launch, 2, wire.steps[launch + 1], wire.steps[launch])],
    [/lists every step once/, wire => wire.steps.pop()],
    [/lists every step once/, wire => wire.steps.push(wire.steps[0])],
    [/lists every step once/, wire => { wire.steps = { length: 16 }; }],
    [/an object is required/, wire => { wire.steps[launch] = null; }],
    // The rules between steps hold for a saved record too.
    [/before the run or the previous step/, row(launch, { observedAt: minute(-1) })],
    [/before the run or the previous step/, row(launch, { observedAt: minute(10) })],
    [/run ended at a failed or unknown step/, row(0, { result: "failed" })],
    [/run ended at a failed or unknown step/, row(launch, { result: "unknown" })],
    [/unlisted field/, row(launch, { note: "made up" })],
    [/unlisted field/, wire => { wire.approvedBy = "Charlie"; }],
    [/unlisted field/, wire => Object.defineProperty(wire, "__proto__", { value: {}, enumerable: true })],
    [/unknown schema/, wire => { wire.schema = "bark.devnet-rehearsal-record.v2"; }],
    [/a run id looks like/, wire => { wire.runId = "devnet-e2e"; }],
    [/before the run or the previous step/, wire => { wire.runId = "devnet-e2e-20261230T0930Z"; }],
  ];
  for (const [message, change] of forged) {
    const wire = saved(rehearsal);
    change(wire);
    assert.throws(() => readRehearsal(wire), message);
    await assert.rejects(record(wire, "D12"), message);
  }
  for (const value of [null, undefined, "", 1, [], {}, JSON.stringify(rehearsal)]) assert.throws(() => readRehearsal(value), TypeError);
});

test("the devnet profile continues a saved record; without a profile the harness does not load", async () => {
  const localnetDone = await record(openRehearsal(RUN), "L3");
  const body = `
    const { readRehearsal, recordStep } = await import(${JSON.stringify(new URL("../src/devnet-rehearsal-harness.js", import.meta.url).href)});
    const start = readRehearsal(${JSON.stringify(localnetDone)});
    const inputs = new TextEncoder().encode("abc"), result = "passed", observedAt = "${minute(3)}";
    const on = (step, cluster, hash) => recordStep(start, { step, cluster, inputs, result, observedAt }, { getGenesisHash: async () => hash }, "${LOCAL}")
      .then(value => value, error => error.name);
    reply = [await on("D0", "devnet", "${DEVNET}"), await on("D0", "devnet", "${MAINNET}")];`;
  const under = (settings: Record<string, string>) => new Promise<unknown>((resolve, reject) => {
    const source = `import { parentPort } from "node:worker_threads"; let reply; try { ${body} } catch (error) { reply = error.name; } parentPort.postMessage(reply);`;
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(source)), { env: settings, execArgv: [] });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => reject(new Error("worker ended without a reply, code " + code)));
  });
  assert.deepEqual(await under({ BARK_FRONTIER_PROFILE: "devnet" }), [await record(localnetDone, "D0"), "ClusterNotAllowed"]);
  assert.equal(await under({}), "OwnerDecisionPending");
  assert.equal(await under({ BARK_FRONTIER_PROFILE: "mainnet" }), "OwnerDecisionPending");
});
