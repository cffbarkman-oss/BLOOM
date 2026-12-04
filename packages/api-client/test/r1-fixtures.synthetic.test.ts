import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { schemaProblems, type Schema } from "../src/index.js";

interface ResponseShape {
  readonly content: Record<string, { readonly schema: Schema }>;
}
interface R1Operation {
  readonly responses: Record<string, ResponseShape>;
}
interface Document {
  readonly paths: Record<string, { readonly get?: R1Operation }>;
  readonly components: { readonly schemas: Record<string, Schema> };
}
interface Fixture {
  readonly screen: string;
  readonly mode: string;
  readonly synthetic: true;
  readonly state: string;
  readonly freshness: string;
  readonly action: "blocked";
  readonly data: unknown;
}
const root = new URL("../../../../docs/fixtures/r1/", import.meta.url);
const document = JSON.parse(readFileSync(new URL("../../../../docs/openapi.json", import.meta.url), "utf8")) as Document;
const routes = {
  "R1-01": "/v1/views/r1/discovery",
  "R1-02": "/v1/views/r1/studio/{projectId}",
  "R1-03": "/v1/views/r1/project/{projectId}",
  "R1-04": "/v1/views/r1/quote-review/{projectId}",
  "R1-05": "/v1/views/r1/activity/{projectId}",
  "R1-06": "/v1/views/r1/lifecycle/{projectId}",
  "R1-07": "/v1/views/r1/claims/{projectId}",
  "R1-08": "/v1/views/r1/account",
  "R1-09": "/v1/views/r1/community/{projectId}",
  "R1-10": "/v1/views/r1/support",
} as const;
const requiredStates = ["loading", "empty", "partial", "stale", "blocked", "error", "frontier-pending"] as const;
const observedScreens = ["R1-01"] as const;

function load(screen: keyof typeof routes, state: string): Fixture {
  return JSON.parse(readFileSync(new URL(screen.toLowerCase() + "." + state + ".synthetic.json", root), "utf8")) as Fixture;
}
function schema(screen: keyof typeof routes): Schema {
  const result = document.paths[routes[screen]]?.get?.responses["200"]?.content["application/json"]?.schema;
  assert.ok(result, screen + " must have a JSON success response contract");
  return result;
}
function walk(value: unknown, visit: (object: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
  } else if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    visit(object);
    for (const item of Object.values(object)) walk(item, visit);
  }
}

test("R1 fixture inventory covers each required screen state and matches the generated response contract", () => {
  const expected: string[] = [];
  for (const screen of Object.keys(routes) as (keyof typeof routes)[]) {
    const states: string[] = [...requiredStates];
    if ((observedScreens as readonly string[]).includes(screen)) states.push("observed");
    for (const state of states) {
      const label = screen + "." + state;
      expected.push(label.toLowerCase() + ".synthetic.json");
      const fixture = load(screen, state);
      assert.equal(fixture.synthetic, true, label);
      assert.equal(fixture.screen, screen, label);
      assert.equal(fixture.state, state, label);
      assert.equal(fixture.action, "blocked", label);
      assert.equal(fixture.freshness, state === "stale" ? "stale" : "not-established", label);
      assert.deepEqual(schemaProblems(schema(screen), fixture, document.components.schemas), [], label);
    }
  }
  assert.deepEqual(readdirSync(root).sort(), expected.sort(), "missing or unregistered fixture file");
});

test("R1 fixtures preserve unknown evidence and exact frontier denial shapes", () => {
  for (const screen of Object.keys(routes) as (keyof typeof routes)[]) {
    for (const state of requiredStates) {
      walk(load(screen, state), object => {
        if (Object.hasOwn(object, "coverage") && (object.state === "unknown" || object.state === "unavailable")) {
          assert.equal(object.value, null);
          assert.equal(object.coverage, "unknown");
        }
        if (object.status === "frontier-pending") {
          assert.deepEqual(Object.keys(object).sort(), ["item", "status"]);
          assert.match(String(object.item), /^F(?:[1-9]|1[0-7])$/);
        }
        if (Object.hasOwn(object, "units")) {
          assert.match(String(object.units), /^-?(?:0|[1-9][0-9]*)$/);
          assert.equal(typeof object.units, "string");
          const asset = object.asset as Record<string, unknown> | undefined;
          assert.equal(typeof asset?.chain, "string");
          assert.ok(Number.isSafeInteger(asset?.decimals));
          assert.ok(asset?.assetId || asset?.projectId);
        }
        for (const field of ["privateKey", "seedPhrase", "signedTransaction", "accountId", "beneficiaryId", "principalId"]) {
          assert.ok(!Object.hasOwn(object, field), screen + " must not include private identity or credential fields");
        }
      });
    }
  }
});

test("R1 fixture contract rejects added numeric money and effect-enabled fields", () => {
  for (const screen of Object.keys(routes) as (keyof typeof routes)[]) {
    const fixture = load(screen, "frontier-pending");
    assert.notEqual(schemaProblems(schema(screen), { ...fixture, action: "enabled" }, document.components.schemas).length, 0);
    assert.notEqual(schemaProblems(schema(screen), { ...fixture, total: 0 }, document.components.schemas).length, 0);
    if (fixture.data !== null && typeof fixture.data === "object") {
      assert.notEqual(schemaProblems(schema(screen), { ...fixture, data: { ...fixture.data, total: 0 } }, document.components.schemas).length, 0);
    }
  }
});

test("R1 fixture state changes retain the original observations and required disclosure headings", () => {
  for (const screen of Object.keys(routes) as (keyof typeof routes)[]) {
    assert.deepEqual(load(screen, "stale").data, load(screen, "partial").data, screen + " stale fixture must retain original observation");
  }
  for (const screen of ["R1-02", "R1-03"] as const) {
    for (const state of requiredStates) {
      const data = load(screen, state).data as { disclosures: { regions: string[] } };
      assert.deepEqual(data.disclosures.regions, ["identity", "warnings", "authority", "fees"]);
    }
  }
});

test("R1 quote and claim fixture states never provide a numeric amount, quote term or claim entitlement", () => {
  for (const state of requiredStates) {
    const quote = load("R1-04", state).data as { minimumReceipt: unknown; totalPotentialDebit: unknown; waterfall: Record<string, unknown>; consent: unknown };
    const f3 = { status: "frontier-pending", item: "F3" };
    assert.deepEqual(quote.minimumReceipt, f3);
    assert.deepEqual(quote.totalPotentialDebit, f3);
    assert.deepEqual(quote.consent, f3);
    assert.deepEqual(Object.keys(quote.waterfall).sort(), ["service", "creator", "restrictedSupport", "venueOrLp", "provider", "gas", "bridge", "spreadOrImpact", "financing"].sort());
    for (const term of Object.values(quote.waterfall)) assert.deepEqual(term, f3);
    const claim = load("R1-07", state).data as Record<string, unknown>;
    const f5 = { status: "frontier-pending", item: "F5" };
    for (const field of ["asset", "accrued", "owed", "claimable", "claimCharge", "payout", "eligibility", "reconciledDischarge"]) {
      assert.deepEqual(claim[field], f5, field + " is not a qualified observation");
    }
    for (const screen of ["R1-04", "R1-07"] as const) {
      walk(load(screen, state).data, object => assert.ok(!Object.hasOwn(object, "units"), screen + " carries no monetary quantities"));
    }
  }
});
