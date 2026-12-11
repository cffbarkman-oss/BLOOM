import test from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { ASTRA_SOL_CAPABILITIES } from "../src/astrasol-contract.js";
import {
  ASTRA_SOL_MODEL_CARDS, ASTRA_SOL_SYNTHETIC_MODEL_VERSION, modelCardForAstraSol, validateAstraSolModelCards,
} from "../src/astrasol-modelcard.js";
import { copyNeutral } from "../src/evidence.js";

function registryWithFirst(card: unknown): readonly unknown[] {
  return [card, ...ASTRA_SOL_MODEL_CARDS.slice(1)];
}

const first = ASTRA_SOL_MODEL_CARDS[0];

test("synthetic AstraSol model cards cover each exact capability and version without claiming model validation", () => {
  assert.equal(validateAstraSolModelCards(ASTRA_SOL_MODEL_CARDS), true);
  assert.deepEqual(ASTRA_SOL_MODEL_CARDS.map(card => card.capability), ASTRA_SOL_CAPABILITIES);
  for (const card of ASTRA_SOL_MODEL_CARDS) {
    assert.equal(modelCardForAstraSol(card.capability, ASTRA_SOL_SYNTHETIC_MODEL_VERSION), card);
    assert.equal(card.synthetic, true);
    assert.deepEqual(card.dataWindow, { from: null, to: null });
    assert.equal(card.heldOutValidated, false);
    assert.equal(card.calibrationReference, null);
    assert.equal(Object.hasOwn(card, "labels"), false);
    assert.equal(Object.hasOwn(card, "holdoutResults"), false);
    assert.equal(statSync(new URL("../../../../" + card.evaluationSummary, import.meta.url)).isFile(), true);
    assert.deepEqual(copyNeutral(card), card);
    assert.equal(Object.isFrozen(card), true);
    assert.equal(Object.isFrozen(card.dataWindow), true);
    assert.equal(Object.isFrozen(card.knownFailureModes), true);
    assert.equal(Object.isFrozen(card.prohibitedUses), true);
  }
  assert.equal(Object.isFrozen(ASTRA_SOL_MODEL_CARDS), true);
  assert.equal(modelCardForAstraSol("discovery", "synthetic-v2"), null);
  assert.equal(modelCardForAstraSol("unknown", ASTRA_SOL_SYNTHETIC_MODEL_VERSION), null);
});

test("AstraSol registry validation rejects missing, duplicate and unrecognised capability cards", () => {
  const cards = [...ASTRA_SOL_MODEL_CARDS];
  for (const registry of [null, {}, cards.slice(1), [...cards, first], registryWithFirst(undefined),
    registryWithFirst(cards[1]), registryWithFirst({ ...first, capability: "unknown" }),
    registryWithFirst({ ...first, modelVersion: "synthetic-v2" })]) {
    assert.equal(validateAstraSolModelCards(registry), false);
  }
});

test("AstraSol registry validation requires explicit unknown windows and unqualified evaluation", () => {
  for (const patch of [{ synthetic: false }, { dataWindow: {} }, { dataWindow: { from: 0, to: null } },
    { dataWindow: { from: null, to: 0 } }, { heldOutValidated: true }, { calibrationReference: "unverified" },
    { evaluationSummary: "docs/eval/unverified.md" }, { evaluationSummary: null }]) {
    assert.equal(validateAstraSolModelCards(registryWithFirst({ ...first, ...patch })), false);
  }
});

test("AstraSol registry validation requires neutral purpose, failure disclosures and every prohibited use", () => {
  for (const patch of [{ purpose: " " }, { purpose: "safe" }, { purpose: null }, { knownFailureModes: [] },
    { knownFailureModes: [" "] }, { knownFailureModes: ["repeat", "repeat"] },
    { knownFailureModes: new Array(1) }, { knownFailureModes: [null] }, { prohibitedUses: [] },
    { prohibitedUses: first.prohibitedUses.slice(1) }, { prohibitedUses: [null] }]) {
    assert.equal(validateAstraSolModelCards(registryWithFirst({ ...first, ...patch })), false);
  }
  for (const key of Object.keys(first)) {
    assert.equal(validateAstraSolModelCards(registryWithFirst(Object.fromEntries(
      Object.entries(first).filter(([field]) => field !== key),
    ))), false);
  }
});
