// A08b report-only CLI. Both SDK archives are read as data, never installed.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, renameSync, rmSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { encodeBase58, findProgramAddress, PublicKey } from "@bark/solana";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { requireAssumption } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
import { readPinnedIdl, releases } from "../verify-meteora-idls.mjs";
import { compareIdls, sha256 } from "./meteora-diff.mjs";

const endpoint = "https://api.devnet.solana.com";
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const metadata = "ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S";
const idlSeed = Buffer.alloc(16);
idlSeed.write("idl");

async function rpc(method, params) {
  const res = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  assert(res.ok, "devnet HTTP " + res.status);
  const reply = await res.json();
  assert(reply.id === 1 && reply.jsonrpc === "2.0" && !reply.error && reply.result, "devnet read failed: " + method);
  return reply.result;
}

function bytes(account, owner, executable) {
  assert.equal(account?.owner, owner);
  assert.equal(account.executable, executable);
  assert.equal(account.data[1], "base64");
  const data = Buffer.from(account.data[0], "base64");
  assert.equal(data.length, account.space);
  return data;
}

async function observe(directory, release) {
  const sdk = readPinnedIdl(directory, release);
  const program = new PublicKey(sdk.address);
  const pda = (owner, seeds) => findProgramAddress(seeds, new PublicKey(owner)).address.toBase58();
  const programData = pda(loader, [program.toBytes()]);
  const idlAddress = pda(metadata, [program.toBytes(), Buffer.alloc(0), idlSeed]);
  const { context, value } = await rpc("getMultipleAccounts", [[sdk.address, programData, idlAddress],
    { encoding: "base64", commitment: "finalized" }]);
  assert(Number.isSafeInteger(context.slot) && context.slot > 0);
  const executable = bytes(value[0], loader, true);
  assert.equal(executable.length, 36);
  assert.equal(executable.readUInt32LE(), 2);
  assert.equal(encodeBase58(executable.subarray(4)), programData);
  const data = bytes(value[1], loader, false);
  assert.equal(data.readUInt32LE(), 3);
  assert([0, 1].includes(data[12]));
  const deployedSlot = data.readBigUInt64LE(4);
  assert(deployedSlot <= BigInt(context.slot));
  const payload = data.subarray(45);
  assert.equal(payload.subarray(0, 4).toString("hex"), "7f454c46");
  const idl = bytes(value[2], metadata, false);
  assert.equal(idl[0], 2);
  assert.equal(encodeBase58(idl.subarray(1, 33)), sdk.address);
  assert.equal(idl[66], 1); // canonical
  assert(idl.subarray(67, 83).equals(idlSeed));
  assert.deepEqual([...idl.subarray(83, 87)], [1, 2, 1, 0]); // UTF-8, zlib, JSON, direct
  const length = idl.readUInt32LE(87);
  assert(length > 0 && 96 + length <= idl.length);
  const json = inflateSync(idl.subarray(96, 96 + length), { maxOutputLength: 4 * 1024 * 1024 });
  const published = JSON.parse(json);
  assert.equal(published.address, sdk.address);
  assert.equal(published.metadata.name, sdk.metadata.name);
  assert.equal(typeof published.metadata.version, "string");
  return { program: sdk.address, contextSlot: context.slot, programData, deployedSlot: deployedSlot.toString(),
    upgradeAuthority: data[12] === 1 ? encodeBase58(data.subarray(13, 45)) : null,
    executableSha256: sha256(payload), sdk: { name: release.name, version: release.version,
      archive: release.filename, integrity: "sha512-" + release.integrity, map: release.map,
      path: release.source, idlVersion: sdk.metadata.version, sha256: Buffer.from(release.sourceHash, "hex").toString("base64") },
    published: { address: idlAddress, version: published.metadata.version, accountSha256: sha256(idl), sha256: sha256(json) },
    ...compareIdls(sdk, published, payload) };
}

if (profile !== "devnet" || !flagEnabled("F06")) throw Error("F06 devnet profile and flag required");
if (process.argv.length !== 3) throw Error("Pass the directory containing the two pinned SDK tarballs");
const genesisHash = await rpc("getGenesisHash", []);
await requireCluster({ getGenesisHash: async () => genesisHash }, "devnet");
requireAssumption("DECISION-Q01-VENUE-QUALIFICATION");
const programs = [];
for (const release of releases) programs.push(await observe(process.argv[2], release));
const observedAt = new Date().toISOString();
const report = { recorded: true, synthetic: false, cluster: "devnet", profile, endpoint, genesisHash,
  commitment: "finalized", sha256Encoding: "base64", observedAt, qualification: "UnqualifiedDeployment", programs };
const output = fileURLToPath(new URL("../../packages/frontier-solana/test/fixtures/recorded/devnet/", import.meta.url));
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, ".meteora-"));
try {
  const destination = join(output, "meteora-probe." + observedAt.slice(0, 10) + ".json");
  writeFileSync(join(staging, "report"), JSON.stringify(report, null, 2) + "\n");
  renameSync(join(staging, "report"), destination);
  console.log(destination);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
