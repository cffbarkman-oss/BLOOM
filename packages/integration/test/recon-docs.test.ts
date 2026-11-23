import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const TARGETS: Record<string, string[]> = {
  GMGN: ["gmgn"],
  Photon: ["photon"],
  Axiom: ["axiom"],
  BullX: ["bullx"],
  Trojan: ["trojan"],
  Bloom: ["bloom"],
  Maestro: ["maestro"],
  BonkBot: ["bonkbot"],
  Padre: ["padre"],
  Nova: ["nova"],
  "Pump.fun": ["pump.fun", "pumpfun"],
  Moonshot: ["moonshot"],
  LetsBonk: ["letsbonk"],
  "bags.fm": ["bags.fm", "bagsfm"],
  "DEX Screener": ["dex screener", "dex-screener"],
  Birdeye: ["birdeye"],
  Nansen: ["nansen"],
  Arkham: ["arkham"],
  Bubblemaps: ["bubblemaps"],
  Cielo: ["cielo"],
  Kolscan: ["kolscan"],
};

const reconDir = join(process.cwd(), "docs/recon");
const docs = readdirSync(reconDir)
  .filter((file) => file.endsWith(".md"))
  .map((file) => ({ file, text: readFileSync(join(reconDir, file), "utf8").toLowerCase() }));

test("every named competitor has a recon doc, and at least one states its confidence", () => {
  const missing: string[] = [];
  const unlabelled: string[] = [];
  for (const [target, aliases] of Object.entries(TARGETS)) {
    const matched = docs.filter((doc) => aliases.some((alias) => doc.file.toLowerCase().includes(alias) || doc.text.includes(alias)));
    if (matched.length === 0) { missing.push(target); continue; }
    if (!matched.some((doc) => /\*\*confidence:\*\*/i.test(doc.text))) unlabelled.push(target);
  }
  assert.deepEqual(missing, [], "no recon doc for: " + missing.join(", "));
  assert.deepEqual(unlabelled, [], "no explicit confidence line for: " + unlabelled.join(", "));
});

test("the recon directory holds more docs than competitors", () => {
  assert.ok(docs.length >= 21, "expected the recon corpus, found " + docs.length);
});
test("every finding doc states a confidence, with navigation docs named as exceptions", () => {
  const navigation = new Set(["coverage-index.md", "gaps-and-open-questions.md", "resume-checkpoint.md"]);
  const missing = docs
    .filter((doc) => !navigation.has(doc.file))
    .filter((doc) => !/confidence:/i.test(doc.text))
    .map((doc) => doc.file);
  assert.deepEqual(missing, [], "docs without a confidence line: " + missing.join(", "));
});
