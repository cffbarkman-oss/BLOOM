import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { makeManifest } from "../recorded-corpus.mjs";
import { readRecordedInventory } from "./recorded-candidates.mjs";

test("F2 inventory distinguishes missing, partial and manifest-verified empty directories", t => {
  const temp = mkdtempSync(join(tmpdir(), "bark-inventory-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = pathToFileURL(join(temp, "devnet") + "/");
  const read = () => readRecordedInventory("dbc-damm", root);
  const missing = read().discovery;
  assert.equal(missing.count, null);
  assert.equal(missing.programs.length, 2);
  for (const { program } of missing.programs) {
    const directory = new URL(program + "/", root);
    mkdirSync(directory, { recursive: true });
    assert.throws(read, /manifest/);
    writeFileSync(new URL("manifest.recorded.json", directory), JSON.stringify(makeManifest(program, [])));
    if (program === missing.programs[0].program) assert.equal(read().discovery.count, null);
  }
  assert.equal(read().discovery.status, "manifest-checked");
  assert.equal(read().discovery.count, 0);
  assert.deepEqual(read().candidates, []);
});
