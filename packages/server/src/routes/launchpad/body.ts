import type { IncomingMessage } from "node:http";
import { bodyLimit, markBodyLimitExceeded, requestExpired } from "../../http-limits.js";
import { LaunchpadInputError } from "./ports.js";

/** Each entry is an ASCII letter followed by its Latin, Cyrillic and Greek imitations.
 * Only letters of forbidden names matter. This is not a full UTS #39 skeleton. */
const LOOKALIKE_GROUPS = [
  "a\u0251\u0410\u0430\u0391\u03b1", "c\u0421\u0441", "d\u0500\u0501", "e\u0415\u0435\u0395\u03b5", "g\u0261",
  "h\u041d\u043d\u04ba\u04bb\u0397", "i\u0131\u0406\u0456\u0399\u03b9", "k\u041a\u043a\u039a\u03ba", "l\u04c0\u04cf",
  "m\u041c\u043c\u039c", "n\u039d", "o\u041e\u043e\u039f\u03bf", "p\u0420\u0440\u03a1\u03c1", "r\u0433", "s\u0405\u0455",
  "t\u0422\u0442\u03a4\u03c4", "v\u0474\u0475\u03bd", "w\u051c\u051d\u03c9", "x\u0425\u0445\u03a7\u03c7",
  "y\u0423\u0443\u04ae\u04af\u03a5\u03b3", "z\u0396",
];
const LOOKALIKES: Readonly<Record<string, string>> = Object.fromEntries(
  LOOKALIKE_GROUPS.flatMap(group => Array.from(group.slice(1), char => [char, group[0]!])));

/** Private-key, seed-phrase and signed-transaction names, matched on letters and digits only.
 * `rawtx` must start the name, so that "withdrawTx" stays legal. */
const FORBIDDEN_NAME = new RegExp("^seeds?$|^rawtx|" + [
  "privatekey", "privkey", "secretkey", "keypair",
  "seedphrase", "seedwords", "masterseed", "walletseed", "recoveryphrase", "mnemonic",
  "signedtransaction", "signedtx", "signedrawtx", "rawtransaction", "serializedtransaction", "serializedtx",
].join("|"));

/** Longest accepted property name, in UTF-16 units after JSON unescaping. */
const MAX_FIELD_NAME = 256;

function forbidden(field: string): boolean {
  // NFKD turns accents into marks that the filter below drops.
  const folded = Array.from(field.normalize("NFKD"),
    char => Object.hasOwn(LOOKALIKES, char) ? LOOKALIKES[char] : char).join("");
  // Either reading rejects, so folding can never admit a name that NFKC alone refuses.
  return [field.normalize("NFKC"), folded].some(reading =>
    FORBIDDEN_NAME.test(reading.toLowerCase().replace(/[^a-z0-9]/g, "")));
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
    if (json[next] !== ":") continue;
    const field = JSON.parse(token[0]) as string;
    // Normalizing is quadratic in a run of combining marks, so bound the name first.
    if (field.length > MAX_FIELD_NAME) throw new LaunchpadInputError("bad_request", "invalid JSON record");
    if (forbidden(field)) throw new LaunchpadInputError("secret-fields-forbidden", "forbidden request field");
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
