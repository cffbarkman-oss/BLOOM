import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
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
