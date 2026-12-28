/**
 * Development-only Configuration A property report. Never import this module in a trading path.
 *
 * `summarizeCurveProperties` runs one fixed sequence of checks on each synthetic case and keeps
 * every outcome, with exact witnesses, instead of stopping at the first failure:
 *
 * 1. `configuration`: `parseConfigurationA` accepts the raw planning record.
 * 2. `allocation`: the unit-resolved params carry that record's whole-token allocation, at exactly
 *    10^tokenDecimals base units per whole token.
 * 3. `price-order`, `antisymmetry` and `transitivity`: the comparator (`compareRationals` unless
 *    another is under test) puts a positive opening price, the exact mean price and the terminal price
 *    in strict order, and every answer it gives on them agrees with the exact cross-products.
 * 4. `harness`: `runCurveProperties` passes for the engine.
 *
 * A refused record or unreadable params leave every later check `not-run`, and only an all-pass case
 * passes, so missing, refused or pending evidence never reads as a pass. A pending harness result is
 * first searched for a violation hidden behind it. See `classifyHarnessError`, which the audit matrix in
 * `property-audit-matrix.ts` shares. Nothing here solves a curve, rounds, converts a quote asset or
 * composes a fee. A pass is evidence about one synthetic engine and one case list only; it is not an
 * economic, provider or real-funds approval.
 */
import fc from "fast-check";
import { isFrontierPending } from "@bark/frontier";
import type { FrontierPendingError } from "@bark/frontier";
import { parseConfigurationA } from "./config.js";
import type { ConfigurationA } from "./config.js";
import { compareRationals, runCurveProperties } from "./harness.js";
import type { CurveEngineUnderTest } from "./harness.js";
import type { CurveParams, ExactRational } from "./types.js";

/** One synthetic case: a raw planning record and the unit-resolved parameters derived from it. */
export interface CurvePropertyCase {
  /** Unique label that is not blank. The report keeps input order. */
  readonly id: string;
  /** Raw Configuration A record (whole tokens), checked by `parseConfigurationA`. */
  readonly configuration: unknown;
  /** Base-unit parameters that the caller resolved from that record. Checked here, never derived. */
  readonly params: CurveParams;
}

export type CurveCheckName =
  | "configuration" | "allocation" | "price-order" | "antisymmetry" | "transitivity" | "harness";

/** `frontier-pending` means the engine is unimplemented: unavailable evidence, never a pass. */
export type CurveCheckStatus = "pass" | "fail" | "frontier-pending" | "not-run";

/**
 * Whole tokens from the record against base units from the params. The field binds exactly
 * when baseUnits = wholeTokens × scale, with scale = 10^tokenDecimals.
 */
export interface AllocationWitness {
  readonly kind: "allocation";
  readonly field: "maxSupply" | "teamTokens" | "netPoolTokens" | "saleInventory";
  readonly wholeTokens: number;
  readonly scale: bigint;
  /**
   * For saleInventory this is the params sale plus its pool-token deductions
   * (grossPoolTokens − netPoolTokens): Configuration A takes deductions from the sale,
   * never from fixed supply, team tokens or the net pool.
   */
  readonly baseUnits: bigint;
}

/** The ordered price points; `mean` is (opening + terminal) / 2, kept unreduced. */
export type PricePoint = "opening" | "mean" | "terminal";

export interface RationalWitness {
  readonly kind: "rational";
  readonly point: PricePoint;
  readonly numerator: bigint;
  readonly denominator: bigint;
}

/** An exact order on valid rationals; `compareRationals` unless another comparator is under test. */
export type RationalComparator = (left: ExactRational, right: ExactRational) => -1 | 0 | 1;

/** One comparator answer, compare(left, right), beside its exact cross-products. */
export interface ComparisonWitness {
  readonly kind: "comparison";
  readonly left: PricePoint;
  readonly right: PricePoint;
  readonly order: -1 | 0 | 1;
  /** left.numerator × right.denominator */
  readonly leftProduct: bigint;
  /** right.numerator × left.denominator */
  readonly rightProduct: bigint;
}

export type CurveWitness = AllocationWitness | RationalWitness | ComparisonWitness;

export interface CurveCheck {
  readonly name: CurveCheckName;
  readonly status: CurveCheckStatus;
  /** Empty on pass; otherwise the refusal, violation or pending site. */
  readonly detail: string;
  readonly witnesses: readonly CurveWitness[];
}

export interface CurveCaseReport {
  readonly id: string;
  readonly verdict: "pass" | "fail";
  /** Always the six checks, in the order of `CurveCheckName`. */
  readonly checks: readonly CurveCheck[];
}

export interface CurvePropertyReport {
  /** `pass` only for a nonempty case list in which every check of every single case passed. */
  readonly verdict: "pass" | "fail";
  readonly cases: readonly CurveCaseReport[];
  /** Number of checks with each status, over all cases. The four numbers sum to six per case. */
  readonly counts: Readonly<Record<CurveCheckStatus, number>>;
}

const afterConfiguration = ["allocation", "price-order", "antisymmetry", "transitivity", "harness"] as const;
/** SPL mints store their decimals in one byte (u8); this also bounds the scale loop below. */
const maxTokenDecimals = 255;

function result(name: CurveCheckName, status: CurveCheckStatus, detail: string,
  witnesses: readonly CurveWitness[] = []): CurveCheck {
  return Object.freeze({ name, status, detail, witnesses: Object.freeze(witnesses.map(w => Object.freeze(w))) });
}

const unreadableError = "an unreadable error was thrown";

/** Never throws and never returns an empty text. */
function describe(error: unknown): string {
  try {
    return error instanceof Error ? error.name + ": " + error.message
      : typeof error === "string" && error !== "" ? error : "a non-Error value was thrown";
  } catch {
    return unreadableError;
  }
}

function notRun(names: readonly CurveCheckName[], detail: string): readonly CurveCheck[] {
  return names.map(name => result(name, "not-run", detail));
}

/**
 * Read a rational's fields once, so that the comparator, the harness and the witnesses all see the
 * same values, even behind getters. A non-object stays as it is, for `compareRationals` to refuse.
 */
function rationalSnapshot(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const { numerator, denominator } = value as Record<"numerator" | "denominator", unknown>;
  return Object.freeze({ numerator, denominator });
}

/** Spreading reads each own field once; null and primitives give an empty, failing snapshot. */
function paramsSnapshot(source: unknown): CurveParams {
  const fields = { ...(source as Record<string, unknown>) };
  return Object.freeze({
    ...fields,
    openingPrice: rationalSnapshot(fields.openingPrice),
    terminalPrice: rationalSnapshot(fields.terminalPrice),
  }) as unknown as CurveParams;
}

function binds(witness: AllocationWitness): boolean {
  if (witness.baseUnits % witness.scale !== 0n) return false;
  const whole = witness.baseUnits / witness.scale;
  // Relational operators compare a bigint with a number by their exact mathematical values, at any size.
  return Number.isSafeInteger(witness.wholeTokens) && !(whole < witness.wholeTokens) && !(whole > witness.wholeTokens);
}

function allocation(record: ConfigurationA, params: CurveParams): CurveCheck {
  const decimals: unknown = params.tokenDecimals;
  if (typeof decimals !== "number" || !Number.isSafeInteger(decimals) || decimals < 0 || decimals > maxTokenDecimals) {
    return result("allocation", "fail", "tokenDecimals: expected an integer in 0.." + maxTokenDecimals);
  }
  const { maxSupply, teamTokens, netPoolTokens, grossPoolTokens, saleInventory } = params;
  const amounts: readonly unknown[] = [maxSupply, teamTokens, netPoolTokens, grossPoolTokens, saleInventory];
  if (!amounts.every(amount => typeof amount === "bigint" && amount >= 0n)) {
    return result("allocation", "fail", "expected non-negative bigint base-unit allocations");
  }
  if (grossPoolTokens < netPoolTokens) {
    return result("allocation", "fail", "grossPoolTokens below netPoolTokens: a negative pool deduction");
  }
  let scale = 1n;
  for (let digit = 0; digit < decimals; digit++) scale *= 10n;
  const witness = (field: AllocationWitness["field"], wholeTokens: number, baseUnits: bigint): AllocationWitness =>
    ({ kind: "allocation", field, wholeTokens, scale, baseUnits });
  const witnesses = [
    witness("maxSupply", record.maxSupply, maxSupply),
    witness("teamTokens", record.teamTokens, teamTokens),
    witness("netPoolTokens", record.netPoolTokens, netPoolTokens),
    witness("saleInventory", record.saleInventory, saleInventory + grossPoolTokens - netPoolTokens),
  ];
  const unbound = witnesses.filter(entry => !binds(entry)).map(entry => entry.field);
  return unbound.length === 0 ? result("allocation", "pass", "", witnesses)
    : result("allocation", "fail", "not exactly 10^" + decimals + " base units per whole token: " + unbound.join(", "), witnesses);
}

function agrees(witness: ComparisonWitness): boolean {
  const { leftProduct: a, rightProduct: b } = witness;
  return witness.order === (a < b ? -1 : a > b ? 1 : 0);
}

const disagreement = "the comparator disagrees with the exact cross-products";

function isOrder(answer: unknown): answer is -1 | 0 | 1 {
  return answer === -1 || answer === 0 || answer === 1;
}

function ordering(openingValue: unknown, terminalValue: unknown, compare: RationalComparator): readonly CurveCheck[] {
  try {
    // The reference comparator refuses malformed operands (zero denominators included) before any
    // arithmetic below touches them, whatever comparator is under test.
    compareRationals(openingValue as ExactRational, terminalValue as ExactRational);
  } catch (error) {
    return [
      result("price-order", "fail", describe(error)),
      ...notRun(["antisymmetry", "transitivity"], "price rationals refused"),
    ];
  }
  const opening = openingValue as ExactRational;
  const terminal = terminalValue as ExactRational;
  const mean: ExactRational = Object.freeze({
    numerator: opening.numerator * terminal.denominator + terminal.numerator * opening.denominator,
    denominator: 2n * opening.denominator * terminal.denominator,
  });
  const points = [["opening", opening], ["mean", mean], ["terminal", terminal]] as const;
  const rationals = points.map(([point, value]): RationalWitness =>
    ({ kind: "rational", point, numerator: value.numerator, denominator: value.denominator }));

  const refuseAnswers = (detail: string): readonly CurveCheck[] => [
    result("price-order", "fail", detail, rationals),
    result("antisymmetry", "fail", detail),
    result("transitivity", "fail", detail),
  ];
  // Index 3 * i + j of answers and matrix compares point i with point j, the diagonal included.
  let answers: readonly unknown[];
  try {
    answers = points.flatMap(([, l]) => points.map(([, r]): unknown => compare(l, r)));
  } catch (error) {
    return refuseAnswers("the comparator threw: " + describe(error));
  }
  // Without this, an answer such as 2 or "1" is no `i ≤ j` premise, so transitivity would hold vacuously.
  if (!answers.every(isOrder)) return refuseAnswers("the comparator gave an answer other than -1, 0 or 1");
  // -0 also counts as "equal"; the witnesses record it as 0.
  const orders = answers.map(order => order === 0 ? 0 : order);
  const matrix = points.flatMap(([left, l], i) => points.map(([right, r], j): ComparisonWitness => ({
    kind: "comparison", left, right, order: orders[3 * i + j],
    leftProduct: l.numerator * r.denominator, rightProduct: r.numerator * l.denominator,
  })));
  const at = (i: number, j: number) => matrix[3 * i + j];
  const firstOrder = at(0, 2);
  const priceOrder = !agrees(firstOrder) ? result("price-order", "fail", disagreement, [...rationals, firstOrder])
    : opening.numerator === 0n ? result("price-order", "fail", "opening price is zero", [...rationals, firstOrder])
    : firstOrder.order !== -1 ? result("price-order", "fail", "terminal price does not exceed opening price", [...rationals, firstOrder])
    : result("price-order", "pass", "", [...rationals, firstOrder]);

  let antisymmetry = result("antisymmetry", "pass", "", matrix);
  for (let i = 0; i < 3 && antisymmetry.status === "pass"; i++) {
    for (let j = 0; j < 3; j++) {
      const forward = at(i, j);
      if (!agrees(forward)) { antisymmetry = result("antisymmetry", "fail", disagreement, matrix); break; }
      if (forward.order !== 0 - at(j, i).order) {
        antisymmetry = result("antisymmetry", "fail",
          "order(" + forward.left + ", " + forward.right + ") is not the negated reverse order", matrix);
        break;
      }
    }
  }

  // Whenever i ≤ j and j ≤ k, require i ≤ k, strictly so when either step is strict.
  const chain = [at(0, 1), at(1, 2), at(0, 2)];
  let transitivity = result("transitivity", "pass", "", chain);
  for (let i = 0; i < 3 && transitivity.status === "pass"; i++) {
    for (let j = 0; j < 3 && transitivity.status === "pass"; j++) {
      for (let k = 0; k < 3; k++) {
        const first = at(i, j).order;
        const second = at(j, k).order;
        if (first > 0 || second > 0 || at(i, k).order === Math.min(first, second)) continue;
        transitivity = result("transitivity", "fail", "order(" + at(i, k).left + ", " + at(i, k).right +
          ") does not follow from order through " + at(i, j).right, chain);
        break;
      }
    }
  }
  return [priceOrder, antisymmetry, transitivity];
}

/** fast-check reports a counterexample in this form and keeps the failed assertion as `cause`. */
function isCounterexample(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith("Property failed after ");
}

/** The root cause comes first. For a counterexample, the second part carries its seed and path. */
function violation(error: unknown, note = ""): CurveCheck {
  const origin: unknown = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return result("harness", "fail", describe(origin) + (origin === error ? "" : "\n" + (error as Error).message) + note);
}

/** The same engine, but fast-check skips every run in which a call throws frontier-pending. */
function skippingPending(engine: CurveEngineUnderTest): CurveEngineUnderTest {
  return new Proxy({} as CurveEngineUnderTest, {
    get(_target, name) {
      const method: unknown = Reflect.get(engine, name);
      if (typeof method !== "function") return method;
      return (...inputs: unknown[]): unknown => {
        try {
          return Reflect.apply(method, engine, inputs);
        } catch (error) {
          if (isFrontierPending(error)) fc.pre(false);
          throw error;
        }
      };
    },
  });
}

/**
 * While shrinking, fast-check moves to any smaller input that throws. In a partly implemented engine,
 * a pending call can therefore replace the violation that was found first. Repeat the same seed with
 * pending runs skipped: a counterexample that is left is a real failure. Any other outcome, too many
 * skipped runs included, has found no violation and leaves the check pending.
 */
function hiddenViolation(engine: CurveEngineUnderTest, params: CurveParams, seed: number): Error | undefined {
  try {
    runCurveProperties(skippingPending(engine), params, seed);
  } catch (error) {
    if (isCounterexample(error)) return error;
  }
  return undefined;
}

/** What an error thrown by `runCurveProperties` shows about the engine. */
export type HarnessErrorClass =
  /** An unimplemented call, with no violation found behind it. `error` is what that call threw. */
  | { readonly kind: "pending"; readonly error: FrontierPendingError }
  /**
   * A failure. `behindPending` means that `error` is not the given error, which was pending, but the
   * counterexample that the same seed still finds with frontier-pending runs skipped.
   */
  | { readonly kind: "failure"; readonly error: unknown; readonly behindPending: boolean };

/**
 * The pending rule that this report and the audit matrix share. Pending only when an engine call
 * threw the shared pending error itself, directly or inside a counterexample. An engine error that
 * only names a pending error as its cause is a plain failure. The engine, params and seed must be
 * those of the run that threw `error`: a pending counterexample is run again. Reading a
 * hostile `error` can throw; the caller must count that as a failure.
 */
export function classifyHarnessError(
  engine: CurveEngineUnderTest, params: CurveParams, seed: number, error: unknown,
): HarnessErrorClass {
  const counterexample = isCounterexample(error);
  const origin: unknown = counterexample ? error.cause : error;
  if (!isFrontierPending(origin)) return { kind: "failure", error, behindPending: false };
  const hidden = counterexample ? hiddenViolation(engine, params, seed) : undefined;
  return hidden === undefined ? { kind: "pending", error: origin } : { kind: "failure", error: hidden, behindPending: true };
}

function harnessFailure(engine: CurveEngineUnderTest, params: CurveParams, seed: number, thrown: unknown): CurveCheck {
  const found = classifyHarnessError(engine, params, seed, thrown);
  if (found.kind === "failure") {
    return violation(found.error, found.behindPending ? "\nFound with frontier-pending runs skipped." : "");
  }
  const { item, site, question } = found.error;
  return result("harness", "frontier-pending", (item ?? "owner decision") + " pending at " + site +
    (question === undefined ? "" : " (" + question + ")"));
}

function harness(engine: CurveEngineUnderTest, params: CurveParams, seed: number): CurveCheck {
  try {
    runCurveProperties(engine, params, seed);
  } catch (error) {
    try {
      return harnessFailure(engine, params, seed, error);
    } catch {
      // The fields of a thrown value can themselves throw; that is still a failure of this check.
      return result("harness", "fail", unreadableError);
    }
  }
  return result("harness", "pass", "");
}

function caseChecks(
  engine: CurveEngineUnderTest, input: CurvePropertyCase, seed: number, compare: RationalComparator,
): readonly CurveCheck[] {
  let record: ConfigurationA;
  try {
    record = parseConfigurationA(input.configuration);
  } catch (error) {
    return [result("configuration", "fail", describe(error)), ...notRun(afterConfiguration, "configuration refused")];
  }
  const accepted = result("configuration", "pass", "");
  let params: CurveParams;
  try {
    params = paramsSnapshot(input.params);
  } catch (error) {
    return [accepted, result("allocation", "fail", "unreadable params: " + describe(error)),
      ...notRun(afterConfiguration.slice(1), "params refused")];
  }
  return [accepted, allocation(record, params),
    ...ordering(params.openingPrice, params.terminalPrice, compare), harness(engine, params, seed)];
}

function summarizeCase(
  engine: CurveEngineUnderTest, input: CurvePropertyCase, seed: number, compare: RationalComparator,
): CurveCaseReport {
  const checks = caseChecks(engine, input, seed, compare);
  return Object.freeze({
    id: input.id,
    verdict: checks.every(check => check.status === "pass") ? "pass" : "fail",
    checks: Object.freeze(checks),
  });
}

/** Reads each case field once. */
function readCase(entry: unknown): CurvePropertyCase {
  if (entry === null || typeof entry !== "object") throw new RangeError("expected curve property case objects");
  let id: unknown, configuration: unknown, params: unknown;
  try {
    ({ id, configuration, params } = entry as Record<keyof CurvePropertyCase, unknown>);
  } catch (error) {
    throw new RangeError("expected readable curve property case fields", { cause: error });
  }
  if (typeof id !== "string" || id.trim().length === 0) throw new RangeError("expected a non-empty case id");
  return { id, configuration, params: params as CurveParams };
}

/**
 * Check each case in input order and aggregate a deterministic, frozen pass/fail report.
 * `compare` is the comparator under test in the three ordering checks; the harness always uses
 * `compareRationals`. Throws RangeError, before the engine is called, for a non-array list, a
 * non-object case, a case field that cannot be read, or a blank or duplicate id. Every other problem
 * becomes a failed check, so one bad case never costs the others their evidence.
 */
export function summarizeCurveProperties(
  engine: CurveEngineUnderTest, cases: readonly CurvePropertyCase[], seed: number,
  compare: RationalComparator = compareRationals,
): CurvePropertyReport {
  if (!Array.isArray(cases)) throw new RangeError("expected an array of curve property cases");
  // Reading by index visits holes too, and a list's own iterator cannot leave out a failing case.
  const inputs = Array.from({ length: cases.length }, (_, at) => readCase((cases as readonly unknown[])[at]));
  const ids = inputs.map(input => input.id);
  const repeated = ids.find((id, at) => ids.indexOf(id) !== at);
  if (repeated !== undefined) throw new RangeError("duplicate case id: " + repeated);

  const reports = inputs.map(input => summarizeCase(engine, input, seed, compare));
  const counts: Record<CurveCheckStatus, number> = { pass: 0, fail: 0, "frontier-pending": 0, "not-run": 0 };
  for (const report of reports) for (const check of report.checks) counts[check.status] += 1;
  return Object.freeze({
    verdict: reports.length > 0 && reports.every(report => report.verdict === "pass") ? "pass" : "fail",
    cases: Object.freeze(reports),
    counts: Object.freeze(counts),
  });
}
