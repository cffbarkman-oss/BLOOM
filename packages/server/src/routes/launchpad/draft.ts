import { LaunchpadInputError, type AccountContext, type DraftInput, type LaunchpadPorts, type LaunchpadResult } from "./ports.js";

function badDraft(): never {
  // Do not reflect any request-body values or unrecognized field names into errors.
  throw new LaunchpadInputError("bad_request", "invalid project draft fields");
}

function exactObject(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return badDraft();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== fields.length || !fields.every(key => Object.hasOwn(record, key))) {
    return badDraft();
  }
  return record;
}

function plainText(value: unknown, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.trim().length === 0) ||
    /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|&(?:lt|gt|#0*60|#0*62|#x0*3[ce]);?|(?:javascript|vbscript|data)\s*:|\bon[a-z]+\s*=/i.test(value)) {
    return badDraft();
  }
  return value;
}

/** Decode merely the draft request. Domain validation and persistence belong to the port. */
export function parseDraftInput(body: unknown): DraftInput {
  const value = exactObject(body, ["identity", "chain", "templateVersion", "path", "fixedSupply"]);
  const identity = exactObject(value.identity, ["name", "symbol", "description"]);
  const fixedSupply = exactObject(value.fixedSupply, ["units", "decimals"]);
  if (value.path !== "curve" && value.path !== "directPool") return badDraft();
  if (typeof fixedSupply.units !== "string" || !/^[1-9][0-9]*$/.test(fixedSupply.units) ||
      typeof fixedSupply.decimals !== "number" || !Number.isSafeInteger(fixedSupply.decimals) || fixedSupply.decimals < 0 ||
      Object.is(fixedSupply.decimals, -0)) return badDraft();
  return {
    identity: { name: plainText(identity.name), symbol: plainText(identity.symbol), description: plainText(identity.description, true) },
    chain: plainText(value.chain),
    templateVersion: plainText(value.templateVersion),
    path: value.path,
    fixedSupply: { units: BigInt(fixedSupply.units), decimals: fixedSupply.decimals },
  };
}

export async function createDraft(ports: LaunchpadPorts, context: AccountContext, input: DraftInput): Promise<LaunchpadResult> {
  return { kind: "draft", record: await ports.createDraft(context, input) };
}
