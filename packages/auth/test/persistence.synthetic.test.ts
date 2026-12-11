import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileTelegramBindingStore } from "../src/binding-store-file.js";

process.env.BARK_FRONTIER_PROFILE = "test";

test("AUD-029 failed persistence leaves the published snapshot intact", t => {
  const fixture = { synthetic: true, profile: "test", now: () => 1, nonce: () => "abcdefghijklmnop" };
  const dir = mkdtempSync(join(tmpdir(), "binding-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "absent", "state.synthetic.json");
  const store = new FileTelegramBindingStore(file, fixture);
  const before = store.toJSON();
  assert.throws(() => store.issue("chat", "GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB"), { code: "ENOENT" }); // public key of the all-7 seed
  assert.deepEqual(store.toJSON(), before);
  mkdirSync(join(dir, "absent"));
  assert.deepEqual(new FileTelegramBindingStore(file, fixture).toJSON(), before);
});

test("AUD-184 an unreadable binding path prevents startup", t => {
  const dir = mkdtempSync(join(tmpdir(), "binding-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = { synthetic: true, profile: "test", now: () => 1 };
  assert.throws(() => new FileTelegramBindingStore(dir, fixture), { code: "EISDIR" });
});

test("AUD-183 non-test file binding refuses before reading the provided path", () => {
  process.env.BARK_FRONTIER_PROFILE = "devnet";
  try {
    assert.throws(() => new FileTelegramBindingStore("."), { question: "Q02", site: "auth.fileTelegramBinding" });
  } finally {
    process.env.BARK_FRONTIER_PROFILE = "test";
  }
});
