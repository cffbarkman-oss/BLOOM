/** Bounded documentation examples projected from checked in-process contract fixtures.
 * Never serialize full responses (some contain once-revealed synthetic secrets), request
 * headers, credentials, arbitrary payloads, generated identifiers or diagnostic messages.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { draft } from "./launchpad.synthetic.js";

const target = "packages/integration/test/fixtures/api-docs-examples.synthetic.json";
const sections = ["reads", "postDenials", "frontierDenials", "draft"] as const;
type Section = typeof sections[number];
type Scalar = string | number | boolean | null;
export interface DocExample {
  synthetic: true;
  operation: string;
  request: {
    params?: Record<string, string | number>;
    query?: Record<string, string | number>;
    body?: typeof draft.body;
    context?: "unauthenticated-no-body" | "configured-frontier-denial" | "unconfigured-service-denial" | "synthetic-draft";
  };
  response: {
    status: number;
    mediaType: string;
    excerpt?: Record<string, Scalar | Record<string, string>>;
  };
}

const safeNames = new Set(["mode", "commitment", "limit", "interval", "q", "sort", "from", "to", "format", "locale",
  "policyArea", "severity", "period", "chain", "network", "amount", "inputMint", "outputMint", "mint", "before", "after"]);
const pathName = /^[A-Za-z][A-Za-z0-9]*$/;
const publicValue = /^(?:synthetic-[a-zA-Z0-9._-]{1,100}|[A-Za-z0-9._:-]{1,24})$/;
const omitted = "<omitted synthetic fixture value>";
function safeInputs(input: Record<string, string | number>, location: "path" | "query") {
  return Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b, "en")).map(([key, value]) => {
    // Preserve only known public demo query arguments and explicit synthetic IDs.
    // Opaque generated IDs are deliberately omitted, not replaced with fabricated valid IDs.
    const safe = location === "path" ? pathName.test(key) && typeof value === "string" && /^synthetic-[A-Za-z0-9._-]{1,100}$/.test(value)
      : safeNames.has(key) && (typeof value === "number" ? Number.isSafeInteger(value) : publicValue.test(value));
    return [key, safe ? value : omitted];
  }));
}

const allowedValues = {
  status: ["ok", "degraded", "unknown", "observed", "not-created", "complete", "partial", "pending", "active", "retired"],
  state: ["unknown", "observed", "frontier-pending", "not-created", "blocked", "quoted", "published", "draft", "unavailable", "complete"],
  mode: ["paper", "demo", "simulation"],
  action: ["blocked"],
  freshness: ["not-established", "unknown", "stale"],
} as const;
const errors = new Set(["unauthorized", "frontier-pending", "not_implemented"]);
function responseExample(status: number, mediaType: string, value: unknown): DocExample["response"] {
  assert.ok(["application/json", "text/html", "text/plain", "image/svg+xml"].includes(mediaType));
  const excerpt: NonNullable<DocExample["response"]["excerpt"]> = {};
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const body = value as Record<string, unknown>;
    if (body.synthetic === true) excerpt.synthetic = true;
    for (const key of ["indicative", "simulated"] as const) if (typeof body[key] === "boolean") excerpt[key] = body[key];
    // Evidence states are copied only from known non-identifying vocabulary.
    if (body.evidence && typeof body.evidence === "object" && !Array.isArray(body.evidence)) {
      const evidence = body.evidence as Record<string, unknown>;
      const selected: Record<string, string> = {};
      for (const key of ["status", "state"] as const) if (typeof evidence[key] === "string" && ["unknown", "observed", "unavailable", "frontier-pending"].includes(evidence[key])) selected[key] = evidence[key];
      if (Object.keys(selected).length) excerpt.evidence = selected;
    }
    for (const [key, allowed] of Object.entries(allowedValues)) {
      if (typeof body[key] === "string" && (allowed as readonly string[]).includes(body[key])) excerpt[key] = body[key];
    }
    if (typeof body.error === "object" && body.error !== null) {
      const { code } = body.error as { code?: unknown };
      if (typeof code === "string" && errors.has(code)) excerpt.error = { code };
    }
  }
  return { status, mediaType, ...(Object.keys(excerpt).length ? { excerpt } : {}) };
}
const operation = (method: string, path: string) => method + " " + path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}");
export function readExample(value: { path: string; params?: Record<string, string>; query?: Record<string, string | number> },
  response: Response, body: unknown): DocExample {
  return { synthetic: true, operation: operation("GET", value.path),
    request: { ...(value.params ? { params: safeInputs(value.params, "path") } : {}),
      ...(value.query ? { query: safeInputs(value.query, "query") } : {}) },
    response: responseExample(response.status, response.headers.get("content-type")!.split(";")[0]!, body) };
}
export function denialExample(path: string, status: 401 | 501, body: unknown, context: NonNullable<DocExample["request"]["context"]>): DocExample {
  const response = responseExample(status, "application/json", body);
  assert.ok(response.excerpt?.error, "checked fixture denial must carry its allowlisted error code");
  return { synthetic: true, operation: operation("POST", path), request: { context }, response };
}
export function draftExample(response: Response, body: unknown): DocExample {
  // Explicit hand-selected public draft fixture fields; do not spread arbitrary inputs.
  const { identity: { name, symbol, description }, chain, templateVersion, path, fixedSupply: { units, decimals } } = draft.body;
  return { synthetic: true, operation: "POST /launchpad/projects", request: { context: "synthetic-draft", query: { mode: "paper" },
    body: { identity: { name, symbol, description }, chain, templateVersion, path, fixedSupply: { units, decimals } } },
    response: responseExample(response.status, response.headers.get("content-type")!.split(";")[0]!, body) };
}

type Catalog = { synthetic: true } & Record<Section, DocExample[]>;
export function verifyDocExamples(section: Section, entries: DocExample[]) {
  const sorted = [...entries].sort((a, b) => a.operation.localeCompare(b.operation, "en"));
  assert.equal(new Set(sorted.map(e => e.operation)).size, sorted.length, "unique example per operation and context");
  if (process.env.BARK_REFRESH_API_DOC_EXAMPLES === "1") {
    // Explicit offline regeneration only. The normal test path never writes.
    const existing = existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) as Catalog : undefined;
    const next = { synthetic: true, ...Object.fromEntries(sections.map(key => [key, key === section ? sorted : existing?.[key] ?? []])) };
    writeFileSync(target, JSON.stringify(next, null, 2) + "\n");
    return;
  }
  const catalog = JSON.parse(readFileSync(target, "utf8")) as Catalog;
  assert.equal(catalog.synthetic, true);
  assert.deepEqual(catalog[section], sorted, "stale synthetic API docs examples: refresh explicitly from the contract tests");
}
