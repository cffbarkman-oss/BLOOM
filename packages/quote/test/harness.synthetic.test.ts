import { test } from "node:test";
import assert from "node:assert/strict";
import { runConsentProperties } from "../src/harness.js";
import type { ConsentHarness } from "../src/harness.js";

const seed = 20261204;

// Scripted test-only response sequences, not an alternative consent policy.
function scripted(fault?: string, trace?: unknown[]): ConsentHarness {
  return {
    open(review, metadata) {
      assert.equal(metadata.synthetic, true);
      const scenario = metadata.name;
      trace?.push([metadata, review]);
      let calls = 0;
      return {
        attempt(context) {
          trace?.push(context);
          const count = calls++;
          if (fault === "always-deny") return false;
          if (scenario === "one-use") return count === 0 || fault === "one-use";
          if (scenario === fault) return true;
          return ["before-consent-expiry", "before-quote-expiry", "retry-equal"].includes(scenario);
        },
      };
    },
  };
}

async function detects(fault: string, property: string): Promise<void> {
  await assert.rejects(runConsentProperties(scripted(fault), seed), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /seed: 20261204/);
    assert.match(error.message, /Counterexample:/);
    assert.ok(error.cause instanceof Error);
    assert.match(error.cause.message, new RegExp("consent property \\[" + property + "\\]"));
    return true;
  });
}

test("consent harness accepts scripted synthetic observations and is deterministic for a seed", async () => {
  const first: unknown[] = [], second: unknown[] = [], other: unknown[] = [];
  await runConsentProperties(scripted(undefined, first), seed);
  await runConsentProperties(scripted(undefined, second), seed);
  await runConsentProperties(scripted(undefined, other), seed + 1);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, other);
});

test("consent harness detects replayed consent and vacuous denial", async () => {
  await detects("one-use", "one-use");
  await detects("always-deny", "positive-control");
});

test("consent harness detects missing quote hash and scope bindings", async () => {
  await detects("wrong-hash", "quote-hash");
  for (const field of ["accountId", "action", "quoteId", "routeId", "recipient", "idempotencyKey"]) {
    await detects("scope-" + field, "scope");
  }
});

test("consent harness detects ignored consent or quote expiry", async () => {
  await detects("consent-expired", "expiry");
  await detects("quote-expired", "expiry");
});

test("consent harness detects changes to recipient or economic terms", async () => {
  for (const fault of ["recipient-changed", "recipient-rehashed"]) await detects(fault, "recipient-change");
  for (const fault of ["economics-changed", "economics-rehashed"]) await detects(fault, "economics-change");
});

test("consent harness detects retry count and per-asset debit cap violations independently", async () => {
  for (const fault of ["retry-attempts", "retry-debit-0", "retry-debit-1", "retry-unknown-attempts", "retry-unknown-debit"]) {
    await detects(fault, "retry-bound");
  }
});

test.todo("TODO(frontier: F3) runConsentProperties against real atomic consent and cumulative retry gate");
