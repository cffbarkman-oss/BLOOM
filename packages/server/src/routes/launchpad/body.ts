import type { IncomingMessage } from "node:http";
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

/** Bounded JSON transport. Never echo a body or parsing error. */
export async function readBody(req: IncomingMessage): Promise<{ body: unknown; hasBody: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > 64 * 1024) {
      req.resume();
      throw new LaunchpadInputError("bad_request", "body too large");
    }
    chunks.push(bytes);
  }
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
  return { body, hasBody: true };
}
