import test, { type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FileRepository, InMemoryRepository } from "@bark/project";
import { PrivateWatchlistStore, WatchlistStore, type ListingRecord, type SearchIndexSnapshot } from "../src/index.js";
import { listingRepositoryContract, searchRepositoryContract, privateWatchlistRepositoryContract, legacyWatchlistRepositoryContract } from "../test-kit/repository.js";
import { synthetic } from "./fixtures/domain.synthetic.js";

const clock = () => synthetic.reviewAt;
function journal(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "store.synthetic.jsonl");
}

test("listing repository contract: memory", () => listingRepositoryContract(new InMemoryRepository<ListingRecord>(clock)));
test("listing repository contract: file", t => {
  const path = journal(t);
  const open = () => new FileRepository<ListingRecord>(path, clock);
  listingRepositoryContract(open(), open);
});
test("search repository contract: memory", () => searchRepositoryContract(new InMemoryRepository<SearchIndexSnapshot>(clock)));
test("search repository contract: file", t => {
  const path = journal(t);
  const open = () => new FileRepository<SearchIndexSnapshot>(path, clock);
  searchRepositoryContract(open(), open);
});
test("private watchlist repository contract: memory", () => privateWatchlistRepositoryContract(PrivateWatchlistStore.memory(clock)));
test("private watchlist repository contract: file", t => {
  const path = journal(t);
  const open = () => PrivateWatchlistStore.file(path, clock);
  privateWatchlistRepositoryContract(open(), open);
});
test("legacy mutable watchlist repository contract: memory", () => legacyWatchlistRepositoryContract(new WatchlistStore()));
test.todo("Q08: legacy unscoped watchlist has no file implementation");
