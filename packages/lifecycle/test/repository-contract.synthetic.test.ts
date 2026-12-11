import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileEventLog, InMemoryEventLog } from "../src/log.js";
import { lifecycleRepositoryContract } from "../test-kit/repository.js";

test("lifecycle observation log repository contract: memory", () => {
  lifecycleRepositoryContract({open: clock => new InMemoryEventLog(clock)});
});

test("lifecycle observation log repository contract: file and reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const open = (clock: () => string) => new FileEventLog(join(dir, "lifecycle.synthetic.jsonl"), clock);
  lifecycleRepositoryContract({open, reopen: open});
});
