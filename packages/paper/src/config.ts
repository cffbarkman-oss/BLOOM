import { readFileSync } from "node:fs";
import type { CashbackTier } from "@bark/rewards";
import { PAPER_QUOTE_ASSET } from "./types.js";

/** The existing rewards package supplies naming vocabulary only, never live thresholds/rates.
 * TODO(Q03): owner must choose the paper rank method, unit and numeric thresholds.
 */
export interface PaperRankThreshold extends Pick<Readonly<CashbackTier>, "name"> {
  readonly threshold: { readonly status: "unknown" };
}

/** Fictional USD cents. This is a preferred starting allocation, not a payment or exchange rate. */
export interface PaperConfig {
  readonly status: "PREFERRED planning values, not final";
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
  readonly foundingAllocationUnits: bigint;
  readonly rankQualificationMethod: { readonly status: "unknown" };
  readonly rankThresholds: readonly PaperRankThreshold[];
}

export class PaperConfigError extends Error {
  override readonly name = "PaperConfigError";
}

function isUnknown(value: unknown): value is { status: "unknown" } {
  return value !== null && typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype && Reflect.ownKeys(value).length === 1 &&
    Object.hasOwn(value, "status") && (value as { status: unknown }).status === "unknown";
}

function parseRanks(value: unknown): readonly PaperRankThreshold[] {
  if (!Array.isArray(value) || value.length < 2 || Reflect.ownKeys(value).length !== value.length + 1) {
    throw new PaperConfigError("Expected paper rank labels");
  }
  for (let i = 0; i < value.length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, String(i));
    if (!property?.enumerable || !("value" in property)) throw new PaperConfigError("Invalid paper rank array");
  }
  const names = new Set<string>();
  const ranks = value.map((entry: unknown): PaperRankThreshold => {
    if (entry === null || typeof entry !== "object" || Object.getPrototypeOf(entry) !== Object.prototype ||
        Reflect.ownKeys(entry).length !== 2 || !Object.hasOwn(entry, "name") || !Object.hasOwn(entry, "threshold")) {
      throw new PaperConfigError("Invalid paper rank record");
    }
    const { name, threshold } = entry as Record<string, unknown>;
    if (typeof name !== "string" || !/^[a-z][a-z-]*$/.test(name) || names.has(name) || !isUnknown(threshold)) {
      throw new PaperConfigError("Paper rank names must be unique and thresholds undecided (Q03)");
    }
    names.add(name);
    return Object.freeze({ name, threshold: Object.freeze({ status: "unknown" as const }) });
  });
  if (ranks[0]!.name !== "rookie" || ranks.at(-1)!.name !== "diamond") {
    throw new PaperConfigError("Expected rookie to diamond paper display labels");
  }
  return Object.freeze(ranks);
}

export function parsePaperConfig(value: unknown): PaperConfig {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new PaperConfigError("Expected a plain paper configuration object");
  }
  const raw = value as Record<string, unknown>;
  const keys = ["status", "quoteAsset", "foundingAllocationUnits", "rankQualificationMethod", "rankThresholds"];
  if (Reflect.ownKeys(raw).length !== keys.length || keys.some((key) => !Object.hasOwn(raw, key))) {
    throw new PaperConfigError("Unexpected or missing paper configuration field");
  }
  if (raw.status !== "PREFERRED planning values, not final" || raw.quoteAsset !== PAPER_QUOTE_ASSET) {
    throw new PaperConfigError("Expected preferred planning values in fictional USD cents");
  }
  if (typeof raw.foundingAllocationUnits !== "string" || !/^[1-9][0-9]*$/.test(raw.foundingAllocationUnits)) {
    throw new PaperConfigError("Founding allocation must be a positive integer string in base units");
  }
  if (!isUnknown(raw.rankQualificationMethod)) throw new PaperConfigError("Paper rank method is undecided (Q03)");
  return Object.freeze({
    status: raw.status,
    quoteAsset: raw.quoteAsset,
    foundingAllocationUnits: BigInt(raw.foundingAllocationUnits),
    rankQualificationMethod: Object.freeze({ status: "unknown" as const }),
    rankThresholds: parseRanks(raw.rankThresholds),
  });
}

export function loadPaperConfig(
  path: string | URL = new URL("../../../../config/paper.json", import.meta.url),
): PaperConfig {
  let raw: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
    raw = JSON.parse(text);
    // After syntax validation, check unique members in each object. A
    // decoded value alone cannot distinguish ambiguous repeated fields.
    // A string token is consumed whole, including escaped quotes/braces.
    const keysByObject: Set<string>[] = [];
    for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
      const token = match[0];
      if (token === "{") keysByObject.push(new Set());
      else if (token === "}") keysByObject.pop();
      else {
        let next = match.index! + token.length;
        while (next < text.length && /\s/.test(text[next])) next++;
        if (text[next] !== ":") continue;
        const key = JSON.parse(token) as string;
        const members = keysByObject.at(-1)!;
        if (members.has(key)) throw new TypeError("Duplicate paper configuration field");
        members.add(key);
      }
    }
  } catch (cause) {
    throw new PaperConfigError("Paper configuration could not be read", { cause });
  }
  return parsePaperConfig(raw);
}
