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
