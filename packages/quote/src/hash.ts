import { createHash } from "node:crypto";
import type { Quote } from "./types.js";

/**
 * Canonical wire JSON: lexically sorted object keys, ordered arrays and decimal-string bigints.
 * Bigints have the same representation as their decimal wire strings by design. This is not
 * an arbitrary-object identity encoding. Undefined, exotic objects and other non-JSON data
 * are rejected rather than silently discarded or coerced.
 */
export function canonicalJson(value: unknown): string {
  const active = new Set<object>();

  function encode(input: unknown): string {
    if (input === null) return "null";
    switch (typeof input) {
      case "string":
      case "boolean":
        return JSON.stringify(input);
      case "number":
        if (!Number.isFinite(input)) throw new TypeError("non-finite JSON number");
        return JSON.stringify(input);
      case "bigint":
        return JSON.stringify(input.toString(10));
      case "object":
        break;
      default:
        throw new TypeError("unsupported canonical JSON value: " + typeof input);
    }

    if (active.has(input)) throw new TypeError("cyclic canonical JSON data");
    active.add(input);
    try {
      if (Array.isArray(input)) {
        if (Object.getPrototypeOf(input) !== Array.prototype) {
          throw new TypeError("expected a plain canonical JSON array");
        }
        for (const key of Reflect.ownKeys(input)) {
          if (key === "length") continue;
          if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= input.length) {
            throw new TypeError("unexpected canonical JSON array field");
          }
        }
        const items: string[] = [];
        for (let index = 0; index < input.length; index++) {
          const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
          if (!descriptor?.enumerable || !("value" in descriptor)) {
            throw new TypeError("expected canonical JSON array data element");
          }
          items.push(encode(descriptor.value));
        }
        return "[" + items.join(",") + "]";
      }

      const prototype = Object.getPrototypeOf(input);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError("expected a plain canonical JSON object");
      }
      const keys = Reflect.ownKeys(input);
      if (keys.some(key => typeof key !== "string")) throw new TypeError("symbol JSON object field");
      const entries = (keys as string[]).sort().map(key => {
        const descriptor = Object.getOwnPropertyDescriptor(input, key);
        if (!descriptor?.enumerable || !("value" in descriptor)) {
          throw new TypeError("expected canonical JSON data field");
        }
        // Serialize directly: rebuilding an object would reorder integer-like keys.
        return JSON.stringify(key) + ":" + encode(descriptor.value);
      });
      return "{" + entries.join(",") + "}";
    } finally {
      active.delete(input);
    }
  }

  return encode(value);
}

/** Fingerprint of all quote fields, not a signature, consent validity check or authorization. */
export function quoteHash(quote: Quote): string {
  return createHash("sha256").update(canonicalJson(quote), "utf8").digest("hex");
}
