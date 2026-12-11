import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository, FileRepository } from "../src/repository.js";
import { projectRepositoryContract, type SyntheticRepositoryRecord } from "../test-kit/repository.js";

test("project versioned repository contract: memory", () => {
  projectRepositoryContract({open: clock => new InMemoryRepository<SyntheticRepositoryRecord>(clock)});
});

test("project versioned repository contract: file and reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "project-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const open = (clock: () => string) => new FileRepository<SyntheticRepositoryRecord>(join(dir, "project.synthetic.jsonl"), clock);
  projectRepositoryContract({open, reopen: open});
});
