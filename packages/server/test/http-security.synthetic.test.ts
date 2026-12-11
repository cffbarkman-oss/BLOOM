import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderHtmlPage, type PageHtmlView } from "@bark/tokenpage";
import { createHttpSecurity, type HttpSecurityOptions } from "../src/http-security.js";

const ORIGIN = "https://synthetic.example";
const OTHER_ORIGIN = "https://other.example";
const view: PageHtmlView & { readonly synthetic: true } = {
  synthetic: true,
  mint: "synthetic-mint",
  facts: [],
  risks: [],
  missing: [],
  svg: null,
  store: "synthetic store",
  generatedAt: "2026-12-06T00:00:00.000Z",
};

test("security defaults deny cross-origin reads and emit restrictive response headers", () => {
  const headers = createHttpSecurity().headers(ORIGIN);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["cross-origin-resource-policy"], "same-origin");
  assert.match(headers["permissions-policy"]!, /camera=\(\)/);
  assert.match(headers["permissions-policy"]!, /geolocation=\(\)/);
  assert.match(headers["permissions-policy"]!, /microphone=\(\)/);
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers.vary, "Origin");
  assert.equal(headers["access-control-allow-origin"], undefined);
  assert.equal(headers["access-control-allow-credentials"], undefined);
  assert.equal(headers["strict-transport-security"], undefined);
});

test("static document CSP permits the unmodified stylesheet by hash only", () => {
  const body = renderHtmlPage(view);
  const styles = [...body.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  assert.equal(styles.length, 1);
  const hash = createHash("sha256").update(styles[0]![1]!).digest("base64");
  const policy = createHttpSecurity().headers()["content-security-policy"]!;
  const directives = new Set(policy.split("; "));
  for (const name of ["default-src", "script-src", "object-src", "base-uri", "form-action", "frame-ancestors"]) {
    assert.ok(directives.has(name + " 'none'"));
  }
  assert.ok(directives.has("style-src 'sha256-" + hash + "'"));
  assert.equal(policy.includes("unsafe-inline"), false);
  assert.equal(policy.includes("unsafe-eval"), false);
});

test("HSTS is explicit host configuration only", () => {
  const options = { tlsTerminated: true };
  const security = createHttpSecurity(options);
  options.tlsTerminated = false;
  assert.equal(security.headers()["strict-transport-security"], "max-age=31536000");
  assert.equal(createHttpSecurity({ tlsTerminated: false }).headers()["strict-transport-security"], undefined);
});

test("only exact configured origins get CORS and credentials are explicit", () => {
  const options = { cors: { allowedOrigins: [ORIGIN], credentials: true } };
  const security = createHttpSecurity(options);
  options.cors.allowedOrigins.push(OTHER_ORIGIN);
  const allowed = security.headers(ORIGIN);
  assert.equal(allowed["access-control-allow-origin"], ORIGIN);
  assert.equal(allowed["access-control-allow-credentials"], "true");
  assert.match(allowed["access-control-expose-headers"]!, /RateLimit-Remaining/);
  for (const origin of [OTHER_ORIGIN, ORIGIN + "/", "null", "*", undefined]) {
    const denied = security.headers(origin);
    assert.equal(denied["access-control-allow-origin"], undefined);
    assert.equal(denied["access-control-allow-credentials"], undefined);
    assert.equal(denied.vary, "Origin");
  }
  assert.equal(createHttpSecurity({ cors: { allowedOrigins: [ORIGIN] } })
    .headers(ORIGIN)["access-control-allow-credentials"], undefined);
});

test("noncanonical, wildcard and malformed origin configurations are rejected", () => {
  for (const allowedOrigin of ["*", "null", "https://*.example", "https://synthetic.example/", "https://synthetic.example/path", "file://"]) {
    for (const credentials of [true, false]) {
      assert.throws(() => createHttpSecurity({ cors: { allowedOrigins: [allowedOrigin], credentials } }), /invalid HTTP CORS configuration/);
    }
  }
  for (const options of [
    { tlsTerminated: "true" },
    { cors: { allowedOrigins: ORIGIN } },
    { cors: { allowedOrigins: [ORIGIN], credentials: "true" } },
  ]) {
    assert.throws(() => createHttpSecurity(options as unknown as HttpSecurityOptions), /invalid HTTP/);
  }
});

test("CORS preflight grants only configured origins, route methods and admitted header names", () => {
  const security = createHttpSecurity({ cors: { allowedOrigins: [ORIGIN] } });
  const accepted = security.preflight(ORIGIN, "POST", "Authorization, Content-Type, idempotency-key", ["POST"]);
  assert.equal(accepted?.["access-control-allow-origin"], ORIGIN);
  assert.equal(accepted?.["access-control-allow-methods"], "POST");
  assert.equal(accepted?.["access-control-allow-headers"], "authorization, content-type, idempotency-key");
  assert.equal(accepted?.vary, "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
  assert.equal(accepted?.["cache-control"], "no-store");
  assert.equal(security.preflight(OTHER_ORIGIN, "POST", undefined, ["POST"]), null);
  assert.equal(security.preflight(ORIGIN, undefined, undefined, ["GET"]), null);
  assert.equal(security.preflight(ORIGIN, "POST", undefined, ["GET"]), null);
  assert.equal(security.preflight(ORIGIN, "GET", "x-unconfigured", ["GET"]), null);
  assert.equal(security.preflight(ORIGIN, "GET", undefined, []) , null);
  assert.equal(security.preflight(ORIGIN, "GET", undefined, ["GET"])?.["access-control-allow-headers"], undefined);
});
