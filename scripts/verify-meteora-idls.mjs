#!/usr/bin/env node
/**
 * Optional offline provenance check. Pass a directory with the two pinned MIT
 * SDK npm tarballs. Does not install, run, or copy SDK code, and does not need
 * an npm cache in the workspace/CI tests.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export const releases = [
  {
    name: "@meteora-ag/cp-amm-sdk",
    version: "1.5.1",
    filename: "meteora-ag-cp-amm-sdk-1.5.1.tgz",
    integrity: "f5jB4cMZ9iA8V+Dtah5I3LvRACyX0TlQkrvD/lxy2SyPf9M8rMK2ViodgCEwTVqyRvyv4JMeK2fGOpDaYwVAug==",
    map: "package/dist/index.mjs.map",
    source: "../src/idl/cp_amm.json",
    sourceHash: "7f5e5f5e9cab57cd208575dc53359676550e41ee0c19fc822560fe1062fd3ac5",
    accounts: ["cp-amm-pool.json", "Pool"],
    instructions: ["cp-amm-initialization.json", [
      "initialize_customizable_pool", "initialize_pool", "initialize_pool_with_dynamic_config",
    ]],
  },
  {
    name: "@meteora-ag/dynamic-bonding-curve-sdk",
    version: "2.0.1",
    filename: "meteora-ag-dynamic-bonding-curve-sdk-2.0.1.tgz",
    integrity: "TiUO/qvXUubBENaIdj3yB+eH/34A+efj2Uuf4k6DHNRxmzTcA0z34AM3cKxxLUOeRTDoQV1t8yie1a7DU5bjxQ==",
    map: "package/dist/index.js.map",
    source: "../src/idl/dynamic-bonding-curve/idl.json",
    sourceHash: "63035b9a4a04b6a7f8fb9f81778275049c129a70d6f8bf6e08866516cf3da4cc",
    accounts: ["dbc-virtual-pool.json", "VirtualPool"],
    instructions: ["dbc-migration-damm-v2.json", ["migration_damm_v2"]],
  },
];

const local = (file) => readFileSync(new URL("../packages/bags/idl/" + file, import.meta.url));
const hash = (algorithm, bytes, format) => createHash(algorithm).update(bytes).digest(format);

function named(items, name) {
  const matches = items.filter(item => item.name === name);
  assert.equal(matches.length, 1, name);
  return matches[0];
}

/** Full recursively referenced type closure, not only the selected offsets. */
function typeClosure(full, roots) {
  const types = new Map();
  function include(name) {
    if (types.has(name)) return;
    const def = named(full.types, name);
    types.set(name, def);
    visit(def.type);
  }
  function visit(value) {
    if (value === null || typeof value !== "object") return;
    if ("defined" in value) include(value.defined.name);
    for (const item of Object.values(value)) visit(item);
  }
  for (const root of roots) {
    if (typeof root === "string") include(root);
    else visit(root);
  }
  return [...types.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function checkExcerpt(full, filename, selected, roots) {
  const excerpt = JSON.parse(local(filename));
  const expected = {
    address: full.address, metadata: full.metadata, ...selected,
    types: typeClosure(full, roots),
  };
  const sortTypes = types => [...types].sort((a, b) => a.name.localeCompare(b.name, "en"));
  assert.deepEqual({ ...excerpt, types: sortTypes(excerpt.types) }, expected, filename);
  console.log(filename + ": complete selected layout matches the full MIT SDK IDL");
}

export function readPinnedIdl(directory, release) {
  const archive = resolve(directory, release.filename);
  assert.equal(hash("sha512", readFileSync(archive), "base64"), release.integrity, release.filename);
  const entry = file => execFileSync("tar", ["-xOf", archive, file], { maxBuffer: 32 * 1024 * 1024 });
  const manifest = JSON.parse(entry("package/package.json"));
  assert.equal(manifest.name, release.name);
  assert.equal(manifest.version, release.version);
  assert.equal(manifest.license, "MIT");
  assert.deepEqual(entry("package/LICENSE"), local("LICENSE"));
  const map = JSON.parse(entry(release.map));
  const sources = map.sources.map((source, i) => source === release.source ? i : -1).filter(i => i >= 0);
  assert.equal(sources.length, 1, release.source);
  const json = map.sourcesContent[sources[0]];
  assert.equal(hash("sha256", json, "hex"), release.sourceHash, release.source);
  return JSON.parse(json);
}

function verifyRelease(directory, release) {
  const full = readPinnedIdl(directory, release);
  console.log(release.name + "@" + release.version + ": pinned archive, licence and full IDL hash verified");

  const [accountFile, accountName] = release.accounts;
  checkExcerpt(full, accountFile, { accounts: [named(full.accounts, accountName)] }, [accountName]);
  const [instructionFile, instructionNames] = release.instructions;
  const instructions = instructionNames.map(name => {
    const ix = named(full.instructions, name);
    return {
      name, discriminator: ix.discriminator, args: ix.args,
      // Compare every positional role, retaining only the fields relevant for
      // read decoding. Do not retain seeds, signer/writable or builder metadata.
      accounts: ix.accounts.map(account => Object.fromEntries(
        ["name", "address", "optional"].filter(key => Object.hasOwn(account, key)).map(key => [key, account[key]]),
      )),
    };
  });
  checkExcerpt(full, instructionFile, { instructions }, instructions.map(ix => ix.args));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) {
    console.error("Usage: node scripts/verify-meteora-idls.mjs <local tarball directory>");
    process.exitCode = 2;
  } else {
    for (const release of releases) verifyRelease(process.argv[2], release);
  }
}
