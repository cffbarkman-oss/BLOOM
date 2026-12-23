/**
 * SYNTHETIC lifecycle action matrix: one column per candidate harness config, one lane per actor.
 *
 * Every accepted config gets one fresh `createActionContext` per actor, so actors never share a
 * clock or an id serial. Each lane replays the same kind of scripted steps: synthetic clock
 * advances, id mints and registered read-only lifecycle actions. The output records each state
 * transition (clock before and after, minted id, canonical observation) and a canonical replay
 * string, so identical inputs give identical bytes.
 *
 * Fail-closed rules:
 * - A config refused by `parseHarnessConfig` becomes a `rejected` column that has no lanes. It
 *   is never run with defaults.
 * - The `"configuration-a"` planning shorthand is refused here, because resolving it reads a file.
 *   Callers pass an explicit Configuration A object instead, so this builder does no I/O at all.
 * - A step the action context or a lifecycle action refuses (TypeError) is a `rejected` cell. The
 *   lane halts there; each later step is a `not-run` cell, never skipped silently.
 * - A malformed script (unknown step kind, unregistered action, duplicate actor) throws for the
 *   whole build. Any non-TypeError thrown by a step propagates.
 *
 * No file, network, environment, signing or provider access. Not provider qualification, not
 * execution authority, and nothing here is cleared for real funds.
 */
import { canonicalJson } from "@bark/quote";
import { createActionContext } from "./action-context.js";
import type { ActionContext } from "./action-context.js";
import { parseHarnessConfig } from "./config.js";
import type { HarnessConfig } from "./config.js";
import { lifecycleActions } from "./lifecycle-actions.js";

export const LIFECYCLE_ACTION_MATRIX_LABEL =
  "synthetic lifecycle action matrix, not provider qualification or execution authority" as const;

/** Upper bounds that keep one build small and bounded. */
export const LIFECYCLE_ACTION_MATRIX_LIMITS = Object.freeze({ configs: 16, actors: 16, steps: 64 });

const PLANNING_SHORTHAND_REASON =
  "planning shorthand reads a file; supply an explicit Configuration A object";

export type LifecycleMatrixInputValue = string | number | boolean | null;

export type LifecycleMatrixStep =
  | { readonly kind: "advance"; readonly seconds: number }
  | { readonly kind: "mint-id"; readonly idKind: string }
  | {
    readonly kind: "action";
    readonly action: string;
    readonly input?: Readonly<Record<string, LifecycleMatrixInputValue>>;
  };

export interface LifecycleMatrixActorScript {
  readonly actor: string;
  readonly steps: readonly LifecycleMatrixStep[];
}

export interface LifecycleMatrixConfigCandidate {
  readonly label: string;
  /** Raw, untrusted harness config. Only `parseHarnessConfig` decides whether it is accepted. */
  readonly rawConfig: unknown;
}

export interface LifecycleActionMatrixScript {
  readonly matrixId: string;
  readonly configs: readonly LifecycleMatrixConfigCandidate[];
  readonly actors: readonly LifecycleMatrixActorScript[];
}

export interface LifecycleMatrixCell {
  readonly index: number;
  readonly kind: LifecycleMatrixStep["kind"];
  /** Action name, id kind, or the requested seconds for an advance. */
  readonly target: string;
  readonly status: "applied" | "rejected" | "not-run";
  /** Synthetic clock around the step; absent on `not-run` cells. */
  readonly clockBefore?: number;
  readonly clockAfter?: number;
  readonly minted?: string;
  /** Canonical JSON of a lifecycle action's observation. */
  readonly observed?: string;
  readonly reason?: string;
}

export interface LifecycleMatrixLane {
  readonly actor: string;
  readonly scenarioId: string;
  /** Each id this lane mints starts with this prefix, and no id of another lane does. */
  readonly idPrefix: string;
  readonly status: "completed" | "halted";
  readonly startClock: number;
  readonly endClock: number;
  readonly cells: readonly LifecycleMatrixCell[];
}

export type LifecycleMatrixColumn =
  | {
    readonly label: string;
    readonly status: "accepted";
    readonly seed: number;
    readonly lanes: readonly LifecycleMatrixLane[];
  }
  | {
    readonly label: string;
    readonly status: "rejected";
    readonly reason: string;
    readonly lanes: readonly [];
  };

export interface LifecycleActionMatrix {
  readonly synthetic: true;
  readonly label: typeof LIFECYCLE_ACTION_MATRIX_LABEL;
  readonly matrixId: string;
  readonly summary: {
    readonly configs: number;
    readonly accepted: number;
    readonly rejected: number;
    readonly lanes: number;
    readonly haltedLanes: number;
  };
  readonly columns: readonly LifecycleMatrixColumn[];
  /** Canonical JSON of every other field. Identical scripts give identical bytes. */
  readonly replay: string;
}

const segment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// No hyphen, so the actor is the whole id segment after the matrix id: lanes cannot collide.
const actorName = /^[a-z][a-z0-9]{0,31}$/;

function scriptError(message: string): never {
  throw new TypeError("Invalid lifecycle action matrix script: " + message);
}

/** Own enumerable data fields only, on a plain object. Getters are refused, never called. */
function plainFields(value: unknown, required: readonly string[], optional: readonly string[], what: string) {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    scriptError(what + " must be a plain object");
  }
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || (!required.includes(key) && !optional.includes(key)) ||
      !property?.enumerable || !("value" in property)) {
      scriptError(what + " has an unexpected field");
    }
  }
  if (!required.every(key => keys.includes(key))) scriptError(what + " is missing a field");
  return value as Record<string, unknown>;
}

function denseList(value: unknown, min: number, max: number, what: string): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
    value.length < min || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) {
    scriptError(what + " must be a dense list of " + min + " to " + max);
  }
  return value.map((_, i) => {
    const property = Object.getOwnPropertyDescriptor(value, String(i));
    if (!property?.enumerable || !("value" in property)) scriptError(what + " must hold data");
    return property.value;
  });
}

function checkStep(value: unknown): LifecycleMatrixStep {
  const kind = value !== null && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "kind")?.value : undefined;
  if (kind === "advance") {
    const step = plainFields(value, ["kind", "seconds"], [], "advance step");
    if (typeof step.seconds !== "number") scriptError("advance seconds must be a number");
    return { kind, seconds: step.seconds };
  }
  if (kind === "mint-id") {
    const step = plainFields(value, ["kind", "idKind"], [], "mint-id step");
    if (typeof step.idKind !== "string") scriptError("mint-id idKind must be a string");
    return { kind, idKind: step.idKind };
  }
  if (kind === "action") {
    const step = plainFields(value, ["kind", "action"], ["input"], "action step");
    if (typeof step.action !== "string" || !Object.hasOwn(lifecycleActions, step.action)) {
      scriptError("unregistered lifecycle action");
    }
    if (!Object.hasOwn(step, "input")) return { kind, action: step.action };
    const raw = plainFields(step.input, [], Object.keys(step.input ?? {}), "action input");
    for (const entry of Object.values(raw)) {
      if (entry !== null && typeof entry !== "string" && typeof entry !== "boolean" &&
        !(typeof entry === "number" && Number.isFinite(entry))) {
        scriptError("action input values must be strings, finite numbers, booleans or null");
      }
    }
    // fromEntries defines own data fields, so a "__proto__" key stays data and never sets a prototype.
    const input = Object.freeze(Object.fromEntries(Object.entries(raw))) as Readonly<Record<string, LifecycleMatrixInputValue>>;
    return { kind, action: step.action, input };
  }
  return scriptError("unknown step kind");
}

function checkScript(value: unknown): LifecycleActionMatrixScript {
  const raw = plainFields(value, ["matrixId", "configs", "actors"], [], "script");
  if (typeof raw.matrixId !== "string" || raw.matrixId.length > 48 || !segment.test(raw.matrixId)) {
    scriptError("matrixId must be lowercase hyphenated words of at most 48 characters");
  }
  const labels: string[] = [];
  const configs = denseList(raw.configs, 1, LIFECYCLE_ACTION_MATRIX_LIMITS.configs, "configs").map(candidate => {
    const column = plainFields(candidate, ["label", "rawConfig"], [], "config candidate");
    if (typeof column.label !== "string" || column.label.length > 48 || !segment.test(column.label) ||
      labels.includes(column.label)) {
      scriptError("config labels must be unique lowercase hyphenated words");
    }
    labels.push(column.label);
    return { label: column.label, rawConfig: column.rawConfig };
  });
  const names: string[] = [];
  const actors = denseList(raw.actors, 1, LIFECYCLE_ACTION_MATRIX_LIMITS.actors, "actors").map(script => {
    const lane = plainFields(script, ["actor", "steps"], [], "actor script");
    if (typeof lane.actor !== "string" || !actorName.test(lane.actor) || names.includes(lane.actor)) {
      scriptError("actor names must be unique lowercase letters and digits, starting with a letter");
    }
    names.push(lane.actor);
    return {
      actor: lane.actor,
      steps: denseList(lane.steps, 0, LIFECYCLE_ACTION_MATRIX_LIMITS.steps, "steps").map(checkStep),
    };
  });
  return { matrixId: raw.matrixId, configs, actors };
}

/** Printable ASCII only, bounded, so a hostile string cannot break the canonical replay bytes. */
function printable(text: string, max = 200): string {
  const clean = text.replace(/[^\x20-\x7e]/gu, "?");
  return clean.length > max ? clean.slice(0, max) + "..." : clean;
}

function targetOf(step: LifecycleMatrixStep): string {
  if (step.kind === "advance") return String(step.seconds);
  return printable(step.kind === "mint-id" ? step.idKind : step.action, 64);
}

function usesPlanningShorthand(config: unknown): boolean {
  return config !== null && typeof config === "object" &&
    Object.getOwnPropertyDescriptor(config, "planning")?.value === "configuration-a";
}

async function runLane(config: HarnessConfig, matrixId: string, script: LifecycleMatrixActorScript): Promise<LifecycleMatrixLane> {
  const scenarioId = matrixId + "-" + script.actor;
  const ctx: ActionContext = createActionContext(config.seed, scenarioId, config.planning);
  const startClock = ctx.now();
  const cells: LifecycleMatrixCell[] = [];
  let halted = false;
  for (const [index, step] of script.steps.entries()) {
    const base = { index, kind: step.kind, target: targetOf(step) };
    if (halted) {
      cells.push({ ...base, status: "not-run" });
      continue;
    }
    const clockBefore = ctx.now();
    let result: unknown;
    try {
      if (step.kind === "advance") ctx.advance(step.seconds);
      else if (step.kind === "mint-id") result = ctx.nextId(step.idKind);
      else result = await lifecycleActions[step.action]!(ctx, step.input ?? {});
    } catch (error) {
      // TypeError is the refusal class of the context and the lifecycle action inputs.
      if (!(error instanceof TypeError)) throw error;
      halted = true;
      cells.push({ ...base, status: "rejected", clockBefore, clockAfter: ctx.now(), reason: printable(error.message) });
      continue;
    }
    const outcome = step.kind === "mint-id" ? { minted: result as string }
      : step.kind === "action" ? { observed: canonicalJson(result) } : {};
    cells.push({ ...base, status: "applied", clockBefore, clockAfter: ctx.now(), ...outcome });
  }
  return {
    actor: script.actor, scenarioId, idPrefix: "SYNTHETIC-" + scenarioId + "-" + config.seed + "-",
    status: halted ? "halted" : "completed", startClock, endClock: ctx.now(), cells,
  };
}

async function buildColumn(script: LifecycleActionMatrixScript, candidate: LifecycleMatrixConfigCandidate): Promise<LifecycleMatrixColumn> {
  const rejected = (reason: string): LifecycleMatrixColumn => ({ label: candidate.label, status: "rejected", reason, lanes: [] });
  if (usesPlanningShorthand(candidate.rawConfig)) return rejected(PLANNING_SHORTHAND_REASON);
  let config: HarnessConfig;
  try {
    config = parseHarnessConfig(candidate.rawConfig);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return rejected(printable(error.name + ": " + error.message));
  }
  const lanes: LifecycleMatrixLane[] = [];
  for (const actor of script.actors) lanes.push(await runLane(config, script.matrixId, actor));
  return { label: candidate.label, status: "accepted", seed: config.seed, lanes };
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Build the deterministic config-by-actor lifecycle matrix for one script. Columns and lanes keep
 * script order. The result is deeply frozen, and `replay` is its canonical JSON without `replay`.
 */
export async function buildLifecycleActionMatrix(script: unknown): Promise<LifecycleActionMatrix> {
  const checked = checkScript(script);
  const columns: LifecycleMatrixColumn[] = [];
  for (const candidate of checked.configs) columns.push(await buildColumn(checked, candidate));
  const lanes = columns.flatMap(column => column.lanes);
  const accepted = columns.filter(column => column.status === "accepted").length;
  const body = {
    synthetic: true as const,
    label: LIFECYCLE_ACTION_MATRIX_LABEL,
    matrixId: checked.matrixId,
    summary: {
      configs: columns.length, accepted, rejected: columns.length - accepted,
      lanes: lanes.length, haltedLanes: lanes.filter(lane => lane.status === "halted").length,
    },
    columns,
  };
  return freezeDeep({ ...body, replay: canonicalJson(body) });
}
