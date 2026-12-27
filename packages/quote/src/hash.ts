import { createHash } from "node:crypto";
import type { Quote } from "./types.js";

/**
 * Most arrays and objects canonicalJson nests, counted from the outer value: 64 nested
 * containers are accepted, the 65th is refused. A full quote nests five deep. The bound keeps
 * hostile input from overflowing the call stack, which would surface as a RangeError.
 */
const MAX_CANONICAL_JSON_DEPTH = 64;

/**
 * Matches a lone UTF-16 surrogate only: with the u flag a valid pair reads as one code point
 * above U+FFFF, outside this range. Same test as String.prototype.isWellFormed (ES2024).
 */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/**
 * Canonical wire JSON: lexically sorted object keys, ordered arrays and decimal-string bigints.
 * Bigints have the same representation as their decimal wire strings by design. This is not
 * an arbitrary-object identity encoding. Undefined, exotic objects and other non-JSON data
 * are rejected rather than silently discarded or coerced.
 *
 * Strings and object keys must be well-formed UTF-16. A lone surrogate has no UTF-8 encoding:
 * a UTF-8 encoder turns every one of them into U+FFFD, and strict JSON parsers (I-JSON,
 * RFC 7493) refuse its escape, so another implementation could not rebuild the same text and
 * digest. Nesting deeper than 64 arrays or objects is refused too. Both throw a TypeError.
 */
export function canonicalJson(value: unknown): string {
  const active = new Set<object>();

  // depth: the number of arrays or objects around input, 0 for the outer value.
  function encode(input: unknown, depth: number): string {
    if (input === null) return "null";
    switch (typeof input) {
      case "string":
        if (LONE_SURROGATE.test(input)) throw new TypeError("lone UTF-16 surrogate in canonical JSON string");
        return JSON.stringify(input);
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
    // Checked before descending, so the call stack never holds more than 64 open containers.
    if (depth >= MAX_CANONICAL_JSON_DEPTH) {
      throw new TypeError("canonical JSON nests deeper than " + MAX_CANONICAL_JSON_DEPTH + " arrays or objects");
    }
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
          items.push(encode(descriptor.value, depth + 1));
        }
        return "[" + items.join(",") + "]";
      }

      const prototype = Object.getPrototypeOf(input);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError("expected a plain canonical JSON object");
      }
      const keys = Reflect.ownKeys(input);
      if (keys.some(key => typeof key !== "string")) throw new TypeError("symbol JSON object field");
      if ((keys as string[]).some(key => LONE_SURROGATE.test(key))) {
        throw new TypeError("lone UTF-16 surrogate in canonical JSON object field");
      }
      const entries = (keys as string[]).sort().map(key => {
        const descriptor = Object.getOwnPropertyDescriptor(input, key);
        if (!descriptor?.enumerable || !("value" in descriptor)) {
          throw new TypeError("expected canonical JSON data field");
        }
        // Serialize directly: rebuilding an object would reorder integer-like keys.
        return JSON.stringify(key) + ":" + encode(descriptor.value, depth + 1);
      });
      return "{" + entries.join(",") + "}";
    } finally {
      active.delete(input);
    }
  }

  return encode(value, 0);
}

/** Fingerprint of all quote fields, not a signature, consent validity check or authorization. */
export function quoteHash(quote: Quote): string {
  return createHash("sha256").update(canonicalJson(quote), "utf8").digest("hex");
}
