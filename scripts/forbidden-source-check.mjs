#!/usr/bin/env node
// Provenance marker gate, not copyright determination or source similarity detection.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { digest, git, nulFields, trackedPaths, readTreePath, utf8 } from "./security-scan-io.mjs";

const allowlistFile = new URL("../config/forbidden-source-allowlist.json", import.meta.url);
const markers = [
  ["meteora-program", /meteoraag[/\\](?:damm-v2|dynamic-bonding-curve|dynamic-amm|mercurial-dynamic-amm|dynamic-vault|dlmm)(?![a-z0-9_-])/iu],
  ["raydium-sdk", /raydium-sdk-v2/iu],
  ["hyperliquid", /hyperliquid-source/iu],
];
const key = (path, finding) => `${path}\0${finding.kind}\0${finding.digest}`;

// Combined BLOOM + bark-recon tree, rule CG-0 (combined-gate-scope.md under
// docs/bark/recon-import). The BLOOM-owned set is the tree of one pinned BLOOM
// commit, read from the local object store: an exact path list, never a glob.
// The pin is a code constant on purpose (a trust anchor is never an input).
// `names` is the SHA-256 of `git ls-tree -r --name-only --full-tree <commit>`.
// Where that commit is absent (bark-recon alone, or a shallow checkout), or is
// only present in the object store without being an ancestor of HEAD (a fetch
// of the pin into bark-recon alone), the set is empty and every gate applies to
// every file, exactly as before the import.
export const BLOOM_PIN = Object.freeze({
  commit: "539520391e13d49e01e28cf3bb03902fb4f3d718",
  paths: 7216,
  names: "adf04cec247c261ba3e5984c85474d5ee12d0312219ae8028ea95a7e1b8741e8",
});

/** Map of BLOOM-owned path to its blob id at the pin; empty unless the pinned commit is an ancestor of HEAD. */
export function bloomOwnedTree(readGit = git, pin = BLOOM_PIN) {
  try {
    readGit(["--no-replace-objects", "cat-file", "-e", pin.commit + "^{commit}"]);
    // Exit 1 (not an ancestor) and any Git error both throw: the scope stays closed.
    readGit(["--no-replace-objects", "merge-base", "--is-ancestor", pin.commit, "HEAD"]);
  } catch {
    return new Map();
  }
  // A present commit whose listing does not match the pin fails the gate.
  // Replacement refs are ignored: the listing is the commit's own tree.
  const owned = new Map();
  for (const record of nulFields(readGit(["--no-replace-objects", "ls-tree", "-r", "-z", "--full-tree", pin.commit]))) {
    const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})\t([^\0]+)$/u.exec(record);
    if (!entry || owned.has(entry[2])) throw new Error("Unsupported BLOOM manifest entry");
    owned.set(entry[2], entry[1]);
  }
  if (owned.size !== pin.paths || digest([...owned.keys()].map((path) => path + "\n").join("")) !== pin.names) {
    throw new Error("BLOOM manifest does not match its pin");
  }
  return owned;
}

// Rule CG-P1. BLOOM keeps research copies and licence notes that name the
// marked sources (owner decision O7: retained, not shipped). Such a file is out
// of scope only while all three hold: its path is BLOOM-owned, its bytes are
// still the pinned blob, and it is one of the files reviewed at the pin, with
// the number of marker findings it had then. Each entry is the first 96 bits
// of SHA-256 over path, blob id and that number, so an edited file, a new file
// or a new marker hit in an old file fails again. Paths stay out of this file
// because some of them carry a marker themselves; the reviewed list with a
// reason per group is in combined-gate-scope.md.
export const RETAINED_FILES = Object.freeze(`
0725a4e4e6883c1e443ed03c 0865a06b211f785bdbddb978 0acdd4e0ff6fff4b46853d86 0b188aa7f000344b789b095f
0cb6e3b9a84c5c63900290fc 112784eb0c12d9c53b33672b 140c9be8d6179ca7f34055c2 1610decf1b96024b626bb5f8
1725bc617b1bedca7cce227a 191e70cfef6042e8bcd8d8dc 195f19307184ba7c9ad0ad2c 19d14d5b9e2cd5908d4cd4e1
1b3fe92569d2a292da1ca3a6 20c1bc2aef3ad9c094b9882f 256291eb9fd33a8337a51d48 263b76b9d887e650bc715a56
29cdd222d7c28967c2dc951e 2de4dd4e8f320da6b6b4b6ba 3111c46ff14a722e78df3c49 3204e8f9ba04a337e82f50c6
345afa6b999a32f6515813ce 375ccfebb4c3a045790d40c0 37982c832936e72a0413348b 3874b9d95bb21fb5d0661b59
3e5e6c1b9f12693a89410b8f 40109b2304a7fb5e7d46fd54 41d1cfff5770704d87c57f24 440d88981fcccf70bdf33cd2
4cb63e547fca049c169bb763 4d4f1f1224b8b254a991e418 4e0b61f843a90880099f644e 4ff7797c1e6a60376bd231ce
50c512225118c7118378d631 51b8ddc999437e8574f78d64 51c7866717b93371b535e7c5 55f88212e6b6324fece9f1dd
58aeb4aa1069673f7e2d32e1 59004988937b7649f07addec 5d0962b734413190f74e5222 5e4f8a728f72eb0979555ba7
5f4a672a5d7080db0efa6ac3 61cab046599953e9fcc6aabd 64f9fca35ea96801a5f7e4ae 66e1551ef2cd33cc4bcb977e
68ac0d703a3e03afec2ef4fb 6d2582f5cd61efd508700cc0 6e85574467f718a12e2ad2f8 72008846f5c0dad767056d41
73e77833ee71df2092f11a2f 7647c949e7d2274dc762367d 76bf9713c2658fcffb7c7f59 7b961570472f95c32d24ff5f
7c2d090ae88b64e8a51b81b5 8541483f75593846e0205de9 872e2026bd657cd46984f89c 876d3cfa94e95a986d91902d
8eea0502dee61f131c24c3f2 963b9a22e7fe9db4bff8e2b7 96c74d5289578f7697f40544 96ced953c2acc9459e13fcc4
97a82c1e6015ccaddedf3c5c 9d14f4196e47957146b8ac82 9fae7b86919a97004bf47c43 a11185bccf0e0839aec530ef
a265a3c502c32b9a9e7f07b9 a4bae7def809ccfb1c1b4704 a7c3c0482f905d4c3f4d8d9f aa08a027af18379316fd277d
af4960c1d597a9ed71434ae1 b1c4824a83a791118cf95e82 b26ccfe69cac1a92b9c1eb70 b32205175c7f8f993cc0fc67
b5a6793f4b60bae29670213d b9052ca5fc1306bde7650d38 bb136d7d22434470b2b88e9e bf2b3dde80d792ba9862de49
c88e6dfe40063d8eed05b563 c8ba342fff015237e21e84ee cb46989d87926035a5106ffe cc284651c4d3a1bac3361da0
d52e25b5905c4a5768935471 d94fe01534eca4176894bd29 dcf8da91fdefb69699a9b08e 6048500434744cb47be1be27
df7110033dd0545196fb7bd6 e090b9dd6cb048c06411b161 e1b219e53128a8b21f5bfba3 e3268b0f63c638c3a6eb0637
e4059458638213306d8cc2e8 e6af9aee1964319fe3c76d24 f3a599772183487044705d67 f5ede5d98c937aad76ddd6a9
f9456f3950c8441772558fa2 1f6eb08d138d7e79c121a4aa fe717ef96c14fff2ba185a66 ffd78d3cd219a1ab7df784fd
`.split(/\s+/u).filter(Boolean));
const retainedFiles = new Set(RETAINED_FILES);
export const retainedKey = (path, oid, findings) => digest(`${path}\0${oid}\0${findings}`).slice(0, 24);
const blobId = (bytes, length) => createHash(length === 64 ? "sha256" : "sha1")
  .update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

/** True when every marker finding of this file is covered by rule CG-P1. */
export function retainedSource(path, bytes, findings, owned, retained = retainedFiles) {
  const oid = owned.get(path);
  return oid !== undefined && findings > 0 && blobId(bytes, oid.length) === oid &&
    retained.has(retainedKey(path, oid, findings));
}

// Rule CG-P1, lines of an edited register file. Once a register file's bytes
// differ from the pin, only its line findings whose text was a marker line of
// the pinned blob stay out of scope. The pinned blob is read from the object
// store and must hash to the pinned id and be a register file itself (the same
// test as above). Lines are counted per marker kind and line digest, so a
// duplicated old line, an edited old line and any new line fail. Path markers
// are never set aside here, and a file without a pinned register blob (not
// BLOOM-owned, a copy at another path, no pinned commit) gets an empty set.
/** Marker lines of the pinned register blob for this path, counted by kind and line digest. */
export function pinnedMarkerLines(path, owned, approvals = new Set(), readGit = git, retained = retainedFiles) {
  const lines = new Map();
  const oid = owned.get(path);
  if (oid === undefined) return lines;
  let bytes;
  try {
    bytes = readGit(["--no-replace-objects", "cat-file", "blob", oid]);
  } catch {
    return lines;
  }
  const findings = scanSource(path, utf8(bytes) ?? bytes.toString("latin1"), approvals);
  if (!retainedSource(path, bytes, findings.length, owned, retained)) return lines;
  for (const { kind, line, digest: lineDigest } of findings) {
    if (line === 0) continue;
    const id = `${kind}\0${lineDigest}`;
    lines.set(id, (lines.get(id) ?? 0) + 1);
  }
  return lines;
}

/** The findings of an edited file that its pinned marker lines do not cover, in order. */
export function unpinnedFindings(findings, pinned) {
  const left = new Map(pinned);
  return findings.filter(({ kind, line, digest: lineDigest }) => {
    if (line === 0) return true;
    const id = `${kind}\0${lineDigest}`;
    const count = left.get(id) ?? 0;
    if (count === 0) return true;
    left.set(id, count - 1);
    return false;
  });
}

/** Rule CG-P1 for one file: the findings that stay in scope, and whether the whole file was set aside. */
export function scopeFindings(path, bytes, findings, owned, { approvals = new Set(), readGit = git, retained = retainedFiles } = {}) {
  if (retainedSource(path, bytes, findings.length, owned, retained)) return { open: [], whole: true };
  if (!findings.length || !owned.has(path)) return { open: findings, whole: false };
  return { open: unpinnedFindings(findings, pinnedMarkerLines(path, owned, approvals, readGit, retained)), whole: false };
}

export function validateSourceApprovals(entries) {
  if (!Array.isArray(entries)) throw new Error("Invalid forbidden-source allowlist");
  const approvals = new Set();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null ||
        Object.keys(entry).sort().join(",") !== "digest,kind,path,reason" ||
        typeof entry.path !== "string" || !entry.path ||
        entry.path.includes("\\") || entry.path.startsWith("/") ||
        entry.path.split("/").some((part) => part === "" || part === "." || part === "..") ||
        !markers.some(([kind]) => kind === entry.kind) ||
        typeof entry.reason !== "string" || entry.reason.trim().length < 12 ||
        typeof entry.digest !== "string" || !/^[0-9a-f]{64}$/u.test(entry.digest)) {
      throw new Error("Invalid forbidden-source allowlist entry");
    }
    const id = key(entry.path, entry);
    if (approvals.has(id)) throw new Error("Duplicate forbidden-source allowlist entry");
    approvals.add(id);
  }
  return approvals;
}

export function scanSource(path, text, approvals = new Set()) {
  const findings = [];
  for (const [kind, pattern] of markers) {
    // Paths are never suppressible. Only known citation/marker definition lines
    // have narrowly scoped approvals; whole source files are never exempted.
    if (pattern.test(path)) findings.push({ kind, line: 0, digest: digest(path) });
  }
  const lines = text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i++) {
    for (const [kind, pattern] of markers) {
      if (!pattern.test(lines[i].normalize("NFKC"))) continue;
      const finding = { kind, line: i + 1, digest: digest(lines[i]) };
      if (!approvals.has(key(path, finding))) findings.push(finding);
    }
  }
  return findings;
}

function main() {
  if (process.argv.slice(2).join(" ") !== "--check") {
    process.stderr.write("Usage: node scripts/forbidden-source-check.mjs --check\n");
    process.exitCode = 2;
    return;
  }
  try {
    const approvals = validateSourceApprovals(JSON.parse(readFileSync(allowlistFile, "utf8")));
    const owned = bloomOwnedTree();
    let count = 0, retained = 0, files = 0, kept = 0, edited = 0;
    for (const path of trackedPaths()) {
      const bytes = readTreePath(path);
      // Secret scan is responsible for fail-closed binary approvals. Still scan
      // any text bytes decodable within binaries, conservatively including path.
      const text = utf8(bytes) ?? bytes.toString("latin1");
      const findings = scanSource(path, text, approvals);
      const { open, whole } = scopeFindings(path, bytes, findings, owned, { approvals });
      if (whole) {
        retained += findings.length;
        files++;
        continue;
      }
      if (open.length < findings.length) {
        kept += findings.length - open.length;
        edited++;
      }
      for (const { line, kind } of open) {
        process.stderr.write(`forbidden-source: ${JSON.stringify(path)}:${line} [${kind}]\n`);
        count++;
      }
    }
    if (count) process.exitCode = 1;
    else process.stdout.write("forbidden-source: tree marker check passed" + (files
      ? ` (rule CG-P1: ${retained} marker finding(s) in ${files} retained BLOOM-owned file(s), unchanged since the pin, are out of scope)`
      : "") + (edited
      ? ` (rule CG-P1: ${kept} marker line(s) in ${edited} edited retained BLOOM-owned file(s), already there at the pin, are out of scope)`
      : "") + "\n");
  } catch {
    process.stderr.write("forbidden-source: could not complete repository or allowlist read\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
