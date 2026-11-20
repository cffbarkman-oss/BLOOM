import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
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
