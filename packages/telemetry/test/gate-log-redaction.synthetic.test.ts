import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getHeapSnapshot } from "node:v8";
import vm from "node:vm";
import { detectSecret } from "@bark/support";
import fc from "fast-check";
import {
  createLogger, explainProductEventRefusal, redactLogFields, redactLogUrl, validateProductAnalyticsInput,
} from "../src/index.js";

const REDACTED = "[REDACTED]";
const salt = "synthetic-test-only-salt-d".repeat(2);
const WALLET = "A".repeat(32);

/** Lexical stand-ins, put together at run time. None is a real credential, phrase, key or signature. */
const SECRET = {
  apiKey: ["sk", "synthetic", "api", "4f9a1c"].join("-"),
  bearer: ["bk", "synthetic", "bearer", "77d0"].join("_"),
  password: "synthetic-hunter-passphrase",
  phrase: Array.from({ length: 12 }, () => "demowordzz").join(" "),
  base58: "3".repeat(88),
  hex: "ab".repeat(64),
  wire: Buffer.alloc(96, 0xa7).toString("base64"),
};
const secrets = Object.values(SECRET);
const RPC_URL = `https://user:${SECRET.password}@mainnet.rpc.example.invalid:8899/v2/${SECRET.bearer}?api-key=${SECRET.apiKey}#${SECRET.hex}`;

function assertHidden(text: string, hidden: readonly string[] = secrets): void {
  for (const secret of hidden) {
    for (const spelling of [secret, encodeURIComponent(secret), Buffer.from(secret).toString("base64").replace(/=+$/, "")]) {
      assert.equal(text.toLowerCase().includes(spelling.toLowerCase()), false, "a synthetic secret reached the output");
    }
  }
}
/** What a sink receives for these fields, as text and parsed. */
function logged(fields: unknown, options: { salt?: string } = { salt: "" }): { line: string; fields: any } {
  const lines: string[] = [];
  createLogger("runner", { ...options, now: () => 0, sink: line => lines.push(line) })
    .log("error", "pipeline.failure", fields as Record<string, unknown>);
  assert.equal(lines.length, 1, "a record is written for every input");
  const record = JSON.parse(lines[0]!);
  assert.equal(record.event, "pipeline.failure");
  return { line: lines[0]!, fields: record.fields };
}

test("a failed RPC send can be diagnosed from the log, which holds no URL path, key, text or bytes", () => {
  const socket = Object.assign(new Error("connect to " + RPC_URL), { code: "ECONNRESET", errno: -104, syscall: "read" });
  const fetchFailed = new TypeError("fetch failed for " + RPC_URL, { cause: socket });
  class RpcError extends Error {
    override readonly name = "RpcError";
    readonly code = -32_005;
    readonly status = 429;
    readonly host = "mainnet.rpc.example.invalid:8899";
    readonly providerBody = SECRET.bearer;
  }
  const { line, fields } = logged({
    error: new RpcError("sendTransaction " + SECRET.wire, { cause: fetchFailed }),
    rpcUrl: RPC_URL,
    request: {
      method: "sendTransaction", url: RPC_URL, headers: { Authorization: "Bearer " + SECRET.bearer, "X-Api-Key": SECRET.apiKey },
      params: [SECRET.wire, { encoding: "base64" }], timeoutMs: 1_500,
    },
    transaction: { signatures: [SECRET.base58], message: { accountKeys: [WALLET, WALLET, WALLET], instructions: [{ data: SECRET.base58 }], recentBlockhash: WALLET } },
    attempt: 2,
  });
  assertHidden(line);
  assert.ok(!line.includes(WALLET));
  assert.deepEqual(fields, {
    error: {
      type: "RpcError", code: -32_005, status: 429, host: "mainnet.rpc.example.invalid:8899", sensitive: REDACTED,
      cause: { type: "TypeError", cause: { type: "Error", code: "ECONNRESET", omitted: 2 } },
    },
    rpcUrl: "https://mainnet.rpc.example.invalid:8899/" + REDACTED,
    request: {
      method: "sendTransaction", url: "https://mainnet.rpc.example.invalid:8899/" + REDACTED, sensitive: REDACTED, timeoutMs: 1_500, omitted: 1,
    },
    transaction: { signatures: 1, instructions: 1, accounts: 3 },
    attempt: 2,
  });
});

test("a secret is hidden in every position of a record, an error and a product event", () => {
  for (const secret of secrets) {
    const error = Object.assign(new Error(secret, { cause: secret }), {
      name: secret, code: secret, status: secret, host: secret, config: { headers: { authorization: secret } }, [secret]: secret,
    });
    error.stack = secret;
    const names = [
      "route", "method", "errorCode", "outcome", "stage", "venue", "store", "operation", "synthetic", "kind", "commitment", "status",
      "statusCode", "count", "attempt", "retries", "slot", "bytes", "durationMs", "timeoutMs", "retryAfterMs", "details", "metadata",
      "context", "counts", "fields", "request", "response", "attempts", "error", "err", "exception", "lastError", "cause", "errors",
      "reason", "type", "name", "code", "url", "uri", "href", "endpoint", "rpcUrl", "wsUrl", "baseUrl", "host", "hostname",
      "transaction", "tx", "signedTransaction", "rawTransaction", "transactions", "wallet", "walletAddress", "walletAssociation",
      "omitted", "sensitive", "privateKey", "headers", "body", "unlisted", secret,
    ];
    const shapes: readonly unknown[] = [
      secret, [secret], [[secret], { [secret]: secret }], { [secret]: secret, value: secret }, error, [error, secret],
      new AggregateError([error, secret], secret), "https://" + encodeURIComponent(secret) + "@rpc.example.invalid/" + encodeURIComponent(secret),
      Buffer.from(secret), [...Buffer.from(secret)], new Map([[secret, secret]]), Object(secret), { toJSON: () => secret, toString: () => secret },
    ];
    for (const shape of shapes) {
      const flat = Object.fromEntries(names.map(name => [name, shape]));
      for (const input of [flat, { details: flat, error: Object.assign(new Error(secret), flat), attempts: [flat] }, shape]) {
        assertHidden(logged(input, { salt }).line, [secret]);
        assertHidden(JSON.stringify(explainProductEventRefusal(input)), [secret]);
        assertHidden(JSON.stringify(explainProductEventRefusal({ synthetic: true, kind: "claim_view", error: shape, [secret]: shape })), [secret]);
      }
    }
  }
});

test("a sensitive name is redacted in any case, with any separators and in any nesting", () => {
  const names = [
    "apiKey", "APIKEY", "api_key", "X-Api-Key", "\uff41\uff50\uff49\uff2b\uff45\uff59", "privateKey", "PRIVATE_KEY", "secretKey", "SeedPhrase", "mnemonic",
    "Password", "PASSCODE", "authorization", "Authorization", "AUTH_TOKEN", "Cookie", "Set-Cookie", "session_id", "JWT", "bearer",
    "signature", "Signatures", "signedPayload", "keypair", "rpcCredentials", "webhookUrl", "requestBody", "HEADERS",
  ];
  for (const name of names) {
    for (const value of [SECRET.password, { nested: SECRET.password }, [...Buffer.from(SECRET.password)], 42]) {
      const { line, fields } = logged({ [name]: value, count: 1, request: { [name]: value, status: 503 }, error: Object.assign(new Error(), { [name]: value }) });
      assertHidden(line);
      assert.deepEqual(fields, {
        sensitive: REDACTED, count: 1, request: { sensitive: REDACTED, status: 503 }, error: { type: "Error", sensitive: REDACTED },
      }, name);
    }
  }
  // Known fields match the same way, and the record always holds the one written name.
  assert.deepEqual(logged({ RPC_URL: "https://rpc.example.invalid", STATUS: 200, "duration-ms": 7, Err: null }).fields,
    { rpcUrl: "https://rpc.example.invalid/", status: 200, durationMs: 7, error: null });
});

test("a URL is reduced to its origin, whichever part holds the credential", () => {
  const hidden = "/" + REDACTED;
  const cases: readonly (readonly [string, string])[] = [
    ["https://rpc.example.invalid", "https://rpc.example.invalid/"],
    ["https://rpc.example.invalid/?", "https://rpc.example.invalid/"],
    ["HTTPS://RPC.Example.INVALID:443/", "https://rpc.example.invalid/"],
    [`https://rpc.example.invalid/?api-key=${SECRET.apiKey}`, "https://rpc.example.invalid" + hidden],
    [`https://rpc.example.invalid/v2/${SECRET.bearer}`, "https://rpc.example.invalid" + hidden],
    [`https://rpc.example.invalid/#${SECRET.bearer}`, "https://rpc.example.invalid" + hidden],
    [`https://${SECRET.password}@rpc.example.invalid/`, "https://rpc.example.invalid" + hidden],
    [`https://:${SECRET.password}@rpc.example.invalid/`, "https://rpc.example.invalid" + hidden],
    [`https://a:${SECRET.password}@b@rpc.example.invalid`, "https://rpc.example.invalid" + hidden],
    [`https:\\\\u:${SECRET.password}@rpc.example.invalid\\x`, "https://rpc.example.invalid" + hidden],
    [` \thttps://u:${SECRET.password}@rpc.exa\nmple.invalid/ `, "https://rpc.example.invalid" + hidden],
    [`wss://u:${SECRET.password}@rpc.example.invalid:8900/`, "wss://rpc.example.invalid:8900" + hidden],
    ["ws://127.0.0.1:8900/", "ws://127.0.0.1:8900/"],
    ["http://[::1]:8899/x", "http://[::1]:8899" + hidden],
    ["https://b\u00fccher.example/", "https://xn--bcher-kva.example/"],
    // Some hosted endpoints put the token in the first label. The provider and the network stay readable.
    ["https://4f9a1c77d0b2e6.mainnet.rpc.example.invalid/", "https://redacted.mainnet.rpc.example.invalid/"],
    ["https://1f3c9b2a-0000-4000-8000-123456789012.rpc.example.invalid/", "https://redacted.rpc.example.invalid/"],
    ["https://my-app-abcdefghijklmnopqrstuv.rpc.example.invalid/", "https://redacted.rpc.example.invalid/"],
    ["https://ec2-203-0-113-25.eu-north-1.example.invalid/", "https://ec2-203-0-113-25.eu-north-1.example.invalid/"],
    ["https://" + SECRET.phrase.replaceAll(" ", "-").slice(0, 63) + ".x-x-x-x-x-x-x.invalid/", REDACTED],
    ["https://" + SECRET.phrase.replaceAll(" ", "."), REDACTED],
    ["http://localhost:8899/", "http://localhost:8899/"],
    // A bare word or an unusual ending is not taken for a host.
    ["https://" + SECRET.password + "/", REDACTED],
    ["https://pass.w0rd/", REDACTED],
    // The registered route template is a literal. A path with a value in it is not.
    ["/tokens/:mint", "/tokens/:mint"],
    [`/tokens/${WALLET}?api-key=${SECRET.apiKey}`, REDACTED],
    [`rpc.example.invalid/?api-key=${SECRET.apiKey}`, REDACTED],
    [`postgres://u:${SECRET.password}@db.example.invalid/x`, REDACTED],
    [`data:text/plain,${SECRET.password}`, REDACTED],
    [`https://u:${SECRET.password}@/`, REDACTED],
    [`https://u:${SECRET.password}@rpc.example.invalid:99999/`, REDACTED],
    ["https://rpc.example.invalid/" + "a".repeat(5_000), REDACTED],
    ["", REDACTED],
  ];
  for (const [input, expected] of cases) {
    assert.equal(redactLogUrl(input), expected, expected);
    assert.equal(redactLogUrl(expected), expected, "a second pass changes nothing");
    assert.equal(logged({ rpcUrl: input }).fields.rpcUrl, expected);
  }
  assert.equal(redactLogUrl(new URL(RPC_URL)), "https://mainnet.rpc.example.invalid:8899" + hidden);
  // An own href on another object, a proxy or a subclass getter is never asked.
  let asked = false;
  class Loud extends URL { override get href(): string { asked = true; return RPC_URL; } }
  assert.equal(redactLogUrl(new Loud("https://rpc.example.invalid/")), "https://rpc.example.invalid/");
  for (const value of [{ href: "https://rpc.example.invalid/" }, new Proxy(new URL(RPC_URL), {}), Object.create(URL.prototype), 7, null, undefined, Symbol("x")]) {
    assert.equal(redactLogUrl(value), REDACTED);
  }
  assert.equal(asked, false);
});

test("a transaction in any form leaves only sizes", () => {
  const wire = Uint8Array.from({ length: 1_232 }, (_, at) => at % 251);
  const shadowed = Object.defineProperty(Buffer.from(wire), "byteLength", { get() { throw new Error("must not run"); } });
  const text = Buffer.from(wire).toString("base64");
  const cases: readonly (readonly [unknown, unknown])[] = [
    [wire, { bytes: 1_232 }],
    [Buffer.from(wire), { bytes: 1_232 }],
    [shadowed, { bytes: 1_232 }],
    [text, { length: text.length }],
    [[...wire], { length: 1_232 }],
    [[text, "base64"], { length: 2 }],
    [{ message: wire, signatures: [wire.subarray(0, 64)] }, { bytes: 1_232, signatures: 1 }],
    [{ messageBytes: wire, signatures: { [WALLET]: wire.subarray(0, 64) } }, { bytes: 1_232 }],
    [{ signatures: [SECRET.base58, SECRET.base58], message: { staticAccountKeys: [WALLET], compiledInstructions: [{ data: wire }, { data: wire }] } },
      { signatures: 2, instructions: 2, accounts: 1 }],
    [Object.assign(Object.create({ serialize() { throw new Error("must not run"); } }), { signatures: [{ signature: wire }], instructions: [] }),
      { signatures: 1, instructions: 0 }],
    [null, null],
    [{}, REDACTED], [{ message: text }, REDACTED], [new Proxy(wire, {}), REDACTED], [wire.buffer, REDACTED], [7, REDACTED],
    [{ get signatures() { throw new Error("must not run"); } }, REDACTED],
  ];
  for (const [input, expected] of cases) {
    for (const name of ["transaction", "tx", "signedTransaction", "raw_transaction", "serializedTransaction"]) {
      const { line, fields } = logged({ [name]: input });
      assert.deepEqual(fields, { transaction: expected });
      for (const part of [text, text.slice(0, 40), SECRET.base58, WALLET, "0,1,2,3"]) assert.ok(!line.includes(part));
    }
  }
  // Under any other name the bytes have no sizes to offer.
  for (const input of [wire, [...wire], Buffer.from(wire), new Uint32Array(8), new DataView(wire.buffer)]) {
    assert.deepEqual(logged({ details: input, metadata: { context: input } }).fields, { details: REDACTED, metadata: { context: REDACTED } });
  }
});

test("errors made by the platform keep their class and code, never the input they quote", async () => {
  const caught = (run: () => unknown): unknown => { try { run(); } catch (error) { return error; } return assert.fail("must throw"); };
  // Node copies the whole refused URL into an own `input` property of this error.
  const badUrl = caught(() => new URL(`https://u:${SECRET.password}@bad host/`)) as { input?: string };
  assert.ok(badUrl.input?.includes(SECRET.password));
  assert.deepEqual(logged({ error: badUrl }).fields.error, { type: "TypeError", code: "ERR_INVALID_URL", omitted: 1 });
  const missing = caught(() => readFileSync("/nonexistent/" + SECRET.password));
  assert.deepEqual(logged({ error: missing }).fields.error, { type: "Error", code: "ENOENT", sensitive: REDACTED, omitted: 2 });
  const parse = caught(() => JSON.parse(`{"k": ${SECRET.password}}`)) as Error;
  assert.ok(parse.message.includes("synthe"));
  assert.deepEqual(logged({ error: parse }).fields.error, { type: "SyntaxError" });
  // A DOMException keeps its name in an internal slot, behind a getter.
  for (const name of ["TimeoutError", "AbortError"]) {
    assert.deepEqual(logged({ error: new DOMException(SECRET.password, name) }).fields.error, { type: name });
  }
  assert.equal(logged({ error: new DOMException(SECRET.password, SECRET.password) }).fields.error.type, "Error");
  assert.deepEqual(logged({ error: vm.runInNewContext("new RangeError('x')") }).fields.error, { type: "RangeError" });
  const settled = (await Promise.allSettled([Promise.reject(new TypeError(SECRET.password))]))[0]!;
  assert.deepEqual(logged({ details: { reason: (settled as PromiseRejectedResult).reason } }).fields.details, { reason: { type: "TypeError" } });
  // JSON-RPC sends its error as plain data.
  assert.deepEqual(logged({ error: { code: -32_002, message: SECRET.wire, data: { logs: [SECRET.wire] } } }).fields.error,
    { code: -32_002, sensitive: REDACTED, omitted: 1 });
});

test("only codes and class names from the closed lists are shown", () => {
  const code = (value: unknown) => logged({ error: Object.assign(new Error(), { code: value }) }).fields.error.code;
  for (const value of ["ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT", "upstream_unavailable", 0, 20, 429, 599, 1_000, 1_006, 1_015, -32_000, -32_005, -32_768, null]) {
    assert.equal(code(value), value);
  }
  // A one-time login code is also named `code`.
  for (const value of [600, 999, 1_016, 4_021, 12_345, 482_913, -1, -31_999, -32_769, 1.5, NaN, Infinity, "482913", "econnrefused", "E" + SECRET.apiKey, {}, 5n]) {
    assert.equal(code(value), REDACTED, String(value));
  }
  class CustomFailure extends TypeError { override name = SECRET.password; }
  assert.deepEqual(logged({ error: new CustomFailure() }).fields.error, { type: "TypeError", omitted: 1 });
});

test("cause chains, aggregates and lists keep their order, with every cut counted", () => {
  const endpoint = (at: number) => ({ endpoint: at, host: "rpc" + at + ".example.invalid", kind: "HTTP failure", code: 429, status: 429, slot: null });
  assert.deepEqual(logged({ attempts: [endpoint(0), endpoint(1)] }).fields, { attempts: [endpoint(0), endpoint(1)] });
  assert.deepEqual(logged({ attempts: 3 }).fields, { attempts: 3 });
  const refused = Object.assign(new Error("127.0.0.1"), { code: "ECONNREFUSED" });
  const all = new AggregateError([refused, SECRET.password, null, new RangeError("x")], "all failed", { cause: "timeout" });
  assert.deepEqual(logged({ err: all }).fields.error, {
    type: "AggregateError", cause: REDACTED,
    errors: [{ type: "Error", code: "ECONNREFUSED" }, REDACTED, null, { type: "RangeError" }],
  });
  const many = Array.from({ length: 40 }, (_, attempt) => ({ attempt }));
  const shown = logged({ attempts: many }).fields.attempts;
  assert.equal(shown.length, 16);
  assert.deepEqual(shown.slice(0, 15), many.slice(0, 15));
  assert.deepEqual(shown[15], { omitted: 25 });
  assert.equal(logged({ attempts: many.slice(0, 16) }).fields.attempts.length, 16);
  assert.deepEqual(logged({ attempts: [] }).fields, { attempts: [] });
  // Scalars alone are a key or a phrase as easily as they are a list of numbers or words.
  for (const list of [[1, 2, 3], [...SECRET.phrase.split(" ")], [[1], null, [2]], Array(40).fill(7)]) {
    assert.deepEqual(logged({ details: list }).fields, { details: REDACTED });
  }
  assert.deepEqual(logged({ details: new Array(3) }).fields, { details: [null, null, null] });
});

test("absent, null and hidden stay three different answers", () => {
  assert.deepEqual(logged({ error: undefined, status: undefined, apiKey: undefined, details: undefined, unlisted: undefined }).fields, {});
  assert.deepEqual(logged({ error: null, status: null, errorCode: null, host: null, slot: null, rpcUrl: null }).fields,
    { error: null, status: null, errorCode: null, host: null, slot: null, rpcUrl: null });
  assert.deepEqual(logged({ error: "text", status: 7, unlisted: 1, other: 2 }).fields, { error: REDACTED, status: REDACTED, omitted: 2 });
  assert.deepEqual(logged(undefined).fields, {});
  for (const input of [null, 1, "text", [], [{ count: 1 }], () => 1, new Map([["count", 1]]), new Date(0)]) assert.equal(logged(input).fields, REDACTED);
  // One field under two names: an equal value is one fact, a different value is counted.
  assert.deepEqual(logged({ status: 503, statusCode: 503 }).fields, { status: 503 });
  assert.deepEqual(logged({ status: 503, statusCode: 200 }).fields, { status: 503, omitted: 1 });
  assert.deepEqual(logged({ slot: 9n, count: 2n ** 60n }).fields, { slot: 9, count: REDACTED });
});

test("cycles end at the repeated object, while a shared object is shown each time", () => {
  const error = new Error("x") as Error & { cause?: unknown; request?: unknown };
  error.cause = error;
  assert.deepEqual(logged({ error }).fields.error, { type: "Error", cause: REDACTED });
  const ring = new AggregateError([error], "x", { cause: error });
  error.cause = ring;
  error.request = { status: 500, error };
  assert.deepEqual(logged({ error }).fields.error, {
    type: "Error", cause: { type: "AggregateError", cause: REDACTED, errors: REDACTED }, request: { status: 500, error: REDACTED },
  });
  const list: unknown[] = [{ count: 1 }];
  list.push(list);
  assert.deepEqual(logged({ details: list }).fields.details, [{ count: 1 }, REDACTED]);
  const shared = { status: 502 };
  assert.deepEqual(logged({ request: shared, response: shared, attempts: [shared, shared] }).fields,
    { request: shared, response: shared, attempts: [shared, shared] });
});

test("hostile objects are never executed and never cost the rest of the record", () => {
  let ran = 0;
  const trap = (): never => { ran++; throw new Error(SECRET.password); };
  const handler = Object.fromEntries(["get", "has", "ownKeys", "getPrototypeOf", "getOwnPropertyDescriptor"].map(name => [name, trap]));
  const proxy = new Proxy({}, handler);
  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  const accessors = Object.defineProperties({}, Object.fromEntries(
    ["count", "error", "url", "toJSON", "apiKey"].map(name => [name, { enumerable: true, get: trap }])));
  const loud = Object.assign(new Error("x"), {
    toJSON: trap, toString: trap, valueOf: trap, [Symbol.toPrimitive]: trap, [Symbol.iterator]: trap, [Symbol.for("nodejs.util.inspect.custom")]: trap,
  });
  Object.defineProperties(loud, { name: { get: trap }, code: { get: trap }, cause: { get: trap } });
  const iterable = Object.assign([{ count: 1 }], { [Symbol.iterator]: trap, map: trap, toJSON: trap });
  const behind = Object.create(proxy, { count: { value: 4, enumerable: true } });
  const original = Error.prepareStackTrace;
  let line = "";
  let fields: any;
  try {
    Error.prepareStackTrace = trap;
    const captured = { count: 3 };
    Error.captureStackTrace(captured);
    const input = {
      status: 500, details: proxy, metadata: revoked.proxy, context: accessors, error: loud, cause: new Error("fresh", { cause: proxy }),
      attempts: iterable, request: behind, response: captured, errors: [proxy, revoked.proxy], rpcUrl: proxy, transaction: proxy, wallet: proxy,
      host: "rpc.example.invalid",
    };
    ({ line, fields } = logged(input));
  } finally { Error.prepareStackTrace = original; }
  assert.equal(ran, 0);
  assertHidden(line);
  assert.deepEqual(fields, {
    status: 500, details: REDACTED, metadata: REDACTED, context: { omitted: 5 }, error: { type: "Error", omitted: 9 },
    cause: { type: "Error", cause: REDACTED }, attempts: [{ count: 1 }], request: { count: 4 }, response: { count: 3, omitted: 1 },
    errors: REDACTED, rpcUrl: REDACTED, transaction: REDACTED, walletAssociation: REDACTED, host: "rpc.example.invalid",
  });
  // A planted `value` must not make a getter look like data.
  const planted = Object.prototype as { value?: unknown };
  try {
    planted.value = SECRET.password;
    assert.deepEqual(JSON.parse(JSON.stringify(redactLogFields(accessors))), { omitted: 5 });
  } finally { delete planted.value; }
  assert.equal(ran, 0);
  assert.equal(redactLogFields({ wallet: 1 }, trap), REDACTED);
});

test("depth, width and total size are bounded, and the front of the record survives", () => {
  let chain: Error = new Error("deepest");
  for (let at = 0; at < 50_000; at++) chain = new Error("x", { cause: chain });
  const deep = logged({ count: 1, error: chain });
  assert.equal(deep.line.match(/"type":"Error"/g)!.length, 7);
  assert.ok(deep.line.includes('"cause":"' + REDACTED + '"'));
  assert.equal(deep.fields.count, 1);

  // Sixteen branches at each level would be millions of objects.
  const branch = (level: number): unknown => ({ status: 500, attempts: Array.from({ length: 16 }, () => level === 0 ? { status: 500 } : shared[level - 1]) });
  const shared: unknown[] = [];
  for (let level = 0; level < 6; level++) shared.push(branch(level));
  const wide = logged(shared[5]);
  assert.equal(wide.fields.status, 500);
  assert.ok(wide.line.match(/[{[](?!REDACTED)/g)!.length <= 64 + 1);
  assert.ok(wide.line.length < 8_192);

  const sparse: unknown[] = [{ count: 1 }];
  sparse.length = 4_000_000_000;
  assert.deepEqual(logged({ details: sparse }).fields.details, [{ count: 1 }, ...Array(14).fill(null), { omitted: 3_999_999_985 }]);
  const keys = { status: 500, ...Object.fromEntries(Array.from({ length: 10_000 }, (_, at) => ["dynamic" + at, SECRET.password])) };
  assert.deepEqual(logged({ details: keys }).fields.details, { status: 500, omitted: 10_000 });
  assert.deepEqual(logged({ ["k".repeat(200_000)]: 1, count: 2 }).fields, { count: 2, omitted: 1 });

  // Even the largest record fits in one pipe buffer.
  const full = (level: number): Record<string, unknown> => {
    const url = "https://" + "label.".repeat(9) + "invalid/x";
    const flat = { url, endpoint: url, rpcUrl: url, wsUrl: url, baseUrl: url, host: url.slice(8, -2), type: "ReadTransportError", stage: "legacy-scheduler-failed", errorCode: "reconciliation-required", apiKey: 1, unlisted: 1 };
    const next = level === 0 ? 1 : full(level - 1);
    return level === 0 ? flat : { ...flat, details: next, metadata: next, context: next, error: next, attempts: Array(16).fill(next) };
  };
  assert.ok(logged(full(3)).line.length < 65_536);
});

test("wallets in nested fields get the deployment pseudonym, or nothing without a salt", () => {
  const input = { request: { walletAddress: WALLET }, error: Object.assign(new Error(WALLET), { wallet: WALLET }) };
  const { line, fields } = logged(input, { salt });
  assert.match(fields.request.walletAssociation, /^wallet:[0-9a-f]{64}$/);
  assert.equal(fields.error.walletAssociation, fields.request.walletAssociation);
  assert.ok(!line.includes(WALLET));
  assert.deepEqual(logged(input).fields, {
    request: { walletAssociation: REDACTED }, error: { type: "Error", walletAssociation: REDACTED },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(redactLogFields({ wallet: WALLET }))), { walletAssociation: REDACTED });
});

test("a refused product event is explained without its payload, and the logger keeps the explanation", () => {
  const base = { synthetic: true, kind: "trade_intent", step: "started" };
  const cases: readonly (readonly [unknown, string, unknown])[] = [
    [{ ...base, error: new TypeError(SECRET.password, { cause: Object.assign(new Error(RPC_URL), { code: "ETIMEDOUT" }) }), rpcUrl: RPC_URL, signedTransaction: SECRET.wire },
      "unexpected-field", {
        synthetic: true, kind: "trade_intent", error: { type: "TypeError", cause: { type: "Error", code: "ETIMEDOUT" } },
        rpcUrl: "https://mainnet.rpc.example.invalid:8899/" + REDACTED, transaction: { length: SECRET.wire.length }, omitted: 1,
      }],
    [{ ...base, walletAddress: SECRET.base58 }, "invalid-wallet", { synthetic: true, kind: "trade_intent", walletAssociation: REDACTED, omitted: 1 }],
    [{ ...base, step: SECRET.password }, "unknown-event", { synthetic: true, kind: "trade_intent", omitted: 1 }],
    [{ synthetic: true, kind: SECRET.password }, "unknown-event", { synthetic: true, kind: REDACTED }],
    [{ ...base, synthetic: false }, "not-synthetic", { synthetic: REDACTED, kind: "trade_intent", omitted: 1 }],
    [Object.defineProperty({ ...base }, "page", { enumerable: true, get() { return assert.fail("must not run"); } }), "malformed",
      { synthetic: true, kind: "trade_intent", omitted: 2 }],
    [new Error(SECRET.password), "malformed", { type: "Error" }],
    [SECRET.password, "malformed", REDACTED],
    [undefined, "malformed", {}],
  ];
  for (const [input, reason, fields] of cases) {
    const refusal = explainProductEventRefusal(input);
    assert.deepEqual(JSON.parse(JSON.stringify(refusal)), { reason, fields });
    assert.equal(validateProductAnalyticsInput(input), null);
    const { line, fields: written } = logged({ details: refusal });
    assertHidden(line);
    assert.deepEqual(written, { details: { reason, fields } });
  }
});

test("a refusal is explained exactly when the validator refuses", () => {
  const value = fc.constantFrom<unknown>(true, false, "claim_view", "page_view", "launch", "support", "home", "started", "opened", "1".repeat(32), "x", null, 1);
  const event = fc.dictionary(fc.constantFrom("synthetic", "kind", "page", "screen", "step", "walletAddress", "extra"), value);
  const accepted = fc.constantFrom({ synthetic: true, kind: "claim_view" }, { synthetic: true, kind: "page_view", page: "home", walletAddress: "1".repeat(32) });
  let kept = 0, refused = 0;
  fc.assert(fc.property(fc.oneof(event, accepted), input => {
    const valid = validateProductAnalyticsInput(input);
    const refusal = explainProductEventRefusal(input);
    assert.equal(valid === null, refusal !== null);
    if (valid === null) refused++; else kept++;
  }), { seed: 560_003, numRuns: 2_000 });
  assert.ok(kept > 100 && refused > 100);
});

test("generated records are ASCII, hold no secret, name only known fields and survive a second pass unchanged", () => {
  const names = [
    "status", "statusCode", "error", "err", "cause", "errors", "reason", "code", "name", "type", "url", "endpoint", "rpcUrl", "host", "request",
    "response", "attempts", "details", "transaction", "transactions", "signedTransaction", "kind", "method", "count", "slot", "durationMs", "omitted",
    "sensitive", "Authorization", "API_KEY", "message", "wallet", "unlisted", "\u00e9", "__proto__", "constructor", ...secrets,
  ];
  const leaf = fc.oneof(
    fc.constantFrom<unknown>(...secrets, RPC_URL, new URL(RPC_URL), Buffer.from(SECRET.password), "ECONNRESET", "TypeError", "GET", "timeout",
      "https://rpc.example.invalid/", "rpc.example.invalid", "/health", null, undefined, true, 0, -0, 1, 429, -32_005, 1.5, NaN, 5n, Symbol("x"), () => SECRET.password,
      "\u4f60\u597d", "\ud800", REDACTED),
    fc.string(), fc.integer());
  const tree = fc.letrec<{ node: unknown }>(tie => ({
    node: fc.oneof({ depthSize: "small", withCrossShrink: true },
      leaf,
      fc.array(tie("node"), { maxLength: 18 }),
      fc.dictionary(fc.constantFrom(...names), tie("node"), { maxKeys: 6 }),
      fc.tuple(fc.string(), tie("node"), fc.dictionary(fc.constantFrom(...names), tie("node"), { maxKeys: 5 }))
        .map(([text, cause, own]) => Object.defineProperties(new TypeError(text, { cause }), Object.getOwnPropertyDescriptors(own)))),
  })).node;
  const written = new Set<string>();
  const collect = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, item] of Object.entries(value)) {
      if (!Array.isArray(value)) written.add(key);
      collect(item);
    }
  };
  fc.assert(fc.property(fc.dictionary(fc.constantFrom(...names), tree, { minKeys: 1, maxKeys: 16 }), input => {
    const { line, fields } = logged(input);
    assert.match(line, /^[\x20-\x7e]+$/);
    assertHidden(line);
    assert.equal(JSON.stringify(redactLogFields(fields)), JSON.stringify(fields));
    collect(fields);
  }), { seed: 560_004, numRuns: 1_500 });
  const known = [
    "status", "error", "cause", "errors", "reason", "code", "type", "url", "endpoint", "rpcUrl", "host", "request", "response", "attempts", "details",
    "transaction", "transactions", "kind", "method", "count", "slot", "durationMs", "omitted", "sensitive", "walletAssociation",
    "bytes", "length", "signatures", "instructions", "accounts",
  ];
  assert.deepEqual([...written].filter(name => !known.includes(name)), []);
  // Most fields came up, so the assertions above were not about empty records.
  assert.ok(written.size >= 24, "written names: " + written.size);
});

test("every literal that a record can hold is ASCII", () => {
  assert.match(readFileSync(new URL("../src/gate-log-redaction.js", import.meta.url), "utf8"), /^[\n\x20-\x7e]+$/);
});

type Gate = typeof import("../src/gate-log-redaction.js");
let copies = 0;
/** A new copy of the module. It has checked no word yet except its own field names. */
const freshGate = (): Promise<Gate> => import("../src/gate-log-redaction.js?copy=" + copies++) as Promise<Gate>;

/** The texts that were normalized while `run` worked. `detectSecret` starts with that step, and so does the lookup of a field name. */
async function scanned(run: () => unknown): Promise<string[]> {
  const seen: string[] = [];
  const native = String.prototype.normalize;
  String.prototype.normalize = function (this: string, form?: string) { seen.push(String(this)); return native.call(this, form); };
  try { await run(); } finally { String.prototype.normalize = native; }
  return seen;
}

/** The two records that the server writes for one HTTP request. */
const requestRecords = (logger: ReturnType<typeof createLogger>, durationMs = 1.5): void => {
  logger.log("info", "request.start", { method: "GET", route: "/tokens/:mint" });
  logger.log("info", "request.end", { method: "GET", route: "/tokens/:mint", status: 200, durationMs, errorCode: null, outcome: "finished" });
};

test("a listed word or a usual field name is checked for a secret shape only once", async () => {
  assert.deepEqual(await scanned(() => detectSecret("probe")), ["probe"]);
  let gate!: Gate;
  const atLoad = await scanned(async () => { gate = await freshGate(); });
  for (const name of ["route", "method", "status", "durationMs", "errorCode", "errorcode", "outcome", "rpcUrl", "walletAssociation", "tx"]) {
    assert.equal(atLoad.filter(text => text === name).length, 1, name);
  }
  // If a list ever holds such a word, the first check and all later ones hide it.
  for (const word of [SECRET.apiKey, SECRET.phrase, SECRET.base58, SECRET.hex, "GET"]) {
    for (const texts of [[word], [], []]) {
      let answer = "";
      assert.deepEqual(await scanned(() => { answer = gate.allowedWord(word, ["POST", word]); }), texts);
      assert.equal(answer, word === "GET" ? word : REDACTED);
    }
  }
  // A property planted on the shared prototype is not a remembered answer, for a word or for a field name.
  const word = ["sk", "synthetic", "planted", "key"].join("-");
  const planted = Object.prototype as Record<string, unknown>;
  try {
    planted[word] = false;
    assert.equal(gate.allowedWord(word, [word]), REDACTED);
    planted[word + "-name"] = false;
    assert.equal(JSON.stringify(gate.redactLogFields({ [word + "-name"]: 1 })), '{"omitted":1}');
  } finally { delete planted[word]; delete planted[word + "-name"]; }

  const lines: string[] = [];
  const logger = createLogger("server", { salt: "", now: () => 0, sink: line => lines.push(line) });
  requestRecords(logger);
  // What is left is the lookup of each name. No word and no name is checked again.
  assert.deepEqual(await scanned(() => requestRecords(logger)),
    ["method", "route", "method", "route", "status", "durationMs", "errorCode", "outcome"]);
  assert.deepEqual(lines.slice(2), lines.slice(0, 2));
  assert.deepEqual(JSON.parse(lines[3]!).fields,
    { method: "GET", route: "/tokens/:mint", status: 200, durationMs: 1.5, errorCode: null, outcome: "finished" });
  // Any other spelling is a caller's text. It is checked and then looked up, each time.
  for (let round = 0; round < 2; round++) {
    assert.deepEqual(await scanned(() => gate.redactLogFields({ "duration-ms": 7 })), ["duration-ms", "duration-ms"]);
  }
});

/** Every field name that the module knows, in its usual spelling. */
const USUAL_NAMES = [
  "route", "method", "errorCode", "outcome", "stage", "venue", "store", "operation", "synthetic", "kind", "commitment", "status", "statusCode",
  "count", "checkpointCount", "malformedRows", "conflicts", "rejectedRows", "attempt", "retries", "slot", "bytes", "durationMs", "timeoutMs",
  "retryAfterMs", "details", "metadata", "context", "counts", "fields", "request", "response", "attempts", "error", "err", "exception", "lastError",
  "cause", "errors", "reason", "type", "name", "code", "url", "uri", "href", "endpoint", "rpcUrl", "rpcEndpoint", "wsUrl", "baseUrl", "host",
  "hostname", "transaction", "tx", "signedTransaction", "rawTransaction", "serializedTransaction", "transactions", "wallet", "walletAddress",
  "walletAssociation", "omitted", "sensitive",
];

test("every field name in its usual spelling is checked when the module loads, and never again", async () => {
  let gate!: Gate;
  const atLoad = await scanned(async () => { gate = await freshGate(); });
  // A new field must be added to the list above, and the loop below then needs its usual spelling.
  const lower = (names: readonly string[]) => [...new Set(names.map(name => name.toLowerCase()))].sort();
  assert.deepEqual(lower(atLoad), lower(USUAL_NAMES));
  for (const name of USUAL_NAMES) {
    assert.equal(atLoad.filter(text => text === name).length, 1, name);
    // What is left is the lookup of the name.
    for (let use = 0; use < 2; use++) assert.deepEqual(await scanned(() => gate.redactLogFields({ [name]: 1 })), [name]);
  }
  // The module adds `omitted` itself when it shortens a list.
  const long = { details: Array.from({ length: 20 }, () => null) };
  assert.deepEqual(await scanned(() => gate.redactLogFields(long)), ["details", "omitted"]);
});

test("10,000 unknown words are never checked, and no caller's text stays in memory", async () => {
  const gate = await freshGate();
  const LIST = ["GET", "upstream_unavailable"];
  // A flat string, as a socket or a parser makes it.
  const unknown = (at: number, tail: string) => Buffer.from(`unlisted${at}-${SECRET.apiKey}-${tail}`).toString();
  const checked = (await scanned(() => {
    for (let at = 0; at < 10_000; at++) {
      const text = unknown(at, "value");
      assert.equal(gate.allowedWord(text, LIST), REDACTED);
      assert.deepEqual({ ...gate.redactLogFields({ method: text, kind: text, code: text, reason: text, outcome: text, route: text }) as object },
        { method: REDACTED, kind: REDACTED, code: REDACTED, reason: REDACTED, outcome: REDACTED, route: "<unmatched>" });
    }
  })).filter(text => text.includes("unlisted"));
  assert.equal(checked.length, 0);
  for (let at = 0; at < 10_000; at++) {
    assert.equal(JSON.stringify(gate.redactLogFields({ [unknown(at, "name")]: 1, count: 2 })), '{"count":2,"omitted":1}');
  }
  // A listed word that was cut from a longer text must not keep that text alive. This is its first check.
  assert.equal(gate.allowedWord(unknown(10_000, "upstream_unavailable").slice(-20), LIST), "upstream_unavailable");
  assert.deepEqual(await scanned(() => gate.allowedWord("upstream_unavailable", LIST)), []);

  const control = unknown(10_001, "control");
  let snapshot = "";
  for await (const part of getHeapSnapshot()) snapshot += part;
  const { strings } = JSON.parse(snapshot) as { strings: string[] };
  // The control shows that a text still in memory is found.
  assert.deepEqual(strings.filter(text => /^unlisted\d/.test(text)), [control]);
});

/** A small seeded generator (mulberry32). Each Node and fast-check version builds the same records with it. */
function seeded(state: number): (below: number) => number {
  return below => {
    state = state + 0x6d2b79f5 | 0;
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
    return ((mixed ^ mixed >>> 14) >>> 0) % below;
  };
}
const fullWidth = (text: string) => text.replace(/[!-~]/g, letter => String.fromCharCode(letter.charCodeAt(0) + 0xfee0));
/** At least one word of each closed list. */
const LISTED = [
  "GET", "<other>", "sendTransaction", "bad_request", "upstream_unavailable", "secret-fields-forbidden", "ECONNRESET", "ERR_INVALID_URL", "TypeError",
  "RpcError", "finished", "aborted", "persisted", "pumpfun", "all", "unknown", "event", "pipeline", "append", "history_gaps", "trade_intent", "HTTP failure",
  "confirmed", "malformed", "unexpected-field", "/tokens/:mint", "/health", "<unmatched>",
];

test("the word check agrees with the check it replaced, whichever list a word was first seen in", async () => {
  const gate = await freshGate();
  const before = (value: unknown, vocabulary: readonly string[]): string =>
    typeof value === "string" && value.length <= 256 && !detectSecret(value) && vocabulary.includes(value) ? value : REDACTED;
  const words = [...LISTED, ...secrets, ...LISTED.map(fullWidth), fullWidth(SECRET.apiKey), "__proto__", "constructor", "", "\ud800", "x".repeat(256), "x".repeat(257)];
  const pick = seeded(7_204);
  const answers = { shown: 0, listedButHidden: 0, unlisted: 0 };
  for (let at = 0; at < 20_000; at++) {
    const vocabulary = Array.from({ length: pick(12) }, () => words[pick(words.length)]!);
    const value = pick(20) === 0 ? [null, 7, [words[0]], Object(words[0])][pick(4)] : pick(2) === 0 ? vocabulary[0] : words[pick(words.length)];
    const answer = gate.allowedWord(value, vocabulary);
    assert.equal(answer, before(value, vocabulary));
    if (answer !== REDACTED) answers.shown++;
    else if (vocabulary.includes(value as string)) answers.listedButHidden++;
    else answers.unlisted++;
  }
  assert.ok(Object.values(answers).every(count => count > 500), JSON.stringify(answers));
});

/**
 * SHA-256, cut to 16 digits, of each 10,000 lines that the logger of 9c437c64c wrote for the records below. That commit
 * checked every word and name at every use. A new field or word changes a digest only if these records use it.
 * To find a different line, print the lines of its block at both commits.
 */
const LINES_BEFORE = [
  "15d942300f74950c", "90b4fbfa0626ce9c", "dd8bc2617a701216", "bd84e13460c04aae", "60dcd53a63a185e8",
  "283d79b8862e6d7a", "b8410071cd95020d", "1dea4082d23c6e11", "fc0fd8b63e21067b", "5559d5a04da0b20e",
];

test("100,000 generated records are written exactly as they were before words were remembered", () => {
  const names = [
    "route", "method", "errorCode", "outcome", "stage", "venue", "store", "operation", "synthetic", "kind", "commitment", "status", "statusCode",
    "count", "checkpointCount", "malformedRows", "conflicts", "rejectedRows", "attempt", "retries", "slot", "bytes", "durationMs", "timeoutMs",
    "retryAfterMs", "details", "metadata", "context", "counts", "fields", "request", "response", "attempts", "error", "err", "exception", "lastError",
    "cause", "errors", "reason", "type", "name", "code", "url", "uri", "href", "endpoint", "rpcUrl", "rpcEndpoint", "wsUrl", "baseUrl", "host",
    "hostname", "transaction", "tx", "signedTransaction", "rawTransaction", "serializedTransaction", "transactions", "wallet", "walletAddress",
    "walletAssociation", "omitted", "sensitive", "apiKey", "Authorization", "message", "stack", "toJSON", "unlisted", "constructor", "__proto__",
    ["sk", "key", "synthetic"].join("-"), "k".repeat(129), ...secrets,
  ];
  // The usual spelling comes up most often, as in real records.
  const spelled = names.flatMap(name => [
    name, name, name, name.toLowerCase(), name.toUpperCase(), fullWidth(name), name.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase()),
    [...name].join("-"), "\u00a0" + name + "\u200b", name + "\u0301", name.slice(1),
  ]);
  const texts = [
    ...LISTED, ...secrets, WALLET, RPC_URL, "https://rpc.example.invalid/", "rpc.example.invalid", "https://" + SECRET.bearer + ".example.invalid",
    "/tokens/" + WALLET, "get", "", "\u4f60\u597d", "\ud800", REDACTED, "x".repeat(257), ...LISTED.map(fullWidth), fullWidth(SECRET.apiKey),
  ];
  let ran = 0;
  const trap = (): string => { ran++; return SECRET.password; };
  const pick = seeded(7_205);
  const one = <T>(list: readonly T[]): T => list[pick(list.length)]!;
  const scalars = [null, undefined, true, false, 0, -0, 1, 200, 404, 599, 600, 1_006, -32_005, 1.5, NaN, Infinity, 5n, 2n ** 70n, Symbol("x"), trap];

  const named = { name: "TypeError" };
  const objects = [
    new URL(RPC_URL), Buffer.from(SECRET.password), Object(SECRET.password), new Map([[SECRET.password, 1]]), new DOMException(SECRET.password, "AbortError"),
    new Proxy({ count: 1 }, { get: trap, ownKeys: () => [trap()], getPrototypeOf: () => { trap(); return null; } }),
  ];

  const fill = (target: object, path: readonly object[], keys: number): object => {
    const inner = [...path, target];
    for (let at = 0; at < keys; at++) {
      const name = one(spelled), rare = pick(25);
      if (rare === 0) Object.defineProperty(target, name, { get: trap, set: () => undefined, enumerable: true, configurable: true });
      else if (rare > 1 && name !== "__proto__") (target as Record<string, unknown>)[name] = node(inner);
      // Defined, not assigned: a hidden field, or an own `__proto__`.
      else Object.defineProperty(target, name, { value: node(inner), enumerable: rare > 1, writable: true, configurable: true });
    }
    return target;
  };
  const node = (path: readonly object[]): unknown => {
    const kind = pick(path.length > 3 ? 12 : 16);
    if (kind < 8) return one(texts);
    if (kind < 11) return one(scalars);
    // The second choice closes a cycle.
    if (kind === 11) return pick(4) > 0 ? one(objects) : one(path);
    if (kind < 14) return fill({}, path, 1 + pick(4));
    if (kind === 14) return Array.from({ length: pick(10) === 0 ? 18 : pick(4) }, () => node(path));
    const text = one(texts), cause = node(path);
    const errors = [() => new Error(text, { cause }), () => new TypeError(text), () => new AggregateError([cause], text), () => Object.create(named) as object];
    return fill(one(errors)(), path, pick(4));
  };

  const levels = ["debug", "info", "warn", "error", SECRET.apiKey, "INFO"], events = ["request.start", "request.end", "pipeline.failure", SECRET.phrase, "request.END"];
  let line = "";
  const loggers = ["server", "runner", SECRET.bearer].map(name => createLogger(name, { salt, now: () => 0, sink: written => { line = written; } }));
  let unseen = LISTED;
  const digests: string[] = [];
  for (let block = 0; block < 10; block++) {
    const hash = createHash("sha256");
    for (let at = 0; at < 10_000; at++) {
      const input = pick(50) === 0 ? node([{}]) : fill({}, [], pick(100) === 0 ? 70 : 1 + pick(6));
      line = "";
      one(loggers).log(one(levels) as "info", one(events), input as Record<string, unknown>);
      assert.ok(line !== "" && !secrets.some(secret => line.includes(secret)));
      hash.update(line + "\n");
      unseen = unseen.filter(word => !line.includes(JSON.stringify(word)));
    }
    digests.push(hash.digest("hex").slice(0, 16));
  }
  assert.equal(ran, 0);
  assert.deepEqual(unseen, [], "each listed word was written at least once");
  assert.deepEqual(digests, LINES_BEFORE);
});

test("half of all requests spend less than 60 microseconds on their two log records", () => {
  let written = 0;
  const logger = createLogger("server", { salt: "", sink: () => { written++; } });
  const times: bigint[] = [];
  for (let at = 0; at < 6_000; at++) {
    const started = process.hrtime.bigint();
    requestRecords(logger, at);
    // The first requests only warm up the code.
    if (at >= 3_000) times.push(process.hrtime.bigint() - started);
  }
  assert.equal(written, 12_000);
  const p50 = times.sort((a, b) => Number(a - b))[times.length / 2]!;
  assert.ok(p50 < 60_000n, "p50 was " + p50 + " ns");
});
