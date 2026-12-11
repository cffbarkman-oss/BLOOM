import { readFileSync } from "node:fs";

/** The syntax is checked first. Raw token checks then preserve properties that
 * JSON.parse cannot recover: unique object members and exact whole-number
 * planning config literals. Scenario data may contain finite fractions. */
export function readSyntheticJson(path: string | URL, integerNumbers = false): unknown {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  const value: unknown = JSON.parse(text);
  const keysByObject: Set<string>[] = [];
  // Skip complete JSON string literals, including escaped quotes and braces.
  const tokens = /"(?:[^"\\]|\\.)*"|[{}]|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token === "{") {
      keysByObject.push(new Set());
    } else if (token === "}") {
      keysByObject.pop();
    } else if (token.startsWith('"')) {
      let next = match.index! + token.length;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] !== ":") continue;
      const field = JSON.parse(token) as string;
      const keys = keysByObject.at(-1)!;
      if (keys.has(field)) throw new TypeError("Duplicate synthetic JSON field");
      keys.add(field);
    } else if (integerNumbers) {
      // Same literal semantics as the Configuration A loader: exact
      // integer-valued decimal and exponent spellings are allowed.
      const [mantissa, exponent = "0"] = token.split(/[eE]/);
      const places = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
      const digits = mantissa.replace(/[-.]/g, "");
      if (places > 0 && /[1-9]/.test(digits.slice(-places))) {
        throw new TypeError("Expected exact configuration integer literal");
      }
    }
  }
  return value;
}
