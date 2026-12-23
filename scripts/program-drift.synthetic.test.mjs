import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { inspect } from "node:util";
import { deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { PublicKey } from "../packages/solana/dist/src/public-key.js";
import { findProgramAddress } from "../packages/solana/dist/src/pda.js";
import { candidatePrograms } from "./devnet-programs.mjs";
import {
  anchorIdlAddress, canonicalIdlSha256, programDataAddress, runDrift, upgradeableLoader,
} from "./program-drift.mjs";

// Recorded-response shaped but entirely invented accounts. No live program or
// key material is needed to exercise the monitor; no network calls are permitted.
const fixture = JSON.parse(readFileSync(new URL("./program-drift.synthetic.json", import.meta.url), "utf8"));
const { programId, idlAddress, programDataAddress: dataAddress } = fixture;
const devnetUrl = "https://api.devnet.solana.com/";
const mainnetUrl = "https://api.mainnet-beta.solana.com/";
const timestamp = "2026-12-05T05:06:07.000Z";
const enabled = { BARK_DRIFT_ENABLED: "1", BARK_RPC_URL: devnetUrl };
const entry = {
  cluster: "devnet", programId, name: "Synthetic Program",
  decoderModules: ["packages/pumpfun/src/decode-transaction.ts"],
  expected: {
    executableSha256: fixture.executableSha256,
    deployedSlot: fixture.slot,
    upgradeAuthority: fixture.upgradeAuthority,
    idlVersion: fixture.idlVersion,
    idlSha256: fixture.idlSha256,
    sourceIdlSha256: fixture.sourceIdlSha256,
  },
  provenance: ["invented fixture"],
  idlAccountKind: "anchor",
  addressBasis: "documented-devnet",
};

function stub({ accounts = fixture.accounts, env = enabled, programs = [entry], response } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url: String(url), ...body });
    assert.ok([devnetUrl, mainnetUrl].includes(String(url)));
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    const headers = new Headers(options.headers);
    assert.equal(headers.has("authorization"), false);
    assert.equal(headers.has("cookie"), false);
    assert.equal(body.jsonrpc, "2.0");
    assert.equal(body.method, "getAccountInfo", "read-only RPC");
    assert.equal(body.params.length, 2);
    assert.equal(body.params[1].commitment, "finalized");
    assert.equal(body.params[1].encoding, "base64");
    assert.ok(Object.hasOwn(accounts, body.params[0]), "unexpected account");
    const result = accounts[body.params[0]];
    return response ? response(body, result) : Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  const manifest = { schemaVersion: 1, programs };
  return { calls, options: { env, manifest, fetchImpl, now: () => new Date(timestamp) } };
}

function modify(address, change) {
  const accounts = structuredClone(fixture.accounts);
  change(accounts[address]);
  return accounts;
}
function changeBytes(address, change) {
  return modify(address, result => {
    const old = Buffer.from(result.value.data[0], "base64");
    const bytes = change(old) ?? old;
    result.value.data[0] = bytes.toString("base64");
    result.value.space = bytes.length;
  });
}
function idlWith(document) {
  return idlWithJson(JSON.stringify(document));
}
function idlWithJson(json) {
  const bytes = deflateSync(Buffer.from(json));
  return changeBytes(idlAddress, old => {
    const account = Buffer.concat([old.subarray(0, 44), bytes]);
    account.writeUInt32LE(bytes.length, 40);
    return account;
  });
}
function one(report, expectedEnabled = true) {
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.enabled, expectedEnabled);
  assert.equal(report.generatedAt, timestamp);
  assert.equal(report.rows.length, 1);
  const row = report.rows[0];
  assert.equal(row.programId, programId);
  assert.equal(row.cluster, "devnet");
  assert.ok(Array.isArray(row.reasons));
  return row;
}

test("address vectors and canonical IDL hash match recorded fixture", () => {
  assert.equal(fixture.synthetic, true);
  assert.equal(programDataAddress(programId), dataAddress);
  assert.equal(anchorIdlAddress(programId), idlAddress);
  assert.equal(canonicalIdlSha256(fixture.idlObject), fixture.idlSha256);
  assert.equal(canonicalIdlSha256({ name: fixture.idlObject.name, instructions: [], version: fixture.idlVersion }), fixture.idlSha256);
  assert.notEqual(canonicalIdlSha256({ ...fixture.idlObject, instructions: [{ name: "invented" }] }), fixture.idlSha256);
  assert.notEqual(canonicalIdlSha256({ ...fixture.idlObject, instructions: [1, 2] }),
    canonicalIdlSha256({ ...fixture.idlObject, instructions: [2, 1] }));
  assert.notEqual(fixture.idlSha256, fixture.sourceIdlSha256, "raw-source digest differs");
});

test("disabled mode never calls fetch", async () => {
  for (const env of [{}, { BARK_DRIFT_ENABLED: "true", BARK_RPC_URL: devnetUrl }]) {
    const io = stub({ env });
    const report = await runDrift(io.options);
    assert.equal(report.enabled, false);
    assert.equal(io.calls.length, 0);
    assert.ok(report.rows.every(row => row.status !== "unchanged"));
  }
});

test("matched pins produce unchanged report using finalized account reads", async () => {
  const io = stub();
  const original = structuredClone(io.options.manifest);
  const row = one(await runDrift(io.options));
  assert.equal(row.status, "unchanged");
  assert.equal(row.pinsMatch, true);
  assert.deepEqual(row.observed, {
    ...row.observed,
    executableSha256: fixture.executableSha256,
    deployedSlot: fixture.slot,
    upgradeAuthority: fixture.upgradeAuthority,
    idlVersion: fixture.idlVersion,
    idlSha256: fixture.idlSha256,
  });
  assert.deepEqual(io.options.manifest, original, "pins never modified");
  const output = JSON.stringify(row);
  assert.equal(output.includes(fixture.accounts[programId].value.data[0]), false);
  assert.equal(output.includes(fixture.accounts[dataAddress].value.data[0]), false);
  assert.equal(output.includes(fixture.accounts[idlAddress].value.data[0]), false);
  assert.equal(output.includes(devnetUrl), false);
  assert.deepEqual(io.calls.map(call => call.params[0]), [programId, dataAddress, idlAddress]);
  for (const call of io.calls.slice(1)) {
    assert.ok(call.params[1].minContextSlot >= 450);
  }
});

test("executable hash covers ProgramData payload and allocated bytes", async () => {
  const io = stub({ accounts: changeBytes(dataAddress, bytes => {
    bytes[bytes.length - 1] = 42;
  }) });
  const row = one(await runDrift(io.options));
  assert.equal(row.status, "upgraded");
  assert.equal(row.pinsMatch, false);
  assert.notEqual(row.observed.executableSha256, fixture.executableSha256);
  assert.equal(row.observed.upgradeAuthority, fixture.upgradeAuthority);
  assert.equal(row.observed.idlSha256, fixture.idlSha256);
});

test("deployment slot change is visible even when payload is identical", async () => {
  const io = stub({ accounts: changeBytes(dataAddress, bytes => { bytes.writeBigUInt64LE(401n, 4); }) });
  const row = one(await runDrift(io.options));
  assert.equal(row.status, "upgraded");
  assert.equal(row.pinsMatch, false);
  assert.equal(row.observed.deployedSlot, 401);
  assert.equal(row.observed.executableSha256, fixture.executableSha256);
});

test("authority change is distinct from executable drift", async () => {
  const io = stub({ accounts: changeBytes(dataAddress, bytes => { bytes[13] = 56; }) });
  const row = one(await runDrift(io.options));
  assert.equal(row.status, "authority-changed");
  assert.equal(row.pinsMatch, false);
  assert.notEqual(row.observed.upgradeAuthority, fixture.upgradeAuthority);
  assert.equal(row.observed.executableSha256, fixture.executableSha256);
});

test("immutable ProgramData is distinct from unknown authority", async () => {
  // Loader reserves the same fixed metadata size even when its Option is None.
  const accounts = changeBytes(dataAddress, bytes => { bytes[12] = 0; });
  const changed = one(await runDrift(stub({ accounts }).options));
  assert.equal(changed.status, "authority-changed");
  assert.equal(changed.observed.upgradeAuthority, "immutable");
  assert.equal(changed.pinsMatch, false);
  const immutable = { ...entry, expected: { ...entry.expected, upgradeAuthority: "immutable" } };
  const matched = one(await runDrift(stub({ accounts, programs: [immutable] }).options));
  assert.equal(matched.status, "unchanged");
  assert.equal(matched.pinsMatch, true);
  assert.equal(matched.observed.executableSha256, fixture.executableSha256);
});

test("IDL version and content drift are independently detected", async () => {
  for (const idl of [{ ...fixture.idlObject, version: "0.1.8" }, { ...fixture.idlObject, instructions: [{ name: "invented" }] }]) {
    const row = one(await runDrift(stub({ accounts: idlWith(idl) }).options));
    assert.equal(row.status, "idl-mismatch");
    assert.equal(row.pinsMatch, false);
    assert.equal(row.observed.idlVersion, idl.version);
    assert.notEqual(row.observed.idlSha256, fixture.idlSha256);
    assert.equal(row.observed.executableSha256, fixture.executableSha256);
  }
});

test("simultaneous drift retains each mismatch reason", async () => {
  const accounts = idlWith({ ...fixture.idlObject, version: "0.1.8" });
  accounts[dataAddress] = changeBytes(dataAddress, data => {
    data[data.length - 1] ^= 1;
    data[13] ^= 1;
    data.writeBigUInt64LE(401n, 4);
  })[dataAddress];
  const row = one(await runDrift(stub({ accounts }).options));
  assert.equal(row.status, "upgraded");
  assert.equal(row.pinsMatch, false);
  for (const reason of [
    "executable-changed", "deployment-slot-changed", "upgrade-authority-changed",
    "idl-version-changed", "idl-hash-changed",
  ]) assert.ok(row.reasons.includes(reason), reason);
});

test("modern IDL metadata version is decoded", async () => {
  const modern = {
    address: programId, metadata: { name: "synthetic_program", version: "0.2.0", spec: "0.1.0" },
    instructions: [],
  };
  // This is a wholly new expected interface, not a migration of any real pin.
  const row = one(await runDrift(stub({ accounts: idlWith(modern) }).options));
  assert.equal(row.observed.idlVersion, "0.2.0");
  assert.equal(row.observed.idlSha256, canonicalIdlSha256(modern));
  assert.equal(row.status, "idl-mismatch");
  assert.equal(row.pinsMatch, false);
});

test("unknown expected deployment evidence denies positive status", async () => {
  for (const key of ["executableSha256", "deployedSlot", "upgradeAuthority", "idlVersion", "idlSha256"]) {
    const incomplete = { ...entry, expected: { ...entry.expected, [key]: null } };
    const row = one(await runDrift(stub({ programs: [incomplete] }).options));
    assert.equal(row.status, "unavailable");
    assert.equal(row.pinsMatch, false);
    assert.ok(row.reasons.length > 0);
  }
});

test("wrong loader, program pointer, and malformed state are not accepted", async () => {
  for (const accounts of [
    modify(programId, result => { result.value.owner = programId; }),
    modify(programId, result => { result.value.executable = false; }),
    changeBytes(programId, old => { old.fill(0, 4); }),
    changeBytes(programId, old => { old.writeUInt32LE(3, 0); }),
    changeBytes(programId, old => old.subarray(0, 35)),
    modify(dataAddress, result => { result.value.owner = programId; }),
    modify(dataAddress, result => { result.value.executable = true; }),
    changeBytes(dataAddress, old => { old.writeUInt32LE(2, 0); }),
    changeBytes(dataAddress, old => { old[12] = 2; }),
    changeBytes(dataAddress, old => old.subarray(0, 44)),
    changeBytes(dataAddress, old => old.subarray(0, 45)),
    changeBytes(dataAddress, old => { old.writeBigUInt64LE(451n, 4); }),
    changeBytes(dataAddress, old => { old.writeBigUInt64LE(2n ** 54n, 4); }),
    modify(programId, result => { result.value.data = ["bad-base64!", "base64"]; }),
  ]) {
    const row = one(await runDrift(stub({ accounts }).options));
    assert.equal(row.status, "unavailable");
    assert.equal(row.pinsMatch, false);
    assert.equal(row.observed.executableSha256, null);
    assert.ok(row.reasons.length > 0);
  }
});

test("missing observations remain unavailable", async () => {
  for (const address of [programId, dataAddress, idlAddress]) {
    const row = one(await runDrift(stub({ accounts: modify(address, result => { result.value = null; }) }).options));
    assert.ok(["unavailable", "idl-mismatch"].includes(row.status));
    assert.equal(row.pinsMatch, false);
    assert.ok(row.reasons.length > 0);
    assert.equal(row.observed[address === idlAddress ? "idlSha256" : "executableSha256"], null);
  }
});

test("invalid IDL account data is never a match", async () => {
  for (const accounts of [
    modify(idlAddress, result => { result.value.owner = dataAddress; }),
    modify(idlAddress, result => { result.value.executable = true; }),
    changeBytes(idlAddress, old => { old[0] ^= 1; }),
    changeBytes(idlAddress, old => {
      // The legacy Anchor discriminator is namespaced "internal", not "account".
      old.set(createHash("sha256").update("account:IdlAccount").digest().subarray(0, 8), 0);
    }),
    changeBytes(idlAddress, old => old.subarray(0, 43)),
    changeBytes(idlAddress, old => { old.writeUInt32LE(0xffffffff, 40); }),
    changeBytes(idlAddress, old => { old[44] = 42; }),
    idlWith({ name: "synthetic_program", instructions: [] }),
  ]) {
    const row = one(await runDrift(stub({ accounts }).options));
    assert.ok(["unavailable", "idl-mismatch"].includes(row.status));
    assert.equal(row.pinsMatch, false);
    assert.ok(row.reasons.length > 0);
  }
});

test("duplicate JSON members in provider responses and IDLs are rejected", async () => {
  const rpc = stub({
    response: (body, result) => new Response('{"jsonrpc":"2.0","id":' + body.id +
      ',"id":' + body.id + ',"result":' + JSON.stringify(result) + '}'),
  });
  const rpcRow = one(await runDrift(rpc.options));
  assert.equal(rpcRow.status, "unavailable");
  assert.equal(rpcRow.pinsMatch, false);
  assert.ok(rpcRow.reasons.includes("rpc-invalid-response"));
  const json = '{"version":"0.1.7","\\u0076ersion":"0.1.7","name":"synthetic_program","instructions":[]}';
  const idlRow = one(await runDrift(stub({ accounts: idlWithJson(json) }).options));
  assert.equal(idlRow.status, "unavailable");
  assert.equal(idlRow.pinsMatch, false);
  assert.equal(idlRow.observed.idlSha256, null);
  assert.ok(idlRow.reasons.includes("invalid-idl-json"));
});

test("stale contexts cannot qualify a decoder", async () => {
  const accounts = modify(dataAddress, result => { result.context.slot = 449; });
  const row = one(await runDrift(stub({ accounts }).options));
  assert.equal(row.status, "unavailable");
  assert.equal(row.pinsMatch, false);
});

test("not yet active deployment cannot match", async () => {
  const accounts = changeBytes(dataAddress, bytes => { bytes.writeBigUInt64LE(450n, 4); });
  const pending = { ...entry, expected: { ...entry.expected, deployedSlot: 450 } };
  const row = one(await runDrift(stub({ accounts, programs: [pending] }).options));
  assert.equal(row.status, "unavailable");
  assert.equal(row.pinsMatch, false);
});

test("mainnet requires canonical runner read permission as well as tool opt-in", async () => {
  const programs = [entry, { ...entry, cluster: "mainnet-beta" }];
  for (const flag of [undefined, "", "0", "true", " 1 "]) {
    const io = stub({ programs, env: { ...enabled, BARK_DRIFT_MAINNET_READ: "1",
      BARK_MAINNET_READ: flag, BARK_RPC_ALLOW_MAINNET: "1", BARK_DRIFT_MAINNET_RPC_URL: mainnetUrl } });
    const result = await runDrift(io.options);
    assert.deepEqual(result.rows.map(row => row.cluster), ["devnet"]);
    assert.equal(io.calls.length, 3);
    assert.ok(io.calls.every(call => call.url === devnetUrl));
  }
});

test("mainnet requires exact opt-in and a separate endpoint", async () => {
  const main = { ...entry, cluster: "mainnet-beta" };
  const programs = [entry, main];
  for (const flag of [undefined, "true", "0"]) {
    const io = stub({ programs, env: { ...enabled, BARK_MAINNET_READ: "1", BARK_DRIFT_MAINNET_READ: flag, BARK_DRIFT_MAINNET_RPC_URL: mainnetUrl } });
    const result = await runDrift(io.options);
    assert.deepEqual(result.rows.map(row => row.cluster), ["devnet"]);
    assert.equal(io.calls.length, 3);
    assert.ok(io.calls.every(call => call.url === devnetUrl));
  }
  const missing = stub({ programs, env: { ...enabled, BARK_MAINNET_READ: "1", BARK_DRIFT_MAINNET_READ: "1" } });
  const report = await runDrift(missing.options);
  assert.equal(missing.calls.length, 0);
  assert.deepEqual(report.rows.map(row => row.cluster), ["devnet", "mainnet-beta"]);
  assert.ok(report.rows.every(row => row.status !== "unchanged"));
  const both = stub({ programs, env: { ...enabled, BARK_MAINNET_READ: "1", BARK_DRIFT_MAINNET_READ: "1", BARK_DRIFT_MAINNET_RPC_URL: mainnetUrl } });
  const allowed = await runDrift(both.options);
  assert.deepEqual(both.calls.map(call => call.url), [devnetUrl, devnetUrl, devnetUrl, mainnetUrl, mainnetUrl, mainnetUrl]);
  assert.deepEqual(allowed.rows.map(row => row.status), ["unchanged", "unchanged"]);
});

test("unsafe URLs are rejected without leaking them", async () => {
  const unsuitable = [
    "", "http://api.devnet.solana.com/", "https://api.devnet.solana.com/path", "https://api.devnet.solana.com/?invented=marker",
    "https://api.devnet.solana.com/#invented", "https://invented@api.devnet.solana.com/",
    "https://api.devnet.solana.com:8443/", "https://example.invalid/",
    "https://api.mainnet-beta.solana.com/",
  ];
  for (const url of unsuitable) {
    const io = stub({ env: { ...enabled, BARK_RPC_URL: url } });
    const report = await runDrift(io.options);
    assert.equal(io.calls.length, 0);
    assert.ok(report.rows.every(row => row.status !== "unchanged"));
    if (url) assert.equal(JSON.stringify(report).includes(url), false);
  }
});

test("HTTP, RPC, and transport errors are sanitized in the report", async () => {
  const detail = "provider invented detail " + devnetUrl;
  for (const response of [
    () => { throw new Error(detail); },
    () => new Response(detail, { status: 503 }),
    body => Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: detail } }),
    body => Response.json({ jsonrpc: "2.0", id: Number(body.id) + 1, result: fixture.accounts[programId] }),
  ]) {
    const io = stub({ response });
    const report = await runDrift(io.options);
    assert.equal(one(report).status, "unavailable");
    assert.equal(one(report).pinsMatch, false);
    assert.equal(JSON.stringify(report).includes(detail), false);
    assert.equal(JSON.stringify(report).includes(devnetUrl), false);
  }
});

test("authentication refusal stops all subsequent reads", async () => {
  const second = { ...entry, programId: dataAddress };
  for (const status of [401, 403]) {
    const io = stub({
      programs: [entry, second, { ...entry, cluster: "mainnet-beta" }],
      env: { ...enabled, BARK_MAINNET_READ: "1", BARK_DRIFT_MAINNET_READ: "1", BARK_DRIFT_MAINNET_RPC_URL: mainnetUrl },
      response: () => new Response("not available", { status }),
    });
    const report = await runDrift(io.options);
    assert.equal(io.calls.length, 1);
    assert.ok(report.rows.every(row => row.status === "unavailable" && row.pinsMatch === false));
    assert.equal(report.stopped, true);
    assert.ok(report.rows[0].reasons.includes("rpc-auth-required-or-denied"));
    assert.ok(report.rows.slice(1).every(row => row.reasons.includes("stopped-after-rpc-denial")));
  }
});

test("duplicate or malformed local pins fail before RPC", async () => {
  for (const programs of [
    [entry, entry], [{ ...entry, programId: "invalid" }],
    [{ ...entry, expected: { ...entry.expected, executableSha256: "wrong" } }],
  ]) {
    const io = stub({ programs });
    await assert.rejects(() => runDrift(io.options), /invalid-program-manifest/u);
    assert.equal(io.calls.length, 0);
  }
});

test("unsupported IDL publication and unverified deployment bindings deny qualification", async () => {
  const metadata = { ...entry, idlAccountKind: "program-metadata" };
  const io = stub({ programs: [metadata] });
  const metadataRow = one(await runDrift(io.options));
  assert.equal(metadataRow.pinsMatch, false);
  assert.equal(metadataRow.observed.idlSha256, null);
  assert.ok(metadataRow.reasons.length > 0);
  assert.equal(io.calls.some(call => call.params[0] === idlAddress), false, "unsupported publication is not Anchor");
  const candidate = { ...entry, addressBasis: "unverified-devnet-candidate" };
  const candidateIo = stub({ programs: [candidate] });
  const candidateRow = one(await runDrift(candidateIo.options), false);
  assert.equal(candidateRow.pinsMatch, false);
  assert.equal(candidateIo.calls.length, 0);
  const repoPin = { ...entry, addressBasis: "repo-pin-unverified-devnet" };
  const repoIo = stub({ programs: [repoPin] });
  const repoRow = one(await runDrift(repoIo.options));
  assert.equal(repoRow.status, "unavailable");
  assert.equal(repoRow.pinsMatch, false);
  assert.equal(repoRow.observed.executableSha256, fixture.executableSha256);
  assert.equal(repoIo.calls.length, 3);
});

test("canonical IDL hashing includes all object fields and preserves arrays", () => {
  assert.equal(canonicalIdlSha256({ z: { b: 2, a: 1 }, a: [true, null] }),
    createHash("sha256").update('{"a":[true,null],"z":{"a":1,"b":2}}').digest("hex"));
});

// Rebuild a JSON value with the members of every object reordered.
function reorder(value, order) {
  if (Array.isArray(value)) return value.map(child => reorder(child, order));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(order(Object.keys(value)).map(key => [key, reorder(value[key], order)]));
}
const orders = {
  reversed: keys => keys.toReversed(),
  rotated: keys => [...keys.slice(1), ...keys.slice(0, 1)],
  sorted: keys => keys.toSorted(),
};
const nestedIdl = {
  version: "0.1.7", name: "synthetic_program",
  instructions: [
    { name: "open", accounts: [{ name: "payer", isMut: true, isSigner: true }, { name: "vault", isMut: true, isSigner: false }], args: [] },
    { name: "close", accounts: [], args: [{ name: "amount", type: { option: { vec: "u64" } } }] },
  ],
  types: [{ name: "Vault", type: { kind: "struct", fields: [{ name: "owner", type: "publicKey" }, { name: "bump", type: "u8" }] } }],
};

test("key order at any depth never changes the digest while array order always does", async () => {
  const digest = canonicalIdlSha256(nestedIdl);
  const programs = [{ ...entry, expected: { ...entry.expected, idlSha256: digest } }];
  for (const [name, order] of Object.entries(orders)) {
    const shuffled = reorder(nestedIdl, order);
    assert.notEqual(JSON.stringify(shuffled), JSON.stringify(nestedIdl), name + " must really change the text");
    assert.equal(canonicalIdlSha256(shuffled), digest, name);
    const row = one(await runDrift(stub({ accounts: idlWith(shuffled), programs }).options));
    assert.equal(row.status, "unchanged", name);
    assert.equal(row.observed.idlSha256, digest, name);
  }
  // Account and argument order is part of the ABI, so it must stay visible.
  const reversals = [
    idl => { idl.instructions.reverse(); },
    idl => { idl.instructions[0].accounts.reverse(); },
    idl => { idl.types[0].type.fields.reverse(); },
  ];
  const digests = new Set([digest]);
  for (const reverse of reversals) {
    const changed = structuredClone(nestedIdl);
    reverse(changed);
    digests.add(canonicalIdlSha256(changed));
    const row = one(await runDrift(stub({ accounts: idlWith(changed), programs }).options));
    assert.equal(row.status, "idl-mismatch");
    assert.deepEqual(row.reasons, ["idl-hash-changed"]);
  }
  assert.equal(digests.size, reversals.length + 1);
});

test("canonical text is pinned for integer-like, escaped and prototype-named keys", () => {
  const cases = [
    ['{"b":1,"10":2,"9":3,"":4}', '{"":4,"10":2,"9":3,"b":1}'],
    ['{"\\u00e9":1,"z":2,"\\ud83d\\ude00":3,"\\uffff":4}', '{"z":2,"\u00e9":1,"\u{1f600}":3,"\uffff":4}'],
    ['{"__proto__":{"b":1,"a":2},"constructor":null}', '{"__proto__":{"a":2,"b":1},"constructor":null}'],
    ['[ 1.50, 1e3,-0.25 ,true, [ ], { } ]', "[1.5,1000,-0.25,true,[],{}]"],
    ['"\\ud800"', '"\\ud800"'],
  ];
  for (const [source, canonical] of cases) {
    assert.equal(canonicalIdlSha256(JSON.parse(source)), createHash("sha256").update(canonical).digest("hex"), source);
  }
  const bare = Object.assign(Object.create(null), { b: 1, a: 2 });
  assert.equal(canonicalIdlSha256(bare), canonicalIdlSha256({ a: 2, b: 1 }));
  assert.notEqual(canonicalIdlSha256(JSON.parse('{"__proto__":{}}')), canonicalIdlSha256({}));
});

test("values that JSON cannot carry unchanged are refused instead of hashed", () => {
  class Instance { constructor() { this.a = 1; } }
  const cycle = {};
  cycle.self = cycle;
  const listCycle = [];
  listCycle.push(listCycle);
  const refused = {
    undefined, function: () => 1, symbol: Symbol("invented"), bigint: 1n,
    nan: NaN, infinity: Infinity, negativeInfinity: -Infinity,
    unsafeInteger: 2 ** 53, negativeUnsafeInteger: -(2 ** 53),
    map: new Map([["a", 1]]), set: new Set([1]), date: new Date(0), regexp: /a/u, error: new Error("invented"),
    bytes: new Uint8Array(2), buffer: Buffer.from("a"), promise: Promise.resolve(1),
    instance: new Instance(), boxedString: Object("a"), boxedNumber: Object(1), inherited: Object.create({ a: 1 }),
    symbolMember: { [Symbol("invented")]: 1 }, hiddenMember: Object.defineProperty({}, "a", { value: 1 }),
    hole: [, 1], allHoles: new Array(3), namedArrayMember: Object.assign([1], { a: 1 }),
    holeAndNamedMember: Object.assign([, 1], { a: 1 }),
    cycle, listCycle,
  };
  const nested = [
    value => value, value => ({ a: value }), value => [value], value => ({ ...fixture.idlObject, instructions: [{ args: [value] }] }),
  ];
  for (const [name, value] of Object.entries(refused)) {
    for (const place of nested) {
      assert.throws(() => canonicalIdlSha256(place(value)), { message: "invalid-idl-json" }, name);
    }
  }
  const nest = depth => { let value = 0; for (let level = 0; level < depth; level++) value = [value]; return value; };
  assert.match(canonicalIdlSha256(nest(128)), /^[0-9a-f]{64}$/u);
  assert.throws(() => canonicalIdlSha256(nest(129)), { message: "invalid-idl-json" });
});

test("address helpers accept only the base58 text of a 32-byte key", () => {
  const zeroKey = "1".repeat(32);
  const wide = "z".repeat(44); // Alphabet and length are fine, but the value needs 33 bytes.
  const misplaced = "https://rpc.invalid/?api-key=invented-marker";
  const refused = {
    empty: "", blank: " ", undefined, null: null, number: 5, bigint: 5n, boolean: true, object: {}, list: [], boxed: Object(programId),
    zeroBytes31: "1".repeat(31), zeroBytes33: "1".repeat(33), wide, truncated: programId.slice(0, -1), doubled: programId + programId,
    leadingSpace: " " + programId, trailingNewline: programId + "\n", nullByte: programId + "\0",
    zero: "0" + programId.slice(1), capitalO: "O" + programId.slice(1), capitalI: "I" + programId.slice(1), lowerL: "l" + programId.slice(1),
    fullwidth: "\uff13" + programId.slice(1), hex: "0x" + "ab".repeat(20), longInput: "2".repeat(100_000), misplaced,
    bytes: new Uint8Array(32), byteList: Array(32).fill(1), shortBytes: new Uint8Array(31), stringList: [programId],
  };
  for (const derive of [programDataAddress, anchorIdlAddress]) {
    for (const [name, value] of Object.entries(refused)) {
      assert.throws(() => derive(value), error => {
        assert.equal(error.message, "invalid-program-id", name);
        // The base58 decoder attaches its raw input to its own error.
        assert.equal(inspect(error, { showHidden: true, depth: 5 }).includes("invented-marker"), false, name);
        return true;
      }, name);
    }
    assert.match(derive(zeroKey), /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u);
  }
  // Independent derivation of both layouts from the recorded bump.
  const hash = (...parts) => parts.reduce((digest, part) => digest.update(part), createHash("sha256")).digest();
  const key = Buffer.from(new PublicKey(programId).toBytes());
  const base = findProgramAddress([], new PublicKey(programId));
  const seeded = hash(hash(Buffer.of(base.bump), key, "ProgramDerivedAddress"), "anchor:idl", key);
  assert.equal(anchorIdlAddress(programId), new PublicKey(seeded).toBase58());
  const loader = new PublicKey(upgradeableLoader).toBytes();
  assert.equal(programDataAddress(programId),
    new PublicKey(hash(key, Buffer.of(fixture.pdaBump), loader, "ProgramDerivedAddress")).toBase58());
});

// The IDL read failed: earlier evidence stays, and nothing about the IDL is reported.
function assertIdlRefused(row, reason, label) {
  assert.equal(row.status, "unavailable", label);
  assert.equal(row.pinsMatch, false, label);
  assert.deepEqual(row.reasons, [reason, "idl-version-unavailable", "idl-hash-unavailable"], label);
  assert.equal(row.observed.idlVersion, null, label);
  assert.equal(row.observed.idlSha256, null, label);
  assert.equal(row.observed.idlAddressMatches, null, label);
  assert.equal(row.observed.executableSha256, fixture.executableSha256, label);
}

test("decompressed IDL size is bounded at exactly 2 MiB", async () => {
  const limit = 2 * 1024 * 1024;
  const sized = bytes => {
    const frame = JSON.stringify({ ...fixture.idlObject, docs: "" });
    return frame.slice(0, -2) + "a".repeat(bytes - frame.length) + '"}';
  };
  const largest = sized(limit);
  assert.equal(Buffer.byteLength(largest), limit);
  const accepted = one(await runDrift(stub({ accounts: idlWithJson(largest) }).options));
  assert.equal(accepted.observed.idlSha256, canonicalIdlSha256(JSON.parse(largest)));
  assert.deepEqual(accepted.reasons, ["idl-hash-changed"]);
  for (const json of [sized(limit + 1), sized(8 * limit)]) {
    const accounts = idlWithJson(json);
    // The account itself is small, so no limit on account size can catch it.
    assert.ok(Buffer.from(accounts[idlAddress].value.data[0], "base64").length < 20_000);
    assertIdlRefused(one(await runDrift(stub({ accounts }).options)), "idl-payload-too-large", String(json.length));
  }
});

test("every truncated or corrupted IDL stream is refused", async () => {
  const account = Buffer.from(fixture.accounts[idlAddress].value.data[0], "base64");
  const length = account.readUInt32LE(40);
  const replace = (stream, declared = stream.length, padding = 0) => changeBytes(idlAddress, old => {
    const bytes = Buffer.concat([old.subarray(0, 44), stream, Buffer.alloc(padding)]);
    bytes.writeUInt32LE(declared, 40);
    return bytes;
  });
  const stream = account.subarray(44, 44 + length);
  const refuse = async (accounts, reason, label) =>
    assertIdlRefused(one(await runDrift(stub({ accounts }).options)), reason, label);
  assert.ok(length > 16);
  for (let index = 0; index < length; index++) {
    if (index > 0) await refuse(replace(stream.subarray(0, index)), "invalid-idl-payload", "cut at " + index);
    const flipped = Buffer.from(stream);
    flipped[index] ^= 0xff;
    await refuse(replace(flipped), "invalid-idl-payload", "flipped at " + index);
  }
  // Allocation padding is normal, but only outside the declared stream.
  const padded = one(await runDrift(stub({ accounts: replace(stream, length, 64) }).options));
  assert.equal(padded.status, "unchanged");
  await refuse(replace(stream, length + 1, 64), "invalid-idl-compression", "padding declared as data");
  await refuse(replace(Buffer.concat([stream, stream])), "invalid-idl-compression", "second stream");
  await refuse(replace(stream, 0), "invalid-idl-length", "nothing declared");
  await refuse(replace(stream, length + 1), "invalid-idl-length", "one byte past the account");
  await refuse(replace(deflateRawSync(JSON.stringify(fixture.idlObject))), "invalid-idl-payload", "no zlib wrapper");
  await refuse(replace(gzipSync(JSON.stringify(fixture.idlObject))), "invalid-idl-payload", "gzip wrapper");
  await refuse(replace(deflateSync(JSON.stringify(fixture.idlObject), { dictionary: Buffer.from("instructions") })),
    "invalid-idl-payload", "preset dictionary");
  await refuse(replace(deflateSync(Buffer.from([0x7b, 0xff, 0x7d]))), "invalid-idl-payload", "invalid UTF-8");
  for (const json of ["", "null", "[]", "{}", '{"instructions":{}}', '{"instructions":[]', "\ufeff" + JSON.stringify(fixture.idlObject),
    '{"version":"0.1.7","instructions":' + "[".repeat(100_000) + "]".repeat(100_000) + "}",
    '{"version":"0.1.7","instructions":[9007199254740993]}', '{"version":"0.1.7","instructions":[1e999]}']) {
    await refuse(idlWithJson(json), "invalid-idl-json", json.slice(0, 40));
  }
});

test("provider failures give one exact reason at every read stage", async () => {
  const envelope = (body, change) => Response.json({ jsonrpc: "2.0", id: body.id, ...change });
  const slotted = slot => (body, result) => envelope(body, { result: { ...result, context: { slot } } });
  const valued = change => (body, result) => envelope(body, { result: { ...result, value: { ...result.value, ...change(result.value) } } });
  const failures = [
    ["rpc-transport-failure", () => { throw new TypeError("fetch failed"); }],
    ["rpc-transport-failure", () => { throw new DOMException("invented", "TimeoutError"); }],
    ["rpc-transport-failure", () => undefined],
    ["rpc-transport-failure", () => new Response(new ReadableStream({ pull(stream) { stream.error(new Error("reset")); } }))],
    ...[400, 404, 429, 500, 503].map(status => ["rpc-http-failure", (body, result) => Response.json({ jsonrpc: "2.0", id: body.id, result }, { status })]),
    ["rpc-http-failure", (body, result) => Object.defineProperty(envelope(body, { result }), "redirected", { value: true })],
    ["rpc-invalid-response", () => new Response(null, { status: 204 })],
    ...["", "null", "[]", "<html>", '{"jsonrpc":"2.0"'].map(text => ["rpc-invalid-response", () => new Response(text)]),
    ["rpc-invalid-response", () => new Response(Buffer.from([0x22, 0xff, 0x22]))],
    ["rpc-invalid-response", body => envelope(body, { error: { code: -32005, message: "node is behind" } })],
    ["rpc-invalid-response", (body, result) => envelope(body, { result, error: null })],
    ["rpc-invalid-response", (body, result) => envelope(body, { result, jsonrpc: "1.0" })],
    ["rpc-invalid-response", (body, result) => envelope(body, { result, id: String(body.id) })],
    ["rpc-invalid-response", body => envelope(body, { result: null })],
    ["rpc-invalid-response", (body, { context }) => envelope(body, { result: { context } })],
    ...[-1, 450.5, "450", null].map(slot => ["rpc-invalid-response", slotted(slot)]),
    ["invalid-account-data", valued(value => ({ data: [value.data[0].slice(0, -1), "base64"] }))],
    ["invalid-account-data", valued(value => ({ data: [value.data[0], "base58"] }))],
    ["invalid-account-data", valued(value => ({ data: value.data[0] }))],
    ["invalid-account-data", valued(value => ({ space: value.space + 1 }))],
    ["invalid-account-data", valued(() => ({ owner: "invented" }))],
    ["invalid-account-data", valued(() => ({ executable: "true" }))],
  ];
  const evidence = ["programAccountContextSlot", "programDataContextSlot", "idlAccountContextSlot"];
  for (const [index, [reason, fail]] of failures.entries()) {
    for (const [stage, address] of [programId, dataAddress, idlAddress].entries()) {
      const label = reason + " #" + index + " at stage " + stage;
      const io = stub({ response: (body, result) => body.params[0] === address ? fail(body, result) : envelope(body, { result }) });
      const row = one(await runDrift(io.options));
      assert.equal(row.status, "unavailable", label);
      assert.equal(row.pinsMatch, false, label);
      assert.equal(row.reasons[0], reason, label);
      assert.equal(io.calls.length, stage + 1, label + " must not be retried or followed up");
      assert.deepEqual(evidence.map(field => row.observed[field]), evidence.map((_field, at) => at < stage ? 450 : null), label);
      assert.equal(row.observed.executableSha256, stage === 2 ? fixture.executableSha256 : null, label);
      assert.equal(row.observed.idlSha256, null, label);
    }
  }
});

test("response bodies are byte-counted, bounded and dropped without waiting", async () => {
  const chunk = new Uint8Array(1024 * 1024).fill(0x20);
  let pulled = 0, cancelled = 0;
  const endless = stub({ response: () => new Response(new ReadableStream({
    pull(stream) { pulled++; stream.enqueue(chunk); },
    cancel() { cancelled++; return new Promise(() => {}); },
  })) });
  assert.equal(one(await runDrift(endless.options)).reasons[0], "rpc-response-too-large");
  assert.equal(cancelled, 1);
  assert.ok(pulled >= 14 && pulled <= 16, "read " + pulled + " MiB");
  // Text chunks have no byte length, so they could never reach the bound.
  const text = stub({ response: (body, result) => new Response(new ReadableStream({
    start(stream) { stream.enqueue(JSON.stringify({ jsonrpc: "2.0", id: body.id, result })); stream.close(); },
  })) });
  assert.equal(one(await runDrift(text.options)).reasons[0], "rpc-invalid-response");
});

test("a request deadline holds even when the transport ignores its signal", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const secret = "https://rpc.invalid/?api-key=invented-marker";
  const hang = {
    "never answers": () => new Promise(() => {}),
    "rejects late": signal => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted " + secret)));
    }),
    "stalls inside the body": () => new Response(new ReadableStream({ start(stream) { stream.enqueue(Buffer.from('{"jsonrpc":')); } })),
  };
  for (const [name, respond] of Object.entries(hang)) {
    let calls = 0;
    const report = await runDrift({ ...stub().options, fetchImpl: async (_url, { signal }) => {
      calls++;
      const pending = respond(signal);
      t.mock.timers.tick(29_999);
      assert.equal(signal.aborted, false, name);
      t.mock.timers.tick(1);
      assert.equal(signal.aborted, true, name);
      return pending;
    } });
    const row = one(report);
    assert.equal(row.reasons[0], "rpc-timeout", name);
    assert.equal(row.status, "unavailable", name);
    assert.equal(calls, 1, name);
    assert.equal(JSON.stringify(report).includes("invented-marker"), false, name);
  }
});

test("each request releases its timer and connection once it settles", async t => {
  const started = t.mock.method(globalThis, "setTimeout");
  const cleared = t.mock.method(globalThis, "clearTimeout");
  const signals = [];
  for (const [response, reads] of [
    [(body, result) => Response.json({ jsonrpc: "2.0", id: body.id, result }), 3],
    [() => new Response("unavailable", { status: 503 }), 1],
    [() => { throw new Error("offline provider"); }, 1],
  ]) {
    const io = stub({ response });
    const before = signals.length;
    const { fetchImpl } = io.options;
    await runDrift({ ...io.options, fetchImpl: (url, options) => {
      assert.equal(options.signal.aborted, false);
      signals.push(options.signal);
      return fetchImpl(url, options);
    } });
    assert.equal(signals.length - before, reads);
  }
  assert.ok(signals.every(signal => signal.aborted));
  const deadlines = started.mock.calls.filter(call => call.arguments[1] === 30_000).map(call => call.result);
  assert.equal(deadlines.length, signals.length);
  const released = new Set(cleared.mock.calls.map(call => call.arguments[0]));
  assert.ok(deadlines.every(timer => released.has(timer)));
});

test("endpoint credentials and provider text never reach any output", async () => {
  const marker = "invented-marker";
  const urls = [
    "https://rpc.invalid/?api-key=" + marker, "https://rpc.invalid/v2/" + marker, "https://" + marker + ".rpc.invalid/",
    "https://api.devnet.solana.com/?api-key=" + marker, "https://" + marker + "@api.devnet.solana.com/",
  ];
  const mainnet = { ...entry, cluster: "mainnet-beta" };
  for (const url of urls) {
    for (const env of [
      { ...enabled, BARK_RPC_URL: url }, { ...enabled, BARK_DRIFT_DEVNET_RPC_URL: url },
      { ...enabled, BARK_MAINNET_READ: "1", BARK_DRIFT_MAINNET_READ: "1", BARK_DRIFT_MAINNET_RPC_URL: url },
    ]) {
      const io = stub({ env, programs: [entry, mainnet] });
      const report = await runDrift(io.options);
      assert.equal(io.calls.length, 0);
      assert.equal(report.enabled, false);
      assert.ok(report.rows.every(row => row.reasons[0] === "invalid-rpc-url"));
      assert.equal(JSON.stringify(report).includes(marker), false);
    }
    const echoes = [
      () => { throw new Error("connect failed " + url, { cause: { url } }); },
      () => { throw url; },
      () => new Response(url, { status: 429, statusText: marker, headers: { location: url } }),
      () => new Response(url, { status: 401 }),
      () => new Response(url),
      body => Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: url, data: { url } } }),
      (body, result) => Response.json({ jsonrpc: "2.0", id: body.id, result: { ...result, value: { ...result.value, owner: url } } }),
    ];
    for (const response of echoes) {
      const report = await runDrift(stub({ response }).options);
      assert.equal(one(report).status, "unavailable");
      assert.equal(JSON.stringify(report).includes(marker), false);
      assert.ok(one(report).reasons.every(reason => /^[a-z0-9-]{1,64}$/u.test(reason)));
    }
    // A published IDL is provider text too. Only validated fields are reported.
    const idl = one(await runDrift(stub({ accounts: idlWith({ ...fixture.idlObject, version: url, name: url }) }).options));
    assertIdlRefused(idl, "invalid-idl-version", url);
    assert.equal(JSON.stringify(idl).includes(marker), false);
  }
  const guard = "globalThis.fetch = () => { process.exit(77); };";
  const call = spawnSync(process.execPath, [
    "--import", "data:text/javascript," + encodeURIComponent(guard), new URL("./program-drift.mjs", import.meta.url).pathname,
  ], { env: { ...enabled, BARK_RPC_URL: urls[0] }, encoding: "utf8" });
  assert.equal(call.status, 0, call.stderr);
  assert.equal(JSON.parse(call.stdout).enabled, false);
  assert.equal((call.stdout + call.stderr).includes(marker), false);
});

test("repository inventory covers devnet candidates and decoder sources", async () => {
  const manifest = JSON.parse(readFileSync(new URL("../docs/programs.json", import.meta.url), "utf8"));
  assert.equal(manifest.schemaVersion, 1);
  const devnet = new Map(manifest.programs.filter(row => row.cluster === "devnet").map(row => [row.programId, row]));
  const canonicalPins = {
    "Meteora DBC": "2f1c7a067c14e4d9b3e7e5265be14fe461828e93b3bc5b7d4b962fbf11bb92ae",
    "Meteora DAMM v2": "a15fcdb9508064287beac5f8248e80b405fa585ba2cbf7ec44cba3c805b744db",
    "Raydium LaunchLab": "30d091c81e2593b572d918af4a7d4692c16b9d5ba385741455cbd46cd8ed51d9",
    "Raydium CPMM": "dd6042c442b0de9d68cd330fc9ad78cfd2657a167d29a50d2b1b1c8c2464c713",
  };
  for (const pin of Object.values(candidatePrograms)) {
    const row = devnet.get(pin.id);
    assert.ok(row, "missing candidate inventory row");
    assert.equal(row.expected.sourceIdlSha256, pin.idlSha256);
    assert.equal(row.expected.idlSha256, canonicalPins[pin.name]);
    assert.equal(typeof row.expected.idlVersion, "string");
  }
  const inventory = [...manifest.programs, ...manifest.unavailableDevnet];
  const identities = inventory.map(row => (row.cluster ?? "devnet") + ":" + row.programId);
  assert.equal(new Set(identities).size, identities.length);
  for (const row of inventory) {
    assert.ok(row.decoderModules.length > 0);
    for (const path of row.decoderModules) {
      assert.ok(path.startsWith("packages/"));
      assert.ok(existsSync(new URL("../" + path, import.meta.url)), "decoder source unavailable");
    }
  }
  // Cover the source decoder identities as well as the candidate catalog.
  const decoderExports = [
    ["pumpfun", "programs", ["PUMP_PROGRAM_ID", "PUMP_FEE_PROGRAM_ID", "PUMP_ROUTER_PROGRAM_ID", "PUMP_TOKEN_PROGRAM_ID"]],
    ["pumpswap", "programs", ["PUMPSWAP_PROGRAM_ID"]],
    ["bags", "index", ["METEORA_DAMM_V2_PROGRAM_ID", "METEORA_DBC_PROGRAM_ID"]],
    ["venues", "meteora-dlmm", ["METEORA_DLMM_PROGRAM_ID"]],
    ["venues", "raydium-launchlab", ["RAYDIUM_LAUNCHLAB_PROGRAM_ID"]],
    ["venues", "raydium-cpmm", ["RAYDIUM_CPMM_PROGRAM_ID"]],
    ["venues", "raydium-amm", ["RAYDIUM_AMM_V4_PROGRAM_ID"]],
    ["venues", "raydium-clmm", ["RAYDIUM_CLMM_PROGRAM_ID"]],
    ["venues", "orca-whirlpool", ["ORCA_WHIRLPOOL_PROGRAM_ID"]],
    ["venues", "bonkswap", ["BONKSWAP_PROGRAM_ID"]],
    ["venues", "boop", ["BOOP_PROGRAM_ID"]],
    ["venues", "moonshot", ["MOONSHOT_PROGRAM_ID"]],
    ["solana", "public-key", ["SPL_TOKEN_PROGRAM", "TOKEN_2022_PROGRAM"]],
  ];
  for (const [pkg, module, names] of decoderExports) {
    const exports = await import(new URL("../packages/" + pkg + "/dist/src/" + module + ".js", import.meta.url));
    for (const name of names) {
      const id = String(exports[name]);
      assert.ok(inventory.some(row => row.programId === id), "missing decoded program identity: " + name);
    }
  }
  const unavailable = new Set(manifest.unavailableDevnet.map(row => row.programId));
  assert.ok(unavailable.size > 0);
  assert.ok(manifest.unavailableDevnet.every(row => row.reason.length > 0));
  const reads = [];
  const report = await runDrift({
    env: enabled, manifest,
    fetchImpl: (_url, options) => {
      reads.push(JSON.parse(options.body).params[0]);
      throw new Error("offline provider");
    },
  });
  assert.ok(reads.length > 0);
  assert.ok(reads.every(id => !unavailable.has(id)));
  for (const id of unavailable) {
    const row = report.rows.find(row => row.programId === id && row.cluster === "devnet");
    assert.ok(row);
    assert.equal(row.status, "unavailable");
    assert.equal(row.pinsMatch, false);
  }
  const defaults = await runDrift({ env: {}, manifest, fetchImpl: () => assert.fail("unexpected fetch") });
  assert.equal(defaults.enabled, false);
  assert.ok(defaults.rows.every(row => row.cluster !== "mainnet-beta" && row.status !== "unchanged"));
});

test("CLI default emits JSON without contacting a provider", () => {
  // In this subprocess fetch always fails. Offline artifact generation must
  // succeed without calling it and must not print provider URLs or raw bytes.
  const guard = 'globalThis.fetch = () => { process.exit(77); };';
  const call = spawnSync(process.execPath, [
    "--import", "data:text/javascript," + encodeURIComponent(guard),
    new URL("./program-drift.mjs", import.meta.url).pathname,
  ], {
    env: {},
    encoding: "utf8",
  });
  assert.equal(call.status, 0, call.stderr);
  const report = JSON.parse(call.stdout);
  assert.equal(report.enabled, false);
  assert.ok(report.rows.every(row => row.status !== "unchanged"));
  assert.equal(call.stderr, "");
});

test.todo("TODO(frontier: F6) independently qualify deployment and IDL baselines and feed reviewed decoder admission policy");
