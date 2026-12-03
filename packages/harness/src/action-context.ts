import type { ConfigurationA } from "@bark/curve";

export interface ActionContext {
  readonly planning: ConfigurationA;
  readonly seed: number;
  /** Seeded synthetic Unix seconds, not a provider or system clock. */
  now(): number;
  iso(): string;
  nextId(kind: string): string;
  advance(seconds: number): void;
}
export type ScenarioAction = (ctx: ActionContext, input: Readonly<Record<string, unknown>>) => unknown | Promise<unknown>;

export function createActionContext(seed: number, scenarioId: string, planning: ConfigurationA): ActionContext {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 1_000_000_000) throw new TypeError("Invalid synthetic seed");
  if (!/^[a-z0-9-]+$/.test(scenarioId)) throw new TypeError("Invalid scenario id");
  let now = 1_700_000_000 + seed;
  let serial = 0;
  return {
    planning, seed,
    now: () => now,
    iso: () => new Date(now * 1000).toISOString(),
    nextId(kind) {
      if (!/^[a-z0-9-]+$/.test(kind)) throw new TypeError("Invalid synthetic id kind");
      return "SYNTHETIC-" + scenarioId + "-" + seed + "-" + kind + "-" + ++serial;
    },
    advance(seconds) {
      if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 1_000_000_000 ||
        now + seconds > 253_402_300_799) throw new TypeError("Invalid synthetic clock advance");
      now += seconds;
    },
  };
}
