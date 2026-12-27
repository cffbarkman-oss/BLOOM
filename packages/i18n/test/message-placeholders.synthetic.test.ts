// Synthetic, offline tests for the ICU-lite parser behind renderMessage and
// placeholderSignature. Every template and parameter here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeholderSignature, renderMessage, type MessageParameters } from "../src/index.js";

const MAX_LENGTH = 16384;
const MAX_DEPTH = 12;

/** Both entry points share one parser, so each must refuse with the exact error.
 * Parameters are left out: a template error has to win over a parameter error. */
function refuses(template: unknown, message: string): void {
  const expected = { name: "Error", message };
  const label = String(typeof template === "string" ? template.slice(0, 60) : typeof template);
  assert.throws(() => placeholderSignature(template as string), expected, "signature: " + label);
  assert.throws(() => renderMessage(template as string, {}, "en"), expected, "render: " + label);
}

/** `depth` plurals inside each other around `body`. */
function nested(depth: number, body: string): string {
  return "{n, plural, other {".repeat(depth) + body + "}}".repeat(depth);
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(rest => [item, ...rest]));
}

test("a template that is not a primitive string is refused", () => {
  const values: unknown[] = [undefined, null, 0, 1n, true, Symbol("t"), {}, [], ["{a}"], () => "{a}",
    new String("{a}"), { length: 3, toString: () => "{a}" }];
  for (const value of values) refuses(value, "invalid message template");
});

test("template length is capped at 16384 UTF-16 code units", () => {
  const longest = "x".repeat(MAX_LENGTH);
  assert.equal(renderMessage(longest, {}, "en"), longest);
  assert.equal(placeholderSignature(longest), "[]");
  refuses(longest + "x", "invalid message template");

  // A surrogate pair counts as two units.
  const emoji = "\u{1F415}".repeat(MAX_LENGTH / 2);
  assert.equal(renderMessage(emoji, {}, "en"), emoji);
  refuses(emoji + "x", "invalid message template");

  // The cap applies before parsing: bad syntax is reported only within it.
  refuses("}".repeat(MAX_LENGTH + 1), "invalid message template");
  refuses("}".repeat(MAX_LENGTH), "unexpected closing brace");
});

test("the length cap limits the template and not the inserted value", () => {
  const value = "y".repeat(MAX_LENGTH + 1);
  assert.equal(renderMessage("<{a}>", { a: value }, "en"), "<" + value + ">");
});

test("an unmatched closing brace is refused wherever it stands", () => {
  for (const template of ["}", "text }", "} {a}", "{a}}", "{a, number}}", "{n, plural, other {x}}}", nested(MAX_DEPTH, "") + "}"]) {
    refuses(template, "unexpected closing brace");
  }
});

test("an unclosed or malformed block names the character it expected", () => {
  const cases: [template: string, expected: string][] = [
    ["{a", ","],
    ["{a b}", ","],
    ["{a:number}", ","],
    ["{a, number", "}"],
    ["{a, number, percent}", "}"],
    ["{n, plural", ","],
    ["{n, plural}", ","],
    ["{n, plural, other", "{"],
    ["{n, plural, other x}", "{"],
    ["{n, plural, =01 {x} other {y}}", "{"],
    ["{n, plural, =-01 {x} other {y}}", "{"],
    ["{n, plural, =1.5 {x} other {y}}", "{"],
    ["{n, plural, other {", "}"],
    ["{n, plural, other {{a}", "}"],
  ];
  for (const [template, expected] of cases) refuses(template, "invalid template: expected " + expected);
});

test("a missing or illegal name, format or selector token is refused", () => {
  for (const template of [
    "{", "{}", "{ }", "{{a}}", "{1a}", "{-a}", "{\u00e5}", // name
    "{a,", "{a,}", "{a, 1}", // format
    "{n, plural,", "{n, plural, other {x}", "{n, plural, offset:1 other {x}}", // selector
    "{n, plural, two {x} other {y}}", "{n, plural, others {x}}", "{n, plural, ONE {x} other {y}}",
    "{n, plural, = 1 {x} other {y}}", "{n, plural, =+1 {x} other {y}}", "{n, plural, = {x} other {y}}",
  ]) refuses(template, "invalid template token");
});

test("plural nesting is accepted to depth 12 and refused at 13", () => {
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    assert.equal(renderMessage(nested(depth, "[{a}]"), depth === 0 ? { a: "v" } : { a: "v", n: 5 }, "en"), "[v]");
  }
  assert.equal(renderMessage(nested(MAX_DEPTH, "#"), { n: 5 }, "en"), "5");
  assert.doesNotThrow(() => placeholderSignature(nested(MAX_DEPTH, "{a}")));

  refuses(nested(MAX_DEPTH + 1, ""), "template nesting limit exceeded");
  // The limit is hit on the way down: nothing after the opening is needed.
  refuses("{n, plural, other {".repeat(MAX_DEPTH + 1), "template nesting limit exceeded");
  refuses("{n, plural, other {".repeat(800), "template nesting limit exceeded");
});

test("the nesting limit counts depth and not the number of plurals", () => {
  const siblings = "{n, plural, other {#}}".repeat(100);
  assert.equal(renderMessage(siblings, { n: 7 }, "en"), "7".repeat(100));
  // Leaving a deep branch gives its depth back.
  const twice = nested(MAX_DEPTH, "#") + nested(MAX_DEPTH, "#");
  assert.equal(renderMessage(twice, { n: 7 }, "en"), "77");
});

test("a repeated plural selector is refused, even with an equal body", () => {
  for (const template of [
    "{n, plural, one {a} one {b} other {c}}",
    "{n, plural, one {a} other {c} other {c}}",
    "{n, plural, =0 {a} =0 {a} other {c}}",
    "{n, plural, =-7 {a} other {c} =-7 {b}}",
    "{n, plural, other {{m, plural, =3 {a} =3 {b} other {c}}}}",
    // The duplicate is reported before its body or the missing "other".
    "{n, plural, one {a} one {{",
    "{n, plural, one {a} one {b}}",
  ]) refuses(template, "duplicate plural branch");
});

test("=0 and =-0 are one selector and using both is refused as a duplicate", () => {
  refuses("{n, plural, =0 {a} =-0 {b} other {c}}", "duplicate plural branch");
  refuses("{n, plural, =-0 {a} other {c} =0 {b}}", "duplicate plural branch");
  refuses("{n, plural, =-0 {a} =-0 {b} other {c}}", "duplicate plural branch");

  const signed = "{n, plural, =-0 {none} other {#}}";
  for (const zero of [0, -0, 0n]) assert.equal(renderMessage(signed, { n: zero }, "en"), "none");
  assert.equal(renderMessage(signed, { n: -1 }, "en"), "-1");
  assert.equal(placeholderSignature(signed), placeholderSignature("{n, plural, =0 {inga} other {#}}"));
});

test("selectors that differ in value, or sit in different plurals, are not duplicates", () => {
  const template = "{n, plural, =1 {plus} =-1 {minus} =10 {ten} one {one} other {other}}";
  const outputs = [1, -1, 10, 2].map(n => renderMessage(template, { n }, "en"));
  assert.deepEqual(outputs, ["plus", "minus", "ten", "other"]);
  const reused = "{n, plural, one {{m, plural, one {a} other {b}}} other {{m, plural, one {c} other {d}}}}";
  const pairs = [[1, 1], [1, 2], [2, 1], [2, 2]].map(([n, m]) => renderMessage(reused, { n, m }, "en"));
  assert.deepEqual(pairs, ["a", "b", "c", "d"]);
});

test("a plural without an other branch is refused at every level", () => {
  for (const template of [
    "{n, plural,}",
    "{n, plural, }",
    "{n, plural, one {a}}",
    "{n, plural, =0 {a} =1 {b} one {c}}",
    "{n, plural, other {{m, plural, one {a}}}}",
    "{n, plural, one {{m, plural, other {a}}}}", // an inner "other" does not count
  ]) refuses(template, "plural requires other branch");
});

test("an unsupported format kind is refused by name", () => {
  for (const kind of ["date", "time", "select", "selectordinal", "spellout", "Number", "PLURAL", "numbers", "constructor"]) {
    refuses("{a, " + kind + "}", "unsupported template format: " + kind);
    refuses("{a," + kind + ", other {x}}", "unsupported template format: " + kind);
  }
  refuses("{n, plural, other {{a, date}}}", "unsupported template format: date");
});

test("signatures match for translations that keep the placeholder contract", () => {
  const pairs: [english: string, swedish: string][] = [
    ["Plain text", "Vanlig text"],
    ["{user} sold {amount, number} {token}", "{amount, number} {token} s\u00e5ldes av {user}"],
    ["{n, plural, one {# order for {token}} other {# orders for {token}}}",
      "{n, plural, other {{token}: # ordrar} one {{token}: # order}}"],
    ["{n, plural, =0 {None} one {#} other {# of {total, number}}} by {user}",
      "{user}: {n,plural,other{{total,number} varav #}=0{Inga}one{#}}"],
    ["{a}", "{\n\ta\u00a0}"],
  ];
  for (const [english, swedish] of pairs) assert.equal(placeholderSignature(english), placeholderSignature(swedish), english);
});

test("signatures ignore every reordering of phrases and branches", () => {
  const phrases = ["{a} ", "{b, number} ", "text ", "{a} "];
  const branches = ["=0 {none}", "=-1 {{a}}", "one {# {b}}", "other {{b} # {a}}"];
  const phraseSignatures = new Set(permutations(phrases).map(order => placeholderSignature(order.join(""))));
  const branchSignatures = new Set(permutations(branches).map(order => placeholderSignature("{n, plural, " + order.join(" ") + "}")));
  assert.equal(phraseSignatures.size, 1);
  assert.equal(branchSignatures.size, 1);
  assert.notDeepEqual(phraseSignatures, branchSignatures);
});

test("signatures differ for every kind of placeholder mismatch", () => {
  const templates = [
    "text",
    "{a}",
    "{A}",
    "{b}",
    "{a} {b}",
    "{a} {a}",
    "{a, number}",
    "{a} {a, number}",
    "{a, plural, other {}}",
    "{b, plural, other {}}",
    "{a, plural, other {#}}",
    "{a, plural, other {# #}}",
    "{a, plural, other {{a}}}",
    "{a, plural, other {{a, number}}}",
    "{a, plural, other {{b}}}",
    "{a, plural, other {}} {b}",
    "{a, plural, one {} other {}}",
    "{a, plural, one {#} other {}}",
    "{a, plural, one {} other {#}}",
    "{a, plural, one {#} other {#}}",
    "{a, plural, one {{b}} other {}}",
    "{a, plural, one {} other {{b}}}",
    "{a, plural, =1 {} other {}}",
    "{a, plural, =-1 {} other {}}",
    "{a, plural, =11 {} other {}}",
    "{a, plural, other {{b, plural, other {}}}}",
    "{b, plural, other {{a, plural, other {}}}}",
    "{a, plural, other {{b, plural, other {#}}}}",
    "{a, plural, other {# {b, plural, other {}}}}",
  ];
  const seen = new Map<string, string>();
  for (const template of templates) {
    const signature = placeholderSignature(template);
    assert.equal(seen.get(signature), undefined, template + " collides with " + seen.get(signature));
    seen.set(signature, template);
  }
  assert.equal(seen.size, templates.length);
});

test("a number sign is a placeholder only inside a plural branch", () => {
  assert.equal(placeholderSignature("# {a} #"), placeholderSignature("{a}"));
  assert.equal(renderMessage("#1 {a}", { a: "#" }, "en"), "#1 #");
  // An inner plural owns its own number sign; the outer count returns after it.
  const template = "{n, plural, other {# ({m, plural, other {#}}) #}} #";
  assert.equal(renderMessage(template, { n: 2, m: 3 }, "en"), "2 (3) 2 #");
});

test("rendering is repeatable and independent of parameter order", () => {
  const template = "{a}/{b, number}/{n, plural, one {# {a}} other {# {b}}}/{a}";
  const entries: [string, string | number | bigint][] = [["a", "x"], ["b", 1234.5], ["n", 2n]];
  for (const order of permutations(entries)) {
    const params: MessageParameters = Object.freeze(Object.fromEntries(order));
    for (let round = 0; round < 3; round++) {
      assert.equal(renderMessage(template, params, "en"), "x/1,234.5/2 1234.5/x");
      assert.equal(renderMessage(template, params, "sv"), "x/1\u00a0234,5/2 1234.5/x");
    }
  }
  assert.equal(renderMessage("{a}", Object.assign(Object.create(null), { a: "x" }), "en"), "x");
});

test("inserted values stay literal, including template and replacement syntax", () => {
  for (const value of ["{b}", "}", "{", "#", "{n, plural, other {#}}", "$&", "$1", "$$", "\\", "", "<b>", "\u202e"]) {
    assert.equal(renderMessage("[{a}|{b}]", { a: value, b: "B" }, "en"), "[" + value + "|B]");
    assert.equal(renderMessage("{n, plural, other {#{a}}}", { n: 4, a: value }, "en"), "4" + value);
  }
});

test("an exact selector wins over the plural category", () => {
  const template = "{n, plural, other {other} one {one} =1 {exact} =9007199254740993 {big}}";
  const outputs = [1, 1n, -1, -1n, 0, 2n, 1.5, 9007199254740993n, 9007199254740992n]
    .map(n => renderMessage(template, { n }, "en"));
  assert.deepEqual(outputs, ["exact", "exact", "one", "one", "other", "other", "other", "big", "other"]);
  // Without a "one" branch, the category falls back to "other".
  assert.equal(renderMessage("{n, plural, =0 {none} other {#}}", { n: 1 }, "sv"), "1");
});

test("parameters must match the template exactly", () => {
  const plural = "{n, plural, =0 {none} other {# {a}}}";
  const cases: [template: string, params: unknown, name: string, message: string][] = [
    ["{a}", {}, "Error", "missing message parameter: a"],
    ["{toString}", {}, "Error", "missing message parameter: toString"],
    ["{a}", Object.create({ a: "inherited" }), "Error", "missing message parameter: a"],
    // Needed even when the selected branch does not use it.
    [plural, { n: 0 }, "Error", "missing message parameter: a"],
    ["{a}", { a: "x", b: "y" }, "Error", "unexpected message parameter: b"],
    ["text", { a: "x" }, "Error", "unexpected message parameter: a"],
    ["{n, number}", { n: "1" }, "TypeError", "expected numeric parameter: n (number or bigint)"],
    [plural, { n: "0", a: "x" }, "TypeError", "expected numeric parameter: n (number or bigint)"],
    ["{n} {n, number}", { n: "1" }, "TypeError", "expected numeric parameter: n (number or bigint)"],
    ...[undefined, null, true, {}, [], Symbol("v"), NaN, Infinity, -Infinity].map((value): [string, unknown, string, string] =>
      ["{a}", { a: value }, "TypeError", "invalid message parameter: a"]),
  ];
  for (const [template, params, name, message] of cases) {
    assert.throws(() => renderMessage(template, params as MessageParameters, "en"), { name, message }, template + " " + message);
  }
});
