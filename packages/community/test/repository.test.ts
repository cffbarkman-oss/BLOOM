import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileCommunityRepository, InMemoryCommunityRepository } from "../src/index.js";
import type { CommunityRepository } from "../src/index.js";
import { syntheticRecord } from "./fixtures/journal.synthetic.js";

type Record = { id: string; body: string; synthetic: true };
const clock = () => "2026-01-01T00:00:00.000Z";

function contract(repo: CommunityRepository<Record>): void {
  assert.equal(repo.get(syntheticRecord.id), undefined);
  assert.deepEqual(repo.all(), []);
  const record: Record = { ...syntheticRecord };
  repo.append(record);
  record.body = "changed";
  assert.deepEqual(repo.get(record.id), syntheticRecord);
  assert.throws(() => repo.append(record), /Version conflict/);
  const retrieved = repo.get(record.id)!;
  retrieved.body = "changed again";
  assert.deepEqual(repo.all(), [syntheticRecord]);
  repo.append({ ...record, id: "synthetic-second" });
  assert.deepEqual(repo.all().map(entry => entry.id), [record.id, "synthetic-second"]);
}

test("memory journal implements immutable create-only contract", () => {
  contract(new InMemoryCommunityRepository<Record>(clock));
});

test("file journal implements same contract and survives reopen", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-"));
  try {
    const path = join(dir, "journal.synthetic.jsonl");
    const repo = new FileCommunityRepository<Record>(path, clock);
    contract(repo);
    const prefix = readFileSync(path);
    const reopened = new FileCommunityRepository<Record>(path, clock);
    assert.deepEqual(reopened.all(), repo.all());
    reopened.append({ ...syntheticRecord, id: "synthetic-third" });
    assert.deepEqual(readFileSync(path).subarray(0, prefix.length), prefix);
    appendFileSync(path, "{");
    assert.throws(() => new FileCommunityRepository<Record>(path, clock));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
