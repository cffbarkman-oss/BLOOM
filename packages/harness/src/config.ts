import { readSyntheticJson } from "./synthetic-json.js";
import { loadConfigurationA, parseConfigurationA } from "@bark/curve";
import type { ConfigurationA } from "@bark/curve";

const questions = {
  provider: "TODO(Q01)", quoteAsset: "TODO(Q01)", quoteDecimals: "TODO(Q01)",
  antiSnipePolicy: "TODO(Q04)", feeSheet: "TODO(Q03)",
} as const;
type Undecided = { readonly [K in keyof typeof questions]: { readonly status: "unknown"; readonly todo: typeof questions[K] } };

export interface HarnessConfig {
  readonly synthetic: true;
  readonly name: string;
  readonly seed: number;
  readonly planning: ConfigurationA;
  readonly undecided: Undecided;
}

function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).length !== keys.length || !keys.every(k => {
      const property = Object.getOwnPropertyDescriptor(value, k);
      return property?.enumerable && "value" in property;
    })) {
    throw new TypeError("Invalid synthetic harness configuration");
  }
  return value as Record<string, unknown>;
}

/** Planning-only config. No selected provider/currency/fee sheet or anti-snipe policy. */
export function parseHarnessConfig(value: unknown): HarnessConfig {
  const raw = object(value, ["synthetic", "name", "seed", "planning", "undecided"]);
  if (raw.synthetic !== true || typeof raw.name !== "string" || !raw.name.startsWith("SYNTHETIC ") ||
    typeof raw.seed !== "number" || !Number.isSafeInteger(raw.seed) || raw.seed < 0 || raw.seed > 1_000_000_000) {
    throw new TypeError("Invalid synthetic harness label or seed");
  }
  const undecided = object(raw.undecided, Object.keys(questions));
  const snapshot = Object.fromEntries(Object.entries(questions).map(([key, todo]) => {
    const item = object(undecided[key], ["status", "todo"]);
    if (item.status !== "unknown" || item.todo !== todo) throw new TypeError("Undecided policy: " + key + " " + todo);
    return [key, Object.freeze({ status: "unknown", todo })];
  }));
  return Object.freeze({
    synthetic: true, name: raw.name, seed: raw.seed,
    planning: raw.planning === "configuration-a" ? loadConfigurationA() : parseConfigurationA(raw.planning),
    undecided: Object.freeze(snapshot) as Undecided,
  });
}

export function loadHarnessConfig(path: string | URL = new URL("../../config/harness.synthetic.json", import.meta.url)): HarnessConfig {
  return parseHarnessConfig(readSyntheticJson(path, true));
}
