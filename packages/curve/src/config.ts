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

/** JSON.parse can round non-integer literals to safe integer Numbers (even zero). */
function isWholeNumberLiteral(literal: string): boolean {
  const [mantissa, exponent = "0"] = literal.split(/[eE]/);
  const fractionLength = mantissa.split(".")[1]?.length ?? 0;
  const digits = mantissa.replace(/[-.]/g, "");
  const fractionalPlaces = fractionLength - Number(exponent);
  // Any digits left behind the decimal point after applying the exponent must be zero.
  return fractionalPlaces <= 0 || !/[1-9]/.test(digits.slice(-fractionalPlaces));
}

/** A syntactically valid, flat config may still contain ambiguous keys or lossy numbers. */
function checkJsonTokens(text: string): void {
  const keys = new Set<string>();
  // Skip entire JSON string literals so their content cannot be mistaken for a key or number.
  const tokens = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let field = "";
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token.startsWith('"')) {
      let next = match.index! + token.length;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] !== ":") continue;
      field = JSON.parse(token) as string;
      if (keys.has(field)) throw new ConfigurationError("duplicate key: " + field);
      keys.add(field);
    } else if (!isWholeNumberLiteral(token)) {
      throw new ConfigurationError(field + ": expected an exact integer literal");
    }
  }
}

/** Structural validation only. Does not compose fees, solve curves or convert quote assets. */
export function parseConfigurationA(value: unknown): ConfigurationA {
  if (value === null || typeof value !== "object") {
    throw new ConfigurationError("expected a plain configuration object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new ConfigurationError("expected a plain configuration object");
  }
  // Capture data descriptors once. A proxy's subsequent reads could disagree.
  const record: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !fields.some(field => field === key)) {
      throw new ConfigurationError("unknown key: " + String(key));
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) {
      throw new ConfigurationError("expected enumerable data field: " + key);
    }
    record[key] = descriptor.value;
  }
  for (const field of fields) {
    if (!Object.hasOwn(record, field)) throw new ConfigurationError("missing key: " + field);
  }
  if (record.status !== "PREFERRED planning values, not final") {
    throw new ConfigurationError("status: expected the planning-only label");
  }

  const maxSupply = integer(record.maxSupply, "maxSupply", 1);
  const saleInventory = integer(record.saleInventory, "saleInventory", 1);
  const teamTokens = integer(record.teamTokens, "teamTokens");
  const netPoolTokens = integer(record.netPoolTokens, "netPoolTokens", 1);
  // Use exact integers even when validating sums of large, individually safe JSON numbers.
  if (BigInt(saleInventory) + BigInt(netPoolTokens) !== BigInt(maxSupply) - BigInt(teamTokens)) {
    throw new ConfigurationError("saleInventory + netPoolTokens must equal maxSupply - teamTokens");
  }
  if (typeof record.graduatedPoolFeeNote !== "string" || !record.graduatedPoolFeeNote.trim()) {
    throw new ConfigurationError("graduatedPoolFeeNote: expected a non-empty string");
  }

  // All leaves are primitives. One freeze covers the entire snapshot.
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
  const bytes = readFileSync(path);
  let text: string;
  let value: unknown;
  try {
    // Reject malformed UTF-8; preserve the original rejection of a leading BOM.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    value = JSON.parse(text);
  } catch (error) {
    throw new ConfigurationError("invalid configuration JSON", { cause: error });
  }
  const config = parseConfigurationA(value);
  checkJsonTokens(text);
  return config;
}
