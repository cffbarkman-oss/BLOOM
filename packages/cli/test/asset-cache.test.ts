import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAssetCache, writeAssetCache, describeSource } from "../src/asset-cache.js";

const dir = mkdtempSync(join(tmpdir(), "bark-cache-"));
const path = join(dir, "assets.json");

test("a fresh cache is served with its age", () => {
  const now = new Date("2026-11-20T16:00:00Z");
  writeAssetCache(path, [{ symbol: "USDC" }], now);
  const lookup = readAssetCache(path, 3600, new Date("2026-11-20T16:05:00Z"));
  assert.equal(lookup.status, "fresh");
  assert.equal(lookup.status === "fresh" ? lookup.ageSeconds : -1, 300);
  assert.deepEqual(lookup.status === "fresh" ? lookup.assets : null, [{ symbol: "USDC" }]);
});

test("a cache past its age is stale, and stale is never fresh", () => {
  const lookup = readAssetCache(path, 60, new Date("2026-11-20T16:02:00Z"));
  assert.equal(lookup.status, "stale");
  assert.equal(lookup.status === "stale" ? lookup.ageSeconds : -1, 120);
});

test("a missing cache says missing rather than stale", () => {
  assert.equal(readAssetCache(join(dir, "absent.json"), 3600).status, "missing");
});

test("a corrupt cache is named, not silently refetched", () => {
  writeAssetCache(join(dir, "bad.json"), null);
  const bad = readAssetCache(join(dir, "bad.json"), 3600);
  assert.equal(bad.status, "corrupt");
});

test("the source line distinguishes cached from live", () => {
  assert.match(describeSource({ status: "fresh", assets: [], ageSeconds: 12 }, false), /cache \(12s old/);
  assert.match(describeSource({ status: "stale", ageSeconds: 9000 }, true), /live \(cache was 9000s old\)/);
  assert.match(describeSource({ status: "missing" }, true), /live \(no usable cache\)/);
});

test("AUD-088: a cache requires an object root with its recorded fields", (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "bark-cache-root-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const path = join(scratch, "assets.synthetic.json");
  for (const root of [null, [], "registry", { synthetic: true, assets: [] }]) {
    writeFileSync(path, JSON.stringify(root));
    assert.equal(readAssetCache(path, 60, new Date(60_000)).status, "corrupt");
  }
});

test("AUD-088: cache freshness uses actual elapsed time and never treats future timestamps as fresh", (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "bark-cache-clock-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const path = join(scratch, "assets.synthetic.json");
  writeAssetCache(path, [{ synthetic: true, symbol: "SAMPLE" }], new Date(60_000));
  assert.equal(readAssetCache(path, 60, new Date(120_000)).status, "fresh");
  for (const clock of [120_001, 120_400]) {
    assert.equal(readAssetCache(path, 60, new Date(clock)).status, "stale");
  }
  assert.equal(readAssetCache(path, 60, new Date(59_999)).status, "corrupt");
  assert.equal(readAssetCache(path, 60, new Date(NaN)).status, "corrupt");
  for (const maxAge of [NaN, Infinity, -1]) {
    assert.equal(readAssetCache(path, maxAge, new Date(60_000)).status, "corrupt");
  }
});
