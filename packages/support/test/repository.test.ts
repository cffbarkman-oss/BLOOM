import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SUPPORT_SCHEMA_VERSION } from "../src/index.js";
import { fileJournal, memoryJournal } from "../src/repository.js";
import type { CaseJournal } from "../src/repository.js";
import { syntheticEntry } from "./fixtures/journal.synthetic.js";

type Entry = { caseId: string; id: string; note: string; synthetic: true };
const clock = () => "2026-01-01T00:00:00.000Z";

function contract(journal: CaseJournal<Entry>): void {
  assert.deepEqual(journal.caseIds(), []);
  assert.deepEqual(journal.history("case-demo"), []);
  const entry: Entry = { ...syntheticEntry };
  journal.append(entry, 0);
  entry.note = "changed";
  journal.append({ ...entry, id: "entry-next" }, 1);
  assert.throws(() => journal.append(entry, 1), /Version conflict/);
  journal.append({ ...entry, caseId: "case-other" }, 0);
  journal.history("case-demo")[0].note = "changed again";
  assert.deepEqual(journal.history("case-demo"), [syntheticEntry, { ...entry, id: "entry-next" }]);
  assert.deepEqual(journal.caseIds(), ["case-demo", "case-other"]);
}

test("support package entry and memory journal contract", () => {
  assert.equal(SUPPORT_SCHEMA_VERSION, 1);
  contract(memoryJournal<Entry>(clock));
});

test("file journal replays per-case history without rewriting prior bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "support-"));
  try {
    const path = join(dir, "journal.synthetic.jsonl");
    const journal = fileJournal<Entry>(path, clock);
    contract(journal);
    const prefix = readFileSync(path);
    const reopened = fileJournal<Entry>(path, clock);
    assert.deepEqual(reopened.history("case-demo"), journal.history("case-demo"));
    reopened.append({ ...syntheticEntry, id: "entry-third" }, 2);
    assert.deepEqual(readFileSync(path).subarray(0, prefix.length), prefix);
    appendFileSync(path, "{");
    assert.throws(() => fileJournal<Entry>(path, clock));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
