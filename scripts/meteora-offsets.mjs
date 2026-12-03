#!/usr/bin/env node
/**
 * Derive fixed-width Borsh field offsets from the MIT SDK account IDL excerpts.
 * Both accounts use bytemuck layouts with explicit padding in the IDLs: the
 * sequential field-width walk includes those padding fields. This is not a
 * general C-layout or variable-length Borsh decoder.
 */
import { readFileSync } from "node:fs";

const primitiveWidths = new Map([
  ["bool", 1], ["u8", 1], ["i8", 1],
  ["u16", 2], ["i16", 2], ["u32", 4], ["i32", 4],
  ["u64", 8], ["i64", 8], ["u128", 16], ["i128", 16],
  ["pubkey", 32],
]);

function derive(filename, accountName) {
  const idl = JSON.parse(readFileSync(new URL(`../packages/bags/idl/${filename}`, import.meta.url), "utf8"));
  const account = idl.accounts.find((entry) => entry.name === accountName);
  if (!account || account.discriminator.length !== 8 ||
      !account.discriminator.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    throw new Error(`Missing or invalid discriminator for ${accountName}`);
  }
  const definitions = new Map(idl.types.map((definition) => [definition.name, definition]));
  const offsets = {};

  function walkStruct(name, offset, prefix, record) {
    const definition = definitions.get(name);
    if (definition?.type.kind !== "struct") throw new Error(`Unsupported struct: ${name}`);
    for (const field of definition.type.fields) {
      const path = prefix + field.name;
      if (record) offsets[path] = offset;
      offset += width(field.type, offset, path + ".", record);
    }
    return offset;
  }

  function width(type, offset, prefix, record) {
    if (typeof type === "string" && primitiveWidths.has(type)) return primitiveWidths.get(type);
    if (type?.defined) return walkStruct(type.defined.name, offset, prefix, record) - offset;
    if (type?.array) {
      const [element, count] = type.array;
      if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid fixed-array count");
      return width(element, 0, "", false) * count;
    }
    throw new Error(`Unsupported fixed-width IDL type: ${JSON.stringify(type)}`);
  }

  return {
    discriminator: Buffer.from(account.discriminator).toString("hex"),
    accountSize: walkStruct(accountName, account.discriminator.length, "", true),
    offsets,
  };
}

console.log(JSON.stringify({
  dammV2Pool: derive("cp-amm-pool.json", "Pool"),
  dbcVirtualPool: derive("dbc-virtual-pool.json", "VirtualPool"),
}, null, 2));
