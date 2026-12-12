// Offline fixture inventory. File counts include projections of the same transaction.
import { lstatSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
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
const repository = fileURLToPath(new URL("../../", import.meta.url));
const digest = /^sha256:[0-9a-f]{64}$/;
const plain = value => value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;

// A register entry names one evidence file per required binding:
//   evidence: { "<binding>": { file: "<repository-relative path>", sha256: "sha256:<hex>" } }
// The digest is sha256 over the canonical JSON of the parsed file, the same
// convention as fixtureSha256. A digest string alone proves nothing: the file
// must exist inside the repository, be an ordinary JSON file reached without
// symbolic links, and hash to the recorded value.
function resolveEvidencePath(root, file) {
  if (typeof file !== "string" || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(file) ||
      file.split("/").some(part => part === "." || part === "..")) return undefined;
  const full = resolve(root, file);
  const inside = relative(root, full);
  return inside && !inside.startsWith("..") && !isAbsolute(inside) ? full : undefined;
}

// Returns undefined when every binding's evidence resolves and matches, else a
// fixed refusal reason naming the binding (never the supplied path or bytes).
function evidenceRefusal(review, root) {
  const evidence = review.evidence;
  if (!plain(evidence) || Object.keys(evidence).length !== requiredBindings.length ||
      !requiredBindings.every(binding => Object.hasOwn(evidence, binding))) {
    return "malformed register entry: evidence must name exactly the required bindings";
  }
  for (const binding of requiredBindings) {
    const entry = evidence[binding];
    if (!plain(entry) || Object.keys(entry).sort().join() !== "file,sha256" || typeof entry.file !== "string" ||
        !digest.test(entry.sha256)) {
      return "malformed register entry: " + binding;
    }
    const full = resolveEvidencePath(root, entry.file);
    if (full === undefined) return "evidence path leaves the repository: " + binding;
    let present;
    try { present = lstatSync(full, { throwIfNoEntry: false }) !== undefined; } catch { present = false; }
    if (!present) return "evidence file missing: " + binding;
    let actual;
    try { actual = sha256(canonicalJson(readFixtureJson(full))); }
    catch { return "evidence file unreadable, not an ordinary in-repository file or not JSON: " + binding; }
    if (actual !== entry.sha256) return "evidence digest mismatch: " + binding;
  }
  return undefined;
}

// The fixture must match exactly one register entry, and that entry's evidence
// must resolve and hash before the case can count as admitted.
function reviewedReconstruction(value, tx, path, register, root) {
  const matches = register.reviewedNativeCases.filter(review => plain(review) &&
    review.path === path && review.programId === tx.programId && review.slot === tx.slot &&
    review.signature === tx.signature && review.fixtureSha256 === sha256(canonicalJson(value)));
  if (matches.length === 0) return disposition("unreconstructable", "no reviewed native execution decoder for this format");
  if (matches.length > 1) return disposition("unreconstructable", "ambiguous register: more than one entry for this fixture");
  const refusal = evidenceRefusal(matches[0], root);
  return refusal === undefined ? disposition("admitted", "exact reviewed native reconstruction")
    : disposition("unreconstructable", "reviewed evidence refused: " + refusal);
}

function classify(value, programs, path, file, register, root) {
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
  if (!programs.has(tx.programId)) return disposition("unreconstructable", "no reviewed native execution decoder for this format");
  return reviewedReconstruction(value, tx, path, register, root);
}

// `register` and `repositoryRoot` default to the in-repository register and this
// checkout; tests pass their own to reach the admit and refusal paths.
export function scanNativeFixtures(path, root = captures, projectionRoot = projections,
  { register = qualification, repositoryRoot = repository } = {}) {
  if (!["dbc-damm", "launchlab-cpmm"].includes(path)) throw Error("Unknown F2 path");
  if (!plain(register) || !Array.isArray(register.reviewedNativeCases)) throw Error("Malformed F2 qualification register");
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
        const decision = classify(readFixtureJson(full), programs, path, file, register, repositoryRoot);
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
