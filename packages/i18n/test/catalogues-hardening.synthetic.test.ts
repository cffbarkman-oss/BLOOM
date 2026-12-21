// Synthetic, offline checks for translate and validateCatalogues input hardening.
// Every bad value reaches the functions through a cast, as untyped JavaScript would.
import assert from "node:assert/strict";
import { test } from "node:test";
import { translate, validateCatalogues, withLocale, type Locale, type MessageParameters } from "../src/index.js";

type ErrorClass = typeof Error | typeof RangeError | typeof TypeError;

/** Pins the exact error class (Error, RangeError and TypeError differ) and the message. */
function assertRefuses(run: () => unknown, type: ErrorClass, message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error, "expected an Error, got " + String(error));
    assert.equal(error.constructor, type, "expected " + type.name + ", got " + error.constructor.name + ": " + error.message);
    assert.match(error.message, message);
    return true;
  });
}

const cast = <T>(value: unknown): T => value as T;
const ID = "alert.telegram.not-command";
const unsupported = /^unsupported locale: expected "en" or "sv"$/;
const badId = /^message id must be a string$/;
const badParams = /^message parameters must be an object, not null or an array$/;
const badList = (kind: string) => new RegExp("^usedIds must be an iterable of message ids, got " + kind + "$");
const badEntry = (kind: string) => new RegExp("^usedIds entries must be strings, got " + kind + "$");
const emptyEntry = /^usedIds entries must be non-empty strings$/;

const en = { "machine-draft": false, messages: { "test.one": "{count, number}" } };
const sv = { "machine-draft": true, messages: { "test.one": "{count, number}" } };

test("translate renders known ids in en, sv and the context locale", () => {
  assert.equal(translate(ID, {}, "en"), "not a command");
  assert.equal(translate(ID, {}, "sv"), "inte ett kommando");
  assert.equal(translate(ID), "not a command");
  assert.equal(translate(ID, undefined, undefined), "not a command");
  assert.equal(withLocale("sv", () => translate(ID)), "inte ett kommando");
  assert.equal(translate("alert.telegram.unknown-command", { command: "/x" }, "en"), "unknown command /x");
  assert.equal(translate("alert.telegram.unknown-command", { command: "{x}" }, "sv"), "okänt kommando {x}");
  const bare = cast<Record<string, string>>(Object.create(null));
  bare.command = "/y";
  assert.equal(translate("alert.telegram.unknown-command", bare, "sv"), "okänt kommando /y");
});

test("translate refuses unknown and prototype-key locales with RangeError", () => {
  // Before the guard these reached catalogues[locale].messages and threw an unrelated TypeError.
  const locales = ["toString", "__proto__", "constructor", "hasOwnProperty", "valueOf", "isPrototypeOf",
    "fr", "", "EN", "en-US", "sv-SE", " en", "sv ", "en\u0000", "*"];
  for (const locale of locales) {
    assertRefuses(() => translate(ID, {}, cast<Locale>(locale)), RangeError, unsupported);
    assertRefuses(() => withLocale(cast<Locale>(locale), () => translate(ID)), RangeError, unsupported);
  }
});

test("translate never coerces a non-string locale to a supported tag", () => {
  // An array or object whose string form is "en" used to pass Object.hasOwn and render English.
  const locales: unknown[] = [null, 0, 1, true, Symbol("en"), ["en"], { toString: () => "sv" }, new String("en"), 1n];
  for (const locale of locales) {
    assertRefuses(() => translate(ID, {}, cast<Locale>(locale)), RangeError, unsupported);
  }
});

test("translate rejects non-string message ids with TypeError", () => {
  // An object whose toString() returns a real id used to render that message.
  const ids: unknown[] = [undefined, null, 0, 1n, false, Symbol(ID), [ID], { toString: () => ID }, new String(ID), () => ID];
  for (const id of ids) {
    assertRefuses(() => translate(cast<string>(id), {}, "en"), TypeError, badId);
    assertRefuses(() => translate(cast<string>(id), {}, "sv"), TypeError, badId);
  }
});

test("translate rejects null, array and primitive parameters with TypeError", () => {
  // A number or boolean used to slip through and render as if no parameters were given.
  const values: unknown[] = [null, [], ["/x"], "/x", "", 1, 0, 1n, true, Symbol("params")];
  for (const params of values) {
    assertRefuses(() => translate(ID, cast<MessageParameters>(params), "en"), TypeError, badParams);
    assertRefuses(() => translate("alert.telegram.unknown-command", cast<MessageParameters>(params), "sv"), TypeError, badParams);
  }
});

test("translate keeps unknown and prototype-key message ids as plain errors", () => {
  for (const id of ["toString", "__proto__", "constructor", "hasOwnProperty", "", "alert.telegram", ID + " "]) {
    assertRefuses(() => translate(id, {}, "en"), Error, /^unknown message id: /);
    assertRefuses(() => translate(id, {}, "sv"), Error, /^unknown message id: /);
  }
  // Parameter checks still run in renderMessage once the message is found.
  assertRefuses(() => translate("alert.telegram.unknown-command", {}, "en"), Error, /^missing message parameter: command$/);
  assertRefuses(() => translate(ID, { extra: "x" }, "en"), Error, /^unexpected message parameter: extra$/);
});

test("translate checks the id first, then parameters, then the locale", () => {
  assertRefuses(() => translate(cast<string>(1), cast<MessageParameters>(null), cast<Locale>("toString")), TypeError, badId);
  assertRefuses(() => translate(ID, cast<MessageParameters>(null), cast<Locale>("toString")), TypeError, badParams);
  assertRefuses(() => translate("missing.id", {}, cast<Locale>("toString")), RangeError, unsupported);
});

test("validateCatalogues refuses a missing, primitive or non-iterable usedIds list", () => {
  // A missing list used to read as "no ids used"; a string was split into one id per character.
  const cases: [unknown, string][] = [
    [undefined, "undefined"], [null, "null"], ["test.one", "string"], [1, "number"], [true, "boolean"],
    [1n, "bigint"], [Symbol("ids"), "symbol"], [{}, "object"], [{ length: 1, 0: "test.one" }, "object"],
    [{ [Symbol.iterator]: 1 }, "object"], [() => ["test.one"], "function"],
  ];
  for (const [usedIds, kind] of cases) {
    assertRefuses(() => validateCatalogues(en, sv, cast<Iterable<string>>(usedIds)), TypeError, badList(kind));
    // The list is checked first, so malformed catalogues cannot hide a bad list.
    assertRefuses(() => validateCatalogues(null, "x", cast<Iterable<string>>(usedIds)), TypeError, badList(kind));
  }
});

test("validateCatalogues refuses non-string and empty usedIds entries", () => {
  const typed: [unknown, string][] = [
    [1, "number"], [null, "null"], [undefined, "undefined"], [1n, "bigint"], [true, "boolean"],
    [Symbol("test.one"), "symbol"], [{}, "object"], [["test.one"], "array"], [{ toString: () => "test.one" }, "object"],
  ];
  for (const [entry, kind] of typed) {
    assertRefuses(() => validateCatalogues(en, sv, cast<Iterable<string>>([entry])), TypeError, badEntry(kind));
    assertRefuses(() => validateCatalogues(en, sv, cast<Iterable<string>>(["test.one", entry])), TypeError, badEntry(kind));
  }
  assertRefuses(() => validateCatalogues(en, sv, [""]), RangeError, emptyEntry);
  assertRefuses(() => validateCatalogues(en, sv, ["test.one", ""]), RangeError, emptyEntry);
  assertRefuses(() => validateCatalogues(null, null, [""]), RangeError, emptyEntry);
});

test("validateCatalogues accepts any iterable object and reads it once", () => {
  assert.deepEqual(validateCatalogues(en, sv, ["test.one"]), []);
  assert.deepEqual(validateCatalogues(en, sv, ["test.one", "test.one"]), []);
  function* generated(): Generator<string> {
    yield "test.one";
  }
  assert.deepEqual(validateCatalogues(en, sv, generated()), []);
  assert.deepEqual(validateCatalogues(en, sv, Object.keys(sv.messages).values()), []);
  let opened = 0;
  let pulled = 0;
  const counted: Iterable<string> = {
    [Symbol.iterator]() {
      opened++;
      const values = ["test.one"];
      return { next: () => (pulled < values.length ? { value: values[pulled++]!, done: false } : { value: undefined, done: true }) };
    },
  };
  assert.deepEqual(validateCatalogues(en, sv, counted), []);
  assert.equal(opened, 1);
  assert.equal(pulled, 1);
  // A one-shot generator is read once and still yields the full missing-id report.
  function* withMissing(): Generator<string> {
    yield "test.one";
    yield "test.two";
  }
  assert.deepEqual(validateCatalogues(en, sv, withMissing()), ["en: missing message test.two", "sv: missing message test.two"]);
});

test("validateCatalogues keeps reporting malformed catalogues as problems", () => {
  for (const bad of [null, undefined, "x", 1, [], { messages: null }, { messages: [] }, { "machine-draft": false }]) {
    assert.deepEqual(validateCatalogues(bad, sv, ["test.one"]), ["en: invalid catalogue"]);
    assert.deepEqual(validateCatalogues(en, bad, ["test.one"]), ["sv: invalid catalogue"]);
  }
  assert.deepEqual(validateCatalogues(null, null, []), ["en: invalid catalogue", "sv: invalid catalogue"]);
  assert.deepEqual(validateCatalogues(en, { ...sv, "machine-draft": "yes" }, ["test.one"]), ["sv: invalid machine-draft marker"]);
  assert.deepEqual(validateCatalogues({ ...en, extra: 1 }, sv, ["test.one"]), ["en: unexpected catalogue field"]);
  assert.deepEqual(validateCatalogues(en, { ...sv, messages: { "test.one": 7 } }, ["test.one"]), ["sv: invalid message test.one"]);
  assert.deepEqual(validateCatalogues(en, { ...sv, messages: { "test.one": " " } }, ["test.one"]), ["sv: invalid message test.one"]);
  assert.deepEqual(validateCatalogues(en, { ...sv, messages: { "test.one": "{count}" } }, ["test.one"]),
    ["sv: placeholder mismatch for test.one"]);
  assert.deepEqual(validateCatalogues(en, { ...sv, messages: { "test.one": "{count" } }, ["test.one"]),
    ["sv: test.one: invalid template: expected ,"]);
});

test("validateCatalogues treats prototype-key ids as ordinary data", () => {
  // Used ids that name Object.prototype members are missing, not inherited.
  assert.deepEqual(validateCatalogues(en, sv, ["test.one", "toString", "__proto__"]), [
    "en: missing message toString", "en: missing message __proto__",
    "sv: missing message toString", "sv: missing message __proto__",
  ]);
  // An own "__proto__" key in a catalogue is reported, never followed as a prototype.
  const own = { "machine-draft": false, messages: { "test.one": "{count, number}", ["__proto__"]: "x" } };
  assert.deepEqual(validateCatalogues(own, sv, ["test.one"]), ["en: invalid id __proto__", "en: unused message __proto__"]);
});
