/**
 * Fault behaviour of the FileRepository JSONL journal, pinned case by case.
 * Every journal here is synthetic and lives in a temporary directory of its own.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { FileRepository, VersionConflictError } from "../src/repository.js";

interface SyntheticRecord {
  readonly id: string;
  readonly synthetic: true;
  readonly data: unknown;
}

const firstTime = "2026-01-01T00:00:00.000Z";
const clock = () => firstTime;
const INCOMPLETE = "Incomplete repository log";
const LATCHED = "Repository write failed previously; reopen and validate the log";
const UTF8_FAULT = { name: "TypeError", code: "ERR_ENCODING_INVALID_ENCODED_DATA" };

function record(data: unknown, id = "synthetic-A"): SyntheticRecord {
  return { id, synthetic: true, data };
}

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-journal-faults-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function open(path: string): FileRepository<SyntheticRecord> {
  return new FileRepository<SyntheticRecord>(path, clock);
}

/** Writes the records through a real repository; returns the journal lines without newlines. */
function journalLines(path: string, records: readonly [SyntheticRecord, number][]): string[] {
  const repo = open(path);
  for (const [value, expectedVersion] of records) repo.append(value, expectedVersion);
  const text = readFileSync(path, "utf8");
  assert.ok(text.endsWith("\n"));
  return text.slice(0, -1).split("\n");
}

/** The constructor must refuse the journal and leave every byte of it in place. */
function assertRefused(path: string, expected: assert.AssertPredicate): Error {
  const before = readFileSync(path);
  let caught: unknown;
  try {
    open(path);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, "the journal must be refused");
  assert.throws(() => { throw caught; }, expected);
  assert.deepEqual(readFileSync(path), before, "a refused open must not touch the journal");
  return caught;
}

test("a torn final line is refused as an incomplete log before any parsing", t => {
  const path = join(scratch(t), "torn.synthetic.jsonl");
  const [first, second] = journalLines(path, [[record("first"), 0], [record("second"), 1]]);
  const torn = [
    first, // a complete revision that lost only its newline
    first + "\n" + second.slice(0, Math.floor(second.length / 2)),
    first + "\n{",
    first + "\n" + second + "\r",
    "not-json", // the torn check runs before JSON parsing
    "\n\n x",
  ];
  for (const [i, text] of torn.entries()) {
    writeFileSync(path, text);
    const error = assertRefused(path, { name: "Error", message: INCOMPLETE });
    assert.equal(error.cause, undefined, "torn case " + i);
  }
  // The intact prefix and an empty file are both valid journals.
  writeFileSync(path, first + "\n");
  assert.deepEqual(open(path).history("synthetic-A").map(revision => revision.version), [1]);
  writeFileSync(path, "");
  assert.deepEqual(open(path).all(), []);
});

test("invalid UTF-8 is refused before replay, never decoded lossily into U+FFFD", t => {
  const path = join(scratch(t), "encoding.synthetic.jsonl");
  const [first, second] = journalLines(path, [[record("first"), 0], [record("雪 🐕"), 1]]);
  const valid = Buffer.from(first + "\n" + second + "\n", "utf8");
  const snow = Buffer.from("雪", "utf8");
  const at = valid.lastIndexOf(snow);
  assert.ok(at > first.length);
  const splice = (replacement: number[]) =>
    Buffer.concat([valid.subarray(0, at), Buffer.from(replacement), valid.subarray(at + snow.length)]);
  const corrupt = [
    splice([0xff]), // lossy decoding would yield U+FFFD inside valid JSON
    splice([0xc0, 0xaf]), // an overlong encoding of "/"
    splice([0xed, 0xa0, 0x80]), // a UTF-16 surrogate half
    splice([0xe9, 0x9b]), // a character missing its last byte
    valid.subarray(0, at + 1), // torn mid-character: a UTF-8 fault, not an incomplete log
  ];
  for (const bytes of corrupt) {
    writeFileSync(path, bytes);
    const error = assertRefused(path, UTF8_FAULT);
    assert.doesNotMatch(error.message, /Invalid repository log/);
  }
  // A byte-order mark is kept by the decoder, so it fails line 1 rather than being stripped.
  writeFileSync(path, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), valid]));
  const bom = assertRefused(path, { message: "Invalid repository log at line 1" });
  assert.ok(bom.cause instanceof SyntaxError);
  // The uncorrupted bytes, multibyte text included, replay exactly.
  writeFileSync(path, valid);
  assert.equal(open(path).get("synthetic-A")?.value.data, "雪 🐕");
});

test("a bad line N is named in the error and its fault is chained as the cause", t => {
  const path = join(scratch(t), "lines.synthetic.jsonl");
  // Five lines that interleave two ids, so line numbers are journal-wide, not per id.
  const lines = journalLines(path, [
    [record(1n, "synthetic-A"), 0], [record(2n, "synthetic-B"), 0], [record(3n, "synthetic-A"), 1],
    [record(4n, "synthetic-B"), 1], [record(5n, "synthetic-A"), 2],
  ]);
  const original = lines.join("\n") + "\n";
  const envelope = (line: string) => JSON.parse(line) as Record<string, unknown>;
  const faults: { line: number; text: string; cause: assert.AssertPredicate }[] = [
    { line: 1, text: "not-json", cause: { name: "SyntaxError" } },
    { line: 2, text: "", cause: { name: "SyntaxError" } },
    { line: 2, text: "[]", cause: { message: "Invalid revision envelope" } },
    { line: 3, text: JSON.stringify({ ...envelope(lines[2]), extra: true }),
      cause: { message: "Invalid revision envelope fields" } },
    { line: 3, text: JSON.stringify({ ...envelope(lines[2]), revisionId: "synthetic-wrong" }),
      cause: { message: "Invalid revision envelope" } },
    { line: 4, text: lines[1], cause: { message: "Noncontiguous version for synthetic-B" } },
    { line: 5, text: lines[4].replace('"version":3', '"version":3,"version":3'),
      cause: { message: "Duplicate revision envelope field" } },
  ];
  for (const fault of faults) {
    const text = lines.map((line, i) => i + 1 === fault.line ? fault.text : line).join("\n") + "\n";
    assert.notEqual(text, original);
    writeFileSync(path, text);
    const error = assertRefused(path, { name: "Error", message: `Invalid repository log at line ${fault.line}` });
    assert.ok(error.cause instanceof Error, "line " + fault.line);
    assert.throws(() => { throw error.cause; }, fault.cause, "cause of line " + fault.line);
    // The chain is one level deep: the cause is the original thrown error.
    assert.equal(error.cause.cause, undefined);
  }
  // With two bad lines, the earliest is reported and later valid lines rescue nothing.
  writeFileSync(path, [lines[0], "{}", lines[2], "{}", lines[4]].join("\n") + "\n");
  assertRefused(path, { message: "Invalid repository log at line 2" });
});

test("a failed append latches the instance: every later append is refused, reads still serve", t => {
  const path = join(scratch(t), "latch.synthetic.jsonl");
  const repo = open(path);
  const first = repo.append(record("first"), 0);
  const committed = readFileSync(path);
  // A directory in place of the journal makes the next append fail deterministically.
  rmSync(path);
  mkdirSync(path);
  assert.throws(() => repo.append(record("second"), 1), { code: "EISDIR" });
  assert.deepEqual(repo.history("synthetic-A"), [first]);
  // Clear the fault: the journal is back, byte for byte. The instance still refuses.
  rmSync(path, { recursive: true });
  writeFileSync(path, committed);
  const later: [SyntheticRecord, number][] = [[record("second"), 1], [record("other", "synthetic-B"), 0], [record("second"), 1]];
  for (const [value, expectedVersion] of later) {
    assert.throws(() => repo.append(value, expectedVersion), { name: "Error", message: LATCHED });
  }
  assert.deepEqual(readFileSync(path), committed);
  assert.deepEqual(repo.get("synthetic-A"), first);
  assert.deepEqual(repo.all(), [first]);
  // A reopened instance validates the log and writes; the latched one cannot write a duplicate behind it.
  const reopened = open(path);
  const second = reopened.append(record("second"), 1);
  const afterReopen = readFileSync(path);
  assert.throws(() => repo.append(record("duplicate"), 1), { message: LATCHED });
  assert.deepEqual(readFileSync(path), afterReopen);
  assert.deepEqual(open(path).history("synthetic-A"), [first, second]);
});

test("a failed parent directory creation also latches, and later appends create no directory", t => {
  const parent = join(scratch(t), "nested");
  const path = join(parent, "journal.synthetic.jsonl");
  const repo = open(path);
  assert.equal(existsSync(parent), false, "opening a missing journal creates nothing");
  // A regular file where the parent directory belongs makes mkdirSync fail.
  writeFileSync(parent, "synthetic obstacle");
  assert.throws(() => repo.append(record("first"), 0), { code: "EEXIST" });
  assert.deepEqual(repo.all(), []);
  rmSync(parent);
  assert.throws(() => repo.append(record("first"), 0), { message: LATCHED });
  assert.equal(existsSync(parent), false, "the latch is checked before any directory is made");
});

test("a relative journal path is resolved once at open, whatever the working directory becomes", t => {
  const dir = scratch(t);
  const originalDirectory = process.cwd();
  const firstDirectory = join(dir, "first");
  const secondDirectory = join(dir, "second");
  mkdirSync(firstDirectory);
  mkdirSync(join(secondDirectory, "nested"), { recursive: true });
  const relative = join("nested", "..", "nested", "journal.synthetic.jsonl");
  // A decoy journal at the same relative name, where the process moves next.
  const decoyPath = join(secondDirectory, "nested", "journal.synthetic.jsonl");
  writeFileSync(decoyPath, "");
  try {
    process.chdir(firstDirectory);
    const repo = new FileRepository<SyntheticRecord>(relative, clock);
    assert.equal(existsSync(join(firstDirectory, "nested")), false);
    process.chdir(secondDirectory);
    const first = repo.append(record("first"), 0);
    const second = repo.append(record("second"), 1);
    assert.equal(readFileSync(decoyPath, "utf8"), "", "the decoy journal stays empty");
    const opened = open(join(firstDirectory, "nested", "journal.synthetic.jsonl"));
    assert.deepEqual(opened.history("synthetic-A"), [first, second]);
    // Opened from here, the same relative name reads the decoy: cwd at open decides.
    assert.deepEqual(new FileRepository<SyntheticRecord>(relative, clock).all(), []);
  } finally {
    process.chdir(originalDirectory);
  }
});

test("VersionConflictError carries the id, expected and actual versions, and leaves the journal untouched", t => {
  const direct = new VersionConflictError("synthetic-雪 \"quoted\"", 3, 5);
  assert.ok(direct instanceof Error);
  assert.equal(direct.name, "VersionConflictError");
  assert.equal(direct.message, "Version conflict for synthetic-雪 \"quoted\": expected 3, current 5");
  assert.deepEqual([direct.id, direct.expectedVersion, direct.actualVersion], ["synthetic-雪 \"quoted\"", 3, 5]);

  const path = join(scratch(t), "conflict.synthetic.jsonl");
  const repo = open(path);
  repo.append(record("first"), 0);
  repo.append(record("second"), 1);
  const bytes = readFileSync(path);
  const conflict = (id: string, expectedVersion: number, actualVersion: number) => ({
    name: "VersionConflictError", id, expectedVersion, actualVersion,
    message: `Version conflict for ${id}: expected ${expectedVersion}, current ${actualVersion}`,
  });
  // A duplicate create, a stale write, a future version and an update of a missing id.
  const cases: [SyntheticRecord, number, ReturnType<typeof conflict>][] = [
    [record("again"), 0, conflict("synthetic-A", 0, 2)],
    [record("stale"), 1, conflict("synthetic-A", 1, 2)],
    [record("ahead"), 7, conflict("synthetic-A", 7, 2)],
    [record("missing", "synthetic-B"), 1, conflict("synthetic-B", 1, 0)],
  ];
  // The replayed instance reports the same versions as the one that wrote them.
  for (const instance of [repo, open(path)]) {
    for (const [value, expectedVersion, expected] of cases) {
      let caught: unknown;
      try {
        instance.append(value, expectedVersion);
      } catch (error) {
        caught = error;
      }
      assert.ok(caught instanceof VersionConflictError, "expected a VersionConflictError");
      assert.throws(() => { throw caught; }, expected);
    }
    assert.deepEqual(readFileSync(path), bytes);
    assert.equal(instance.get("synthetic-A")?.version, 2);
  }
});

test("a new journal file is created owner-only (0o600) even under a permissive umask", {
  skip: process.platform === "win32" ? "POSIX file modes only" : false,
}, t => {
  for (const mask of [0o000, 0o002, 0o022, 0o077]) {
    // The scratch directory is made before the umask changes, so it stays usable.
    const path = join(scratch(t), "deep", "er", "journal.synthetic.jsonl");
    const previous = process.umask(mask);
    try {
      const repo = open(path);
      assert.equal(existsSync(path), false, "no file before the first append");
      repo.append(record("first"), 0);
      assert.equal(statSync(path).mode & 0o777, 0o600, "create, umask 0" + mask.toString(8));
      repo.append(record("second"), 1);
      assert.equal(statSync(path).mode & 0o777, 0o600, "append, umask 0" + mask.toString(8));
    } finally {
      process.umask(previous);
    }
  }
});
