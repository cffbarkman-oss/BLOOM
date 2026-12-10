import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { candidatePrograms, classifyTransaction } from "./devnet-programs.mjs";

const dbc = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const dammV2 = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
const launchLab = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";
const cpmm = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";
const observation = (discriminator, innerIndex = null, outerIndex = 0) =>
  ({ outerIndex, innerIndex, discriminator });

test("catalog covers only the four pinned documented devnet candidates", () => {
  assert.deepEqual(Object.keys(candidatePrograms).sort(), [dbc, dammV2, launchLab, cpmm].sort());
  assert.ok(Object.isFrozen(candidatePrograms));
  for (const [id, entry] of Object.entries(candidatePrograms)) {
    assert.equal(entry.id, id);
    assert.match(entry.idlSha256, /^[a-f0-9]{64}$/u);
    assert.ok(Object.isFrozen(entry));
    assert.ok(Object.isFrozen(entry.discriminators));
    for (const row of Object.values(entry.discriminators)) assert.ok(Object.isFrozen(row));
  }
});

test("catalog matches retained initialization and migration excerpt discriminator facts", () => {
  for (const [id, path] of [
    [dbc, "../packages/bags/idl/dbc-migration-damm-v2.json"],
    [dammV2, "../packages/bags/idl/cp-amm-initialization.json"],
    [launchLab, "../packages/venues/idl/raydium-launchlab-migration.json"],
    [cpmm, "../packages/venues/idl/raydium-cpmm-initialize.json"],
  ]) {
    const { instructions } = JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
    for (const field of instructions) {
      const prefix = Buffer.from(field.discriminator).toString("hex");
      assert.equal(candidatePrograms[id].discriminators[prefix]?.instruction, field.name);
    }
  }
});

test("only LaunchLab has directional action witnesses", () => {
  const table = [
    ["faea0d7bd59c13ec", "buy"],
    ["18d3742869039938", "buy"],
    ["9527de9bd37c981a", "sell"],
    ["5fc8472208090ba6", "sell"],
  ];
  for (const [hex, category] of table) {
    assert.equal(classifyTransaction(launchLab, "succeeded", [observation(hex)]), category);
    assert.equal(classifyTransaction(launchLab, "succeeded", [observation(hex, 0, 2)]), category);
    for (const id of [dbc, dammV2, cpmm]) {
      assert.equal(classifyTransaction(id, "succeeded", [observation(hex)]), "unknown");
    }
  }
  for (const [id, hexes] of [
    [dbc, ["f8c69e91e17587c8", "414b3f4ceb5b5b88", "b75d992818e6c297"]],
    [dammV2, ["f8c69e91e17587c8", "414b3f4ceb5b5b88"]],
    [cpmm, ["8fbe5adac41e33de", "37d96256a34ab4ad"]],
  ]) for (const hex of hexes) {
    assert.equal(classifyTransaction(id, "succeeded", [observation(hex)]), "unknown");
  }
});

test("candidate migration witness differs from metadata and legacy paths", () => {
  for (const [id, migrate, legacy] of [
    [dbc, "9ca9e66735e45040", "1b013016b43f76d9"],
    [launchLab, "885cc8671cda908c", "cf52c091fecf91df"],
  ]) {
    assert.equal(classifyTransaction(id, "succeeded", [observation(migrate)]), "migrate");
    assert.equal(classifyTransaction(id, "succeeded", [observation(legacy)]), "unknown");
    assert.equal(classifyTransaction(id, "succeeded", [observation(migrate), observation(legacy, 0)]), "unknown");
  }
  assert.equal(classifyTransaction(dbc, "succeeded", [observation("6dbd1324c3b7de52")]), "unknown");
  assert.equal(classifyTransaction(dbc, "succeeded", [
    observation("6dbd1324c3b7de52"), observation("9ca9e66735e45040", 0),
  ]), "migrate");
  assert.equal(classifyTransaction(cpmm, "succeeded", [observation("3f37fe4131b25979", 0)]), "create");
  assert.equal(classifyTransaction(dammV2, "succeeded", [observation("955248c5fdfc440f", 0)]), "create");
});

test("classification preserves unknown status, missing direction, conflicting actions and missing prefixes", () => {
  const buy = observation("faea0d7bd59c13ec");
  const sell = observation("9527de9bd37c981a", 0);
  const unknown = observation("0011223344556677", 1);
  assert.equal(classifyTransaction(launchLab, "succeeded", [buy, sell]), "unknown");
  assert.equal(classifyTransaction(launchLab, "succeeded", [sell, buy]), "unknown");
  assert.equal(classifyTransaction(launchLab, "unknown", [buy]), "unknown");
  assert.equal(classifyTransaction(launchLab, "succeeded", [unknown]), "unknown");
  assert.equal(classifyTransaction(launchLab, "succeeded", [buy, unknown]), "buy");
  assert.equal(classifyTransaction(launchLab, "succeeded", [buy, observation(null, 0)]), "unknown");
  assert.equal(classifyTransaction(launchLab, "succeeded", [buy, observation("faea0d7bd59c13ec\n")]), "unknown");
  assert.equal(classifyTransaction(dbc, "succeeded", [
    observation("9ca9e66735e45040"), observation("414b3f4ceb5b5b88"),
  ]), "unknown");
});

test("failed label requires a target witness but not a known action", () => {
  const buy = observation("faea0d7bd59c13ec");
  assert.equal(classifyTransaction(launchLab, "failed", [buy]), "failed");
  assert.equal(classifyTransaction(launchLab, "failed", [observation(null)]), "failed");
  assert.equal(classifyTransaction(launchLab, "failed", []), "unknown");
  assert.equal(classifyTransaction("unknown-program", "failed", [buy]), "unknown");
});
