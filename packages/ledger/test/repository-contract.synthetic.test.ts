import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryLedgerStore, FileLedgerStore } from "../src/store.js";
import { ledgerRepositoryContract } from "../test-kit/repository.js";

test("ledger record-only repository contract: memory", () => {
  ledgerRepositoryContract({open: () => new InMemoryLedgerStore()});
});

test("ledger record-only repository contract: file and reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const open = () => new FileLedgerStore(join(dir, "ledger.synthetic.jsonl"));
  ledgerRepositoryContract({open, reopen: open});
});
