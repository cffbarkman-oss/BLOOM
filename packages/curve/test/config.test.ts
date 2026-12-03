import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
