/**
 * Read-only view of one unsigned Jupiter Router `/build` result on devnet, with a Bark fee of zero.
 *
 * The caller supplies every field. This module never contacts Jupiter, builds a transaction, signs,
 * sends or holds funds. Field names follow `JupiterRouterBuild` in @bark/pumpswap, plus the network and a
 * route label, so a checked adapter result maps across without renaming.
 *
 * No HTTP route serves this view. Its schemas are therefore not part of WIRE_SCHEMAS or OpenAPI.
 */
import { choices, literal, obj, union, type WireSchema } from "./wire-schema.js";
import { unavailable, unavailableSchema, type Unavailable } from "./views/r2/common.js";
import { missingMarketObservation, screenedMarketText, type MarketObservation, type MarketProjectSource,
  type PreviewRequest, type PreviewSource } from "./views/r2/market.js";

const KIND = "jupiter-zero-fee-build-preview";
const U64_MAX = (1n << 64n) - 1n;

const mint = { type: "string", pattern: "^[1-9A-HJ-NP-Za-km-z]{32,44}$" } as const;
/** Canonical u64 base units. The pattern bounds the digits; readUnits also applies the u64 limit. */
const units = { type: "string", pattern: "^(0|[1-9][0-9]{0,19})$" } as const;
const positiveUnits = { type: "string", pattern: "^[1-9][0-9]{0,19}$" } as const;
/** Printable ASCII without outer spaces, so no invisible or look-alike character can hide in a label. */
const label = { type: "string", pattern: "^[!-~]([ -~]{0,126}[!-~])?$" } as const;

export interface JupiterZeroFeePreviewRequest {
  readonly network: "devnet";
  readonly inputMint: string;
  readonly outputMint: string;
  /** Exact input in base units, as a canonical decimal string. */
  readonly amount: string;
}

/** What the caller reports about the build. It must repeat the request it answers. */
export interface JupiterZeroFeePreviewFields {
  readonly network: "devnet";
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: string;
  /** Expected output. */
  readonly outAmount: string;
  /** Minimum output. Zero is shown as zero: it means the build guarantees nothing. */
  readonly otherAmountThreshold: string;
  readonly routeLabel: string;
  readonly barkFeeBps: 0;
}

const refusals = ["invalid-request", "network-not-devnet", "bark-fee-not-zero", "unexpected-field",
  "mint-mismatch", "amount-mismatch"] as const;
const gaps = ["not-supplied", "malformed", "partial", "contradictory"] as const;
export type JupiterZeroFeePreviewRefusal = typeof refusals[number];
export type JupiterZeroFeePreviewGap = typeof gaps[number];

export type JupiterZeroFeePreviewView =
  | JupiterZeroFeePreviewFields & {
      readonly kind: typeof KIND;
      readonly status: "preview";
      readonly provenance: "caller-supplied";
      readonly label: "non-binding";
      /** A Bark fee of zero says nothing about what the venue, its pools or the network charge. */
      readonly venueFees: Unavailable;
      readonly validity: Unavailable;
      readonly action: "blocked";
    }
  /** The preview contradicts the zero-fee rule or answers another request. */
  | { readonly kind: typeof KIND; readonly status: "refused"; readonly reason: JupiterZeroFeePreviewRefusal; readonly action: "blocked" }
  /** Nothing contradicts the request, but the fields do not add up to a quote. */
  | { readonly kind: typeof KIND; readonly status: "unavailable"; readonly reason: JupiterZeroFeePreviewGap; readonly action: "blocked" };

const devnet = literal("devnet");
const reported = { network: devnet, inputMint: mint, outputMint: mint, inAmount: positiveUnits, outAmount: positiveUnits,
  otherAmountThreshold: units, routeLabel: label, barkFeeBps: literal(0) };
const view = { kind: literal(KIND), action: literal("blocked") };
/** The contract as data, for a client or a later route. Only the builder checks u64, binding and consistency. */
export const jupiterZeroFeePreviewSchemas = {
  JupiterZeroFeePreviewRequest: obj({ network: devnet, inputMint: mint, outputMint: mint, amount: positiveUnits }),
  JupiterZeroFeePreviewFields: obj(reported),
  JupiterZeroFeePreviewView: union(
    obj({ ...view, status: literal("preview"), ...reported, provenance: literal("caller-supplied"),
      label: literal("non-binding"), venueFees: unavailableSchema, validity: unavailableSchema }),
    obj({ ...view, status: literal("refused"), reason: choices(...refusals) }),
    obj({ ...view, status: literal("unavailable"), reason: choices(...gaps) })),
} satisfies Readonly<Record<string, WireSchema>>;

const requestNames = ["network", "inputMint", "outputMint", "amount"] as const;
const fieldNames = ["network", "inputMint", "outputMint", "inAmount", "outAmount", "otherAmountThreshold",
  "routeLabel", "barkFeeBps"] as const;

/**
 * Copies the named own data properties of a plain record. Each is read once and no getter runs, so a
 * value cannot change between its check and its use. A getter or a null counts as not supplied.
 * Anything but a plain record gives null, and so does a proxy that throws.
 */
function readRecord<N extends string>(value: unknown, names: readonly N[]):
  { readonly fields: { readonly [K in N]?: unknown }; readonly extra: boolean } | null {
  try {
    if (typeof value !== "object" || value === null) return null;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    // No prototype, so an inherited zero cannot stand in for a missing fee.
    const fields = Object.create(null) as { [K in N]?: unknown };
    for (const name of names) {
      const property = Object.getOwnPropertyDescriptor(value, name);
      if (property?.enumerable && Object.hasOwn(property, "value")) fields[name] = property.value ?? undefined;
    }
    return { fields, extra: Reflect.ownKeys(value).some(name => !(names as readonly PropertyKey[]).includes(name)) };
  } catch {
    return null;
  }
}

const matches = (schema: { readonly pattern: string }, value: unknown): value is string =>
  typeof value === "string" && new RegExp(schema.pattern, "u").test(value);

/** Null for anything but canonical decimal text within u64. A number is never accepted: it may be rounded. */
function readUnits(value: unknown): bigint | null {
  if (!matches(units, value)) return null;
  const amount = BigInt(value);
  return amount <= U64_MAX ? amount : null;
}

/** A label is source-authored wording, so it passes the same verdict-word screen as a terminal route label. */
function readLabel(value: unknown): string | null {
  if (!matches(label, value)) return null;
  try { return screenedMarketText(value); } catch { return null; }
}

const refused = (reason: JupiterZeroFeePreviewRefusal): JupiterZeroFeePreviewView =>
  ({ kind: KIND, status: "refused", reason, action: "blocked" });
const missing = (reason: JupiterZeroFeePreviewGap): JupiterZeroFeePreviewView =>
  ({ kind: KIND, status: "unavailable", reason, action: "blocked" });

/**
 * Checks caller-supplied preview fields against the request and returns the view. Never throws.
 *
 * Refusals are decided before gaps, so a missing field never hides a wrong fee. No value is repaired,
 * defaulted or rounded.
 *
 * @param preview Untrusted {@link JupiterZeroFeePreviewFields}, or null when none came.
 */
export function buildJupiterZeroFeePreview(request: JupiterZeroFeePreviewRequest, preview: unknown): JupiterZeroFeePreviewView {
  const asked = readRecord(request, requestNames);
  if (asked === null || asked.extra) return refused("invalid-request");
  const { inputMint, outputMint, amount } = asked.fields;
  if (asked.fields.network !== "devnet") return refused("network-not-devnet");
  const requested = readUnits(amount);
  if (!matches(mint, inputMint) || !matches(mint, outputMint) || inputMint === outputMint ||
      requested === null || requested === 0n) return refused("invalid-request");

  if (preview === null || preview === undefined) return missing("not-supplied");
  const answer = readRecord(preview, fieldNames);
  if (answer === null) return missing("malformed");
  const got = answer.fields;
  // Object.is also refuses -0, "0", 0n and false: only the number the contract names proves the fee.
  if (!Object.is(got.barkFeeBps, 0)) return refused("bark-fee-not-zero");
  // A second fee field, a taker, a transaction or a signature has no place in this view.
  if (answer.extra) return refused("unexpected-field");
  if (got.network !== undefined && got.network !== "devnet") return refused("network-not-devnet");
  if (got.inputMint !== undefined && got.inputMint !== inputMint ||
      got.outputMint !== undefined && got.outputMint !== outputMint) return refused("mint-mismatch");
  const input = readUnits(got.inAmount);
  if (input !== null && input !== requested) return refused("amount-mismatch");

  // @bark/venues writes "unknown" for a route the source did not name.
  if (fieldNames.some(name => got[name] === undefined) || got.routeLabel === "unknown") return missing("partial");
  const expected = readUnits(got.outAmount), minimum = readUnits(got.otherAmountThreshold);
  const routeLabel = readLabel(got.routeLabel);
  if (input === null || expected === null || minimum === null || routeLabel === null) return missing("malformed");
  if (expected === 0n || minimum > expected) return missing("contradictory");

  return {
    kind: KIND, status: "preview", network: "devnet", inputMint, outputMint, inAmount: input.toString(),
    outAmount: expected.toString(), otherAmountThreshold: minimum.toString(), routeLabel, barkFeeBps: 0,
    provenance: "caller-supplied", label: "non-binding",
    venueFees: unavailable("venue, liquidity and network fees are not reported by this preview"),
    validity: unavailable("expiry and block-height validity are not reported by this preview"),
    action: "blocked",
  };
}

/** Preview fields with the provenance that a terminal observation needs. */
export interface JupiterZeroFeePreviewReport {
  readonly source: string;
  /** Unix seconds at which the caller received the build. */
  readonly observedAt: number;
  /** Untrusted, see {@link buildJupiterZeroFeePreview}. */
  readonly preview: unknown;
}

/**
 * Turns a report into the preview that {@link buildTerminal} already accepts, so the R2-02 terminal can
 * show the amounts. Anything but a `preview` view becomes an unavailable panel without amounts.
 *
 * `fees.feeBps` stays unknown on purpose. The terminal field is the fee the venue reported, and a Bark
 * fee of zero is not evidence for it. The terminal shows neither the Bark fee nor the route label.
 * Read those from the view.
 */
export function jupiterZeroFeeTerminalPreview(project: MarketProjectSource, request: PreviewRequest,
  report: JupiterZeroFeePreviewReport): PreviewSource {
  const { inputMint, outputMint, amount, network } = request;
  const { source, observedAt } = report;
  const coverage = { examined: null, total: null };
  const checked = buildJupiterZeroFeePreview(
    { network: network as "devnet", inputMint, outputMint, amount: String(amount) }, report.preview);
  if (checked.status !== "preview" || typeof source !== "string" || typeof observedAt !== "number")
    return { projectId: project.id, listing: project.listing, state: "unavailable", coverage, preview: null };

  const method = (name: string) => "jupiter.zero-fee-build-preview." + name;
  const observed = (name: string, value: string): MarketObservation<bigint> => ({ kind: "fact", state: "observed",
    value: BigInt(value), source, observedAt, method: method(name), coverage, confidence: null, modelCard: null });
  const unknown = <T>(name: string) => missingMarketObservation<T>(method(name));
  return {
    projectId: project.id, listing: project.listing, state: "observed", coverage,
    preview: {
      kind: "route-quote-preview", request: { inputMint, outputMint, amount, network }, state: "observed", coverage,
      quote: {
        inAmount: observed("inAmount", checked.inAmount), outAmount: observed("outAmount", checked.outAmount),
        otherAmountThreshold: observed("otherAmountThreshold", checked.otherAmountThreshold),
        slippageBps: unknown("slippageBps"), priceImpactPct: unknown("priceImpactPct"), swapUsdValue: unknown("swapUsdValue"),
        contextSlot: unknown("contextSlot"), timeTaken: unknown("timeTaken"), routePlan: unknown("routePlan"),
      },
      fees: { feeBps: unknown("feeBps"), feeMint: unknown("feeMint"), signatureFeeLamports: unknown("signatureFeeLamports"),
        prioritizationFeeLamports: unknown("prioritizationFeeLamports"), rentFeeLamports: unknown("rentFeeLamports") },
      expiry: { expiresAt: unknown("expiresAt"), lastValidBlockHeight: unknown("lastValidBlockHeight") },
    },
  };
}
