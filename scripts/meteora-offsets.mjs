#!/usr/bin/env node
/**
 * Derive fixed-width Borsh field offsets from the MIT SDK account IDL excerpts.
 * Both accounts use bytemuck layouts with explicit padding in the IDLs: the
 * sequential field-width walk includes those padding fields. This is not a
 * general C-layout decoder. For the initialization observations, separately
 * enumerate the known Borsh option branches and positional account roles;
 * no instruction data is emitted.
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

function deriveInstructions(filename) {
  const idl = JSON.parse(readFileSync(new URL(`../packages/bags/idl/${filename}`, import.meta.url), "utf8"));
  const definitions = new Map(idl.types.map((definition) => [definition.name, definition]));
  // Enumerate static widths for both branches of each IDL option. This small
  // walker intentionally refuses variable-width shapes other than Option.
  function fieldLayout(type, state, path) {
    const withOffset = { ...state, offsets: { ...state.offsets, [path]: state.dataSize } };
    if (typeof type === "string" && primitiveWidths.has(type)) {
      return [{ ...withOffset, dataSize: state.dataSize + primitiveWidths.get(type) }];
    }
    if (type?.array) {
      const [element, count] = type.array;
      const width = primitiveWidths.get(element);
      if (!width || !Number.isSafeInteger(count) || count < 0) throw new Error("Unsupported instruction array");
      return [{ ...withOffset, dataSize: state.dataSize + width * count }];
    }
    if (type?.defined) {
      const definition = definitions.get(type.defined.name);
      if (definition?.type.kind !== "struct") throw new Error("Unsupported instruction struct");
      return walkFields(definition.type.fields, [withOffset], path + ".");
    }
    if (type?.option) {
      const none = { ...withOffset, dataSize: state.dataSize + 1, optionTags: { ...state.optionTags, [path]: 0 } };
      const some = { ...none, optionTags: { ...none.optionTags, [path]: 1 } };
      return [none, ...fieldLayout(type.option, some, path + ".some")];
    }
    throw new Error(`Unsupported instruction layout type: ${JSON.stringify(type)}`);
  }

  function walkFields(fields, states, prefix) {
    for (const field of fields) {
      states = states.flatMap((state) => fieldLayout(field.type, state, prefix + field.name));
    }
    return states;
  }

  return Object.fromEntries(idl.instructions.map((instruction) => {
    if (instruction.discriminator.length !== 8 ||
        !instruction.discriminator.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
      throw new Error(`Invalid instruction discriminator: ${instruction.name}`);
    }
    return [instruction.name, {
      programId: idl.address,
      discriminator: Buffer.from(instruction.discriminator).toString("hex"),
      accountCount: instruction.accounts.length,
      accountIndices: Object.fromEntries(instruction.accounts.map((account, index) => [account.name, index])),
      fixedAddresses: Object.fromEntries(instruction.accounts.filter((account) => account.address).map((account) => [account.name, account.address])),
      dataLayouts: walkFields(instruction.args, [{ dataSize: 8, offsets: {}, optionTags: {} }], ""),
    }];
  }));
}

console.log(JSON.stringify({
  dammV2Pool: derive("cp-amm-pool.json", "Pool"),
  dbcVirtualPool: derive("dbc-virtual-pool.json", "VirtualPool"),
  dbcInstructions: deriveInstructions("dbc-migration-damm-v2.json"),
  dammV2Instructions: deriveInstructions("cp-amm-initialization.json"),
}, null, 2));
