import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { mkdtemp, readFile, rename, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { framePath, recover, verify } from "./store-durability.synthetic.mjs";

const long = process.env.BARK_LONG_DURABILITY === "1";
const n = long ? 16 : 4;
const operations = long ? 20_000 : 200;
const seed = long ? 20261206 : 20261205;

async function wave(dir, jobs, victim, phase, replay = false) {
  const children = [];
  let ready = 0;
  try {
    await Promise.all(jobs.map(({ id, size }) => new Promise((resolve, reject) => {
      const child = fork(new URL("./store-worker.synthetic.mjs", import.meta.url),
        [dir, String(id), String(size), id === victim ? phase : ""], { execArgv: [], timeout: 120_000 });
      children.push(child);
      let result;
      let killed = false;
      child.on("error", reject);
      child.on("message", msg => {
        if (msg === "ready") {
          if (++ready === jobs.length) for (const writer of children) writer.send("start");
        } else if (id === victim && msg === phase) {
          killed = child.kill("SIGKILL");
        } else result = msg;
      });
      child.on("exit", (code, signal) => {
        try {
          if (id === victim) {
            assert.equal(killed, true);
            assert.equal(signal, "SIGKILL");
          } else {
            assert.equal(code, 0, "writer " + id + " exited with " + (signal ?? code));
            assert.equal(result, replay ? "recovered" : "committed");
          }
          resolve();
        } catch (error) { reject(error); }
      });
    })));
  } finally {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

test("synthetic F3/F5 writers recover the latest committed file journal after SIGKILL", async t => {
  const dir = await mkdtemp(join(tmpdir(), "bark-store.synthetic."));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let rng = seed;
  function pick(limit) {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return Math.floor(rng / 2 ** 32 * limit);
  }
  const stages = ["partial", "published"];
  if (pick(2)) stages.reverse();
  const ids = [], sizes = [];
  let previous = [];
  for (const [round, phase] of stages.entries()) {
    const jobs = Array.from({ length: n }, (_, i) => {
      const id = round * n + i;
      const size = Math.floor((id + 1) * operations / (2*n)) - Math.floor(id * operations / (2*n));
      ids.push(id);
      sizes.push(size);
      return { id, size };
    });
    const target = jobs[pick(n)];
    await wave(dir, jobs, target.id, phase);
    const before = await recover(dir, previous);
    verify(before, ids.filter(id => id !== target.id || phase === "published"), sizes);
    assert.deepEqual(before.hashes.slice(0, previous.length), previous);
    await wave(dir, [target], undefined, "", phase === "published");

    const after = await recover(dir, before.hashes);
    assert.deepEqual(after.hashes.slice(0, before.hashes.length), before.hashes);
    const digest = verify(after, ids, sizes);
    assert.equal(verify(await recover(dir), ids, sizes), digest);
    previous = after.hashes;

    const path = framePath(dir, ids.length - 1);
    const hidden = join(dir, "hidden.synthetic.frame");
    await rename(path, hidden);
    await assert.rejects(recover(dir, after.hashes), /acknowledged prefix/);
    await rename(hidden, path);
    const full = await readFile(path);
    const offsets = [0, 1 + pick(full.length - 2), full.length - 1];
    for (const offset of offsets) {
      await truncate(path, offset);
      await assert.rejects(recover(dir), /torn frame/);
      await writeFile(path, full);
    }
    assert.equal(verify(await recover(dir), ids, sizes), digest);
    t.diagnostic(JSON.stringify({ synthetic: true, profile: "test", seed, round, processes: n,
      operations: sizes.reduce((a,b) => a+b), victim: target.id, phase, refusedOffsets: offsets }));
  }
  assert.equal(sizes.reduce((a,b) => a+b), operations);
});

test("synthetic fee journal persists a refused clock advance and replays the tail", async t => {
  const adapter = await import("./store-durability.synthetic.mjs");
  const dir = await mkdtemp(join(tmpdir(), "bark-clock.synthetic."));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fees = await import("../../packages/frontier-fees/dist/test/fixtures.synthetic.js");
  const g = fees.grant("clock");
  const args = { grants: [g], balances: g.review.caps };
  const request = fees.request(g);
  const write = now => feeClient(t, dir, args).commitReservation(request, now);
  await assert.rejects(write(190), /expired/);
  const prefix = await adapter.recoverFees(dir, args);
  assert.equal(prefix.store.checkpoint().snapshot.highTime, 190);
  await assert.rejects(write(189), /rollback/);
  assert.deepEqual((await adapter.recoverFees(dir, args)).store.history(), []);
});

function feeClient(t, dir, args, intercept) {
  const child = fork(new URL("./store-worker.synthetic.mjs", import.meta.url), [dir, "fee-client"],
    { serialization: "advanced", execArgv: [], timeout: 120_000 });
  const calls = new Map();
  let next = 0;
  let pause = intercept?.phase;
  child.send(args);
  t.after(() => child.kill());
  child.on("message", ({ number, result, refusal, phase }) => {
    if (phase) {
      intercept.arrived(child);
      return;
    }
    const call = calls.get(number);
    calls.delete(number);
    if (refusal) call.reject(Error(refusal));
    else call.resolve(result);
  });
  const fail = error => {
    for (const call of calls.values()) call.reject(error);
    calls.clear();
  };
  child.on("error", fail);
  child.on("exit", (code, signal) => fail(Error("fee worker exited " + (signal ?? code))));
  const send = fields => new Promise((resolve, reject) => {
    const number = next++;
    calls.set(number, { resolve, reject });
    child.send({ ...fields, pause, number });
    pause = undefined;
  });
  // Each handle has one ordered connection. Distinct handles contend at publication.
  let tail = Promise.resolve();
  const submit = fields => {
    const reply = tail.then(() => send(fields));
    tail = reply.catch(() => {});
    return reply;
  };
  return { commitReservation: (request, now = 189) => submit({ command: { request, now } }),
    reconcile: receipt => submit({ command: { receipt, now: 189 } }),
    replay: key => submit({ key }) };
}

test("A36 independent fee writers run the one-use and shared-funds store contract", async t => {
  const { runStoreContract } = await import("../../packages/frontier-fees/dist/test/store-contract.synthetic.js");
  const { recoverFees } = await import("./store-durability.synthetic.mjs");
  await runStoreContract(async (grants, balances) => {
    const args = { grants, balances };
    const dir = await mkdtemp(join(tmpdir(), "bark-contract.synthetic."));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const waiting = [];
    const barrier = { phase: "read", arrived(child) {
      waiting.push(child);
      if (waiting.length === 2) for (const writer of waiting) writer.send({ number: "release" });
    } };
    const clients = Array.from({ length: 2 }, () => feeClient(t, dir, args, barrier));
    return { clients, committedCount: async () => {
      const { store, hashes } = await recoverFees(dir, args);
      assert.equal(hashes.length, 1);
      const events = store.history();
      assert.equal(events.length, 1);
      assert.deepEqual(events[0].gross.map(row => row.units), [60n, 40n]);
      const loser = grants.find(g => g.id !== events[0].grant);
      assert.equal(store.projection(loser.review.scope.operation).ordinal, 0n);
      assert.deepEqual(store.projection(loser.review.scope.operation).holds, []);
      return events.length;
    } };
  });
});

test("fee crash retry uses the original command and snapshot plus tail matches full replay", async t => {
  const fees = await import("../../packages/frontier-fees/dist/test/fixtures.synthetic.js");
  const { recoverFees } = await import("./store-durability.synthetic.mjs");
  const g = fees.grant("crash");
  const request = fees.request(g);
  const args = { grants: [g], balances: g.review.caps };
  for (const phase of ["partial", "published"]) {
    const dir = await mkdtemp(join(tmpdir(), "bark-retry.synthetic."));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const initial = feeClient(t, dir, args);
    await assert.rejects(initial.commitReservation(request, 100), /expired or stale/);
    const prefix = await recoverFees(dir, args);
    assert.equal(prefix.store.checkpoint().snapshot.highTime, 100);
    const victim = feeClient(t, dir, args, { phase, arrived(child) { child.kill("SIGKILL"); } });
    await assert.rejects(victim.commitReservation(request), /SIGKILL/);
    const fresh = feeClient(t, dir, args);
    assert.equal((await fresh.commitReservation(request)).kind, phase === "partial" ? "committed" : "replayed");
    const full = await recoverFees(dir, args, prefix.hashes);
    assert.equal(full.hashes.length, 2);
    assert.equal(full.store.history().length, 1);
    assert.deepEqual(full.store.projection(g.review.scope.operation).holds, g.review.gross);
    const resumed = await recoverFees(dir, args, full.hashes, prefix.hashes.length);
    assert.deepEqual(resumed.store.checkpoint(), full.store.checkpoint());
    const receipt = { ...fees.fixture, type: "terminal", operation: g.review.scope.operation,
      key: request.idempotencyKey, outcome: "failed",
      actual: g.review.gross.map((row, i) => ({ ...row, units: i === 0 ? 0n : 10n })) };
    assert.equal(await fresh.reconcile(receipt), "reconciled");
    assert.equal(await fresh.reconcile(receipt), "reconciled");
    const settled = await recoverFees(dir, args, full.hashes);
    assert.equal(settled.hashes.length, 3);
    const fromHold = await recoverFees(dir, args, settled.hashes, full.hashes.length);
    assert.deepEqual(fromHold.store.checkpoint(), settled.store.checkpoint());
    const projection = fromHold.store.projection(g.review.scope.operation);
    assert.deepEqual(projection.spent, receipt.actual);
    assert.deepEqual(projection.holds, []);
    const path = framePath(dir, 2);
    const bytes = await readFile(path);
    await truncate(path, bytes.length - 1);
    await assert.rejects(recoverFees(dir, args, settled.hashes, 2), /torn frame/);
    await writeFile(path, bytes);
  }
});
