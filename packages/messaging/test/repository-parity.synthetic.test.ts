import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FileCommunityRepository, InMemoryCommunityRepository, type JournalRecord } from "@bark/community";
import { messagingRepositoryContract, messagingModerationRepositoryContract, repositoryClock } from "../test-kit/repository.js";

function memory<T extends JournalRecord>() {
  const repo = new InMemoryCommunityRepository<T>(repositoryClock);
  return () => repo;
}
function file<T extends JournalRecord>(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "messaging-parity.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "journal.synthetic.jsonl");
  return () => new FileCommunityRepository<T>(path, repositoryClock);
}
test("room/message journal parity (memory)", () => messagingRepositoryContract(memory()));
test("room/message journal parity (file)", t => messagingRepositoryContract(file(t)));
test("message moderation/audit journal parity (memory)", () => messagingModerationRepositoryContract(memory()));
test("message moderation/audit journal parity (file)", t => messagingModerationRepositoryContract(file(t)));
