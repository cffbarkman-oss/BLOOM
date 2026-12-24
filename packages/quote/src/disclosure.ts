import type { Disclosure } from "./types.js";

export interface DisclosureIssue {
  readonly path: string;
  readonly message: string;
}

/** Appends what is wrong with `value` to `issues`. A check keeps no state, so every call can share it. */
type Check = (value: unknown, path: string, issues: DisclosureIssue[]) => void;
type Fields = Readonly<Record<string, Check>>;

function child(path: string, key: string | number): string {
  return path ? path + "." + key : String(key);
}

function reject(issues: DisclosureIssue[], path: string, message: string): void {
  issues.push({ path: path || "$", message });
}

function plainObject(value: unknown): value is object {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ownData(value: unknown, key: string): unknown {
  if (!plainObject(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable && "value" in descriptor ? descriptor.value : undefined;
}

function checkField(
  owner: object, key: string, check: Check, required: boolean, path: string, issues: DisclosureIssue[],
): void {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  if (!descriptor) {
    if (required) reject(issues, child(path, key), "required field");
  } else if (!descriptor.enumerable || !("value" in descriptor)) {
    reject(issues, child(path, key), "expected an enumerable data field");
  } else {
    check(descriptor.value, child(path, key), issues);
  }
}

// The builders below run once, while this module loads. Validation only calls the checks they return.

function record(required: Fields, optional: Fields = {}): Check {
  const requiredChecks = Object.entries(required);
  const optionalChecks = Object.entries(optional);
  return (value, path, issues) => {
    if (!plainObject(value)) {
      reject(issues, path, "expected a plain object");
      return;
    }
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string" || (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key))) {
        reject(issues, child(path, String(key)), "unexpected field");
      }
    }
    for (const [key, check] of requiredChecks) checkField(value, key, check, true, path, issues);
    for (const [key, check] of optionalChecks) checkField(value, key, check, false, path, issues);
  };
}

function choice(...values: string[]): Check {
  const message = "expected one of " + values.join(", ");
  return (value, path, issues) => {
    if (typeof value !== "string" || !values.includes(value)) reject(issues, path, message);
  };
}

function orUnknown(check: Check): Check {
  return (value, path, issues) => {
    if (value !== "unknown") check(value, path, issues);
  };
}

function array(check: Check, nonempty = false): Check {
  return (value, path, issues) => {
    if (!Array.isArray(value) || (nonempty && value.length === 0)) {
      reject(issues, path, nonempty ? "expected a nonempty array" : "expected an array");
      return;
    }
    for (const key of Reflect.ownKeys(value)) {
      if (key === "length") continue;
      // Only the exact decimal text of a position below the length names an element.
      // "01", "-0", "1e0" and "" are extra fields, and a symbol has no number.
      const position = typeof key === "string" ? Number(key) : NaN;
      if (!Number.isInteger(position) || position < 0 || String(position) !== key || position >= value.length) {
        reject(issues, child(path, String(key)), "unexpected array field");
      }
    }
    for (let index = 0; index < value.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor?.enumerable || !("value" in descriptor)) {
        reject(issues, child(path, index), "expected an array data element");
      } else {
        check(descriptor.value, child(path, index), issues);
      }
    }
  };
}

const text: Check = (value, path, issues) => {
  if (typeof value !== "string" || value.trim().length === 0) reject(issues, path, "expected nonempty text");
};
const integer: Check = (value, path, issues) => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    reject(issues, path, "expected a nonnegative safe integer");
  }
};
const bigint: Check = (value, path, issues) => {
  if (typeof value !== "bigint") reject(issues, path, "expected bigint base units");
  else if (value < 0n) reject(issues, path, "expected a nonnegative bigint");
};
const denominator: Check = (value, path, issues) => {
  if (typeof value !== "bigint") reject(issues, path, "expected bigint base units");
  else if (value <= 0n) reject(issues, path, "expected a positive bigint denominator");
};

const asset = record({ chain: text, assetId: text, decimals: integer });
const amount = record({ asset, units: bigint });
const moneyList = array(amount, true);
const costAmounts = orUnknown(array(amount));
const exactFraction = record({ numerator: bigint, denominator });
const fee = orUnknown(record({ amount, exactUnits: orUnknown(exactFraction) }));
const waterfall = record({
  service: fee, creator: fee, restrictedSupport: fee, venueOrLp: fee, provider: fee,
  gas: fee, bridge: fee, spreadOrImpact: fee, financing: fee,
});
const costs = record({ actualCost: costAmounts, potentialCost: costAmounts, recoverableReserve: costAmounts });
const route = record({ kind: choice("curve", "directPool", "venue", "bridge", "other"), id: text });
const expiry = record({
  expiresAt: integer,
  freshness: orUnknown(record({ quotedAt: integer, lastValidBlockHeight: bigint })),
});
const orderEntryPreview = orUnknown(record({
  expectedOut: bigint, minOut: bigint, slippageBps: integer, totalLamports: bigint, sentence: text,
}));
const aggregateRetryBound = record({ maxAttempts: integer, totalPotentialDebit: moneyList });

const commonFields: Fields = {
  id: text,
  action: choice("create", "buy", "sell", "swap", "transfer", "claim", "bridge"),
  asset, recipient: text, route, expiry, minimumReceipt: amount, totalPotentialDebit: moneyList,
  idempotencyKey: text, waterfall, costs, cancellationConditions: text, recoveryConditions: text,
};
function creationFields(graduationFunding: Check): Fields {
  const reserve = record({ recoverable: costAmounts, graduationFunding });
  return { payer: text, gas: costAmounts, reserve, minimums: array(amount), aggregateRetryBound };
}
const curveCreationFields = creationFields(choice("buyers-over-time"));
const otherCreationFields = creationFields(choice("buyers-over-time", "not-applicable", "unknown"));

// Creation makes its extra fields required. Other actions may omit them, but any that is supplied is still checked.
const curveCreation = record({ ...commonFields, ...curveCreationFields }, { orderEntryPreview });
const otherCreation = record({ ...commonFields, ...otherCreationFields }, { orderEntryPreview });
const otherAction = record(commonFields, { orderEntryPreview, ...otherCreationFields });

function disclosureCheck(input: unknown): Check {
  if (ownData(input, "action") !== "create") return otherAction;
  return ownData(ownData(input, "route"), "kind") === "curve" ? curveCreation : otherCreation;
}

/**
 * Validate presence, data shape and sign bounds. No bigint field of this contract is signed:
 * base units, fraction numerators, block height and preview quantities must be nonnegative,
 * and a fraction denominator must be positive (a zero or negative one is not a defined number).
 * Does not compare monetary values, calculate fees, interpret condition text, evaluate
 * freshness, or decide whether an action is authorized.
 */
export function validateDisclosure(input: unknown): DisclosureIssue[] {
  const issues: DisclosureIssue[] = [];
  disclosureCheck(input)(input, "", issues);
  return issues;
}

export class DisclosureValidationError extends Error {
  override readonly name = "DisclosureValidationError";
  constructor(readonly issues: readonly DisclosureIssue[]) {
    super("incomplete disclosure: " + issues.map(issue => issue.path + " (" + issue.message + ")").join(", "));
  }
}

function freezeData(value: unknown): void {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
}

/** Build a detached, immutable reviewed snapshot; incomplete/malformed input throws. */
export function createDisclosure(input: unknown): Disclosure {
  const issues = validateDisclosure(input);
  if (issues.length !== 0) throw new DisclosureValidationError(issues);
  const snapshot: unknown = structuredClone(input);
  freezeData(snapshot);
  return snapshot as Disclosure;
}
