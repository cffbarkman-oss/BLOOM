// Synthetic, offline matrix for negotiateLocale choices and the withLocale context.
// Malformed entries, control characters, size caps and the full lists of refused
// arguments are covered in locale-hardening and accept-language-work. This file covers
// how valid parts combine, and what nested failures restore on the way out.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { currentLocale, negotiateLocale, withLocale, type Locale } from "../src/index.js";

const cast = <T>(value: unknown): T => value as T;
const other = (locale: Locale): Locale => locale === "en" ? "sv" : "en";
const locales = ["en", "sv"] as const;

/** One header range. The weight is in whole thousandths, so no float is compared. */
type Range = { tag: string; covers: Locale | "*" | "none"; weight: number };

function headerOf(ranges: readonly Range[]): string {
  return ranges.map(({ tag, weight }) => weight === 1000 ? tag : tag + ";q=0." + String(weight).padStart(3, "0")).join(", ");
}

/** The rule stated on parsed ranges, so it shares no parsing with the source. A
 * language uses its own best range, else the best wildcard. The higher
 * weight wins, then the earlier range, then English. Weight 0 is never chosen. */
function expectedLocale(ranges: readonly Range[]): Locale {
  const best = (covers: Locale | "*"): { weight: number; at: number } | undefined => {
    const weight = Math.max(...ranges.map(range => range.covers === covers ? range.weight : -1), -1);
    return weight < 0 ? undefined : { weight, at: ranges.findIndex(range => range.covers === covers && range.weight === weight) };
  };
  const en = best("en") ?? best("*");
  const sv = best("sv") ?? best("*");
  if (sv === undefined || sv.weight === 0) return "en";
  if (en === undefined || en.weight === 0 || sv.weight > en.weight) return "sv";
  return sv.weight === en.weight && sv.at < en.at ? "sv" : "en";
}

test("every header of up to three weighted ranges follows the rule", () => {
  const tags: Omit<Range, "weight">[] = [{ tag: "en", covers: "en" }, { tag: "en-US", covers: "en" }, { tag: "sv", covers: "sv" },
    { tag: "sv-SE", covers: "sv" }, { tag: "*", covers: "*" }, { tag: "fr", covers: "none" }];
  const pool: Range[] = tags.flatMap(tag => [0, 1, 500, 1000].map(weight => ({ ...tag, weight })));
  const headers: Range[][] = [[], ...pool.map(a => [a]), ...pool.flatMap(a => pool.map(b => [a, b])),
    ...pool.flatMap(a => pool.flatMap(b => pool.map(c => [a, b, c])))];
  assert.equal(headers.length, 1 + 24 + 24 ** 2 + 24 ** 3);
  const seen = { en: 0, sv: 0 };
  for (const ranges of headers) {
    const header = headerOf(ranges);
    const expected = expectedLocale(ranges);
    assert.equal(negotiateLocale(null, header), expected, header);
    seen[expected] += 1;
  }
  // Swedish is never a fallback, so both sides hold real choices.
  assert.ok(seen.en > 3_000 && seen.sv > 3_000, JSON.stringify(seen));
});

test("hand-worked header choices", () => {
  const cases: [header: string, expected: Locale, why: string][] = [
    ["sv-SE", "sv", "a region selects its language"],
    ["en-US", "en", "a region selects its language"],
    ["sv-SE,sv;q=0.9,en-US;q=0.8,en;q=0.7", "sv", "a Swedish browser default"],
    ["en-US,en;q=0.9,sv-SE;q=0.8,sv;q=0.7", "en", "an English browser default"],
    ["en-US;q=0.8,sv-FI;q=0.9", "sv", "weight beats position"],
    ["sv-SE,en-US", "sv", "equal weights keep header order"],
    ["en-US,sv-SE", "en", "equal weights keep header order"],
    ["sv;q=1.000,en", "sv", "a written q=1 ties with the default weight"],
    ["en;q=0.50,sv;q=0.5", "en", "spelling does not break a tie"],
    // The tie uses the position of the best range, not the first mention.
    ["sv;q=0.5,en;q=0.8,sv-SE;q=0.8", "en", "English reaches 0.8 first"],
    ["en;q=0.5,sv;q=0.8,en-US;q=0.8", "sv", "Swedish reaches 0.8 first"],
    // A language's own range hides the wildcard, even when the wildcard weighs more.
    ["en;q=0.1,*", "sv", "the wildcard covers only Swedish"],
    ["sv;q=0.1,*", "en", "the wildcard covers only English"],
    ["*", "en", "one wildcard covers both, so English is chosen"],
    ["*;q=0.3,sv-SE;q=0,*;q=0.9", "en", "an excluded region keeps the wildcard away"],
    ["en-US;q=0,sv-SE;q=0.001", "sv", "the lowest weight still beats an exclusion"],
    ["sv-SE;q=0", "en", "an exclusion alone selects nothing"],
    ["en;q=0,sv;q=0", "en", "nothing is left, so English is the fallback"],
    ["en;q=0", "en", "excluding English does not select Swedish"],
    ["sv;q=0,sv-SE;q=0.2", "sv", "one usable range outweighs an exclusion"],
  ];
  for (const [header, expected, why] of cases) assert.equal(negotiateLocale(undefined, header), expected, header + ": " + why);
});

test("neighbouring weights are told apart in both orders", () => {
  const written = (weight: number): string => weight === 1000 ? "1.000" : "0." + String(weight).padStart(3, "0");
  for (let weight = 1; weight <= 1000; weight++) {
    for (const winner of locales) {
      const high = winner + ";q=" + written(weight);
      const low = other(winner) + ";q=" + written(weight - 1);
      assert.equal(negotiateLocale(null, high + "," + low), winner, high + "," + low);
      assert.equal(negotiateLocale(null, low + "," + high), winner, low + "," + high);
      const tied = other(winner) + ";q=" + written(weight);
      assert.equal(negotiateLocale(null, high + "," + tied), winner, high + "," + tied);
    }
  }
});

test("a supported preference overrides every header", () => {
  const headers = [undefined, null, "", "sv", "en", "sv;q=0", "en;q=0", "en;q=0,sv;q=0", "*;q=0", "fr", ";;;", "x".repeat(5000)];
  const preferences: [preference: string, expected: Locale][] = [["en", "en"], ["en-US", "en"], ["EN-us", "en"], ["en-Latn-GB", "en"],
    ["eng", "en"], [" en-US ", "en"], ["sv", "sv"], ["sv-SE", "sv"], ["SV-se", "sv"], ["sv-Latn-FI", "sv"], ["swe", "sv"], [" sv-SE ", "sv"]];
  for (const [preference, expected] of preferences) {
    for (const header of headers) assert.equal(negotiateLocale(preference, header), expected, JSON.stringify([preference, header?.slice(0, 20)]));
  }
});

test("an absent or unsupported preference leaves the choice to the header", () => {
  // A preference is one tag, so header syntax in it is not read.
  const preferences = [undefined, null, "", "   ", "fr", "fr-SE", "nb-NO", "und-SE", "*", "sv;q=1", "sv,en", "en,sv", "sv_SE", "en_US", "english", "svenska"];
  for (const preference of preferences) {
    const label = JSON.stringify(preference);
    for (const absent of [undefined, null, "", " ", ",", "fr"]) assert.equal(negotiateLocale(preference, absent), "en", label);
    assert.equal(negotiateLocale(preference, "sv-SE,en;q=0.9"), "sv", label);
    assert.equal(negotiateLocale(preference, "en-US,sv;q=0.9"), "en", label);
    assert.equal(negotiateLocale(preference, "en;q=0,*;q=0.1"), "sv", label);
  }
  assert.equal(negotiateLocale(), "en");
});

test("negotiation ignores the ambient locale and earlier calls", () => {
  const cases: [preference: string | null, header: string | null, expected: Locale][] = [
    [null, null, "en"], [null, "", "en"], ["fr", "fr", "en"], [null, "sv;q=0", "en"], [null, "*", "en"], [null, "x".repeat(5000), "en"],
    [null, "en,sv", "en"], [null, "sv,en", "sv"], ["sv-SE", null, "sv"], ["en-US", "sv", "en"]];
  const run = (): Locale[] => cases.map(([preference, header]) => negotiateLocale(preference, header));
  const expected = cases.map(([, , locale]) => locale);
  assert.deepEqual(run(), expected);
  for (const ambient of locales) {
    withLocale(ambient, () => {
      assert.deepEqual(run(), expected, ambient);
      assert.equal(currentLocale(), ambient, "negotiation must not change the context");
    });
  }
  assert.deepEqual(run().reverse(), [...expected].reverse());
  assert.equal(currentLocale(), "en");
});

test("a throw from the inner callback restores Swedish, then the default", () => {
  // Any value can be thrown in JavaScript, including the falsy ones.
  for (const thrown of [new Error("synthetic"), undefined, null, 0, "", "text", Object.freeze({})]) {
    const trace: string[] = [];
    let caught: { value: unknown } | undefined;
    const note = (where: string): void => { trace.push(where + ":" + currentLocale()); };
    try {
      withLocale("sv", () => {
        note("outer");
        try {
          withLocale("en", () => {
            try { note("inner"); throw thrown; } finally { note("inner finally"); }
          });
        } catch (error) {
          note("outer catch");
          throw error;
        } finally {
          note("outer finally");
        }
      });
    } catch (error) {
      note("caller catch");
      caught = { value: error };
    }
    note("after");
    assert.ok(caught, "the throw must reach the caller");
    assert.ok(Object.is(caught.value, thrown), "the thrown value must not be wrapped");
    assert.deepEqual(trace, ["outer:sv", "inner:en", "inner finally:en", "outer catch:sv", "outer finally:sv", "caller catch:en", "after:en"]);
  }
});

test("every depth of a nested throw unwinds to its own locale", () => {
  const depth = 40;
  // Pairs of equal locales, so same-locale nesting is covered too.
  const at = (level: number): Locale => level % 4 < 2 ? "sv" : "en";
  for (const catchAt of [0, 1, 2, 3, 17, depth - 1]) {
    const failure = new Error("synthetic");
    const unwound: number[] = [];
    let caught = 0;
    const enter = (level: number): void => withLocale(at(level), () => {
      assert.equal(currentLocale(), at(level));
      if (level === depth) throw failure;
      try {
        enter(level + 1);
      } catch (error) {
        assert.equal(currentLocale(), at(level), "level " + level);
        unwound.push(level);
        if (level !== catchAt) throw error;
        assert.equal(error, failure);
        caught += 1;
      }
      // The context is still usable after a recovered failure.
      assert.equal(withLocale(other(at(level)), currentLocale), other(at(level)));
      assert.equal(currentLocale(), at(level));
    });
    enter(0);
    assert.equal(caught, 1);
    assert.deepEqual(unwound, Array.from({ length: depth - catchAt }, (_, index) => depth - 1 - index));
    assert.equal(currentLocale(), "en");
  }
});

test("a refused argument in a nested call unwinds like any other failure does", () => {
  const refusals: [run: () => unknown, type: typeof RangeError | typeof TypeError, message: string][] = [
    [() => withLocale(cast<Locale>("sv-SE"), currentLocale), RangeError, 'unsupported locale: expected "en" or "sv"'],
    [() => withLocale(cast<Locale>(undefined), currentLocale), RangeError, 'unsupported locale: expected "en" or "sv"'],
    [() => withLocale("en", cast<() => void>(undefined)), TypeError, "locale callback must be a function"],
    [() => withLocale("sv", cast<() => void>("en")), TypeError, "locale callback must be a function"],
  ];
  for (const [run, type, message] of refusals) {
    const seen: Locale[] = [];
    assert.throws(() => withLocale("sv", () => {
      try {
        withLocale("en", () => {
          try { run(); } finally { seen.push(currentLocale()); }
        });
      } finally { seen.push(currentLocale()); }
    }), (error: unknown) => error instanceof type && error.constructor === type && error.message === message);
    assert.deepEqual([...seen, currentLocale()], ["en", "sv", "en"], message);
  }
});

test("a refused locale object is never read or converted", () => {
  const touched: string[] = [];
  const trap = new Proxy({}, { get(_target, key) { touched.push(String(key)); return () => "sv"; } });
  assert.throws(() => withLocale(cast<Locale>(trap), () => { touched.push("callback"); }), RangeError);
  assert.deepEqual(touched, []);
});

test("concurrent requests keep their own locale through every interleaving point", async () => {
  const log: string[] = [];
  const request = (id: number, locale: Locale): Promise<Locale[]> => withLocale(locale, async () => {
    const seen = [currentLocale()];
    for (let step = 0; step < 5; step++) {
      await Promise.resolve();
      log.push(step + ":" + id);
      seen.push(currentLocale());
      // A nested failure in one request must not leak into the next one.
      assert.throws(() => withLocale(other(locale), () => { throw new Error("synthetic"); }), /^Error: synthetic$/);
      seen.push(currentLocale());
    }
    return seen;
  });
  const wanted = Array.from({ length: 8 }, (_, id): Locale => id % 3 === 0 ? "en" : "sv");
  const running = wanted.map((locale, id) => request(id, locale));
  assert.equal(currentLocale(), "en", "a pending request must not hold the caller's context");
  const results = await Promise.all(running);
  for (const [id, seen] of results.entries()) assert.deepEqual(seen, Array(11).fill(wanted[id]), "request " + id);
  // The requests really did take turns, so this was not a serial run.
  assert.deepEqual(log, Array.from({ length: 5 }, (_, step) => wanted.map((_locale, id) => step + ":" + id)).flat());
  assert.equal(currentLocale(), "en");
});

test("an inner promise that rejects later keeps the outer locale", async () => {
  const failure = new Error("synthetic");
  await withLocale("sv", async () => {
    let inner: Locale | undefined;
    const pending = withLocale("en", async () => {
      await Promise.resolve();
      inner = currentLocale();
      throw failure;
    });
    assert.equal(currentLocale(), "sv");
    await assert.rejects(pending, (error: unknown) => error === failure);
    assert.equal(inner, "en");
    assert.equal(currentLocale(), "sv");
  });
  assert.equal(currentLocale(), "en");
});

test("scheduled callbacks keep the locale they were scheduled in", async () => {
  const schedulers: [name: string, schedule: (callback: () => void) => void][] = [
    ["nextTick", callback => { process.nextTick(callback); }], ["microtask", queueMicrotask],
    ["immediate", callback => { setImmediate(callback); }], ["timer", callback => { setTimeout(callback, 0); }],
    ["then", callback => { void Promise.resolve().then(callback); }]];
  for (const [name, schedule] of schedulers) {
    const read = (): Promise<Locale> => new Promise(resolve => { schedule(() => { resolve(currentLocale()); }); });
    const [outside, swedish, english] = await Promise.all([read(), withLocale("sv", read), withLocale("sv", () => withLocale("en", read))]);
    assert.deepEqual([outside, swedish, english], ["en", "sv", "en"], name);
  }
});

test("a function made in one locale reads its caller's locale", () => {
  const events = new EventEmitter();
  const heard: Locale[] = [];
  const made = withLocale("sv", () => {
    events.on("read", () => { heard.push(currentLocale()); });
    return () => currentLocale();
  });
  assert.equal(made(), "en");
  events.emit("read");
  withLocale("sv", () => { events.emit("read"); assert.equal(made(), "sv"); });
  assert.deepEqual(heard, ["en", "sv"]);
});
