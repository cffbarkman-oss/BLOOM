// Offline fixture inventory. File counts include projections of the same transaction.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, isSignature, ordinaryEntry, readFixtureJson, recordedManifestFilename, sha256 } from "../check-recorded-fixtures.mjs";
import { candidatePrograms } from "../devnet-programs.mjs";

const captures = new URL("../../fixtures/recorded/devnet/", import.meta.url);
const projections = new URL("../../packages/frontier-solana/test/fixtures/recorded/devnet/", import.meta.url);

function disposition(classification, reason) {
  return { classification, reason };
}

// Only a reviewed source decoder may establish these bindings. A document's
// own claim of admission, or similarly named JSON fields, supplies none.
const requiredBindings = [
  "finalized transaction and instruction location",
  "deployment, configuration and execution-time pre/post state",
  "authorized intent, mode and limits",
  "independent native integer predictions",
  "attributable per-asset effects and exact reconciliation",
];

// A reviewed reconstruction is an independent, content-addressed case record.
// Only the in-repository qualification register can supply that side of a match.
// An unfamiliar file cannot register a decoder or nominate its own witnesses.
const qualification = readFixtureJson(fileURLToPath(new URL("../../docs/frontier/F2-QUALIFICATION.json", import.meta.url)));
const digest = /^sha256:[0-9a-f]{64}$/;
function hasReviewedReconstruction(value, tx, path) {
  return qualification.reviewedNativeCases.some(review =>
    review.path === path && review.programId === tx.programId && review.slot === tx.slot &&
    review.signature === tx.signature && review.fixtureSha256 === sha256(canonicalJson(value)) &&
    requiredBindings.every(binding => digest.test(review.evidenceSha256?.[binding])));
}

function classify(value, programs, path, file) {
  const tx = value?.fixture ?? value;
  const wrapper = value?.fixture !== undefined;
  if (/(?:^|[./])(?:synthetic|localnet)(?:[./]|$)/.test(file) || value?.recorded !== true || value.synthetic !== false || tx?.recorded !== true ||
      tx.synthetic !== false || tx.cluster !== "devnet" ||
      (tx.profile === undefined && tx.captureProfile === undefined) ||
      (tx.profile !== undefined && tx.profile !== "devnet") ||
      (tx.captureProfile !== undefined && tx.captureProfile !== "devnet-read-only") ||
      (wrapper && value.captureProfile !== "devnet-read-only")) {
    return disposition("wrong lane", "requires recorded, non-synthetic devnet provenance");
  }
  const ids = tx.programId ? [tx.programId] : Array.isArray(tx.programs) ? tx.programs.map(row => row?.program) : [];
  if (ids.length && !ids.some(id => programs.has(id))) return disposition("wrong program", "outside selected program pair");
  if (!ids.some(id => programs.has(id))) return disposition("unreconstructable", "missing program binding");
  if ((tx.provenance?.commitment ?? tx.commitment) !== "finalized") return disposition("unreconstructable", "missing finality");
  if (!isSignature(tx.signature) || typeof tx.slot !== "string" || !/^[1-9]\d*$/.test(tx.slot)) return disposition("unreconstructable", "missing finalized transaction locator");
  if (tx.rawAccountDataHashes == null || tx.providerIntegers == null)
    return disposition("unreconstructable", "missing bound account state or native integers");
  if (programs.has(tx.programId) && hasReviewedReconstruction(value, tx, path))
    return disposition("admitted", "exact reviewed native reconstruction");

  return disposition("unreconstructable", "no reviewed native execution decoder for this format");
}

export function scanNativeFixtures(path, root = captures, projectionRoot = projections) {
  if (!["dbc-damm", "launchlab-cpmm"].includes(path)) throw Error("Unknown F2 path");
  const programs = new Set(Object.values(candidatePrograms)
    .filter(p => p.name.startsWith("Meteora") === (path === "dbc-damm")).map(p => p.id));
  const rows = [];
  const counts = { admitted: 0, unreconstructable: 0, "wrong program": 0, "wrong lane": 0 };
  function visit(directory, prefix) {
    ordinaryEntry(directory, true);
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = prefix + "/" + entry.name;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) visit(full, file);
      else {
        ordinaryEntry(full, false);
        if (!entry.name.endsWith(".json") || entry.name === recordedManifestFilename) continue;
        const decision = classify(readFixtureJson(full), programs, path, file);
        counts[decision.classification]++;
        rows.push({ file, ...decision });
      }
    }
  }
  const sources = [];
  for (const [prefix, url] of [["captures", root], ["projections", projectionRoot]]) {
    const directory = fileURLToPath(url);
    const exists = lstatSync(directory, { throwIfNoEntry: false }) !== undefined;
    if (exists) visit(directory, prefix);
    sources.push({ source: prefix, status: exists ? "scanned" : "unavailable" });
  }
  return { path, lane: "recorded", profile: "devnet", recorded: true, synthetic: false,
    unit: "fixture files", sources, counts, rows, requiredBindings };
}
