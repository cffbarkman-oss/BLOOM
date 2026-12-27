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

const byName = (a, b) => a.name.localeCompare(b.name, "en");

/** Bare type names of Anchor IDL spec 0.1.0. Any other bare string is an unresolved type reference. */
const leafTypes = [
  "bool", "u8", "i8", "u16", "i16", "u32", "i32", "f32", "u64", "i64", "f64",
  "u128", "i128", "u256", "i256", "bytes", "string", "pubkey",
];
/** Limit for one type expression, such as option<vec<T>>. References to other types do not count. */
const maxTypeDepth = 32;

/** An object with every required key and no key outside the two lists. Nothing is dropped unseen. */
function shape(value, required, optional, where) {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), where + ": expected an object");
  for (const key of required) assert(Object.hasOwn(value, key), `${where}: missing key "${key}"`);
  for (const key of Object.keys(value)) {
    assert(required.includes(key) || optional.includes(key), `${where}: unsupported key "${key}"`);
  }
  return value;
}

function list(value, where) {
  assert(Array.isArray(value), where + ": expected a list");
  return value;
}

/** The only item with this name. A repeated name fails too, so no definition can shadow another. */
function named(items, name, what) {
  const matches = list(items, what + " list").filter(item => item?.name === name);
  assert.equal(matches.length, 1, `${what} "${name}": expected one definition, found ${matches.length}`);
  return matches[0];
}

function fromJson(bytes, where) {
  try {
    return JSON.parse(bytes);
  } catch (cause) {
    throw new Error(where + ": invalid JSON", { cause });
  }
}

/**
 * Full transitively referenced type closure, not only the selected offsets,
 * sorted by name. A root is a type name, a field list or one type expression.
 *
 * Iterating the map also reaches definitions added on the way, and each name is
 * added once. So a cyclic graph ends and a long reference chain needs no call
 * stack. A missing or repeated definition fails. So does any shape this walk
 * does not know (generics, for example), because skipping it could hide a reference.
 */
export function typeClosure(full, roots) {
  const types = new Map();
  const include = (name, where) => {
    assert(typeof name === "string", where + ": a type reference needs a name");
    if (!types.has(name)) types.set(name, named(full.types, name, "type"));
  };
  const visitType = (type, where, depth = 0) => {
    assert(depth <= maxTypeDepth, where + ": type expression is nested too deeply");
    if (typeof type === "string") {
      assert(leafTypes.includes(type), `${where}: unknown bare type "${type}"`);
      return;
    }
    shape(type, [], ["defined", "option", "vec", "array"], where);
    const kinds = Object.keys(type);
    assert.equal(kinds.length, 1, where + ": a type expression needs exactly one kind");
    const value = type[kinds[0]];
    if (kinds[0] === "defined") {
      include(shape(value, ["name"], [], where).name, where);
    } else if (kinds[0] === "array") {
      assert(list(value, where).length === 2 && Number.isSafeInteger(value[1]) && value[1] >= 0,
        where + ": an array needs one item type and a fixed length");
      visitType(value[0], where, depth + 1);
    } else {
      visitType(value, where, depth + 1);
    }
  };
  // Named fields carry a name and a type; tuple fields are bare type expressions.
  const visitFields = (fields, where) => {
    for (const field of list(fields, where)) {
      const isNamed = field !== null && typeof field === "object" && Object.hasOwn(field, "name");
      visitType(isNamed ? shape(field, ["name", "type"], ["docs"], where).type : field, where);
    }
  };

  for (const root of list(roots, "roots")) {
    if (typeof root === "string") include(root, "root");
    else if (Array.isArray(root)) visitFields(root, "root");
    else visitType(root, "root");
  }
  for (const [name, def] of types) {
    const where = `type "${name}"`;
    const { type: body } = shape(def, ["name", "type"], ["docs", "serialization", "repr"], where);
    if (body?.kind === "struct") {
      visitFields(shape(body, ["kind", "fields"], [], where).fields, where);
    } else if (body?.kind === "enum") {
      for (const variant of list(shape(body, ["kind", "variants"], [], where).variants, where)) {
        const { fields = [] } = shape(variant, ["name"], ["fields"], where); // A unit variant has no fields.
        visitFields(fields, where);
      }
    } else {
      assert.fail(where + ": unsupported definition kind");
    }
  }
  return [...types.values()].sort(byName);
}

/**
 * Compare one retained excerpt with the full IDL. The address, metadata, selected
 * items and complete type closure must match. No key may be missing or extra.
 * `read` returns the bytes of a retained file, and only the tests replace it.
 */
export function checkExcerpt(full, filename, selected, roots, read = local) {
  const excerpt = fromJson(read(filename), filename);
  const expected = {
    address: full.address, metadata: full.metadata, ...selected,
    types: typeClosure(full, roots),
  };
  const types = [...list(excerpt?.types, filename + " types")].sort(byName);
  assert.deepEqual({ ...excerpt, types }, expected, filename + ": excerpt differs from the full IDL");
  console.log(filename + ": complete selected layout matches the full MIT SDK IDL");
}

/** The full IDL from one pinned archive. Nothing is unpacked until the archive digest matches the pin. */
export function readPinnedIdl(directory, release, read = local) {
  const archive = resolve(directory, release.filename);
  assert.equal(hash("sha512", readFileSync(archive), "base64"), release.integrity,
    release.filename + ": SHA-512 integrity mismatch");
  const entry = file => execFileSync("tar", ["-xOf", archive, file], { maxBuffer: 32 * 1024 * 1024 });
  const manifest = fromJson(entry("package/package.json"), release.filename + " manifest");
  assert.equal(manifest.name, release.name, release.filename + ": package name mismatch");
  assert.equal(manifest.version, release.version, release.filename + ": package version mismatch");
  assert.equal(manifest.license, "MIT", release.filename + ": package licence is not MIT");
  assert.deepEqual(entry("package/LICENSE"), read("LICENSE"), release.filename + ": LICENSE differs from the retained notice");
  const map = fromJson(entry(release.map), release.map);
  const sources = list(map.sources, release.map + " sources")
    .map((source, i) => source === release.source ? i : -1).filter(i => i >= 0);
  assert.equal(sources.length, 1, `${release.source}: expected one source, found ${sources.length}`);
  const json = map.sourcesContent?.[sources[0]];
  assert(typeof json === "string", release.source + ": source map holds no content");
  assert.equal(hash("sha256", json, "hex"), release.sourceHash, release.source + ": SHA-256 mismatch");
  return fromJson(json, release.source);
}

/** Verify one pinned archive and both retained excerpts taken from it. */
export function verifyRelease(directory, release, read = local) {
  const full = readPinnedIdl(directory, release, read);
  console.log(release.name + "@" + release.version + ": pinned archive, licence and full IDL hash verified");

  const [accountFile, accountName] = release.accounts;
  checkExcerpt(full, accountFile, { accounts: [named(full.accounts, accountName, "account")] }, [accountName], read);
  const [instructionFile, instructionNames] = release.instructions;
  const instructions = instructionNames.map(name => {
    const where = `instruction "${name}"`;
    const ix = shape(named(full.instructions, name, "instruction"),
      ["name", "discriminator", "accounts", "args"], ["docs"], where);
    // The projection below drops keys, so an unlisted key has to fail first. A
    // composite group, for one, hides several positional roles in a single entry.
    for (const account of list(ix.accounts, where)) {
      shape(account, ["name"], ["docs", "writable", "signer", "optional", "address", "pda", "relations"], where);
    }
    return {
      name, discriminator: ix.discriminator, args: ix.args,
      // Compare every positional role, retaining only the fields relevant for
      // read decoding. Do not retain seeds, signer/writable or builder metadata.
      accounts: ix.accounts.map(account => Object.fromEntries(
        ["name", "address", "optional"].filter(key => Object.hasOwn(account, key)).map(key => [key, account[key]]),
      )),
    };
  });
  checkExcerpt(full, instructionFile, { instructions }, instructions.map(ix => ix.args), read);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) {
    console.error("Usage: node scripts/verify-meteora-idls.mjs <local tarball directory>");
    process.exitCode = 2;
  } else {
    for (const release of releases) verifyRelease(process.argv[2], release);
  }
}
