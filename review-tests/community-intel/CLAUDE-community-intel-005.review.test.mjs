// CLAUDE-community-intel-005: the support secret screen must also catch a recovery phrase written
// as a numbered, bulleted, quoted or comma-separated list, the way wallets display one.
// The words below are invented markers, never a word list entry or a real mnemonic.
// Still open (marked todo): accepting a pasted transaction signature. A signature and a
// base58-encoded 64-byte secret key have the same shape, and the existing tests in
// packages/support/test (outside this item's areas) require that shape to be rejected.
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoSecrets, detectSecret, redactForLog, SecretInputError } from "../../packages/support/dist/src/index.js";

const words = Array.from({ length: 12 }, (_, i) => "demoword" + "abcdefghijkl"[i] + "zz");
const phrases = {
  spaces: words.join(" "),
  lines: words.join("\n"),
  commas: words.join(", "),
  tightCommas: words.join(","),
  semicolons: words.join("; "),
  bars: words.join(" | "),
  numberedLines: words.map((w, i) => `${i + 1}. ${w}`).join("\n"),
  numberedInline: words.map((w, i) => `${i + 1}) ${w}`).join(" "),
  numberedBare: words.map((w, i) => `${i + 1} ${w}`).join(" "),
  numberedColon: words.map((w, i) => `#${i + 1}: ${w}`).join(", "),
  numberedTight: words.map((w, i) => `${i + 1}.${w}`).join("\n"),
  fullwidthNumbers: words.map((w, i) => `${String(i + 1).replace(/\d/g, d => String.fromCharCode(0xff10 + Number(d)))}． ${w}`).join("\n"),
  bullets: words.map(w => `- ${w}`).join("\n"),
  dots: words.map(w => `• ${w}`).join("\n"),
  jsonArray: JSON.stringify(words),
  quoted: words.map(w => `'${w}'`).join(", "),
  twentyFour: [...words, ...words].map((w, i) => `${i + 1}. ${w}`).join("\n"),
  embedded: "My wallet shows this:\n" + words.map((w, i) => `${i + 1}. ${w}`).join("\n") + "\nwhat now?",
};

test("every list form of a twelve-word phrase is detected", () => {
  for (const [form, text] of Object.entries(phrases)) {
    assert.equal(detectSecret(text), true, form);
    assert.throws(() => assertNoSecrets({ synthetic: true, note: text }), SecretInputError, form);
    assert.equal(redactForLog(text), "[REDACTED: possible credential]", form);
  }
});

test("eleven listed words, and ordinary sentences with commas or numbers, are not newly detected", () => {
  const eleven = words.slice(0, 11);
  for (const text of [
    eleven.join(", "), eleven.map((w, i) => `${i + 1}. ${w}`).join("\n"), eleven.map(w => `- ${w}`).join("\n"),
    "Hello, I tried to buy, then sell. It failed twice, sadly.",
    "Steps: 1. open the app 2. click buy 3. it failed.",
    "Bought on Monday, sold on Tuesday; nothing arrived, please check.",
    "Order 12 failed, order 13 worked, order 14 is pending, thanks.",
  ]) assert.equal(detectSecret(text), false, text);
});

test("the list pattern stays fast on adversarial input", () => {
  const started = process.hrtime.bigint();
  for (const text of [
    "a 1" + " ".repeat(16_000) + "!", "a,".repeat(8_000) + "!", ("a 1 " + " ".repeat(40)).repeat(350) + "!",
    ("x, ".repeat(11) + "! ").repeat(450), "a" + " ,".repeat(8_000), "1. ".repeat(5_000) + "a",
  ]) detectSecret(text);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2_000);
});

test("a pasted transaction signature is accepted", { todo: "same shape as a base58 secret key; needs a typed, verified reference and an owner decision" }, () => {
  // An inert 88-character base58 marker, not a real signature.
  assert.equal(detectSecret("outcome unknown for " + "2".repeat(88)), false);
});
