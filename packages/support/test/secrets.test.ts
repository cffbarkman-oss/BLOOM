import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoSecrets, detectSecret, redactForLog, SecretInputError } from "../src/secrets.js";
import { secretCorpus as corpus } from "./fixtures/secrets.synthetic.js";

test("secret detector rejects synthetic credential shapes without interpreting them", () => {
  for (const text of [
    corpus.wordRun, corpus.keyShapeShort, corpus.keyShapeLong,
    corpus.pemHeader, ...corpus.keyPrefixes, corpus.passwordAssignment,
  ]) assert.equal(detectSecret(text), true);
});

test("shape detector deliberately permits false positives, even for ordinary prose and identifier shapes", () => {
  assert.equal(detectSecret(corpus.proseCollision), true);
  // The detector cannot determine whether this shape represents a public reference.
  assert.equal(detectSecret(corpus.keyShapeShort), true);
});

test("synthetic missed sensitive-text label demonstrates incomplete detector coverage", () => {
  for (const text of [...corpus.benign, corpus.opaqueText]) assert.equal(detectSecret(text), false);
  assert.equal(redactForLog(corpus.opaqueText), "[OMITTED: support text]");
});

test("log redaction never includes supplied text regardless of the detector result", () => {
  for (const text of [corpus.wordRun, corpus.pemHeader, corpus.passwordAssignment, corpus.keyShapeLong]) {
    const output = redactForLog(text);
    assert.equal(output, "[REDACTED: possible credential]");
    assert.ok(!output.includes(text));
  }
  for (const text of corpus.benign) {
    const output = redactForLog(text);
    assert.equal(output, "[OMITTED: support text]");
    assert.ok(!output.includes(text));
  }
});

test("recursive guard checks nested strings, string keys and labelled credentials", () => {
  for (const payload of [
    { nested: [{ text: corpus.pemHeader }] },
    { reference: { id: corpus.keyShapeLong } },
    { [corpus.keyShapeShort]: "reference-demo" },
    { nested: { "Seed Phrase": corpus.opaqueText } },
    { "Password": corpus.opaqueText },
    { "API_KEY": corpus.opaqueText },
  ]) {
    assert.throws(() => assertNoSecrets(payload), {
      name: "SecretInputError", message: "Support input rejected; never provide credentials",
    });
  }
});

test("recursive guard accepts supported plain data and shared acyclic references", () => {
  const shared = { id: "reference-demo", count: 3n };
  assert.doesNotThrow(() => assertNoSecrets({
    synthetic: true, data: [shared, shared, null, false, 2], summary: corpus.benign[0],
  }));
});

test("recursive guard rejects nonplain data, cycles, symbols, sparse arrays and accessors without invoking them", () => {
  let getterCalls = 0;
  const accessor = { get text() { getterCalls++; return corpus.opaqueText; } };
  const cycle: { self?: object } = {};
  cycle.self = cycle;
  const proxy = new Proxy({}, { ownKeys() { getterCalls++; return []; } });
  for (const payload of [
    accessor, proxy, cycle, new Date(0), new Map(), new Array(2), [undefined],
    { [Symbol("synthetic")]: "reference-demo" },
    Object.defineProperty({}, "text", { value: corpus.opaqueText }),
  ]) assert.throws(() => assertNoSecrets(payload), SecretInputError);
  assert.equal(getterCalls, 0);
});
