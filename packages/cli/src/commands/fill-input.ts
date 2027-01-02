import type { Fill } from "@bark/pnl";
import { denominationKey, quoteDenomination, sameDenomination, type Denomination } from "@bark/solana";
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

function parseFill(value: unknown, json: string): Fill & { quoteMint: string; quoteDecimals: number | null } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("fill must be a JSON object");
  }
  const row = value as Record<string, unknown>;
  assertPlainIntegerTokens(json, row, ["baseSize", "quoteSize", "slot", "transactionIndex", "index", "quoteDecimals"]);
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
  const quote = quoteDenomination(row.quoteMint, row.quoteDecimals);
  if (denominationKey(quote) === null || /[\s\u0000-\u001f\u007f]/.test(quote.mint)) {
    throw new TypeError("quoteMint and quoteDecimals must establish a valid quote denomination");
  }
  return {
    id, wallet, mint, side, baseSize, quoteSize, at,
    quoteMint: quote.mint, quoteDecimals: quote.decimals,
    slot: optionalOrdinal(row.slot, "slot"),
    transactionIndex: optionalOrdinal(row.transactionIndex, "transactionIndex"),
    index: optionalOrdinal(row.index, "index"),
    signature: optionalText(row.signature, "signature"),
    source: optionalText(row.source, "source"),
  };
}

type Listed = { id: string; wallet: string; line: number };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameFill(a: Listed, b: Listed): boolean {
  return a.id === b.id && a.wallet === b.wallet;
}

/** A fill listed twice would count twice in PnL and volume. The wallet and the id name a fill together,
 * because both sides of a trade can share one id. Both are case-sensitive, so the match is exact.
 * `listed` is in line order and the sort is stable, so each repeat ends up right behind an earlier line.
 */
function refuseRepeats(listed: readonly Listed[]): void {
  const sorted = [...listed].sort((a, b) => compareText(a.id, b.id) || compareText(a.wallet, b.wallet));
  const [repeat] = sorted.filter((fill, at) => at > 0 && sameFill(fill, sorted[at - 1]!))
    .sort((a, b) => a.line - b.line);
  if (repeat === undefined) return;
  const first = listed.find(fill => sameFill(fill, repeat))!;
  throw new Error("line " + repeat.line + ": fill id is already listed for the same wallet on line " + first.line);
}

/** Validate the entire file and its common denomination before publishing analytics.
 * TODO(frontier: F16) Heterogeneous quote portfolios require separately reviewed accounting;
 * do not feed unresolved or incompatible denominations into the legacy single-unit report.
 */
export function readFills(path: string): { fills: Fill[]; quote: Denomination | null } {
  const fills: Fill[] = [];
  const listed: Listed[] = [];
  let quote: Denomination | null = null;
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
      const fill = parseFill(row, line);
      const denomination = { mint: fill.quoteMint, decimals: fill.quoteDecimals };
      if (quote !== null && !sameDenomination(quote, denomination)) {
        throw new TypeError("mixed quote denominations cannot be aggregated by this report");
      }
      quote = denomination;
      fills.push(fill);
      listed.push({ id: fill.id, wallet: fill.wallet, line: index + 1 });
    } catch (error) {
      throw new Error(location + (error instanceof Error ? error.message : "invalid fill"));
    }
  }
  refuseRepeats(listed);
  return { fills, quote };
}
