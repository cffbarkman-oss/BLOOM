import { readFileSync } from "node:fs";
import { parseIntegerJson } from "./integer-json.js";

/** Planning values only. USD cents and bps are disclosures, not asset conversion or charges. */
export interface LedgerConfig {
  readonly status: "PREFERRED planning values, not final";
  readonly holderPeriodHours: number;
  readonly splitChangeNoticeDays: number;
  readonly charityReplacementDays: number;
  readonly claimThresholdUsdCents: number;
  readonly claimChargeCapBps: number;
  readonly boostCap: {
    readonly kind: "lesser-of";
    readonly usdCents: number;
    readonly eligibleProgrammeFundsBps: number;
    readonly scope: "per-project";
    readonly windowDays: number;
  };
}

export class LedgerConfigError extends Error {
  override readonly name = "LedgerConfigError";
}

function fields(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new LedgerConfigError("Expected a plain ledger configuration object");
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !keys.includes(key) ||
        !descriptor?.enumerable || !("value" in descriptor)) {
      throw new LedgerConfigError("Unknown configuration field: " + String(key));
    }
  }
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) throw new LedgerConfigError("Missing configuration field: " + key);
  }
  return value as Record<string, unknown>;
}

function integer(value: unknown, name: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < min || value > max) {
    throw new LedgerConfigError(name + ": expected an integer in " + min + ".." + max);
  }
  return value;
}

/** Validate label, units, bounds and shape only. Does not enforce a notice or calculate a cap. */
export function parseLedgerConfig(value: unknown): LedgerConfig {
  const raw = fields(value, [
    "status", "holderPeriodHours", "splitChangeNoticeDays", "charityReplacementDays",
    "claimThresholdUsdCents", "claimChargeCapBps", "boostCap",
  ]);
  if (raw.status !== "PREFERRED planning values, not final") {
    throw new LedgerConfigError("Expected the PREFERRED planning-only status");
  }
  const boost = fields(raw.boostCap, ["kind", "usdCents", "eligibleProgrammeFundsBps", "scope", "windowDays"]);
  if (boost.kind !== "lesser-of" || boost.scope !== "per-project") {
    throw new LedgerConfigError("Expected a per-project, lesser-of boost cap");
  }
  return Object.freeze({
    status: raw.status,
    holderPeriodHours: integer(raw.holderPeriodHours, "holderPeriodHours", 1),
    splitChangeNoticeDays: integer(raw.splitChangeNoticeDays, "splitChangeNoticeDays", 1),
    charityReplacementDays: integer(raw.charityReplacementDays, "charityReplacementDays", 1),
    claimThresholdUsdCents: integer(raw.claimThresholdUsdCents, "claimThresholdUsdCents", 0),
    claimChargeCapBps: integer(raw.claimChargeCapBps, "claimChargeCapBps", 0, 10_000),
    boostCap: Object.freeze({
      kind: boost.kind,
      usdCents: integer(boost.usdCents, "boostCap.usdCents", 0),
      eligibleProgrammeFundsBps: integer(boost.eligibleProgrammeFundsBps, "boostCap.eligibleProgrammeFundsBps", 0, 10_000),
      scope: boost.scope,
      windowDays: integer(boost.windowDays, "boostCap.windowDays", 1),
    }),
  });
}

export function loadLedgerConfig(
  path: string | URL = new URL("../../../../config/ledger.json", import.meta.url),
): LedgerConfig {
  let value: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
    value = parseIntegerJson(text);
  } catch (error) {
    throw new LedgerConfigError("Invalid ledger configuration JSON", { cause: error });
  }
  return parseLedgerConfig(value);
}
