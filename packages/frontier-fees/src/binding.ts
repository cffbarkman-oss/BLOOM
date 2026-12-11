import { createHash } from "node:crypto";
import { canonicalJson } from "@bark/quote";
import "./guard.js";

// The review wire codec deliberately encodes bigints as decimal strings. The
// in-memory journal also needs to distinguish those native types on recovery.
export function journalDigest(value: unknown, domain = ""): string {
  function typed(v: unknown): unknown {
    if (Array.isArray(v)) return ["array", v.map(typed)];
    if (v !== null && typeof v === "object") {
      return ["record", Object.entries(v).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,x]) => [k, typed(x)])];
    }
    return [typeof v, v];
  }
  return createHash("sha256").update(domain).update(canonicalJson(typed(value))).digest("hex");
}
