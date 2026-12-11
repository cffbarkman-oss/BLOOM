import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FilePipelineStore } from "../src/pipeline-store.js";
import { MemoryPipelineRepository, projectionRepositoryContract } from "../test-kit/repository.js";

test("projection snapshot repository contract: memory fixture", () => {
  projectionRepositoryContract({open: () => new MemoryPipelineRepository()});
});

test("projection snapshot repository contract: file and reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "projection-contract.synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const open = () => new FilePipelineStore(dir);
  projectionRepositoryContract({open, reopen: open});
});
