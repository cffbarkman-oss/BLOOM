/** Start just after the opening quote. Skip escaped characters in pairs. */
function afterString(text: string, start: number): number {
  let index = start;
  while (index < text.length && text[index] !== '"') index += text[index] === "\\" ? 2 : 1;
  return index + 1;
}

/** Count surviving object names iteratively, even inside deeply nested arrays. */
function countObjectNames(root: unknown): number {
  const stack = [root];
  let count = 0;
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object") continue;
    const isArray = Array.isArray(value);
    const children: unknown[] = isArray ? value : Object.values(value);
    if (!isArray) count += children.length;
    for (const child of children) {
      if (child !== null && typeof child === "object") stack.push(child);
    }
  }
  return count;
}

/** Ledger record and planning config numeric leaves are integer metadata.
 * JSON.parse can already have rounded fractional literals to whole Numbers.
 * Check the original spellings after syntax validation; decimal unit strings
 * remain the responsibility of the record codec. */
export function parseIntegerJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  // Each colon outside a string marks one written name. Repeating a decoded
  // name within one object can only reduce the count after JSON.parse.
  const tokens = /[":]|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let writtenNames = 0;
  for (let match = tokens.exec(text); match !== null; match = tokens.exec(text)) {
    const [token] = match;
    if (token === '"') {
      tokens.lastIndex = afterString(text, tokens.lastIndex);
      continue;
    }
    if (token === ":") {
      writtenNames++;
      continue;
    }
    const [mantissa, exponent = "0"] = token.split(/[eE]/);
    const fractionalPlaces = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
    const digits = mantissa.replace(/[-.]/g, "");
    if (fractionalPlaces > 0 && /[1-9]/.test(digits.slice(-fractionalPlaces))) {
      throw new Error("Expected exact ledger integer literal");
    }
  }
  if (writtenNames !== countObjectNames(value)) throw new Error("Repeated object name in ledger JSON");
  return value;
}
