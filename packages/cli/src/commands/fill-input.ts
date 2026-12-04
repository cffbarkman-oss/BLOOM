import type { Fill } from "@bark/pnl";
import { readFileSync } from "node:fs";
import { assertPlainIntegerTokens, parseExactAmount } from "../exact-amount.js";

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(field + " must be a nonempty string");
  }
  return value;
}

function optionalText(value: unknown, field: string): string | undefined {
  return value === undefined ? undefined : requiredText(value, field);
}

function optionalOrdinal(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(field + " must be a non-negative safe integer");
  }
  return value;
}

function parseFill(value: unknown, json: string): Fill {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("fill must be a JSON object");
  }
  const row = value as Record<string, unknown>;
  assertPlainIntegerTokens(json, row, ["baseSize", "quoteSize", "slot", "transactionIndex", "index"]);
  const id = requiredText(row.id, "id");
  const wallet = requiredText(row.wallet, "wallet");
  const mint = requiredText(row.mint, "mint");
  const side = row.side;
  if (side !== "buy" && side !== "sell") {
    throw new TypeError("side must be buy or sell");
  }
  // Fill files declare integer base units, not human token quantities.
  const baseSize = parseExactAmount(row.baseSize, 0, "baseSize");
  const quoteSize = parseExactAmount(row.quoteSize, 0, "quoteSize");
  if (baseSize <= 0n) throw new RangeError("baseSize must be positive");
  const at = row.at;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0 || at > Number.MAX_SAFE_INTEGER) {
    throw new RangeError("at must be a finite non-negative number of Unix seconds within the safe range");
  }
  return {
    id, wallet, mint, side, baseSize, quoteSize, at,
    slot: optionalOrdinal(row.slot, "slot"),
    transactionIndex: optionalOrdinal(row.transactionIndex, "transactionIndex"),
    index: optionalOrdinal(row.index, "index"),
    signature: optionalText(row.signature, "signature"),
    source: optionalText(row.source, "source"),
  };
}

/** Validate the entire file before publishing analytics; never skip a malformed fill. */
export function readFills(path: string): Fill[] {
  const fills: Fill[] = [];
  const lines = readFileSync(path, "utf8").split("\n");
  for (const [index, line] of lines.entries()) {
    if (line.trim().length === 0) continue;
    const location = "line " + (index + 1) + ": ";
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      throw new Error(location + "malformed JSON");
    }
    try {
      fills.push(parseFill(row, line));
    } catch (error) {
      throw new Error(location + (error instanceof Error ? error.message : "invalid fill"));
    }
  }
  return fills;
}
