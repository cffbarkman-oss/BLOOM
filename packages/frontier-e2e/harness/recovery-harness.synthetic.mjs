// Synthetic process-loss worksheet for the actual composed commands and balance observations.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deserialize } from "node:v8";
import { openDurableHistory, recoverDurableHistory } from "../../frontier-ledger/dist/src/replay.js";
import { matrix } from "../../frontier-ledger/dist/test/fixtures.synthetic.js";
import { balanceHistory, importHistory, projectClaim, serializeHistory } from "../dist/test/history.synthetic.js";
import { publish, readFrames } from "./file-journal.synthetic.mjs";

const encode = value => JSON.stringify(value, (_, v) => typeof v === "bigint" ? v.toString() : v);
const digest = value => createHash("sha256").update(value).digest("hex");
const now = () => 700000n;

function worksheet(input) {
  const history = openDurableHistory(input.policy, now, matrix);
  const records = [], anchors = [], states = [];
  function record(data, balances) {
    const seq = records.length;
    const body = JSON.stringify({ ...input.scope, seq, parent: anchors.at(-1) ?? null, ...data });
    records.push(body);
    anchors.push(digest(body));
    states.push(digest(encode([history.snapshot(), balances])));
  }
  function save(balances) {
    const cut = history.save();
    record({ kind: "snapshot", bytes: cut.bytes.toString("base64"), head: cut.head, digest: cut.digest,
      witness: serializeHistory(input.genesis, balances, input.scope) }, balances);
    return cut.head;
  }
  save(input.before);
  for (const cmd of input.commands.slice(0, input.split)) assert.equal(history.append(cmd), "accepted");
  const parent = save(input.prefix);
  for (const cmd of input.commands.slice(input.split)) assert.equal(history.append(cmd), "accepted");
  const tail = history.tailSince(parent);
  const wire = JSON.parse(serializeHistory(input.genesis, input.complete, input.scope));
  record({ kind: "tail", bytes: tail.bytes.toString("base64"), head: tail.head,
    witness: wire.slice(input.prefix.length) }, input.complete);
  // Compare the independent, uninterrupted composition and full command replay.
  const { sourceJournalHead, ...projection } = history.snapshot();
  const { sourceJournalHead: sessionHead, ...expected } = input.ledger;
  assert.deepEqual(projection, expected);
  return { records, anchors, states, finalImage: deserialize(history.save().bytes) };
}

async function worker(dir, task) {
  if (task.input) {
    const { records } = worksheet(task.input);
    for (const [i, body] of records.entries()) {
      const committed = await publish(dir, i, body, async phase => {
        if (i === task.index && phase === task.phase) {
          process.send("cut");
          await new Promise(resolve => process.once("disconnect", resolve));
          throw Error("writer interrupted");
        }
      });
      assert.equal(committed, true);
    }
    return "written";
  }
  const { frames, hashes } = await readFrames(dir, task.anchors);
  assert.deepEqual(hashes, task.anchors);
  const last = frames.at(-1);
  const cut = last.kind === "snapshot" ? last : frames.at(-2);
  assert.equal(cut.kind, "snapshot");
  const tail = last === cut ? Buffer.alloc(0) : Buffer.from(last.bytes, "base64");
  const history = recoverDurableHistory(task.policy, Buffer.from(cut.bytes, "base64"), cut.digest,
    tail, last.head, now, matrix, matrix);
  const witness = balanceHistory(task.genesis, task.scope, cut.witness);
  if (last !== cut) {
    assert.equal(last.kind, "tail");
    const prefix = JSON.parse(cut.witness);
    const joined = importHistory(task.genesis, JSON.stringify([...prefix, ...last.witness]), task.scope);
    for (const frame of joined.slice(prefix.length)) witness.record(frame.stage, frame.movements);
    assert.deepEqual(witness.snapshot(), joined);
  }
  const balances = witness.snapshot();
  const hash = digest(encode([history.snapshot(), balances]));
  const status = witness.coverage() === "complete" ? projectClaim(task.genesis, balances, task.scope) : "unknown";
  for (const command of task.remainingCommands) assert.equal(history.append(command), "accepted");
  for (const frame of task.remainingStages) witness.record(frame.stage, frame.movements);
  const completed = witness.snapshot();
  return { hash, status, image: deserialize(history.save().bytes),
    resumedHash: digest(encode([history.snapshot(), completed])), claim: projectClaim(task.genesis, completed, task.scope) };
}

if (process.argv[2] === "recovery-worker") {
  const task = await new Promise(resolve => process.once("message", resolve));
  process.send(await worker(process.argv[3], task));
  process.disconnect();
}

async function run(dir, task) {
  const child = fork(new URL(import.meta.url), ["recovery-worker", dir],
    { serialization: "advanced", execArgv: [], timeout: 30_000 });
  let result;
  child.on("message", msg => {
    if (msg === "cut") child.kill("SIGKILL");
    else result = msg;
  });
  const exit = once(child, "exit");
  child.send(task);
  const [code, signal] = await exit;
  if (task.phase) assert.equal(signal, "SIGKILL");
  else assert.equal(code, 0);
  return result;
}

export async function exercise(input) {
  const { anchors, states, finalImage } = worksheet(input);
  for (const [index, phase, count] of [[1, "partial", 1], [1, "published", 2],
    [2, "partial", 2], [2, "published", 3]]) {
    const dir = await mkdtemp(join(tmpdir(), "bark-recovery.synthetic."));
    try {
      await run(dir, { input, index, phase });
      const result = await run(dir, { policy: input.policy, scope: input.scope, genesis: input.genesis,
        anchors: anchors.slice(0, count),
        remainingCommands: input.commands.slice([0, input.split, input.commands.length][count - 1]),
        remainingStages: input.complete.slice([input.before, input.prefix, input.complete][count - 1].length) });
      assert.equal(result.hash, states[count - 1]);
      assert.deepEqual(result.status, count === 3 ? input.status : "unknown");
      assert.deepEqual(result.image, finalImage);
      assert.equal(result.resumedHash, states.at(-1));
      assert.deepEqual(result.claim, input.status);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}
