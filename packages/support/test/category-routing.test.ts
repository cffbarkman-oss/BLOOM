import assert from "node:assert/strict";
import { test } from "node:test";
import { CASE_ROUTING_CATEGORIES, routingCategoryForCase } from "../src/category-routing.js";
import { ROUTING_CATEGORIES, RoutingError, SupportRouting } from "../src/routing.js";
import { CASE_CATEGORIES } from "../src/types.js";

// Rows of docs/bark/engineering/support/SPEC.md section 1.2, copied by hand.
const SPEC_ROWS = [
  ["trading", "wallet"],
  ["launch", "wallet"],
  ["claims", "claims"],
  ["account", "account"],
  ["moderation", "abuse"],
] as const;

const invalid = (error: unknown) =>
  error instanceof RoutingError && error.code === "invalid" && error.message === "Invalid support routing data";

for (const [caseCategory, routingCategory] of SPEC_ROWS) {
  test(`spec row: case ${caseCategory} routes as ${routingCategory}`, () => {
    assert.equal(routingCategoryForCase(caseCategory), routingCategory);
    assert.equal(CASE_ROUTING_CATEGORIES[caseCategory], routingCategory);
  });
}

test("the table holds exactly the spec rows, one per case category", () => {
  assert.deepEqual(Object.entries(CASE_ROUTING_CATEGORIES), SPEC_ROWS.map(([from, to]) => [from, to]));
  assert.deepEqual(Object.keys(CASE_ROUTING_CATEGORIES).sort(), [...CASE_CATEGORIES].sort());
  for (const to of Object.values(CASE_ROUTING_CATEGORIES)) assert.ok(ROUTING_CATEGORIES.includes(to));
});

test("fees is never derived from any case category", () => {
  assert.ok(ROUTING_CATEGORIES.includes("fees"), "fees must still exist for manual routing");
  for (const category of CASE_CATEGORIES) assert.notEqual(routingCategoryForCase(category), "fees");
  assert.ok(!Object.values(CASE_ROUTING_CATEGORIES).includes("fees" as never));
  assert.throws(() => routingCategoryForCase("fees"), invalid);
});

test("the table is frozen and cannot be changed at runtime", () => {
  assert.ok(Object.isFrozen(CASE_ROUTING_CATEGORIES));
  const table = CASE_ROUTING_CATEGORIES as unknown as Record<string, string>;
  assert.throws(() => { table.trading = "fees"; }, TypeError);
  assert.throws(() => { table.extra = "fees"; }, TypeError);
  assert.throws(() => { delete table.claims; }, TypeError);
  assert.equal(Reflect.defineProperty(table, "launch", { value: "fees" }), false);
  assert.equal(Reflect.setPrototypeOf(table, { trading: "fees" }), false);
  assert.equal(routingCategoryForCase("trading"), "wallet");
  assert.equal(routingCategoryForCase("launch"), "wallet");
});

test("unknown, misspelt and inherited names are refused", () => {
  for (const name of [
    "", "Trading", "TRADING", " trading", "trading ", "trading\u0000", "tradin", "wallet", "abuse",
    "moderation\n", "claim", "__proto__", "constructor", "toString", "hasOwnProperty", "valueOf",
  ]) assert.throws(() => routingCategoryForCase(name), invalid, JSON.stringify(name));
});

test("non-string input is refused, boxed strings included", () => {
  for (const value of [
    undefined, null, 0, 1, Number.NaN, true, 0n, Symbol("trading"), {}, [], ["trading"],
    { toString: () => "trading" }, new String("trading"), () => "trading",
  ]) assert.throws(() => routingCategoryForCase(value), invalid);
});

test("a refusal never echoes the input", () => {
  const marker = "hostile-category-marker";
  try {
    routingCategoryForCase(marker);
    assert.fail("expected a refusal");
  } catch (error) {
    assert.ok(invalid(error));
    assert.ok(!String((error as Error).message).includes(marker));
    assert.ok(!String((error as Error).stack).includes(marker));
  }
});

test("SupportRouting accepts every derived category and picks its queue", () => {
  const routing = new SupportRouting({
    synthetic: true,
    queues: ["wallet-q", "claims-q", "account-q", "abuse-q", "fees-q"],
    rules: [
      { category: "wallet", queueId: "wallet-q" },
      { category: "claims", queueId: "claims-q" },
      { category: "account", queueId: "account-q" },
      { category: "abuse", queueId: "abuse-q" },
      { category: "fees", queueId: "fees-q" },
    ],
  });
  const expected = { trading: "wallet-q", launch: "wallet-q", claims: "claims-q", account: "account-q", moderation: "abuse-q" };
  for (const category of CASE_CATEGORIES) {
    const snapshot = routing.route(`case-${category}`, routingCategoryForCase(category), "en", "agent-demo",
      "2026-12-19T10:00:00Z", 0);
    assert.deepEqual(snapshot.assignment, { state: "assigned", queueId: expected[category] });
  }
  assert.deepEqual(routing.queue("fees-q"), []);
});
