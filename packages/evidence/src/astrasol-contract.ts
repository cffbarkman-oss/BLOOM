import type { EvidenceSubject } from "./bundle.js";
import { copyNeutral, neutralText, type Confidence, type Coverage, type EvidenceKind } from "./evidence.js";

/** Bark-owned synthetic wire vocabulary, not a claim about AstraSol's service API. */
export const ASTRA_SOL_CAPABILITIES = Object.freeze([
  "discovery", "smart-wallets", "social", "risk", "historical", "reasoning", "temporal", "regime",
] as const);
export type AstraSolCapability = typeof ASTRA_SOL_CAPABILITIES[number];
export const ASTRA_SOL_STATUSES = Object.freeze(["ok", "partial", "degraded", "stale", "error"] as const);
export type AstraSolStatus = typeof ASTRA_SOL_STATUSES[number];
const KINDS = Object.freeze(["fact", "interpretation", "risk", "prediction"] as const);

export interface AstraSolRequest {
  readonly version: "v1";
  readonly capability: AstraSolCapability;
  readonly subject: EvidenceSubject;
}

/** Required metadata includes explicit nulls for unknowns. Metadata is source-reported,
 * not an independent qualification or approval of an observation. Q09 remains open. */
export interface AstraSolResponse extends AstraSolRequest {
  readonly synthetic: true;
  readonly status: AstraSolStatus;
  readonly provenance: {
    readonly source: string | null;
    readonly method: string;
    /** Unix seconds, not request receipt time. */
    readonly observedAt: number | null;
  };
  readonly modelVersion: string;
  readonly confidence: Confidence | null;
  readonly coverage: Coverage;
  readonly limitations: readonly string[];
  /** No provider-specific output fields or predictive thresholds are assumed. */
  readonly output: { readonly kind: EvidenceKind; readonly value: string | null };
}

const REQUEST_KEYS = ["version", "capability", "subject"] as const;
const RESPONSE_KEYS = [...REQUEST_KEYS, "synthetic", "status", "provenance", "modelVersion", "confidence",
  "coverage", "limitations", "output"] as const;

// Validation failures do not echo unaccepted wire content.
function invalid(): never { throw new TypeError("Invalid synthetic AstraSol v1 contract"); }

function record<K extends string>(value: unknown, keys: readonly K[]): Record<K, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) invalid();
  // No implicit fields, inherited properties, aliases, symbols or accessor values.
  const names = Reflect.ownKeys(value);
  if (names.length !== keys.length || keys.some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return !descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value");
  })) invalid();
  return value as Record<K, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== "string" || !neutralText(value)) invalid();
  return value;
}
function nullableText(value: unknown): string | null { return value === null ? null : text(value); }
function count(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) invalid();
  return value;
}
function unit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) invalid();
  return value;
}
function choice<T extends string>(choices: readonly T[], value: unknown): T {
  if (typeof value !== "string" || !(choices as readonly string[]).includes(value)) invalid();
  return value as T;
}
/** A subject is an identifier: the evidence copy checks its format, not its letters. */
function identifier(field: "mint" | "wallet", value: unknown): string {
  if (typeof value !== "string") invalid();
  try { copyNeutral({ [field]: value }); } catch { invalid(); }
  return value;
}
function subject(value: unknown): EvidenceSubject {
  if (typeof value !== "object" || value === null) invalid();
  const kind = Object.getOwnPropertyDescriptor(value, "kind")?.value;
  if (kind === "token") {
    const input = record(value, ["kind", "mint"]);
    return Object.freeze({ kind, mint: identifier("mint", input.mint) });
  }
  if (kind === "developer") {
    const input = record(value, ["kind", "wallet"]);
    return Object.freeze({ kind, wallet: identifier("wallet", input.wallet) });
  }
  return invalid();
}
function requestFields(input: Record<typeof REQUEST_KEYS[number], unknown>): AstraSolRequest {
  if (input.version !== "v1") invalid();
  return Object.freeze({ version: "v1", capability: choice(ASTRA_SOL_CAPABILITIES, input.capability), subject: subject(input.subject) });
}
function sameSubject(a: EvidenceSubject, b: EvidenceSubject): boolean {
  return a.kind === "token" && b.kind === "token" ? a.mint === b.mint
    : a.kind === "developer" && b.kind === "developer" && a.wallet === b.wallet;
}
function confidence(value: unknown): Confidence | null {
  if (value === null) return null;
  if (typeof value !== "object" || value === null) invalid();
  const basis = Object.getOwnPropertyDescriptor(value, "basis")?.value;
  if (basis === "source-reported") {
    const input = record(value, ["basis", "score"]);
    return Object.freeze({ basis, score: unit(input.score) });
  }
  if (basis === "heuristic") {
    const input = record(value, ["basis", "level"]);
    return Object.freeze({ basis, level: choice(["low", "medium", "high"] as const, input.level) });
  }
  return invalid();
}
function coverage(value: unknown): Coverage {
  const input = record(value, ["examined", "total"]);
  const examined = count(input.examined);
  const total = count(input.total);
  if (examined !== null && total !== null && examined > total) invalid();
  return Object.freeze({ examined, total });
}
function limitations(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0 || Reflect.ownKeys(value).length !== value.length + 1) invalid();
  const items: string[] = [];
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) invalid();
    items.push(text(descriptor.value));
  }
  return Object.freeze(items);
}

export function parseAstraSolRequest(value: unknown): AstraSolRequest {
  return requestFields(record(value, REQUEST_KEYS));
}

/** Decode before mapping to evidence. Cross-field checks supplement the JSON schemas:
 * the declared scope must match the request and known coverage counts must be consistent. */
export function parseAstraSolResponse(value: unknown, request: AstraSolRequest): AstraSolResponse {
  const expected = parseAstraSolRequest(request);
  const input = record(value, RESPONSE_KEYS);
  const fields = requestFields(input);
  if (input.synthetic !== true || fields.capability !== expected.capability || !sameSubject(fields.subject, expected.subject)) invalid();
  const status = choice(ASTRA_SOL_STATUSES, input.status);
  const p = record(input.provenance, ["source", "method", "observedAt"]);
  const provenance = Object.freeze({ source: nullableText(p.source), method: text(p.method), observedAt: count(p.observedAt) });
  const counts = coverage(input.coverage);
  const reportedConfidence = confidence(input.confidence);
  const o = record(input.output, ["kind", "value"]);
  const output = Object.freeze({ kind: choice(KINDS, o.kind), value: nullableText(o.value) });
  const complete = counts.examined !== null && counts.total !== null && counts.examined === counts.total;
  if (status === "ok" || status === "partial") {
    if (provenance.source === null || provenance.observedAt === null || output.value === null || (status === "ok") !== complete) invalid();
  } else if (output.value !== null || reportedConfidence !== null) {
    // Unavailable states cannot convey an apparently current observation or confidence score.
    invalid();
  }
  return Object.freeze({ ...fields, synthetic: true, status, provenance, modelVersion: text(input.modelVersion),
    confidence: reportedConfidence, coverage: counts, limitations: limitations(input.limitations), output });
}

// Draft 2020-12 contract assets are generated from this vocabulary. They validate the
// shape (including presence of explicit nulls and conditional value states); the
// parser additionally enforces count relations, scope equality, and normalized wording.
const META = "https://json-schema.org/draft/2020-12/schema";
const nullable = (shape: object) => ({ anyOf: [shape, { type: "null" }] });
const closed = (properties: Record<string, object>) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
const ref = (name: string) => ({ $ref: "#/$defs/" + name });

/** Generate all v1 JSON schema files; the checked-in assets can be consumed offline.
 * Local refs are relative to the files in this output, never service endpoints. */
export function astraSolV1Schemas(): Readonly<Record<string, object>> {
  const textShape = { type: "string", pattern: "^(?=[\\s\\S]*\\S)[^\\u0000-\\u001f\\u007f]*$(?![\\s\\S])",
    description: "Nonblank; subject to Bark's normalized wording policy." };
  const countShape = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const request = { version: { const: "v1" }, capability: { enum: [...ASTRA_SOL_CAPABILITIES] }, subject: ref("subject") };
  const common = {
    $schema: META,
    $id: "common.schema.json",
    title: "Bark synthetic AstraSol v1 contract vocabulary",
    description: "Local-only structures for a contract fake. Actual provider fields, thresholds and freshness policy remain undecided (Q09).",
    $defs: {
      subject: { oneOf: [closed({ kind: { const: "token" }, mint: textShape }), closed({ kind: { const: "developer" }, wallet: textShape })] },
      coverage: { ...closed({ examined: nullable(countShape), total: nullable(countShape) }),
        description: "Null is unknown. When both counts are known, examined cannot exceed total; runtime checks this relation." },
      confidence: { anyOf: [{ type: "null" }, closed({ basis: { const: "source-reported" }, score: { type: "number", minimum: 0, maximum: 1 } }),
        closed({ basis: { const: "heuristic" }, level: { enum: ["low", "medium", "high"] } })],
        description: "Source-reported claim confidence, not event probability or independent validation." },
      provenance: closed({ source: nullable(textShape), method: textShape, observedAt: { ...nullable(countShape), description: "Unix seconds; null when unknown." } }),
      output: closed({ kind: { enum: [...KINDS] }, value: nullable(textShape) }),
      request: closed(request),
      response: {
        ...closed({ ...request, synthetic: { const: true }, status: { enum: [...ASTRA_SOL_STATUSES] },
          provenance: ref("provenance"), modelVersion: textShape, confidence: ref("confidence"),
          coverage: ref("coverage"), limitations: { type: "array", minItems: 1, items: textShape }, output: ref("output") }),
        description: "Runtime additionally binds subject and capability to the request, checks normalized wording and enforces complete known coverage for ok status only among observed states. No freshness threshold is defined by this schema.",
        allOf: [
          {
            if: { properties: { status: { enum: ["ok", "partial"] } } },
            then: { properties: { provenance: { properties: { source: textShape, observedAt: countShape } }, output: { properties: { value: textShape } } } },
            else: { properties: { confidence: { type: "null" }, output: { properties: { value: { type: "null" } } } } },
          },
          {
            if: { properties: { status: { const: "ok" } } },
            then: { properties: { coverage: { properties: { examined: countShape, total: countShape } } } },
          },
        ],
      },
    },
  };
  const schemas: Record<string, object> = { "common.schema.json": common };
  for (const capability of ASTRA_SOL_CAPABILITIES) {
    for (const direction of ["request", "response"] as const) {
      const filename = `${capability}-${direction}.schema.json`;
      schemas[filename] = {
        $schema: META,
        $id: filename,
        title: `AstraSol v1 ${capability} ${direction} (synthetic contract)`,
        $ref: `common.schema.json#/$defs/${direction}`,
        properties: { capability: { const: capability } },
      };
    }
  }
  return schemas;
}
