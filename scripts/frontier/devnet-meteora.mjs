// Read-only A08 qualification probe. G7 is open.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { requireAssumption } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

const endpoint = "https://api.devnet.solana.com";
if (profile !== "devnet" || !flagEnabled("F06")) throw Error("F06 devnet profile and flag required");
await requireCluster({
  async getGenesisHash() {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash", params: [] }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error("Devnet genesis read failed");
    return (await response.json()).result;
  },
}, "devnet");
requireAssumption("DECISION-Q01-VENUE-QUALIFICATION");

// Hash the entire IDL, ignoring object field order and whitespace only.
// Pins come from the JSON source files in the SDK tarballs' dist/index.js.map.
function sortedObject(_key, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

const pins = [
  ["dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", "0.2.2", "2f1c7a067c14e4d9b3e7e5265be14fe461828e93b3bc5b7d4b962fbf11bb92ae"],
  ["cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", "0.2.5", "a15fcdb9508064287beac5f8248e80b405fa585ba2cbf7ec44cba3c805b744db"],
];
const directory = mkdtempSync(join(tmpdir(), "bark-devnet-idls-"));
try {
  for (const [program, expectedVersion, expectedHash] of pins) {
    const path = join(directory, program + ".json");
    execFileSync("anchor", ["idl", "fetch", program, "--provider.cluster", endpoint,
      "--commitment", "finalized", "-o", path], { timeout: 60000, stdio: "pipe" });
    const idl = JSON.parse(readFileSync(path, "utf8"));
    const hash = createHash("sha256").update(JSON.stringify(idl, sortedObject)).digest("hex");
    const idlMatches = idl.address === program && hash === expectedHash && idl.metadata?.version === expectedVersion;
    console.log(JSON.stringify({ program, expectedVersion, publishedVersion: idl.metadata?.version,
      expectedHash, publishedHash: hash, idlMatches }));
    if (!idlMatches) process.exitCode = 1;
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
if (process.exitCode) console.error("UnqualifiedDeployment: devnet IDL differs from the SDK pin");
else console.log("Published IDLs match. Independent executable and route qualification remain pending.");
