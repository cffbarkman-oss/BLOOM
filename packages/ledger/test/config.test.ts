import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LedgerConfigError, loadLedgerConfig, parseLedgerConfig } from "@bark/ledger";

test("PREFERRED ledger planning config uses exact units and the supplied values", () => {
  const config = loadLedgerConfig();
  assert.deepEqual(config, {
    status: "PREFERRED planning values, not final",
    holderPeriodHours: 24,
    splitChangeNoticeDays: 7,
    charityReplacementDays: 30,
    claimThresholdUsdCents: 500,
    claimChargeCapBps: 200,
    boostCap: { kind: "lesser-of", usdCents: 100000, eligibleProgrammeFundsBps: 500, scope: "per-project", windowDays: 30 },
  });
  assert.ok(Object.isFrozen(config));
  assert.ok(Object.isFrozen(config.boostCap));
});

test("configuration validation rejects missing or unmarked values, malformed units and extra fields", () => {
  const config = loadLedgerConfig();
  const { boostCap, ...withoutBoost } = config;
  for (const malformed of [
    null, [], withoutBoost, { ...config, status: "final" },
    { ...config, holderPeriodHours: 0 }, { ...config, splitChangeNoticeDays: 1.5 },
    { ...config, charityReplacementDays: -1 }, { ...config, claimThresholdUsdCents: "500" },
    { ...config, claimChargeCapBps: 10001 }, { ...config, campaignBudget: 1 },
    { ...config, boostCap: { ...boostCap, usdCents: Number.MAX_SAFE_INTEGER + 1 } },
    { ...config, boostCap: { ...boostCap, kind: "greater-of" } },
    { ...config, boostCap: { ...boostCap, scope: "global" } },
    { ...config, boostCap: { ...boostCap, eligibleProgrammeFundsBps: -1 } },
    { ...config, boostCap: { ...boostCap, windowDays: 0 } },
  ]) {
    assert.throws(() => parseLedgerConfig(malformed), LedgerConfigError);
  }
});

test("validation accepts well-formed planning values without applying cap or eligibility policy", () => {
  const config = loadLedgerConfig();
  const reviewed = { ...config, holderPeriodHours: 48, claimChargeCapBps: 100 };
  assert.deepEqual(parseLedgerConfig(reviewed), reviewed);
});

test("ledger config file validates exact integer tokens and UTF-8 before normalizing", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "planning.synthetic.json");
  const config = loadLedgerConfig();
  const json = JSON.stringify(config);
  const field = '"holderPeriodHours":' + config.holderPeriodHours;
  writeFileSync(path, json.replace(field, field + ".0"));
  assert.deepEqual(loadLedgerConfig(path), config);
  writeFileSync(path, json.replace(field, field + ".00000000000000001"));
  assert.throws(() => loadLedgerConfig(path), LedgerConfigError);
  writeFileSync(path, Buffer.concat([Buffer.from(json), Buffer.from([0xff])]));
  assert.throws(() => loadLedgerConfig(path), LedgerConfigError);
  assert.throws(() => parseLedgerConfig({ ...config, claimThresholdUsdCents: -0 }), LedgerConfigError);
});
