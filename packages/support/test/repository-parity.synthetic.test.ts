import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { inMemoryCaseRepository, fileCaseRepository } from "../src/case.js";
import { memoryJournal, fileJournal } from "../src/repository.js";
import { caseJournalContract, caseRepositoryContract, repositoryClock, type SyntheticEntry } from "../test-kit/repository.js";

function path(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "support-parity.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "case.synthetic.jsonl");
}
test("underlying case journal memory parity", () => {
  const journal = memoryJournal<SyntheticEntry>(repositoryClock);
  caseJournalContract(() => journal);
});
test("underlying case journal file parity", t => {
  const journal = path(t);
  caseJournalContract(() => fileJournal<SyntheticEntry>(journal, repositoryClock));
});
test("public case repository memory parity", () => {
  const repo = inMemoryCaseRepository(repositoryClock);
  caseRepositoryContract(() => repo);
});
test("public case repository file parity", t => {
  const journal = path(t);
  caseRepositoryContract(() => fileCaseRepository(journal, repositoryClock));
});
