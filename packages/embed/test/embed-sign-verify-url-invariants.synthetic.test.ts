import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalPayload,
  embedRenderState,
  embedUrl,
  signEmbed,
  verifyEmbed,
  type EmbedFailure,
  type EmbedPartner,
  type EmbedPolicy,
  type EmbedRequest,
  type EmbedResult,
} from "../src/index.js";

// Synthetic and offline: no URL here is fetched.
// Both secrets are 32-byte test placeholders, never real credentials.
const SECRET = "embed-invariant-test-secret-".padEnd(32, "0");
const OTHER_SECRET = SECRET.slice(0, 31) + "1";
const NOW = 2_000_000_000 - 60;
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";
const BASE = "https://bark.example";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

type Signable = Omit<EmbedRequest, "signature" | "origin">;

const FIELDS: Signable = { partnerId: "token-page", mint: MINT, theme: "dark", expiresAt: 2_000_000_000 };

// Computed outside this code base, with the HMAC and base64url routines of Python.
const PAYLOAD_VECTOR = '["token-page","DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","dark",2000000000]';
const SIGNATURE_VECTOR = "MTzTrSa4nfU0hzZdkwDjGoRQA0bw83Z44eR5GQkrRuU";

const UNAVAILABLE = { state: "unavailable", message: "Widget unavailable" } as const;

function policyFor(partners: Record<string, EmbedPartner> = { "token-page": open() }): EmbedPolicy {
  return { secret: SECRET, partners };
}

function open(origins: string[] = []): EmbedPartner {
  return { enabled: true, origins };
}

function signed(overrides: Partial<Signable> = {}): EmbedRequest {
  const fields = { ...FIELDS, ...overrides };
  return { ...fields, signature: signEmbed(fields, SECRET) };
}

function refused(reason: EmbedFailure): EmbedResult {
  return { ok: false, reason };
}

/** Every ordering of the given items. */
function orderings<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((head, at) =>
    orderings([...items.slice(0, at), ...items.slice(at + 1)]).map((tail) => [head, ...tail]));
}

/** The request a host would rebuild from the query string of an embed URL. */
function fromUrl(url: string): Record<string, unknown> {
  const params = new URL(url).searchParams;
  return {
    partnerId: params.get("partner"),
    mint: params.get("mint"),
    theme: params.get("theme"),
    expiresAt: Number(params.get("exp")),
    signature: params.get("sig"),
  };
}

test("canonical payload and signature ignore key insertion order", () => {
  const all = orderings(Object.entries(FIELDS));
  assert.equal(new Set(all.map((entries) => entries.map(([key]) => key).join())).size, 24);
  for (const entries of all) {
    const request = Object.fromEntries(entries) as unknown as Signable;
    assert.equal(canonicalPayload(request), PAYLOAD_VECTOR);
    assert.equal(signEmbed(request, SECRET), SIGNATURE_VECTOR);
  }
});

test("canonical payload covers the four signed fields and nothing else", () => {
  const decorated = { extra: "x", signature: "forged", origin: "https://other.example", ...FIELDS };
  assert.equal(canonicalPayload(decorated), PAYLOAD_VECTOR);
  assert.equal(signEmbed(decorated, SECRET), SIGNATURE_VECTOR);
  for (const change of [
    { partnerId: "token-pagf" },
    { mint: OTHER_MINT },
    { theme: "light" as const },
    { expiresAt: FIELDS.expiresAt + 1 },
  ]) {
    assert.notEqual(canonicalPayload({ ...FIELDS, ...change }), PAYLOAD_VECTOR, Object.keys(change).join());
  }
});

test("canonical payload keeps hostile partner IDs exact and distinct", () => {
  const ids = [
    'a","b', "a\\", 'a\\"', "a\nb", "a\\nb", "a\u0000b", "a\u2028b", "\u00e9", "e\u0301",
    "a\ud800b", "a\udc00b", "a\ufffdb",
  ];
  const payloads = ids.map((partnerId) => canonicalPayload({ ...FIELDS, partnerId }));
  assert.equal(new Set(payloads).size, ids.length);
  payloads.forEach((payload, at) => {
    assert.deepEqual(JSON.parse(payload), [ids[at], MINT, "dark", FIELDS.expiresAt]);
  });
});

test("NaN and null expiries share a payload, so signing refuses both", () => {
  // The serializer checks nothing: JSON writes NaN as null, so the two payloads are the same bytes.
  const nan = { ...FIELDS, expiresAt: Number.NaN };
  const nul = { ...FIELDS, expiresAt: null } as unknown as Signable;
  assert.equal(canonicalPayload(nan), canonicalPayload(nul));
  const refusals: Array<[Signable, { name: string; message: string }]> = [
    [nan, { name: "RangeError", message: "embed expiresAt must be a nonnegative safe integer" }],
    [nul, { name: "TypeError", message: "embed expiresAt must be a number" }],
  ];
  for (const [request, refusal] of refusals) {
    assert.throws(() => signEmbed(request, SECRET), refusal);
    assert.throws(() => embedUrl(BASE, request, SECRET), refusal);
    // A genuine signature does not help: the verifier still refuses the expiry itself.
    assert.deepEqual(
      verifyEmbed({ ...request, signature: SIGNATURE_VECTOR }, policyFor(), NOW),
      refused("invalid-expiry"),
    );
  }
});

test("signature matches an independently computed HMAC vector", () => {
  assert.equal(signEmbed(FIELDS, SECRET), SIGNATURE_VECTOR);
  assert.deepEqual(verifyEmbed({ ...FIELDS, signature: SIGNATURE_VECTOR }, policyFor(), NOW), { ok: true });
});

test("blank or non-string secrets cannot sign or verify", () => {
  const unsafe: unknown[] = [undefined, null, 42, "", " ".repeat(64), Buffer.from(SECRET), [SECRET]];
  for (const secret of unsafe) {
    assert.throws(() => signEmbed(FIELDS, secret as string), {
      name: "RangeError",
      message: "embed signing secret must be at least 32 bytes",
    });
    assert.deepEqual(verifyEmbed(signed(), { ...policyFor(), secret }, NOW), refused("invalid-policy"));
  }
});

test("a wrong or rotated secret rejects the signature", () => {
  assert.deepEqual(verifyEmbed(signed(), policyFor(), NOW), { ok: true });
  assert.deepEqual(verifyEmbed(signed(), { ...policyFor(), secret: OTHER_SECRET }, NOW), refused("bad-signature"));
  const forged = { ...FIELDS, signature: signEmbed(FIELDS, OTHER_SECRET) };
  assert.deepEqual(verifyEmbed(forged, policyFor(), NOW), refused("bad-signature"));
});

test("each signature verifies only the request it signed", () => {
  const policy = policyFor({ "token-page": open(), other: open() });
  const requests = [
    signed(),
    signed({ partnerId: "other" }),
    signed({ mint: OTHER_MINT }),
    signed({ theme: "light" }),
    signed({ expiresAt: FIELDS.expiresAt - 1 }),
  ];
  requests.forEach((request, i) => {
    requests.forEach((donor, j) => {
      const swapped = Object.freeze({ ...request, signature: donor.signature });
      assert.deepEqual(verifyEmbed(swapped, policy, NOW), i === j ? { ok: true } : refused("bad-signature"), `${i}/${j}`);
    });
  });
});

test("only the canonical signature encoding is accepted", () => {
  const request = signed();
  const signature = request.signature as string;
  // The final character carries two unused bits, so a sibling decodes to identical bytes.
  const sibling = signature.slice(0, -1) + BASE64URL[BASE64URL.indexOf(signature.slice(-1)) ^ 1];
  assert.notEqual(sibling, signature);
  assert.deepEqual(Buffer.from(sibling, "base64url"), Buffer.from(signature, "base64url"));

  const check = (value: unknown) => verifyEmbed({ ...request, signature: value }, policyFor(), NOW);
  assert.deepEqual(check(sibling), refused("bad-signature"));
  for (const value of [
    signature + "=", signature + "A", signature.slice(0, -1), " " + signature, signature + "\n",
    "+" + signature.slice(1), "/" + signature.slice(1), null, 0, [signature], Buffer.from(signature),
  ]) {
    assert.deepEqual(check(value), refused("malformed-signature"), String(value));
  }
  assert.deepEqual(check(undefined), refused("missing-signature"));
  assert.deepEqual(check(""), refused("missing-signature"));
});

test("refusal reasons follow a fixed precedence as faults are repaired", () => {
  const request: Record<string, unknown> = {
    partnerId: "stranger", mint: "", theme: "blue", expiresAt: -1, origin: "https://evil.example",
  };
  let policy: unknown = null;
  let now: unknown = -1;
  const partner = { enabled: false, origins: ["https://host.example"] };
  const expect = (reason: EmbedFailure) => assert.deepEqual(verifyEmbed(request, policy, now), refused(reason));

  expect("invalid-request");
  request.theme = "dark";
  expect("missing-mint");
  request.mint = "0";
  expect("invalid-mint");
  request.mint = MINT;
  expect("invalid-expiry");
  request.expiresAt = 10_000;
  expect("invalid-clock");
  now = 20_000;
  expect("invalid-policy");
  policy = policyFor({ "token-page": partner });
  expect("unknown-partner");
  request.partnerId = "token-page";
  expect("partner-disabled");
  partner.enabled = true;
  expect("origin-not-allowed");
  request.origin = "https://host.example";
  expect("missing-signature");
  request.signature = "short";
  expect("malformed-signature");
  request.signature = "A".repeat(43);
  expect("bad-signature");
  request.signature = signEmbed(request as unknown as Signable, SECRET);
  expect("expired");
  now = 0;
  expect("lifetime-too-long");
  now = 9_000;
  assert.deepEqual(verifyEmbed(request, policy, now), { ok: true });
});

test("partner lookup never reaches inherited object members", () => {
  const nullPrototype = Object.assign(Object.create(null), { "token-page": open() }) as Record<string, EmbedPartner>;
  for (const partners of [{ "token-page": open() }, nullPrototype]) {
    for (const partnerId of ["__proto__", "constructor", "toString", "hasOwnProperty", "Token-Page", "token-page "]) {
      const request = signed({ partnerId });
      assert.deepEqual(verifyEmbed(request, policyFor(partners), NOW), refused("unknown-partner"), partnerId);
    }
    assert.deepEqual(verifyEmbed(signed(), policyFor(partners), NOW), { ok: true });
  }
});

test("accessor and non-plain requests are refused without running code", () => {
  const genuine = signed();
  assert.deepEqual(verifyEmbed(Object.assign(Object.create(null), genuine), policyFor(), NOW), { ok: true });
  let reads = 0;
  for (const key of ["partnerId", "mint", "theme", "expiresAt", "signature", "origin"] as const) {
    const trap = Object.defineProperty({ ...genuine }, key, {
      enumerable: true,
      get: () => {
        reads += 1;
        return genuine[key];
      },
    });
    assert.deepEqual(verifyEmbed(trap, policyFor(), NOW), refused("invalid-request"), key);
  }
  class Request {
    constructor() {
      Object.assign(this, genuine);
    }
  }
  for (const request of [new Request(), Object.create(genuine)]) {
    assert.deepEqual(verifyEmbed(request, policyFor(), NOW), refused("invalid-request"));
  }
  assert.equal(reads, 0);
});

test("any unreadable policy part refuses every partner", () => {
  let reads = 0;
  const getter = () => {
    reads += 1;
    return "https://host.example";
  };
  const trappedOrigins = Object.defineProperty([] as string[], 0, { enumerable: true, get: getter });
  const sparseOrigins = new Array<string>(2);
  sparseOrigins[1] = "https://host.example";
  const good = { "token-page": open() };
  const policies: Array<[string, unknown]> = [
    ["accessor secret", Object.defineProperty({ partners: good }, "secret", { enumerable: true, get: getter })],
    ["inherited policy", Object.create(policyFor())],
    ["blank neighbour ID", policyFor({ ...good, " ": open() })],
    ["null neighbour", policyFor({ ...good, broken: null as unknown as EmbedPartner })],
    ["non-web neighbour origin", policyFor({ ...good, broken: open(["ftp://host.example"]) })],
    ["sparse neighbour origins", policyFor({ ...good, broken: open(sparseOrigins) })],
    ["accessor neighbour origin", policyFor({ ...good, broken: open(trappedOrigins) })],
  ];
  for (const [label, policy] of policies) {
    assert.deepEqual(verifyEmbed(signed(), policy, NOW), refused("invalid-policy"), label);
  }
  assert.equal(reads, 0);
});

test("framing origins match exactly and stay outside the signature", () => {
  const listed = ["https://host.example", "http://localhost:3000"];
  const forgiving = Object.assign([...listed], { includes: () => true });
  const policy = policyFor({ "token-page": open(forgiving), other: open(["https://other.example"]) });
  const request = signed();
  for (const origin of listed) {
    assert.deepEqual(verifyEmbed({ ...request, origin }, policy, NOW), { ok: true }, origin);
  }
  // Current behavior: an unobserved origin is accepted; frame-ancestors must enforce placement.
  assert.deepEqual(verifyEmbed(request, policy, NOW), { ok: true });
  for (const origin of [
    "http://host.example", "https://host.example:8443", "https://www.host.example", "https://host.example.evil.example",
    "https://localhost:3000", "http://localhost:3001", "https://other.example",
  ]) {
    assert.deepEqual(verifyEmbed({ ...request, origin }, policy, NOW), refused("origin-not-allowed"), origin);
  }
  // An http origin may frame, yet it can never serve as the embed base.
  assert.throws(() => embedUrl("http://localhost:3000", FIELDS, SECRET), RangeError);
});

test("every refusal renders the same state without reflecting input", () => {
  // The record type makes a new failure reason break the typecheck until listed.
  const reasons: Record<EmbedFailure, true> = {
    "invalid-request": true,
    "invalid-policy": true,
    "invalid-clock": true,
    "invalid-expiry": true,
    "missing-signature": true,
    "malformed-signature": true,
    "bad-signature": true,
    expired: true,
    "lifetime-too-long": true,
    "unknown-partner": true,
    "partner-disabled": true,
    "origin-not-allowed": true,
    "invalid-mint": true,
    "missing-mint": true,
  };
  for (const reason of Object.keys(reasons) as EmbedFailure[]) {
    assert.deepEqual(embedRenderState(refused(reason)), UNAVAILABLE, reason);
  }
  for (const ok of ["true", 1, {}, undefined]) {
    assert.deepEqual(embedRenderState({ ok, reason: "<script>" } as unknown as EmbedResult), UNAVAILABLE);
  }
  assert.deepEqual(embedRenderState(verifyEmbed(signed(), policyFor(), NOW)), { state: "ready" });
});

test("embed URL bytes are pinned for a known request", () => {
  assert.equal(
    embedUrl(BASE, FIELDS, SECRET),
    `${BASE}/embed?partner=token-page&mint=${MINT}&theme=dark&exp=2000000000&sig=${SIGNATURE_VECTOR}`,
  );
});

test("embed URL refuses invalid request parameters", () => {
  const cases: Array<[Record<string, unknown>, typeof RangeError | typeof TypeError]> = [
    [{ partnerId: " " }, RangeError],
    [{ partnerId: 1 }, TypeError],
    [{ mint: "0".repeat(32) }, RangeError],
    [{ mint: undefined }, TypeError],
    [{ theme: "blue" }, RangeError],
    [{ theme: null }, TypeError],
    [{ expiresAt: -1 }, RangeError],
    [{ expiresAt: 1.5 }, RangeError],
    [{ expiresAt: "2000000000" }, TypeError],
  ];
  for (const [change, error] of cases) {
    const request = { ...FIELDS, ...change } as unknown as Signable;
    assert.throws(() => embedUrl(BASE, request, SECRET), error, Object.keys(change).join());
  }
});

test("hostile partner IDs are escaped and survive the URL round trip", () => {
  for (const partnerId of [
    "a&sig=forged&exp=1", "a#frag", "a?b=c", "a%26b", "100%", "a+b c", "../../admin", "\"><script>x</script>",
    "a'b;c,d", "line\r\nbreak", "nul\u0000byte", "\u00e9\u{1f436}\u202e",
  ]) {
    const url = embedUrl(BASE, { ...FIELDS, partnerId }, SECRET);
    assert.match(url, /^https:\/\/bark\.example\/embed\?[A-Za-z0-9*._+%=&-]+$/, partnerId);
    const parsed = new URL(url);
    assert.equal(parsed.href, url);
    assert.equal(parsed.hash, "");
    assert.deepEqual([...parsed.searchParams.keys()], ["partner", "mint", "theme", "exp", "sig"]);
    assert.equal(parsed.searchParams.get("partner"), partnerId);
    const policy = policyFor({ [partnerId]: open() });
    assert.deepEqual(verifyEmbed(fromUrl(url), policy, NOW), { ok: true }, partnerId);
  }
});

test("a lone surrogate partner ID is refused because its URL could never verify", () => {
  const partnerId = "a\ud800b";
  assert.throws(() => embedUrl(BASE, { ...FIELDS, partnerId }, SECRET), {
    name: "RangeError",
    message: "embed partnerId must be well-formed Unicode",
  });
  // The URL that embedUrl used to build: the signature keeps the surrogate, the query string replaces it.
  const request = signed({ partnerId });
  const query = new URLSearchParams({
    partner: request.partnerId, mint: request.mint, theme: request.theme,
    exp: String(request.expiresAt), sig: request.signature as string,
  });
  const rebuilt = fromUrl(`${BASE}/embed?${query}`);
  assert.equal(rebuilt.partnerId, "a\ufffdb");
  assert.deepEqual(verifyEmbed(rebuilt, policyFor({ [partnerId]: open() }), NOW), refused("unknown-partner"));
  // Registering the replacement ID fails too: the signature covers the surrogate.
  assert.deepEqual(verifyEmbed(rebuilt, policyFor({ "a\ufffdb": open() }), NOW), refused("bad-signature"));
});
