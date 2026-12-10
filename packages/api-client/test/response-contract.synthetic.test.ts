import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ApiClientError, BarkApiClient, readOperationIds, schemaProblems,
  type ApiError, type Inputs, type Operation, type Outputs, type ReadOperation, type Schema,
  type GetV1ViewsR1DiscoveryRequest, type GetV1ViewsR1DiscoveryResponse,
} from "../src/index.js";
import { contracts } from "../src/generated.js";

interface ResponseDocument {
  readonly content: Record<string, { readonly schema: Schema }>;
  readonly headers?: Record<string, { readonly required: boolean; readonly schema: Schema }>;
}
interface OperationDocument {
  readonly operationId: string;
  readonly "x-client": "read-draft" | "frontier-pending" | "excluded";
  readonly parameters: readonly { readonly in: string; readonly name: string; readonly schema: Schema; readonly required: boolean }[];
  readonly requestBody?: { readonly required: boolean; readonly content: Record<string, { readonly schema: Schema }> };
  readonly responses: Record<string, ResponseDocument>;
}
interface Document {
  readonly paths: Record<string, Record<string, OperationDocument>>;
  readonly components: { readonly schemas: Record<string, Schema> };
}
const fixture = {
  synthetic: true, origin: "http://synthetic.invalid",
  requestId: "synthetic-contract-request", message: "Synthetic contract response",
} as const;
const document = JSON.parse(readFileSync("docs/openapi.json", "utf8")) as Document;
const schemas = document.components.schemas;
const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, definition]) => ({
    name: method.toUpperCase() + " " + path.replace(/\{([^}]+)\}/g, ":$1"),
    method: method.toUpperCase(), path, definition,
  })));

/** Examples exercise declared wire shapes, not domain logic or real observations.
 * Any newly declared constraints must have a valid example or fail the test. */
function example(schema: Schema): unknown {
  if (schema.$ref) {
    const referenced = schemas[schema.$ref.replace("#/components/schemas/", "")];
    assert.ok(referenced, schema.$ref);
    return example(referenced);
  }
  if (Object.hasOwn(schema, "const")) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.oneOf || schema.anyOf) {
    const branches = schema.oneOf ?? schema.anyOf!;
    for (const branch of branches) {
      const candidate = example(branch);
      if (schemaProblems(schema, candidate, schemas).length === 0) return candidate;
    }
    assert.fail("no valid example for declared alternatives");
  }
  switch (schema.type) {
    case "object": return Object.fromEntries((schema.required ?? []).map(key => [key, example(schema.properties![key]!)]));
    case "array": return schema.items ? [example(schema.items)] : [];
    case "integer": case "number": return schema.minimum ?? Math.min(1, schema.maximum ?? 1);
    case "boolean": return false;
    case "null": return null;
    case "string": {
      // The notification contract adds a digest ID and an internal view path.
      // Exercise a nonempty row under both constraints, not an empty list.
      // Paper records use distinct account/order/fill namespaces.
      for (const record of ["account", "order", "fill"]) {
        if (schema.pattern === "^paper:" + record + ":[A-Za-z0-9:._-]+$") return "paper:" + record + ":synthetic-contract";
      }
      if (schema.pattern?.startsWith("^paper-trader-")) return "paper-trader-00000000-0000-4000-8000-000000000000";
      if (schema.pattern?.startsWith("^creator:public:")) return "creator:public:synthetic-contract";
      if (schema.pattern === "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$") return "00000000-0000-4000-8000-000000000000";
      if (schema.pattern === "^[0-9a-f]{64}$") return "a".repeat(64);
      if (schema.pattern?.startsWith("^/v1/views/") || schema.pattern?.startsWith("^/v1/(wallet-tracking|views/") ||
          schema.pattern?.startsWith("^/(?:v1/(?:wallet-tracking|views/")) return "/v1/views/r1/project/synthetic-project";
      if (schema.pattern === "^[1-9A-HJ-NP-Za-km-z]{32,44}$") return "1".repeat(32);
      // Support exports and routing reports contain concrete UTC instants and
      // canonical language labels. Keep every nested example nonempty.
      if (schema.pattern === "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$" ||
          schema.pattern === "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$")
        return "2026-01-01T00:00:00.000Z";
      if (schema.pattern === "^[a-z]{2,8}(?:-[a-z0-9]{1,8}){0,3}$" ||
          schema.pattern === "^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,3}$") return "en";
      // Help content adds canonical locale and reserved-slug constraints.
      // Use valid nonempty fixture rows; the existing validator still checks every shape.
      if (schema.pattern === "^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$(?![\\s\\S])") return "sv-SE";
      if (schema.pattern === "^(?!(?:search|editor|create)$)[a-z0-9]+(?:-[a-z0-9]+)*$(?![\\s\\S])") return "synthetic-help";
      if (schema.pattern === "^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$(?![\\s\\S])") return "synthetic-author";
      const candidate = schema.pattern && schema.pattern.includes("[0-9]") ? "9007199254740993123" : "synthetic";
      const padded = candidate.padEnd(schema.minLength ?? 0, "s");
      return padded.slice(0, schema.maxLength ?? padded.length);
    }
    case undefined: return null;
    default: assert.fail("unsupported example schema type " + schema.type);
  }
}

function inputFor(definition: OperationDocument, frontier = false): Inputs[Operation] {
  const fields: Record<string, unknown> = {};
  for (const [location, name] of [["path", "params"], ["query", "query"]] as const) {
    const parameters = definition.parameters.filter(value => value.in === location && value.required);
    if (parameters.length) fields[name] = Object.fromEntries(parameters.map(value => [value.name, example(value.schema)]));
  }
  if (!frontier) {
    const key = definition.parameters.find(value => value.in === "header" && value.name === "Idempotency-Key");
    if (key?.required) fields.idempotencyKey = example(key.schema);
    if (definition.requestBody?.required) fields.body = example(definition.requestBody.content["application/json"]!.schema);
  }
  return fields as Inputs[Operation];
}

const errorByStatus: Readonly<Record<string, ApiError["error"]["code"]>> = {
  "400": "bad_request", "401": "unauthorized", "403": "unauthorized", "404": "not_found",
  "409": "idempotency-conflict", "429": "rate_limited", "500": "internal", "501": "not_implemented",
};
function wireBody(status: number, schema: Schema): unknown {
  const value = example(schema);
  // Set correlation and ordinary stable error values, retaining any code literal
  // imposed by the response-specific schema.
  if (status >= 400 && schemaProblems(schemas.ApiError!, value, schemas).length === 0) {
    const body = value as ApiError;
    const candidate = { ...body, error: { code: errorByStatus[String(status)] ?? body.error.code,
      requestId: fixture.requestId, message: fixture.message } };
    if (schemaProblems(schema, candidate, schemas).length === 0) return candidate;
    return { ...body, error: { ...body.error, requestId: fixture.requestId, message: fixture.message } };
  }
  return value;
}
function responseHeaders(response: ResponseDocument, mime: string, includeOptional = false): Headers {
  const headers = new Headers({ "content-type": mime });
  for (const [name, definition] of Object.entries(response.headers ?? {})) {
    if (definition.required || includeOptional) headers.set(name, String(example(definition.schema)));
  }
  return headers;
}

test("each forwarded client operation round-trips each documented status and response shape", async () => {
  assert.deepEqual(Object.keys(contracts).sort(), operations.filter(op => op.definition["x-client"] !== "excluded").map(op => op.name).sort());
  for (const op of operations.filter(value => value.definition["x-client"] === "read-draft")) {
    const name = op.name as Operation;
    const args = inputFor(op.definition);
    const params = (args as { params?: Record<string, string> }).params ?? {};
    const concrete = op.path.replace(/\{([^}]+)\}/g, (_match, key: string) => encodeURIComponent(params[key]!));
    for (const [code, response] of Object.entries(op.definition.responses)) {
      const status = Number(code);
      for (const [mime, content] of Object.entries(response.content)) {
        const label = [op.name, code, mime].join(" ");
        const value = wireBody(status, content.schema);
        assert.deepEqual(schemaProblems(content.schema, value, schemas), [], label);
        const optionalHeaders = Object.values(response.headers ?? {}).some(header => !header.required);
        for (const includeOptional of optionalHeaders ? [false, true] : [false]) {
          let calls = 0;
          const client = new BarkApiClient(fixture.origin, async (input, init) => {
            calls++;
            const url = new URL(input as URL);
            assert.equal(url.origin, fixture.origin, label);
            assert.equal(url.pathname, concrete, label);
            assert.equal(init?.method, op.method, label);
            return new Response(mime === "application/json" ? JSON.stringify(value) : String(value), {
              status, headers: responseHeaders(response, mime, includeOptional),
            });
          });
          if (status < 300) assert.deepEqual(await client.request(name, args), value, label);
          else {
            const { error } = value as ApiError;
            await assert.rejects(client.request(name, args), (caught: unknown) =>
              caught instanceof ApiClientError && caught.status === status && caught.code === error.code &&
              caught.requestId === error.requestId && !caught.message.includes(fixture.message), label);
          }
          assert.equal(calls, 1, label);
        }
      }
    }
  }
});

test("client rejects undeclared response statuses and media, wrong response-specific schemas and missing required headers", async () => {
  const ordinaryError = { error: { code: "not_found", requestId: fixture.requestId, message: fixture.message } };
  for (const op of operations.filter(value => value.definition["x-client"] === "read-draft")) {
    const name = op.name as Operation;
    const args = inputFor(op.definition);
    const cases: { status: number; body: unknown; headers: Headers }[] = [];
    // A valid generic envelope is insufficient when this operation does not declare the status.
    const undeclared = [418, 405, 422].find(status => !Object.hasOwn(op.definition.responses, String(status)));
    assert.ok(undeclared, op.name);
    cases.push({ status: undeclared, body: ordinaryError, headers: new Headers({ "content-type": "application/json" }) });
    for (const [code, response] of Object.entries(op.definition.responses)) {
      const status = Number(code);
      const [mime, content] = Object.entries(response.content)[0]!;
      const body = wireBody(status, content.schema);
      // A known response status must carry the response's declared media type.
      const wrongMime = Object.hasOwn(response.content, "application/json") ? "text/plain" : "application/json";
      if (!Object.hasOwn(response.content, wrongMime))
        cases.push({ status, body, headers: responseHeaders(response, wrongMime) });
      if (status >= 400 && mime === "application/json" && schemaProblems(content.schema, ordinaryError, schemas).length !== 0)
        cases.push({ status, body: ordinaryError, headers: responseHeaders(response, mime) });
      if (mime === "application/json" && schemaProblems(content.schema, null, schemas).length !== 0)
        cases.push({ status, body: null, headers: responseHeaders(response, mime) });
      for (const [header, definition] of Object.entries(response.headers ?? {})) {
        if (definition.required) {
          const headers = responseHeaders(response, mime);
          headers.delete(header);
          cases.push({ status, body, headers });
        }
        const wrongValue = "synthetic-header";
        if (schemaProblems(definition.schema, wrongValue, schemas).length !== 0) {
          const wrongHeaders = responseHeaders(response, mime);
          wrongHeaders.set(header, wrongValue);
          cases.push({ status, body, headers: wrongHeaders });
        }
      }
    }
    for (const value of cases) {
      const client = new BarkApiClient(fixture.origin, async () => new Response(JSON.stringify(value.body), {
        status: value.status, headers: value.headers,
      }));
      await assert.rejects(client.request(name, args), (caught: unknown) =>
        caught instanceof ApiClientError && caught.status === value.status && caught.code === "invalid-response" &&
        caught.requestId === null, op.name + " status " + value.status);
    }
  }
});

test("every excluded operation is unavailable and each local frontier denial is non-forwarding", async () => {
  let calls = 0;
  const client = new BarkApiClient(fixture.origin, async () => { calls++; throw new Error("unexpected synthetic transport"); });
  for (const op of operations) {
    const name = op.name as Operation;
    if (op.definition["x-client"] === "excluded") {
      await assert.rejects(client.request(name, {}), /operation is not available/, op.name);
    } else if (op.definition["x-client"] === "frontier-pending") {
      const result = await client.request(name, inputFor(op.definition, true));
      assert.deepEqual(result, {
        status: 501, error: { code: "frontier-pending", message: "Financial effects are unavailable in this client" },
      }, op.name);
    }
  }
  assert.equal(calls, 0);
});

test("every generated named GET wrapper forwards the documented typed read and no writes", async () => {
  const gets = operations.filter(op => op.method === "GET");
  assert.deepEqual(Object.keys(readOperationIds).sort(), gets.map(op => op.name).sort());
  assert.deepEqual(Object.values(readOperationIds).sort(), gets.map(op => op.definition.operationId).sort());
  for (const op of gets) {
    const route = op.name as ReadOperation;
    const args = inputFor(op.definition) as Inputs[ReadOperation];
    const params = (args as { params?: Record<string, string> }).params ?? {};
    const query = (args as { query?: Record<string, string | number | readonly string[]> }).query ?? {};
    const concrete = op.path.replace(/\{([^}]+)\}/g, (_match, key: string) => encodeURIComponent(params[key]!));
    const ok = Object.entries(op.definition.responses).find(([code]) => /^2/.test(code))!;
    const [mime, content] = Object.entries(ok[1].content)[0]!;
    const body = wireBody(Number(ok[0]), content.schema);
    let calls = 0;
    const client = new BarkApiClient(fixture.origin, async (input, init) => {
      calls++;
      const url = new URL(input as URL);
      assert.equal(url.origin, fixture.origin, route);
      assert.equal(url.pathname, concrete, route);
      const expected = new URLSearchParams();
      for (const [name, value] of Object.entries(query)) {
        if (Array.isArray(value)) for (const element of value) expected.append(name, element);
        else expected.set(name, String(value));
      }
      assert.equal(url.searchParams.toString(), expected.toString(), route);
      assert.equal(init?.method, "GET", route);
      assert.equal(init?.body, undefined, route);
      return new Response(mime === "application/json" ? JSON.stringify(body) : String(body), {
        status: Number(ok[0]), headers: responseHeaders(ok[1], mime),
      });
    });
    const name = readOperationIds[route];
    assert.equal(name, op.definition.operationId);
    const wrapper = client[name] as (input: Inputs[ReadOperation]) => Promise<Outputs[ReadOperation]>;
    assert.equal(typeof wrapper, "function", route);
    assert.deepEqual(await wrapper.call(client, args), body, route);
    assert.equal(calls, 1, route);
  }
});

test("named methods preserve required input and discriminated read model output at compile time", async () => {
  const client = new BarkApiClient(fixture.origin, async () => { throw new Error("unexpected synthetic transport"); });
  if (false) {
    const input: GetV1ViewsR1DiscoveryRequest = { query: { mode: "paper", commitment: "confirmed" } };
    const page: GetV1ViewsR1DiscoveryResponse = await client.getV1ViewsR1Discovery(input);
    const screen: "R1-01" = page.screen;
    void screen;
    // @ts-expect-error required mode query group
    await client.getV1ViewsR1Discovery();
    // @ts-expect-error no generic or unknown query fields
    await client.getV1ViewsR1Discovery({ query: { mode: "paper", commitment: "confirmed", custom: true } });
    // @ts-expect-error a typed read is not a payment instruction
    await client.postOrders({});
    // @ts-expect-error no params omitted for required path parameter
    await client.getV1ViewsR1StudioByProjectId({ query: { mode: "paper" } });
    // @ts-expect-error exact screen literal, not an unrelated read model
    const otherScreen: "R2-01" = page.screen;
    void otherScreen;
    await client.getHealth();
  }
});
