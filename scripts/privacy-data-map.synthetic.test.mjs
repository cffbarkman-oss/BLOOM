import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInventory, parseInventory, parseRuntimeInventory, storageSignals } from "./privacy-data-map.mjs";

test("storage review detects an added collection and field", () => {
  const path = "packages/example/src/index.ts";
  const original = "class State { readonly rows = new Map<string, number>(); }";
  const changed = "class State { readonly rows = new Map<string, number>(); readonly privateData = new Map<string, string>(); }";
  const first = storageSignals(path, original);
  assert.ok(first.length > 0);
  assert.deepEqual(storageSignals(path, "class State { // spacing\n readonly rows = new Map < string, number > ( ); }"), first);
  assert.notDeepEqual(storageSignals(path, changed), first);
  assert.notDeepEqual(storageSignals(path, "class State { readonly users = new Map<string, number>(); }"), first);
  assert.ok(storageSignals(path, "export interface NewStore { read(): void }").length > 0);
  assert.ok(storageSignals(path, "const users = new Map()").length > 0);
  assert.ok(storageSignals(path, "const records = []").length > 0);
});

test("storage review sees aliased disk writes and table declarations", () => {
  assert.ok(storageSignals("module.ts", 'import { writeFileSync as save } from "node:fs"; save(path, data);').some(signal => signal.startsWith("file-operation:")));
  assert.ok(storageSignals("module.ts", 'import * as fs from "node:fs/promises"; fs.appendFile(path, data);').some(signal => signal.startsWith("file-operation:")));
  assert.deepEqual(storageSignals("01.sql", '-- CREATE TABLE skipped;\nCREATE TABLE IF NOT EXISTS users (id text);\n/* CREATE TABLE ignored; */\nCREATE UNLOGGED TABLE public.other (id text);'), ["table:public.other", "table:users"]);
});

const fingerprint = "1111111111111111-2222222222222222-3333333333333333-4444444444444444";
const newer = "5555555555555555-6666666666666666-7777777777777777-8888888888888888";
const fixturePath = "packages/example/src/state.ts";
const fixtureGroup = "| `example` | `retention.example.seconds` | review-required | synthetic store | synthetic subject | TODO(Q05) |";
const fixtureEvidence = "| `example` | `" + fixturePath + "` | `" + fingerprint + "` |";
const fixtureDocs = fixtureGroup + "\n" + fixtureEvidence;
const fixtureRuntime = 'export const PRIVACY_STORES = [{ id: "example", retentionKey: "retention.example.seconds", disposition: "review-required" }] as const;';

test("map gate detects missing, changed and stale evidence", () => {
  const docs = parseInventory(fixtureDocs);
  const runtime = parseRuntimeInventory(fixtureRuntime);
  assert.deepEqual(checkInventory(new Map([[fixturePath, fingerprint]]), docs, runtime), []);
  assert.deepEqual(checkInventory(new Map([[fixturePath, newer], ["packages/foo/src/store.ts", fingerprint]]), docs, runtime),
    ["changed storage evidence: " + fixturePath, "unregistered storage evidence: packages/foo/src/store.ts"]);
  assert.deepEqual(checkInventory(new Map(), docs, runtime), ["stale storage evidence: " + fixturePath]);
});

test("map gate requires actual registered group and retention key", () => {
  assert.throws(() => parseInventory(fixtureDocs.replace("retention.example.seconds", "retention.other.seconds")), /Invalid or duplicate/);
  assert.throws(() => parseInventory(fixtureDocs + "\n" + fixtureGroup), /Invalid or duplicate/);
  assert.throws(() => parseInventory(fixtureDocs + "\n" + fixtureEvidence), /Duplicate store evidence/);
  assert.throws(() => parseInventory(fixtureGroup + "\n" + fixtureEvidence.replace("`example`", "`other`")), /Unknown or duplicate group/);
  assert.throws(() => parseRuntimeInventory(fixtureRuntime.replace("retention.example.seconds", "retention.other.seconds")), /Invalid runtime/);
  assert.throws(() => parseRuntimeInventory('const PRIVACY_STORES = generated();'), /literal entries/);
  assert.throws(() => parseRuntimeInventory(fixtureRuntime.replace("review-required", "not-known")), /Invalid runtime/);
  const runtime = parseRuntimeInventory(fixtureRuntime.replace("review-required", "purge"));
  assert.deepEqual(checkInventory(new Map([[fixturePath, fingerprint]]), parseInventory(fixtureDocs), runtime),
    ["runtime/document store mismatch: example"]);
});
