/** Offline compatibility guard for the generated contract. The subset is intentionally
 * conservative: a changed existing wire schema, unless provably additive, is reviewable. */
import { createHash } from "node:crypto";

const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
export const contractDigest = value => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

function resolved(schema, document) {
  if (!schema?.$ref) return schema;
  const prefix = "#/components/schemas/";
  if (!schema.$ref.startsWith(prefix)) throw new Error("unsupported schema reference");
  const target = document.components?.schemas?.[schema.$ref.slice(prefix.length)];
  if (!target) throw new Error("missing schema reference: " + schema.$ref);
  return target;
}

/** Check whether everything accepted by oldSchema is still accepted by newSchema.
 * Used contravariantly for requests and covariantly for responses. Unknown schema
 * changes fail conservatively instead of claiming compatibility. */
function accepts(oldSchema, newSchema, oldDoc, newDoc) {
  if (!oldSchema || !newSchema) return equal(oldSchema, newSchema);
  const a = resolved(oldSchema, oldDoc);
  const b = resolved(newSchema, newDoc);
  const annotations = new Set(["description", "title", "examples", "default"]);
  const special = new Set(["properties", "required", "additionalProperties", "items", "enum", "minimum", "maximum", "minLength", "maxLength"]);
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!annotations.has(key) && !special.has(key) && !equal(a[key], b[key])) {
      // Compare branches, chasing component references even if their names match.
      if (key !== "oneOf" && key !== "anyOf") return false;
      if (!Array.isArray(a[key]) || !Array.isArray(b[key]) || a[key].length !== b[key].length) return false;
    }
  }
  for (const key of ["oneOf", "anyOf"]) {
    if (a[key] || b[key]) {
      if (!a[key] || !b[key] || a[key].length !== b[key].length ||
          !a[key].every((branch, index) => accepts(branch, b[key][index], oldDoc, newDoc))) return false;
    }
  }
  if (b.enum && (!a.enum || a.enum.some(value => !b.enum.includes(value)))) return false;
  for (const key of ["minimum", "minLength"]) if (b[key] !== undefined && (a[key] === undefined || b[key] > a[key])) return false;
  for (const key of ["maximum", "maxLength"]) if (b[key] !== undefined && (a[key] === undefined || b[key] < a[key])) return false;
  if (a.items || b.items) {
    if (!a.items || !b.items || !accepts(a.items, b.items, oldDoc, newDoc)) return false;
  }
  if (a.type === "object" || b.type === "object") {
    const ap = a.properties ?? {}, bp = b.properties ?? {};
    const ar = a.required ?? [], br = b.required ?? [];
    if (br.some(key => !ar.includes(key))) return false;
    for (const key of Object.keys(ap)) {
      if (bp[key]) { if (!accepts(ap[key], bp[key], oldDoc, newDoc)) return false; }
      else if (b.additionalProperties === false ||
        (typeof b.additionalProperties === "object" && !accepts(ap[key], b.additionalProperties, oldDoc, newDoc))) return false;
    }
    for (const key of Object.keys(bp)) if (!ap[key] && a.additionalProperties !== false &&
        !accepts(typeof a.additionalProperties === "object" ? a.additionalProperties : {}, bp[key], oldDoc, newDoc)) return false;
    if (a.additionalProperties !== false) {
      if (b.additionalProperties === false) return false;
      if (typeof b.additionalProperties === "object" &&
        !accepts(typeof a.additionalProperties === "object" ? a.additionalProperties : {}, b.additionalProperties, oldDoc, newDoc)) return false;
    }
  }
  return true;
}

const parameters = operation => new Map((operation.parameters ?? []).map(p => [p.in + ":" + p.name, p]));
const media = value => value?.content ?? {};
export function breakingChanges(previous, next) {
  const breaks = [];
  for (const [path, methods] of Object.entries(previous.paths)) {
    for (const [method, old] of Object.entries(methods)) {
      const label = method.toUpperCase() + " " + path;
      const current = next.paths[path]?.[method];
      if (!current) { breaks.push(label + ": operation removed"); continue; }
      if (!equal(old.security, current.security) ||
          !equal(old["x-required-scopes"], current["x-required-scopes"])) breaks.push(label + ": security changed");
      for (const name of Object.keys(old.security?.[0] ?? {})) {
        if (!equal(previous.components?.securitySchemes?.[name], next.components?.securitySchemes?.[name]))
          breaks.push(label + ": security scheme changed");
      }
      const before = parameters(old), after = parameters(current);
      for (const [id, param] of before) {
        const now = after.get(id);
        if (!now || (!param.required && now.required) ||
          !accepts(param.schema, now.schema, previous, next) ||
          !equal(param.style, now.style) || !equal(param.explode, now.explode))
          breaks.push(label + ": parameter changed: " + id);
      }
      for (const [id, param] of after) if (!before.has(id) && param.required) breaks.push(label + ": required parameter added: " + id);
      if (!old.requestBody?.required && current.requestBody?.required) breaks.push(label + ": request body now required");
      for (const [mime, value] of Object.entries(media(old.requestBody))) {
        if (!media(current.requestBody)[mime] ||
          !accepts(value.schema, media(current.requestBody)[mime].schema, previous, next))
          breaks.push(label + ": request body changed: " + mime);
      }
      for (const [status, response] of Object.entries(old.responses)) {
        const replacement = current.responses?.[status];
        if (!replacement) { breaks.push(label + ": response removed: " + status); continue; }
        for (const [mime, value] of Object.entries(media(response))) {
          if (!media(replacement)[mime] || !accepts(media(replacement)[mime].schema, value.schema, next, previous))
            breaks.push(label + ": response changed: " + status + " " + mime);
        }
        const nextHeaders = new Map(Object.entries(replacement.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
        for (const [name, header] of Object.entries(response.headers ?? {})) {
          const currentHeader = nextHeaders.get(name.toLowerCase());
          if (!currentHeader) breaks.push(label + ": response header removed: " + status + " " + name);
          else if ((header.required && !currentHeader.required) ||
            !accepts(currentHeader.schema, header.schema, next, previous))
            breaks.push(label + ": response header changed: " + status + " " + name);
        }
      }
      for (const [status, response] of Object.entries(current.responses)) {
        if (!old.responses[status] && /^2/.test(status)) breaks.push(label + ": success status added: " + status);
        const oldContent = media(old.responses[status]);
        if (old.responses[status] && Object.keys(media(response)).some(mime => !oldContent[mime]))
          breaks.push(label + ": response media type added: " + status);
      }
    }
  }
  return [...new Set(breaks)].sort();
}

/** Require a specifically tied changelog entry, not merely a nonempty file or old entry. */
export function changelogCovers(previous, next, changelog) {
  return changelog.split(/\n/).some(line => line.trim() ===
    "- Contract: " + contractDigest(previous) + " -> " + contractDigest(next));
}
