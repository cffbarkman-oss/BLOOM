import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { loadConfigurationA, parseConfigurationA, ConfigurationError } from "../src/index.js";

test("Configuration A loader reads the preferred planning values and exact strings", () => {
  const config = loadConfigurationA();
  assert.deepEqual(config, loadConfigurationA(new URL("../../../../config/configuration-a.json", import.meta.url)));
  assert.equal(config.status, "PREFERRED planning values, not final");
  assert.equal(config.maxSupply, 1_000_000_000);
  assert.equal(config.saleInventory, 800_000_000);
  assert.equal(config.teamTokens, 0);
  assert.equal(config.netPoolTokens, 200_000_000);
  assert.equal(config.netQuoteEquivalent, 25_000);
  assert.equal(config.serviceBps, 60);
  assert.equal(config.creatorBps, 3);
  assert.equal(config.restrictedSupportBps, 5);
  assert.equal(config.poolBps, 12);
  assert.equal(config.openingPrice, "0.0000078125");
  assert.equal(config.terminalPrice, "0.000125");
  assert.match(config.graduatedPoolFeeNote, /Graduated-pool fees/);
  assert.ok(Object.isFrozen(config));
});

test("Configuration A rejects non-object input, unknown keys and missing fields", () => {
  const config = loadConfigurationA();
  for (const value of [null, [], "config", 42, Object.create({ ...config })]) {
    assert.throws(() => parseConfigurationA(value), ConfigurationError);
  }
  assert.throws(() => parseConfigurationA({ ...config, unexpected: true }), /unknown key/);
  for (const key of Object.keys(config)) {
    const missing: Record<string, unknown> = { ...config };
    delete missing[key];
    assert.throws(() => parseConfigurationA(missing), new RegExp("missing key: " + key));
  }
});

test("Configuration A rejects negative, non-integer, unsafe and non-numeric quantities", () => {
  const config = loadConfigurationA();
  for (const key of [
    "maxSupply", "saleInventory", "teamTokens", "netPoolTokens", "netQuoteEquivalent",
    "serviceBps", "creatorBps", "restrictedSupportBps", "poolBps",
  ]) {
    for (const invalid of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, "1", null]) {
      assert.throws(() => parseConfigurationA({ ...config, [key]: invalid }), ConfigurationError, key);
    }
  }
});

test("Configuration A rejects out-of-range individual rates but does not compose fees", () => {
  const config = loadConfigurationA();
  for (const key of ["serviceBps", "creatorBps", "restrictedSupportBps", "poolBps"]) {
    assert.throws(() => parseConfigurationA({ ...config, [key]: 10_001 }), ConfigurationError);
  }
});

test("Configuration A enforces exact allocation including explicit team inventory", () => {
  const config = loadConfigurationA();
  const withTeam = { ...config, teamTokens: 1, saleInventory: config.saleInventory - 1 };
  assert.deepEqual(parseConfigurationA(withTeam), withTeam);
  assert.throws(() => parseConfigurationA({ ...config, teamTokens: 1 }), /saleInventory \+ netPoolTokens/);
  assert.throws(() => parseConfigurationA({ ...config, netPoolTokens: config.netPoolTokens - 1 }), /saleInventory \+ netPoolTokens/);
  assert.throws(() => parseConfigurationA({ ...config, maxSupply: Number.MAX_SAFE_INTEGER,
    saleInventory: Number.MAX_SAFE_INTEGER, netPoolTokens: 1 }), /saleInventory \+ netPoolTokens/);
});

test("Configuration A rejects final status, absent fee note and invalid decimal price values", () => {
  const config = loadConfigurationA();
  assert.throws(() => parseConfigurationA({ ...config, status: "final" }), /status/);
  assert.throws(() => parseConfigurationA({ ...config, graduatedPoolFeeNote: " " }), /graduatedPoolFeeNote/);
  for (const key of ["openingPrice", "terminalPrice"]) {
    for (const invalid of [-1, 0.1, "-1", "1e-6", ".1", "0.000", "", "1.2.3", " 1"]) {
      assert.throws(() => parseConfigurationA({ ...config, [key]: invalid }), new RegExp(key));
    }
  }
});

test("Configuration A loader fails closed on invalid JSON and missing files", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-curve-"));
  try {
    const path = join(dir, "invalid.synthetic.json");
    assert.throws(() => loadConfigurationA(path), { code: "ENOENT" });
    // An intentionally truncated synthetic document, not a planning config.
    writeFileSync(path, '{"synthetic":true,');
    assert.throws(() => loadConfigurationA(path), /invalid configuration JSON/);
    writeFileSync(path, JSON.stringify({ synthetic: true }));
    assert.throws(() => loadConfigurationA(path), /unknown key: synthetic/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Configuration A accepts null-prototype data records and returns a detached frozen snapshot", () => {
  const source: Record<string, unknown> = Object.assign(Object.create(null), loadConfigurationA());
  const parsed = parseConfigurationA(source);
  source.serviceBps = 0;
  delete source.teamTokens;
  assert.equal(parsed.serviceBps, 60);
  assert.equal(parsed.teamTokens, 0);
  assert.ok(Object.isFrozen(parsed));
});

test("Configuration A rejects non-JSON fields without invoking accessors", () => {
  const config = loadConfigurationA();
  const hidden = Object.defineProperty({ ...config }, "teamTokens", { enumerable: false });
  assert.throws(() => parseConfigurationA(hidden), ConfigurationError);

  let reads = 0;
  const accessor = Object.defineProperty({ ...config }, "serviceBps", {
    get() { reads++; return 60; },
  });
  assert.throws(() => parseConfigurationA(accessor), ConfigurationError);
  assert.equal(reads, 0);
  assert.throws(() => parseConfigurationA({ ...config, [Symbol("extra")]: true }), /unknown key/);
});

test("Configuration A conserves exact safe-integer allocation across generated partitions and boundaries", () => {
  const config = loadConfigurationA();
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const draw = fc.bigInt({ min: 0n, max });
  fc.assert(fc.property(fc.bigInt({ min: 1n, max }), draw, draw, (supply, saleDraw, poolDraw) => {
    const sale = saleDraw % (supply + 1n);
    const pool = poolDraw % (supply - sale + 1n);
    const team = supply - sale - pool;
    const valid = { ...config, maxSupply: Number(supply), saleInventory: Number(sale),
      netPoolTokens: Number(pool), teamTokens: Number(team) };
    assert.deepEqual(parseConfigurationA(valid), valid);
    const wrongSupply = supply === max ? supply - 1n : supply + 1n;
    assert.throws(() => parseConfigurationA({ ...valid, maxSupply: Number(wrongSupply) }),
      /saleInventory \+ netPoolTokens/);
  }), { seed: 20261204, numRuns: 100, examples: [[1n, 0n, 0n], [max, max, 0n], [max, max - 1n, 1n]] });
});

test("Configuration A accepts exact rate endpoints independently and preserves decimal strings beyond Number precision", () => {
  const config = loadConfigurationA();
  for (const rate of [0, 10_000]) {
    const bounds = { ...config, serviceBps: rate, creatorBps: rate, restrictedSupportBps: rate, poolBps: rate };
    assert.deepEqual(parseConfigurationA(bounds), bounds);
  }
  const prices = { ...config, openingPrice: "0." + "0".repeat(400) + "1", terminalPrice: "1" + "0".repeat(400) };
  assert.deepEqual(parseConfigurationA(prices), prices);
  for (const key of ["openingPrice", "terminalPrice"]) {
    for (const invalid of ["01", "+1", "1\n", "1 ", "1.", "1,5", "１", "0.000e0"]) {
      assert.throws(() => parseConfigurationA({ ...config, [key]: invalid }), new RegExp(key));
    }
  }
});

test("Configuration A loader rejects numeric literals that round a fractional value to an integer", () => {
  const config = loadConfigurationA();
  const dir = mkdtempSync(join(tmpdir(), "bark-curve-"));
  try {
    const path = join(dir, "precision.synthetic.json");
    for (const [field, original, literal] of [
      ["serviceBps", "60", "60.00000000000000000001"],
      ["teamTokens", "0", "1e-400"],
      ["teamTokens", "0", "-1e-400"],
      ["netQuoteEquivalent", "25000", "9007199254740991.1"],
      ["netQuoteEquivalent", "25000", "9.0071992547409911e15"],
    ]) {
      writeFileSync(path, JSON.stringify(config).replace(`"${field}":${original}`, `"${field}":${literal}`));
      assert.throws(() => loadConfigurationA(path), ConfigurationError, field + ": " + literal);
    }
    const exact = JSON.stringify(config).replace('"maxSupply":1000000000', '"maxSupply":1e9')
      .replace('"netQuoteEquivalent":25000', '"netQuoteEquivalent":2.5000e4')
      .replace('"serviceBps":60', '"serviceBps":60.0');
    writeFileSync(path, exact);
    assert.deepEqual(loadConfigurationA(path), config);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Configuration A loader rejects duplicate JSON fields rather than choosing the last value", () => {
  const config = loadConfigurationA();
  const json = JSON.stringify(config);
  const dir = mkdtempSync(join(tmpdir(), "bark-curve-"));
  try {
    const path = join(dir, "duplicate.synthetic.json");
    for (const key of ['"teamTokens"', '"team\\u0054okens"']) {
      writeFileSync(path, json.replace('"teamTokens":0', `${key}:1,"teamTokens":0`));
      assert.throws(() => loadConfigurationA(path), ConfigurationError);
    }
    const withQuotedText = { ...config, graduatedPoolFeeNote: 'The note may mention "teamTokens": 1 or 1e-400.' };
    writeFileSync(path, JSON.stringify(withQuotedText));
    assert.deepEqual(loadConfigurationA(path), withQuotedText);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Configuration A loader rejects malformed UTF-8 instead of replacing invalid bytes in a fee note", () => {
  const json = JSON.stringify({ ...loadConfigurationA(), graduatedPoolFeeNote: "before PLACEHOLDER after" });
  const [prefix, suffix] = json.split("PLACEHOLDER");
  const dir = mkdtempSync(join(tmpdir(), "bark-curve-"));
  try {
    const path = join(dir, "encoding.synthetic.json");
    writeFileSync(path, Buffer.concat([Buffer.from(prefix), Buffer.from([0xc3]), Buffer.from(suffix)]));
    assert.throws(() => loadConfigurationA(path), ConfigurationError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
