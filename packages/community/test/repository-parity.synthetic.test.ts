import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FileCommunityRepository, InMemoryCommunityRepository, type JournalRecord } from "../src/repository.js";
import { PreferenceStore } from "../src/preferences.js";
import {
  communityRepositoryContract, journalRepositoryContract, preferenceRepositoryContract, repositoryClock,
  socialRepositoryContract, socialModerationRepositoryContract, socialConsentRepositoryContract,
} from "../test-kit/repository.js";

function memory<T extends JournalRecord>() {
  const repo = new InMemoryCommunityRepository<T>(repositoryClock);
  return () => repo;
}
function path(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "community-parity.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "journal.synthetic.jsonl");
}
function file<T extends JournalRecord>(t: TestContext) {
  const journal = path(t);
  return () => new FileCommunityRepository<T>(journal, repositoryClock);
}

test("create-only journal parity (memory)", () => journalRepositoryContract(memory()));
test("create-only journal parity (file)", t => journalRepositoryContract(file(t)));
test("community domain journal parity (memory)", () => communityRepositoryContract(memory()));
test("community domain journal parity (file)", t => communityRepositoryContract(file(t)));
test("private preference revisions parity (memory)", () => {
  const store = PreferenceStore.memory(repositoryClock);
  preferenceRepositoryContract(() => store);
});
test("private preference revisions parity (file)", t => {
  const journal = path(t);
  preferenceRepositoryContract(() => PreferenceStore.file(journal, repositoryClock));
});
test("social profile/post journal parity (memory)", () => socialRepositoryContract(memory()));
test("social profile/post journal parity (file)", t => socialRepositoryContract(file(t)));
test("social moderation journal parity (memory)", () => socialModerationRepositoryContract(memory()));
test("social moderation journal parity (file)", t => socialModerationRepositoryContract(file(t)));
test("social consent journal parity (memory)", () => socialConsentRepositoryContract(memory()));
test("social consent journal parity (file)", t => socialConsentRepositoryContract(file(t)));
