import assert from "node:assert/strict";
import { test } from "node:test";
import { currentLocale, formatAmount, negotiateLocale, renderMessage, validateCatalogues, withLocale } from "../src/index.js";

test("locale negotiation: preference, weighted regional header, then English", () => {
  assert.equal(negotiateLocale("sv-SE", "en"), "sv");
  assert.equal(negotiateLocale("en-GB", "sv"), "en");
  assert.equal(negotiateLocale("fr", "en;q=0.4, SV-se;q=0.9"), "sv");
  assert.equal(negotiateLocale(undefined, "fr, sv;q=0.5, en;q=0.5"), "sv");
  assert.equal(negotiateLocale(undefined, "sv;q=0, en;q=0.2"), "en");
  assert.equal(negotiateLocale(undefined, "sv;q=1.1, en;q=0.5"), "en");
  assert.equal(negotiateLocale(undefined, "sv;q=0, *;q=1"), "en");
  assert.equal(negotiateLocale(undefined, "*;q=1, en;q=0"), "sv");
  assert.equal(negotiateLocale("xx", "fr"), "en");
  assert.equal(negotiateLocale(undefined, "sv-" + "x".repeat(10000)), "en");
  assert.equal(negotiateLocale(null, null), "en");
});

test("locale context remains isolated across asynchronous work", async () => {
  assert.equal(currentLocale(), "en");
  await Promise.all([
    withLocale("sv", async () => {
      await Promise.resolve();
      assert.equal(currentLocale(), "sv");
      assert.equal(withLocale("en", currentLocale), "en");
      assert.equal(currentLocale(), "sv");
    }),
    withLocale("en", async () => {
      await Promise.resolve();
      assert.equal(currentLocale(), "en");
    }),
  ]);
  assert.equal(currentLocale(), "en");
});

test("ICU-lite interpolation does not interpret inserted values as templates", () => {
  assert.equal(renderMessage("Hello {name}!", { name: "{other}" }, "en"), "Hello {other}!");
  assert.equal(renderMessage("{count, number}", { count: 9007199254740993n }, "en"), "9,007,199,254,740,993");
  assert.equal(renderMessage("{count, number}", { count: 9007199254740993n }, "sv"), "9\u00a0007\u00a0199\u00a0254\u00a0740\u00a0993");
});

test("ICU-lite exact and cardinal plural cases support bigint and localized number signs", () => {
  const message = "{count, plural, =0 {None} one {# item} other {# items for {name}}}";
  assert.equal(renderMessage(message, { count: 0n, name: "X" }, "en"), "None");
  assert.equal(renderMessage(message, { count: 1n, name: "X" }, "en"), "1 item");
  assert.equal(renderMessage(message, { count: 9007199254740993n, name: "X" }, "en"), "9,007,199,254,740,993 items for X");
  assert.equal(renderMessage("{n, plural, one {# sak} other {# saker}}", { n: 1.5 }, "sv"), "1,5 saker");
});

test("ICU-lite rejects malformed syntax and missing or unexpected parameters", () => {
  assert.throws(() => renderMessage("{n, plural, one {one}}", { n: 1 }, "en"), /other/);
  assert.throws(() => renderMessage("{n, number}", { n: "1" }, "en"), /number/);
  assert.throws(() => renderMessage("{n}", {}, "en"), /parameter/);
  assert.throws(() => renderMessage("{n}", { n: "test", extra: "test" }, "en"), /parameter/);
  assert.throws(() => renderMessage("{n", { n: "test" }, "en"));
  assert.throws(() => renderMessage("{n, plural, one {1} one {2} other {3}}", { n: 1 }, "en"));
  assert.throws(() => renderMessage("{n, number}", { n: Infinity }, "en"));
});

test("amount rendering preserves bigint base units and explicit denomination", () => {
  assert.equal(formatAmount(900719925474099312345n, 9, "SOL", "en"), "900,719,925,474.099312345 SOL");
  assert.equal(formatAmount(900719925474099312345n, 9, "SOL", "sv"), "900\u00a0719\u00a0925\u00a0474,099312345 SOL");
  assert.equal(formatAmount(-1n, 9, "SOL", "en"), "-0.000000001 SOL");
  assert.equal(formatAmount(-1n, 2, "UNIT", "sv"), "−0,01 UNIT");
  assert.equal(formatAmount(123n, 0, "raw", "en"), "123 raw");
  assert.equal(formatAmount(0n, 3, "UNIT", "en"), "0.000 UNIT");
  assert.throws(() => formatAmount(1n, -1, "SOL"));
  assert.throws(() => formatAmount(1n, 101, "SOL"));
  assert.throws(() => formatAmount(1n, 9, ""));
});

test("catalogue gate refuses missing, unused and inconsistent placeholders", () => {
  const en = { "machine-draft": false, messages: { "test.one": "{count, number}" } };
  const sv = { "machine-draft": true, messages: { "test.one": "{count, number}" } };
  assert.deepEqual(validateCatalogues(en, sv, ["test.one"]), []);
  assert.match(validateCatalogues(en, sv, ["test.one", "test.two"]).join("\n"), /missing.*test.two/);
  assert.match(validateCatalogues(en, sv, []).join("\n"), /unused.*test.one/);
  assert.match(validateCatalogues(en, { ...sv, messages: {} }, ["test.one"]).join("\n"), /missing.*test.one/);
  assert.match(validateCatalogues(en, { ...sv, messages: { "test.one": "{name, number}" } }, ["test.one"]).join("\n"), /placeholder/);
  assert.match(validateCatalogues(en, { ...sv, messages: { "test.one": "{count}" } }, ["test.one"]).join("\n"), /placeholder/);
  const pluralEn = { ...en, messages: { "test.one": "{count, plural, one {# {thing}} other {# {thing}s}}" } };
  const pluralSv = { ...sv, messages: { "test.one": "{count, plural, one {# sak} other {# {thing}}}" } };
  assert.match(validateCatalogues(pluralEn, pluralSv, ["test.one"]).join("\n"), /placeholder/);
  assert.match(validateCatalogues(en, { ...sv, "machine-draft": false }, ["test.one"]).join("\n"), /machine-draft/);
  assert.match(validateCatalogues(en, { ...sv, messages: { "test.one": "{count, plural, one {1}}" } }, ["test.one"]).join("\n"), /other/);
});
