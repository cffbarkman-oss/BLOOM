import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { FileEventLog, LifecycleLogError } from "../src/index.js";
import { SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

const clock = () => SYNTHETIC_TIME;
const skip = process.platform === "win32" && "POSIX permission bits are not available";
const modeOf = (path: string) => statSync(path).mode & 0o777;

/** A zero umask exposes the requested mode; a strict host umask would hide a missing one. */
function sandbox(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "bark-lifecycle-mode-"));
  const previous = process.umask(0);
  t.after(() => {
    process.umask(previous);
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

const event = (idempotencyKey: string) => ({ ...syntheticEvent(), idempotencyKey });

test("a new journal is owner-only, including under new parent directories", { skip }, (t) => {
  const directory = sandbox(t);
  for (const path of [join(directory, "events.jsonl"), join(directory, "nested", "deeper", "events.jsonl")]) {
    const log = new FileEventLog(path, clock);
    const first = log.append(event("first"));
    assert.equal(modeOf(path), 0o600);
    const second = log.append(event("second"));
    assert.equal(modeOf(path), 0o600);
    assert.deepEqual(new FileEventLog(path, clock).replay(), [first, second]);
  }
});

test("appending never changes the mode of an existing journal", { skip }, (t) => {
  const directory = sandbox(t);
  for (const mode of [0o644, 0o640, 0o660, 0o600]) {
    const path = join(directory, `existing-${mode.toString(8)}.jsonl`);
    writeFileSync(path, "");
    chmodSync(path, mode);
    const log = new FileEventLog(path, clock);
    log.append(event("first"));
    assert.equal(modeOf(path), mode);
    new FileEventLog(path, clock).append(event("second"));
    assert.equal(modeOf(path), mode);
    assert.equal(new FileEventLog(path, clock).replay().length, 2);
  }
});

test("a journal removed between appends is recreated owner-only", { skip }, (t) => {
  const path = join(sandbox(t), "events.jsonl");
  const log = new FileEventLog(path, clock);
  log.append(event("first"));
  unlinkSync(path);
  log.append(event("second"));
  assert.equal(modeOf(path), 0o600);
});

test("a failed append still stops all later writes", { skip }, (t) => {
  const blocker = join(sandbox(t), "blocker");
  const log = new FileEventLog(join(blocker, "events.jsonl"), clock);
  writeFileSync(blocker, "");
  assert.throws(() => log.append(event("first")), (error: unknown) =>
    error instanceof LifecycleLogError && error.message === "lifecycle log append failed");
  unlinkSync(blocker);
  assert.throws(() => log.append(event("second")), /writes stopped after a failed append/u);
  assert.throws(() => statSync(blocker), { code: "ENOENT" });
  assert.deepEqual(log.replay(), []);
});
