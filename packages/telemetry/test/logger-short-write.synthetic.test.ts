import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { ROUTES } from "@bark/api";
import {
  createLogger, newRequestId, withRequestId, PIPELINE_STAGES, STORES, VENUES,
  type LoggerOptions, type LogLevel,
} from "../src/index.js";

const salt = "synthetic-test-only-salt-c".repeat(2);
const options: LoggerOptions = { salt, now: () => 0 };
const WALLET = "A".repeat(32);

/** How fd 2 answers one write: a byte count, everything or an error. */
type Answer = number | "all" | "throw";
interface Stderr {
  /** The bytes that were accepted, in order. */
  readonly text: string;
  /** The full text of every attempted write, accepted or not. */
  readonly attempts: readonly string[];
}

/** Runs `run` while `answer` decides each write to fd 2. Other descriptors keep the real call. */
function withStderr(answer: (call: number) => Answer, run: () => void): Stderr {
  const target: { writeSync: typeof fs.writeSync } = fs;
  const original = target.writeSync;
  const accepted: Buffer[] = [];
  const attempts: string[] = [];
  // Judged after the run: the logger guard would swallow an assertion thrown in here.
  const unexpected: unknown[][] = [];
  // Starts as an ordinary stderr, so that an earlier test cannot leave its line cut off.
  let live = false;
  const replacement = (fd: number, ...rest: unknown[]): number => {
    if (fd !== 2) return Reflect.apply(original, fs, [fd, ...rest]) as number;
    if (rest.length !== 1 || typeof rest[0] !== "string") unexpected.push(rest);
    const bytes = Buffer.from(String(rest[0]), "utf8");
    if (!live) return bytes.length;
    const reply = answer(attempts.length);
    attempts.push(String(rest[0]));
    if (reply === "throw") throw Object.assign(new Error("synthetic refusal"), { code: "EAGAIN" });
    const count = reply === "all" ? bytes.length : Math.min(reply, bytes.length);
    accepted.push(bytes.subarray(0, count));
    return count;
  };
  try {
    target.writeSync = replacement as typeof fs.writeSync;
    syncBuiltinESMExports();
    createLogger("telemetry", options).log("debug", "request.start");
    live = true;
    run();
  } finally {
    target.writeSync = original;
    syncBuiltinESMExports();
  }
  assert.deepEqual(unexpected, []);
  return { text: Buffer.concat(accepted).toString("utf8"), attempts };
}
/** Gives the listed answers in order, then accepts everything. */
const script = (...answers: Answer[]) => (call: number): Answer => answers[call] ?? "all";

function emit(count: number, sink?: (line: string) => unknown): void {
  createLogger("server", sink ? { ...options, sink } : options)
    .log("info", "request.end", { count, route: "/tokens/:mint", wallet: WALLET });
}
/** The same record as a custom sink receives it. */
function lineOf(count: number): string {
  const lines: string[] = [];
  emit(count, line => lines.push(line));
  assert.equal(lines.length, 1);
  return lines[0]!;
}

test("a writer that accepts ten bytes at a time still gets complete lines", () => {
  const { text, attempts } = withStderr(() => 10, () => { emit(1); emit(2); emit(3); });
  assert.ok(text.endsWith("\n"));
  const lines = text.slice(0, -1).split("\n");
  assert.deepEqual(lines, [lineOf(1), lineOf(2), lineOf(3)]);
  assert.deepEqual(lines.map(line => JSON.parse(line).fields.count), [1, 2, 3]);
  assert.match(JSON.parse(lines[0]!).fields.walletAssociation, /^wallet:[0-9a-f]{64}$/);
  assert.ok(!text.includes(WALLET));
  // Each attempt offers exactly the bytes that are still missing.
  const first = lineOf(1) + "\n";
  for (let at = 0, call = 0; at < first.length; at += 10, call++) assert.equal(attempts[call], first.slice(at));
});

test("every chunk size gives the same bytes, down to a newline on its own", () => {
  const whole = lineOf(1) + "\n" + lineOf(2) + "\n";
  const size = lineOf(1).length;
  for (const chunk of [1, 2, 7, size - 1, size, size + 1, size + 2]) {
    const { text, attempts } = withStderr(() => chunk, () => { emit(1); emit(2); });
    assert.equal(text, whole, "chunk of " + chunk);
    assert.equal(attempts.length, 2 * Math.ceil((size + 1) / chunk), "chunk of " + chunk);
  }
});

test("after a failure ten bytes in, the next record starts on its own line", () => {
  for (const refusal of ["throw", 0] as const) {
    const { text, attempts } = withStderr(script(10, refusal), () => { emit(1); emit(2); emit(3); });
    assert.equal(text, lineOf(1).slice(0, 10) + "\n" + lineOf(2) + "\n" + lineOf(3) + "\n");
    const [cut, ...rest] = text.slice(0, -1).split("\n");
    assert.throws(() => JSON.parse(cut!), SyntaxError);
    assert.deepEqual(rest.map(line => JSON.parse(line).fields.count), [2, 3]);
    // Short write, refusal, newline, then one write per later record.
    assert.equal(attempts.length, 5);
    assert.equal(attempts[2], "\n");
  }
});

test("a cut at any byte isolates only the record it hit", () => {
  const first = lineOf(1);
  for (let cut = 1; cut <= first.length; cut++) {
    for (const refusal of ["throw", 0] as const) {
      const { text } = withStderr(script(cut, refusal), () => { emit(1); emit(2); });
      assert.equal(text, first.slice(0, cut) + "\n" + lineOf(2) + "\n", "cut at " + cut);
    }
  }
});

test("a record refused at its first byte is dropped without a blank line", () => {
  for (const refusal of ["throw", 0] as const) {
    const { text, attempts } = withStderr(script(refusal), () => { emit(1); emit(2); });
    assert.equal(text, lineOf(2) + "\n");
    assert.deepEqual(attempts, [lineOf(1) + "\n", lineOf(2) + "\n"]);
  }
});

test("a line that stays blocked costs one attempt per record and one newline in the end", () => {
  const { text, attempts } = withStderr(script(10, "throw", "throw", 0, "all", 0), () => {
    for (let count = 1; count <= 5; count++) emit(count);
  });
  // Records 2 and 3 cannot even end the cut line. Record 4 ends it, then is refused itself.
  assert.equal(text, lineOf(1).slice(0, 10) + "\n" + lineOf(5) + "\n");
  assert.deepEqual(attempts.slice(2), ["\n", "\n", "\n", lineOf(4) + "\n", lineOf(5) + "\n"]);
});

test("the first record of a process has no newline before it", async () => {
  // The query gives a separate module instance, whose line has never been written to.
  const url = new URL("../src/logger.js?first-record", import.meta.url).href;
  const fresh = await import(url) as typeof import("../src/logger.js");
  const { attempts } = withStderr(() => "all", () => {
    fresh.createLogger("server", options).log("info", "request.start", { count: 1 });
  });
  assert.equal(attempts.length, 1);
  assert.equal(JSON.parse(attempts[0]!).fields.count, 1);
});

test("a writer that always throws never affects the caller", () => {
  let returned: unknown = "unset";
  const { text, attempts } = withStderr(() => "throw", () => {
    const logger = createLogger("server", options);
    for (let count = 1; count <= 3; count++) {
      assert.doesNotThrow(() => { returned = logger.log("error", "store.write_failed", { count }); });
      assert.equal(returned, undefined);
    }
  });
  assert.equal(text, "");
  assert.equal(attempts.length, 3);
});

test("a count that is not a number ends the record instead of looping", () => {
  const { attempts } = withStderr(() => Number.NaN, () => { emit(1); emit(2); });
  assert.deepEqual(attempts, [lineOf(1) + "\n", lineOf(2) + "\n"]);
});

test("every short sequence of answers keeps records separate and in order", () => {
  const answers: readonly Answer[] = ["all", 10, 0, "throw"];
  const records = [1, 2, 3, 4].map(lineOf);
  const depth = 5;
  for (let code = 0; code < answers.length ** depth; code++) {
    const plan = Array.from({ length: depth }, (_, at) => answers[Math.floor(code / answers.length ** at) % answers.length]!);
    const owner: number[] = [];
    const given: Answer[] = [];
    let current = 0;
    const { text } = withStderr(call => {
      const reply = plan[call] ?? "all";
      owner.push(current);
      given.push(reply);
      return reply;
    }, () => {
      for (current = 1; current <= 4; current++) emit(current);
      // Five answers can block all four records. Later ones show that the line recovers.
      for (current = 5; current <= 8; current++) emit(4);
    });
    const label = plan.join(",");
    // A refusal is always the last attempt of its record.
    given.forEach((reply, at) => {
      if (reply === 0 || reply === "throw") assert.notEqual(owner[at + 1], owner[at], label);
    });
    assert.ok(text.endsWith(records[3]! + "\n"), label);
    let last = 0;
    for (const line of text.slice(0, -1).split("\n")) {
      assert.notEqual(line, "", label);
      const index = records.indexOf(line) + 1;
      if (index === 0) assert.ok(records.some(record => record.startsWith(line)), label);
      else { assert.ok(index >= last, label); last = index; }
    }
  }
});

test("a custom sink gets the unchanged string, once per record", () => {
  const calls: unknown[][] = [];
  const sink = (...args: unknown[]) => { calls.push(args); return 0; };
  const { text, attempts } = withStderr(script(10, "throw"), () => {
    emit(1);
    const logger = createLogger("server", { ...options, sink });
    logger.log("info", "request.start", { count: 1 });
    logger.log("warn", "request.end", { count: 2, status: 503 });
    emit(2);
  });
  const head = '"time":"1970-01-01T00:00:00.000Z","component":"server","requestId":null,"event":';
  assert.deepEqual(calls, [
    ['{"level":"info",' + head + '"request.start","fields":{"count":1}}'],
    ['{"level":"warn",' + head + '"request.end","fields":{"count":2,"status":503}}'],
  ]);
  // Its calls never touch fd 2 or its cut line.
  assert.equal(attempts.length, 4);
  assert.equal(text, lineOf(1).slice(0, 10) + "\n" + lineOf(2) + "\n");
});

test("every record is ASCII, so bytes and characters count the same", () => {
  const lines: string[] = [];
  const sink = (line: string) => lines.push(line);
  const logger = createLogger("server", { ...options, sink });
  for (const { path } of ROUTES) {
    logger.log("info", "request.end", { route: path });
    assert.equal(JSON.parse(lines.at(-1)!).fields.route, path);
  }
  for (const stage of PIPELINE_STAGES) logger.log("info", "pipeline.stage", { stage });
  for (const venue of VENUES) logger.log("info", "pipeline.stage", { venue });
  for (const store of STORES) logger.log("info", "store.recovered", { store });
  withRequestId(newRequestId(), () => logger.log("info", "request.start", { wallet: WALLET, durationMs: 1e21 }));
  for (const text of ["\u00e9", "\u4f60\u597d", "\u{1f415}", "\ud800", "\u2028", "\uff57\uff41\uff4c\uff4c\uff45\uff54"]) {
    const names = ["route", "method", "errorCode", "outcome", "stage", "venue", "store", "operation", "status",
      "durationMs", "count", "synthetic", "wallet", "apiKey", "unlisted", text, "wallet" + text, "key" + text];
    const fields = Object.fromEntries(names.map(name => [name, text]));
    withRequestId(text, () => createLogger(text, { ...options, sink })
      .log(text as LogLevel, text, { ...fields, details: fields, metadata: text }));
  }
  assert.equal(lines.length, ROUTES.length + PIPELINE_STAGES.length + VENUES.length + STORES.length + 1 + 6);
  for (const line of lines) assert.match(line, /^[\x20-\x7e]+$/);
  // The remaining vocabularies are private literals of the module itself.
  assert.match(fs.readFileSync(new URL("../src/logger.js", import.meta.url), "utf8"), /^[\n\x20-\x7e]+$/);
});
