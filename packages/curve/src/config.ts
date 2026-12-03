import { readFileSync } from "node:fs";

/** Planning quantities in whole tokens / quote-equivalent units, NOT base units or final rates. */
export interface ConfigurationA {
  readonly status: "PREFERRED planning values, not final";
  readonly maxSupply: number;
  readonly saleInventory: number;
  readonly teamTokens: number;
  readonly netPoolTokens: number;
  readonly netQuoteEquivalent: number;
  readonly serviceBps: number;
  readonly creatorBps: number;
  readonly restrictedSupportBps: number;
  readonly poolBps: number;
  readonly graduatedPoolFeeNote: string;
  readonly openingPrice: string;
  readonly terminalPrice: string;
}

const fields = [
  "status", "maxSupply", "saleInventory", "teamTokens", "netPoolTokens",
  "netQuoteEquivalent", "serviceBps", "creatorBps", "restrictedSupportBps", "poolBps",
  "graduatedPoolFeeNote", "openingPrice", "terminalPrice",
] as const satisfies readonly (keyof ConfigurationA)[];

export class ConfigurationError extends Error {
  override readonly name = "ConfigurationError";
}

function integer(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigurationError(field + ": expected an integer in " + min + ".." + max);
  }
  return value;
}

function positiveDecimal(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)(\.\d+)?$/.test(value) || !/[1-9]/.test(value)) {
    throw new ConfigurationError(field + ": expected a positive decimal string");
  }
  return value;
}

/** Structural validation only. Does not compose fees, solve curves or convert quote assets. */
export function parseConfigurationA(value: unknown): ConfigurationA {
  if (value === null || typeof value !== "object" ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new ConfigurationError("expected a plain configuration object");
  }
  const record = value as Record<string, unknown>;
  for (const key of Reflect.ownKeys(record)) {
    if (!fields.some(field => field === key)) {
      throw new ConfigurationError("unknown key: " + String(key));
    }
  }
  for (const field of fields) {
    if (!Object.hasOwn(record, field)) throw new ConfigurationError("missing key: " + field);
  }
  if (record.status !== "PREFERRED planning values, not final") {
    throw new ConfigurationError("status: expected the planning-only label");
  }

  const maxSupply = integer(record.maxSupply, "maxSupply", 1);
  const saleInventory = integer(record.saleInventory, "saleInventory");
  const teamTokens = integer(record.teamTokens, "teamTokens");
  const netPoolTokens = integer(record.netPoolTokens, "netPoolTokens");
  // Use exact integers even when validating sums of large, individually safe JSON numbers.
  if (BigInt(saleInventory) + BigInt(netPoolTokens) !== BigInt(maxSupply) - BigInt(teamTokens)) {
    throw new ConfigurationError("saleInventory + netPoolTokens must equal maxSupply - teamTokens");
  }
  if (typeof record.graduatedPoolFeeNote !== "string" || !record.graduatedPoolFeeNote.trim()) {
    throw new ConfigurationError("graduatedPoolFeeNote: expected a non-empty string");
  }

  return Object.freeze({
    status: record.status,
    maxSupply,
    saleInventory,
    teamTokens,
    netPoolTokens,
    netQuoteEquivalent: integer(record.netQuoteEquivalent, "netQuoteEquivalent", 1),
    serviceBps: integer(record.serviceBps, "serviceBps", 0, 10_000),
    creatorBps: integer(record.creatorBps, "creatorBps", 0, 10_000),
    restrictedSupportBps: integer(record.restrictedSupportBps, "restrictedSupportBps", 0, 10_000),
    poolBps: integer(record.poolBps, "poolBps", 0, 10_000),
    graduatedPoolFeeNote: record.graduatedPoolFeeNote,
    openingPrice: positiveDecimal(record.openingPrice, "openingPrice"),
    terminalPrice: positiveDecimal(record.terminalPrice, "terminalPrice"),
  });
}

/** Default path is the repository config when running the compiled workspace package. */
export function loadConfigurationA(
  path: string | URL = new URL("../../../../config/configuration-a.json", import.meta.url),
): ConfigurationA {
  const text = readFileSync(path, "utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ConfigurationError("invalid configuration JSON", { cause: error });
  }
  return parseConfigurationA(value);
}
