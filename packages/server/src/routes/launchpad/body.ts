import type { IncomingMessage } from "node:http";
import { bodyLimit, markBodyLimitExceeded, requestExpired } from "../../http-limits.js";
import { LaunchpadInputError } from "./ports.js";

function forbidden(field: string): boolean {
  const name = field.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
  return name === "seed" || name === "seeds" ||
    /privatekey|secretkey|seedphrase|mnemonic|walletseed|signedtransaction|signedtx|rawtransaction|serializedtransaction/.test(name);
}

/** Scan JSON property names even when a duplicate key would be overwritten by JSON.parse.
 * Values are never scanned as keys, retained, logged, or reflected in errors. */
function rejectSecretFields(json: string): void {
  // Valid JSON has already been checked. Consume each complete string token, then test
  // whether a colon follows it, so escaped field names and nested arrays are covered.
  const strings = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/g;
  for (const token of json.matchAll(strings)) {
    let next = token.index! + token[0].length;
    while (next < json.length && /\s/.test(json[next]!)) next += 1;
    if (json[next] === ":" && forbidden(JSON.parse(token[0]) as string))
      throw new LaunchpadInputError("secret-fields-forbidden", "forbidden request field");
  }
}

/** Optional strict integer-record transport: syntax was already validated
 * by JSON.parse. Track duplicate names per object, including escaped names,
 * and test the exact raw integer token before permitting Number coercion.
 * Used by the creator routes, not a change to existing route contracts. */
function checkStrictIntegerRecord(json: string): void {
  const stack: (Set<string> | null)[] = [];
  const invalid = () => { throw new LaunchpadInputError("bad_request", "invalid JSON record"); };
  const tokens = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|[\[\]{}]/g;
  for (const match of json.matchAll(tokens)) {
    const token = match[0];
    if (token === "{") stack.push(new Set());
    else if (token === "[") stack.push(null);
    else if (token === "}" || token === "]") stack.pop();
    else if (token.startsWith('"')) {
      let next = match.index! + token.length;
      while (next < json.length && /\s/.test(json[next]!)) next += 1;
      if (json[next] !== ":") continue;
      const keys = stack.at(-1);
      const key = JSON.parse(token) as string;
      if (!keys || keys.has(key)) invalid();
      keys!.add(key);
    } else {
      const number = Number(token);
      if (!Number.isSafeInteger(number) || number < 0 || Object.is(number, -0)) invalid();
      const [mantissa, exponentText = "0"] = token.split(/[eE]/);
      const digits = mantissa!.replace(/[.-]/g, "");
      if (!/[1-9]/.test(digits)) continue;
      const exponent = Number(exponentText);
      if (!Number.isSafeInteger(exponent)) invalid();
      const fractionPlaces = (mantissa!.split(".")[1]?.length ?? 0) - exponent;
      if (fractionPlaces > 0 && /[1-9]/.test(digits.slice(-fractionPlaces))) invalid();
    }
  }
}

/** Bounded JSON transport. Never echo a body or parsing error. */
export async function readBody(req: IncomingMessage, strictIntegerRecord = false): Promise<{ body: unknown; hasBody: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (requestExpired(req)) throw new LaunchpadInputError("bad_request", "request timed out");
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > bodyLimit(req)) {
      markBodyLimitExceeded(req);
      // The HTTP boundary closes this connection instead of draining an unbounded body.
      throw new LaunchpadInputError("bad_request", "body too large");
    }
    chunks.push(bytes);
  }
  if (requestExpired(req)) throw new LaunchpadInputError("bad_request", "request timed out");
  if (size === 0) return { body: {}, hasBody: false };
  let json: string;
  let body: unknown;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    body = JSON.parse(json);
  } catch {
    throw new LaunchpadInputError("bad_request", "invalid JSON");
  }
  rejectSecretFields(json);
  if (strictIntegerRecord) checkStrictIntegerRecord(json);
  return { body, hasBody: true };
}
