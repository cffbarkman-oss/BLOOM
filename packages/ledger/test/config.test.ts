import assert from "node:assert/strict";
import test from "node:test";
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
