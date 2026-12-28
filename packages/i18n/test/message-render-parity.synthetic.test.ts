// Synthetic, offline tests: one parameter object has to give the same facts in
// English and Swedish. message-placeholders.synthetic.test.ts covers the parser.
import assert from "node:assert/strict";
import { test } from "node:test";
import english from "../locales/en.json" with { type: "json" };
import swedish from "../locales/sv.json" with { type: "json" };
import { placeholderSignature, renderMessage, withLocale, type Locale, type MessageParameters } from "../src/index.js";

const LOCALES = ["en", "sv"] as const;

/** Parameters and locales the types would refuse, as an untyped caller sends them. */
function cast<T>(value: unknown): T {
  return value as T;
}

function refuses(run: () => unknown, name: string, message: string, label: string): void {
  assert.throws(run, { name, message }, label);
}

type Pair = { en: string; sv: string; params: MessageParameters; enText: string; svText: string };

/** Translations that reorder phrases and branches but keep the same contract. */
const PAIRS: readonly Pair[] = [
  {
    en: "{user} sold {amount, number} {token}",
    sv: "{amount, number} {token} såldes av {user}",
    params: { user: "Ada", amount: 1234567.25, token: "SYN" },
    enText: "Ada sold 1,234,567.25 SYN",
    svText: "1\u00a0234\u00a0567,25 SYN såldes av Ada",
  },
  {
    // Above 2^53, so a conversion to a JavaScript number would change the last digit.
    en: "{raw} raw, {raw, number} grouped, {raw} again",
    sv: "{raw} rått, {raw} igen, {raw, number} grupperat",
    params: { raw: -9007199254740993n },
    enText: "-9007199254740993 raw, -9,007,199,254,740,993 grouped, -9007199254740993 again",
    svText: "-9007199254740993 rått, -9007199254740993 igen, \u22129\u00a0007\u00a0199\u00a0254\u00a0740\u00a0993 grupperat",
  },
  {
    en: "{n, plural, =0 {No orders} one {# order} other {# orders}} for {token} ({token})",
    sv: "{token} ({token}): {n, plural, other {# ordrar} one {# order} =0 {inga ordrar}}",
    params: { n: 1200n, token: "SYN" },
    enText: "1,200 orders for SYN (SYN)",
    svText: "SYN (SYN): 1\u00a0200 ordrar",
  },
  {
    en: "{n, plural, one {# wallet holds {m, plural, one {# token} other {# tokens}}} other {# wallets hold {m, plural, one {# token} other {# tokens}}}}",
    sv: "{n, plural, other {{m, plural, other {# token} one {# token}} finns i # plånböcker} one {{m, plural, other {# token} one {# token}} finns i # plånbok}}",
    params: { n: 2, m: 1 },
    enText: "2 wallets hold 1 token",
    svText: "1 token finns i 2 plånböcker",
  },
];

test("translation pairs share a signature and render exact text", () => {
  for (const { en, sv, params, enText, svText } of PAIRS) {
    assert.equal(placeholderSignature(sv), placeholderSignature(en), en);
    assert.equal(renderMessage(en, params, "en"), enText);
    assert.equal(renderMessage(sv, params, "sv"), svText);
  }
});

test("both sides of a pair refuse the same missing, extra and non-scalar parameters", () => {
  for (const { en, sv, params } of PAIRS) {
    for (const [template, locale] of [[en, "en"], [sv, "sv"]] as const) {
      const render = (changed: unknown) => () => renderMessage(template, cast<MessageParameters>(changed), locale);
      for (const name of Object.keys(params)) {
        const without = Object.fromEntries(Object.entries(params).filter(([key]) => key !== name));
        refuses(render(without), "Error", "missing message parameter: " + name, template);
        refuses(render({ ...params, [name]: undefined }), "TypeError", "invalid message parameter: " + name, template);
        refuses(render({ ...params, [name]: [params[name]] }), "TypeError", "invalid message parameter: " + name, template);
      }
      refuses(render({ ...params, extra: "x" }), "Error", "unexpected message parameter: extra", template);
    }
  }
});

test("every shipped message renders its parameters as literal text", () => {
  const en: Readonly<Record<string, string>> = english.messages;
  const sv: Readonly<Record<string, string>> = swedish.messages;
  assert.deepEqual(Object.keys(sv).sort(), Object.keys(en).sort());
  const simple = /^(?:[^{}]|\{[A-Za-z_]\w*\})*$/;
  let substituted = 0;
  for (const id of Object.keys(en)) {
    assert.equal(placeholderSignature(sv[id]!), placeholderSignature(en[id]!), id);
    // The oracle below reads plain {name} only. A number or plural message
    // still gets the signature comparison above.
    if (!simple.test(en[id]!) || !simple.test(sv[id]!)) continue;
    const names = new Set([...en[id]!.matchAll(/\{(\w+)\}/g)].map(match => match[1]!));
    // Each value looks like template syntax and carries its own name. A
    // swapped, dropped or re-read placeholder then changes the text.
    const params = Object.fromEntries([...names].map(name => [name, "<{" + name + "} # $&>"]));
    for (const locale of LOCALES) {
      const template = (locale === "en" ? en : sv)[id]!;
      const expected = template.split(/\{(\w+)\}/).map((part, index) => index % 2 === 1 ? params[part] : part).join("");
      assert.equal(renderMessage(template, params, locale), expected, locale + " " + id);
    }
    substituted += names.size;
  }
  assert.ok(substituted > 0, "no shipped message has a placeholder, so nothing was substituted");
});

test("a signature counts repeats but ignores where they stand", () => {
  const same: readonly (readonly string[])[] = [
    ["{a}{a}{b}", "{a}{b}{a}", "{b} text {a} text {a}"],
    ["{n, plural, other {{a}{a}#}}", "{n, plural, other {{a}#{a}}}", "{n, plural, other {# {a} {a}}}"],
    ["{n, plural, other {#}} {m, plural, other {#}} {a}", "{a} {m, plural, other {#}} {n, plural, other {#}}"],
    ["{n, plural, =1 {{a}} =-1 {{b}} other {}}", "{n, plural, =-1 {{b}} other {} =1 {{a}}}"],
  ];
  for (const group of same) assert.equal(new Set(group.map(placeholderSignature)).size, 1, group[0]);

  // Same set of names each time, with a different count or a different branch.
  // A translation that drops one of two mentions is a mismatch.
  const different: readonly (readonly string[])[] = [
    ["{a}{b}", "{a}{a}{b}", "{a}{b}{b}", "{a}{a}{b}{b}", "{a}{a}{a}{b}"],
    ["{a, number}", "{a, number}{a, number}", "{a}{a, number}{a, number}"],
    ["{n, plural, other {#}}", "{n, plural, other {#}}{n, plural, other {#}}", "{n, plural, other {##}}"],
    ["{n, plural, one {{a}{a}} other {{a}}}", "{n, plural, one {{a}} other {{a}{a}}}", "{n, plural, one {{a}} other {{a}}}"],
    ["{n, plural, =1 {{a}} =-1 {{b}} other {}}", "{n, plural, =1 {{b}} =-1 {{a}} other {}}"],
  ];
  for (const group of different) assert.equal(new Set(group.map(placeholderSignature)).size, group.length, group[0]);
});

test("signatures of different names never collide, even run together", () => {
  const templates = ["{ab}", "{a}{b}", "{a}", "{b}", "{a_b}", "{_a}", "{a1}", "{a}{b1}", "{a1}{b}", "{value}", "{number}", "{plural}"];
  assert.equal(new Set(templates.map(placeholderSignature)).size, templates.length);
});

test("a signature does not depend on the ambient locale", () => {
  const template = "{z} {Z} {_z} {a, number} {n, plural, =10 {{z}} =2 {{a}} =-2 {#} one {} other {# {Z}}}";
  const [en, sv] = LOCALES.map(locale => withLocale(locale, () => placeholderSignature(template)));
  assert.equal(sv, en);
  assert.equal(en, placeholderSignature(template));
});

test("a repeated placeholder is replaced at every position, in every format", () => {
  const template = "{n}|{n, number}|{n, plural, other {#|{n}|{n, number}|#}}|{n}";
  assert.equal(renderMessage(template, { n: 1234.5 }, "en"), "1234.5|1,234.5|1,234.5|1234.5|1,234.5|1,234.5|1234.5");
  assert.equal(renderMessage(template, { n: 1234.5 }, "sv"),
    "1234.5|1\u00a0234,5|1\u00a0234,5|1234.5|1\u00a0234,5|1\u00a0234,5|1234.5");
  for (const locale of LOCALES) {
    assert.equal(renderMessage("{a}".repeat(1000), { a: "xy" }, locale), "xy".repeat(1000));
  }
});

test("a plain placeholder inserts the raw value without locale formatting", () => {
  const cases: [value: string | number | bigint, text: string][] = [
    ["", ""], ["1234.5", "1234.5"], [1234.5, "1234.5"], [-1234.5, "-1234.5"], [-0, "0"], [1e21, "1e+21"],
    [0, "0"], [0n, "0"], [-18446744073709551615n, "-18446744073709551615"], ["a\u0000\n\u{1F415}\ud800", "a\u0000\n\u{1F415}\ud800"],
  ];
  for (const [value, text] of cases) {
    for (const locale of LOCALES) assert.equal(renderMessage("[{a}]", { a: value }, locale), "[" + text + "]");
  }
});

test("values that look like placeholders are inserted once, never expanded", () => {
  // A second pass over the output would swap these back.
  const params = { a: "{b}", b: "{a}", c: "{missing}", d: "{n, plural, one {x} other {y}}" };
  for (const locale of LOCALES) {
    assert.equal(renderMessage("{a}{b}|{c}|{d}|{b}{a}", params, locale),
      "{b}{a}|{missing}|{n, plural, one {x} other {y}}|{a}{b}");
    // Inside a branch, a value with "#" or "}" is still only text.
    assert.equal(renderMessage("{n, plural, one {no} other {{a}#{b}}}!", { n: 3, a: "#}", b: "{#" }, locale), "#}3{#!");
  }
});

test("adjacent values cannot join into a placeholder", () => {
  for (const locale of LOCALES) {
    assert.equal(renderMessage("{open}{name}{close}", { open: "{", name: "name", close: "}" }, locale), "{name}");
  }
});

test("English and Swedish pick the same plural branch for every value", () => {
  const template = "{n, plural, =0 {zero} =-3 {exact} one {one:#} other {other:#}}";
  const cases: [value: number | bigint, en: string, sv: string][] = [
    [0, "zero", "zero"], [-0, "zero", "zero"], [0n, "zero", "zero"],
    [-3, "exact", "exact"], [-3n, "exact", "exact"], [3, "other:3", "other:3"],
    [1, "one:1", "one:1"], [1n, "one:1", "one:1"],
    [-1, "one:-1", "one:\u22121"], [-1n, "one:-1", "one:\u22121"],
    [0.5, "other:0.5", "other:0,5"], [1.5, "other:1.5", "other:1,5"],
    [1.0000000001, "other:1.0000000001", "other:1,0000000001"],
    [11n, "other:11", "other:11"], [21, "other:21", "other:21"], [1001, "other:1,001", "other:1\u00a0001"],
    // 2^64 + 1 ends in 1 but is not singular in either language.
    [18446744073709551617n, "other:18,446,744,073,709,551,617", "other:18\u00a0446\u00a0744\u00a0073\u00a0709\u00a0551\u00a0617"],
  ];
  for (const [value, en, sv] of cases) {
    assert.equal(renderMessage(template, { n: value }, "en"), en);
    assert.equal(renderMessage(template, { n: value }, "sv"), sv);
  }
});

test("an omitted locale follows the request context and an explicit one overrides it", () => {
  const template = "{n, number} {n, plural, other {#}}";
  const text = { en: "1,234.5 1,234.5", sv: "1\u00a0234,5 1\u00a0234,5" };
  const render = (locale?: Locale) => renderMessage(template, { n: 1234.5 }, locale);
  assert.equal(render(), text.en);
  for (const ambient of LOCALES) {
    assert.equal(withLocale(ambient, () => render()), text[ambient]);
    for (const explicit of LOCALES) assert.equal(withLocale(ambient, () => render(explicit)), text[explicit]);
  }
});

test("omitted parameters are an empty set and not a blank value", () => {
  assert.equal(renderMessage("Plain text"), "Plain text");
  refuses(() => renderMessage("Hello {name}"), "Error", "missing message parameter: name", "no parameters");
});

test("a parameter named only by an unselected branch is still required", () => {
  const template = "{n, plural, =0 {none} one {{m, plural, other {{deep}}}} other {{b, number}}}";
  const params = { n: 0, m: 1, deep: "d", b: 2 };
  for (const locale of LOCALES) {
    assert.equal(renderMessage(template, params, locale), "none");
    for (const name of ["m", "deep", "b"]) {
      const without = Object.fromEntries(Object.entries(params).filter(([key]) => key !== name));
      refuses(() => renderMessage(template, without, locale), "Error", "missing message parameter: " + name, name);
    }
    for (const name of ["m", "b"]) {
      refuses(() => renderMessage(template, { ...params, [name]: "2" }, locale),
        "TypeError", "expected numeric parameter: " + name + " (number or bigint)", name);
    }
  }
});

test("an extra parameter is refused by name, whatever its value", () => {
  for (const locale of LOCALES) {
    for (const value of ["", "x", 0, 0n, undefined, null, {}, () => "x"]) {
      refuses(() => renderMessage("{a}", cast<MessageParameters>({ a: "x", b: value }), locale),
        "Error", "unexpected message parameter: b", String(value));
    }
    // A name seen only as text, or in another letter case, is extra.
    refuses(() => renderMessage("b {a}", { a: "x", b: "y" }, locale), "Error", "unexpected message parameter: b", "text");
    refuses(() => renderMessage("{a}", { a: "x", A: "y" }, locale), "Error", "unexpected message parameter: A", "case");
  }
});

test("prototype names are ordinary parameter names", () => {
  for (const name of ["__proto__", "constructor", "hasOwnProperty"]) {
    const own = JSON.parse(JSON.stringify({ a: "x" }).replace("a", name)) as MessageParameters;
    for (const locale of LOCALES) {
      assert.equal(renderMessage("[{" + name + "}]", own, locale), "[x]");
      refuses(() => renderMessage("text", own, locale), "Error", "unexpected message parameter: " + name, name);
      refuses(() => renderMessage("{" + name + "}", {}, locale), "Error", "missing message parameter: " + name, name);
    }
  }
});

test("a non-scalar parameter is refused in every format and never coerced", () => {
  let coerced = 0;
  const hook = () => { coerced++; return "1"; };
  const values: unknown[] = [
    new String("1"), new Number(1), Object(1n), ["1"], new Date(0), () => "1", false,
    { toString: hook, valueOf: hook }, { [Symbol.toPrimitive]: hook },
  ];
  const templates = ["{a}", "{a, number}", "{a, plural, one {x} other {#}}", "{a, plural, =1 {{a}} other {}}"];
  for (const value of values) {
    for (const template of templates) {
      for (const locale of LOCALES) {
        refuses(() => renderMessage(template, cast<MessageParameters>({ a: value }), locale),
          "TypeError", "invalid message parameter: a", template);
      }
    }
  }
  assert.equal(coerced, 0, "a refused value must not run its conversion hooks");
});

// The documented guard sits in formatNumber, so it covers messages that print a
// number. A message that prints none does not reach it today. No test here pins
// that gap, because it is not a documented behaviour.
test("an unsupported locale is refused with a fixed message where a number is printed", () => {
  const locales: unknown[] = ["fr", "", "EN", "en-US", "sv-SE", " en", "sv\u0000", "not a tag", "__proto__", "toString",
    null, 0, true, ["en"], new String("sv"), { toString: () => "en" }];
  // An exact selector reaches "#" without a plural category lookup.
  const templates = ["{n, number}", "text {n} {n, number}", "{n, plural, =1 {#} other {}}", "{n, plural, =1 {{n, plural, =1 {#} other {}}} other {}}"];
  for (const locale of locales) {
    for (const template of templates) {
      const render = () => renderMessage(template, { n: 1 }, cast<Locale>(locale));
      refuses(render, "RangeError", 'unsupported locale: expected "en" or "sv"', template);
      // A valid request context does not rescue a bad explicit locale.
      refuses(() => withLocale("sv", render), "RangeError", 'unsupported locale: expected "en" or "sv"', template);
    }
  }
  // With no exact selector the category is chosen first, and the refusal still comes.
  refuses(() => renderMessage("{n, plural, one {#} other {#}}", { n: 0 }, cast<Locale>("fr")),
    "RangeError", 'unsupported locale: expected "en" or "sv"', "category");
});
