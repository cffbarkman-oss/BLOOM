import type { Disclosure } from "./types.js";

export interface DisclosureIssue {
  readonly path: string;
  readonly message: string;
}

type Check = (value: unknown, path: string) => void;
type Fields = Readonly<Record<string, Check>>;

function child(path: string, key: string | number): string {
  return path ? path + "." + key : String(key);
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

/**
 * Validate presence, data shape and sign bounds. No bigint field of this contract is signed:
 * base units, fraction numerators, block height and preview quantities must be nonnegative,
 * and a fraction denominator must be positive (a zero or negative one is not a defined number).
 * Does not compare monetary values, calculate fees, interpret condition text, evaluate
 * freshness, or decide whether an action is authorized.
 */
export function validateDisclosure(input: unknown): DisclosureIssue[] {
  const issues: DisclosureIssue[] = [];
  const reject = (path: string, message: string): void => {
    issues.push({ path: path || "$", message });
  };

  const record = (required: Fields, optional: Fields = {}): Check => (value, path) => {
    if (!plainObject(value)) {
      reject(path, "expected a plain object");
      return;
    }

    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string" || (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key))) {
        reject(child(path, String(key)), "unexpected field");
      }
    }

    const check = (key: string, fn: Check, isRequired: boolean): void => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor) {
        if (isRequired) reject(child(path, key), "required field");
      } else if (!descriptor.enumerable || !("value" in descriptor)) {
        reject(child(path, key), "expected an enumerable data field");
      } else {
        fn(descriptor.value, child(path, key));
      }
    };
    for (const [key, fn] of Object.entries(required)) check(key, fn, true);
    for (const [key, fn] of Object.entries(optional)) check(key, fn, false);
  };

  const text: Check = (value, path) => {
    if (typeof value !== "string" || value.trim().length === 0) reject(path, "expected nonempty text");
  };
  const integer: Check = (value, path) => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      reject(path, "expected a nonnegative safe integer");
    }
  };
  const bigint: Check = (value, path) => {
    if (typeof value !== "bigint") reject(path, "expected bigint base units");
    else if (value < 0n) reject(path, "expected a nonnegative bigint");
  };
  const denominator: Check = (value, path) => {
    if (typeof value !== "bigint") reject(path, "expected bigint base units");
    else if (value <= 0n) reject(path, "expected a positive bigint denominator");
  };
  const choice = (...values: string[]): Check => (value, path) => {
    if (typeof value !== "string" || !values.includes(value)) {
      reject(path, "expected one of " + values.join(", "));
    }
  };
  const orUnknown = (check: Check): Check => (value, path) => {
    if (value !== "unknown") check(value, path);
  };
  const array = (check: Check, nonempty = false): Check => (value, path) => {
    if (!Array.isArray(value) || (nonempty && value.length === 0)) {
      reject(path, nonempty ? "expected a nonempty array" : "expected an array");
      return;
    }
    for (const key of Reflect.ownKeys(value)) {
      if (key === "length") continue;
      if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) {
        reject(child(path, String(key)), "unexpected array field");
      }
    }
    for (let index = 0; index < value.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor?.enumerable || !("value" in descriptor)) {
        reject(child(path, index), "expected an array data element");
      } else {
        check(descriptor.value, child(path, index));
      }
    }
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
  const preview = orUnknown(record({
    expectedOut: bigint, minOut: bigint, slippageBps: integer, totalLamports: bigint, sentence: text,
  }));
  const aggregateRetryBound = record({ maxAttempts: integer, totalPotentialDebit: moneyList });

  const isCreation = ownData(input, "action") === "create";
  const isCurveCreation = isCreation && ownData(ownData(input, "route"), "kind") === "curve";
  const reserve = record({
    recoverable: costAmounts,
    graduationFunding: isCurveCreation
      ? choice("buyers-over-time")
      : choice("buyers-over-time", "not-applicable", "unknown"),
  });
  const creation = { payer: text, gas: costAmounts, reserve, minimums: array(amount), aggregateRetryBound };
  record({
    id: text,
    action: choice("create", "buy", "sell", "swap", "transfer", "claim", "bridge"),
    asset, recipient: text, route, expiry, minimumReceipt: amount, totalPotentialDebit: moneyList,
    idempotencyKey: text, waterfall, costs, cancellationConditions: text, recoveryConditions: text,
    ...(isCreation ? creation : {}),
  }, {
    orderEntryPreview: preview,
    ...(isCreation ? {} : creation),
  })(input, "");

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
