// Report ABI facts and fingerprints. Ignore prose, preserve every positional array.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const sha256 = input => createHash("sha256").update(input).digest("base64");
export const instructionDiscriminator = name => createHash("sha256").update("global:" + name).digest("hex").slice(0, 16);

function canonical(value) {
  return JSON.stringify(value, (key, v) => {
    if (key === "docs") return undefined;
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]));
  });
}

function named(items) {
  assert(Array.isArray(items));
  const result = new Map(items.map(item => [item.name, item]));
  assert.equal(result.size, items.length, "duplicate IDL name");
  return result;
}

function view(idl) {
  const types = named(idl.types);
  function closure(root) {
    const found = new Map();
    function include(name) {
      if (found.has(name)) return;
      const definition = types.get(name);
      assert(definition?.type, "missing IDL type " + name);
      found.set(name, sha256(canonical(definition)));
      visit(definition.type);
    }
    function visit(value) {
      if (!value || typeof value !== "object") return;
      if (value.defined) include(value.defined.name);
      Object.values(value).forEach(visit);
    }
    visit(root);
    return Object.fromEntries([...found].sort(([a], [b]) => a.localeCompare(b, "en")));
  }
  return { instructions: named(idl.instructions), accounts: named(idl.accounts), closure, types };
}

function signature(ix, side) {
  if (!ix) return null;
  assert(Array.isArray(ix.args) && Array.isArray(ix.accounts));
  return {
    discriminator: hexDiscriminator(ix),
    args: ix.args.map(arg => ({ name: arg.name, type: arg.type })),
    types: side.closure(ix.args),
    // The fingerprint includes privilege, address, PDA and relation constraints.
    accounts: ix.accounts.map(role => ({ name: role.name, signer: role.signer === true,
      writable: role.writable === true, optional: role.optional === true, sha256: sha256(canonical(role)) })),
  };
}

function hexDiscriminator(item) {
  assert(Array.isArray(item.discriminator) && item.discriminator.length === 8 &&
    item.discriminator.every(n => Number.isInteger(n) && n >= 0 && n <= 255), "invalid discriminator");
  return Buffer.from(item.discriminator).toString("hex");
}

function layout(name, side) {
  const account = side.accounts.get(name);
  if (!account) return null;
  const types = side.closure({ defined: { name } });
  const definition = side.types.get(name);
  return { discriminator: hexDiscriminator(account), types,
    fields: definition.type.fields.map(field => ({ name: field.name, type: field.type })) };
}

export function classify(row) {
  if (!row.sdk) return "idl-only";
  if (!row.published) return "sdk-only";
  if (!row.present || row.sdk.discriminator !== row.discriminator || canonical(row.sdk) !== canonical(row.published)) return "unknown";
  return "bound";
}

export function compareIdls(sdk, published, payload) {
  assert.equal(sdk.address, published.address);
  const a = view(sdk), b = view(published);
  const names = key => [...new Set([...a[key].keys(), ...b[key].keys()])].sort();
  const instructions = names("instructions").map(name => {
    const discriminator = instructionDiscriminator(name);
    const left = signature(a.instructions.get(name), a);
    const row = { name, discriminator, sdk: left, published: signature(b.instructions.get(name), b),
      present: left ? payload.includes(Buffer.from(left.discriminator, "hex")) : null };
    return { ...row, status: classify(row) };
  });
  const layouts = names("accounts").filter(name => /config|pool|position|vault/i.test(name)).map(name => {
    const left = layout(name, a), right = layout(name, b);
    return { name, sdk: left, published: right, same: canonical(left) === canonical(right) };
  });
  // State references to token vaults do not describe the token-program account layout.
  const vaultReferences = layouts.flatMap(row => {
    const references = (layout, side) => Object.keys(layout?.types ?? {}).flatMap(typeName => {
      const fields = side.types.get(typeName).type.fields ?? [];
      return fields.filter(field => /vault/i.test(field.name) && field.type === "pubkey")
        .map(field => typeName + "." + field.name);
    });
    const sdkFields = references(row.sdk, a), publishedFields = references(row.published, b);
    return sdkFields.length || publishedFields.length ? [{ account: row.name, sdkFields, publishedFields }] : [];
  });
  return { instructions, layouts, vaults: { status: "external-layout-unverified", references: vaultReferences } };
}
