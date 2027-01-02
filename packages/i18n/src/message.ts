import { formatNumber, type MessageParameters, type MessageParameter } from "./format.js";
import { currentLocale, type Locale } from "./locale.js";

type Node =
  | { kind: "text"; text: string }
  | { kind: "pound" }
  | { kind: "value" | "number"; name: string }
  | { kind: "plural"; name: string; branches: ReadonlyMap<string, readonly Node[]> };

function parse(template: string): Node[] {
  if (typeof template !== "string" || template.length > 16384) throw new Error("invalid message template");
  let pos = 0;
  const whitespace = () => { while (/\s/.test(template[pos] ?? "")) pos++; };
  function expect(char: string): void {
    whitespace();
    if (template[pos++] !== char) throw new Error("invalid template: expected " + char);
  }
  function token(pattern: RegExp): string {
    whitespace();
    const match = pattern.exec(template.slice(pos));
    if (!match) throw new Error("invalid template token");
    pos += match[0].length;
    return match[0];
  }
  function sequence(depth: number, plural: boolean): Node[] {
    if (depth > 12) throw new Error("template nesting limit exceeded");
    const nodes: Node[] = [];
    let plain = "";
    const flush = () => { if (plain !== "") nodes.push({ kind: "text", text: plain }); plain = ""; };
    while (pos < template.length && template[pos] !== "}") {
      const ch = template[pos++];
      if (ch === "#" && plural) {
        flush();
        nodes.push({ kind: "pound" });
      } else if (ch !== "{") {
        plain += ch;
      } else {
        flush();
        const name = token(/^[A-Za-z_][A-Za-z0-9_]*/);
        whitespace();
        if (template[pos] === "}") {
          pos++;
          nodes.push({ kind: "value", name });
          continue;
        }
        expect(",");
        const kind = token(/^[A-Za-z]+/);
        if (kind === "number") {
          expect("}");
          nodes.push({ kind, name });
        } else if (kind === "plural") {
          expect(",");
          const branches = new Map<string, Node[]>();
          whitespace();
          while (template[pos] !== "}") {
            const written = token(/^(?:=-?(?:0|[1-9]\d*)|one\b|other\b)/);
            // "=-0" and "=0" name the same integer. Kept apart, "=-0" could
            // never match (String(-0) is "0") and would hide a duplicate.
            const selector = written === "=-0" ? "=0" : written;
            if (branches.has(selector)) throw new Error("duplicate plural branch");
            expect("{");
            const body = sequence(depth + 1, true);
            expect("}");
            branches.set(selector, body);
            whitespace();
          }
          expect("}");
          if (!branches.has("other")) throw new Error("plural requires other branch");
          nodes.push({ kind, name, branches });
        } else throw new Error("unsupported template format: " + kind);
      }
    }
    flush();
    return nodes;
  }
  const nodes = sequence(0, false);
  if (pos !== template.length) throw new Error("unexpected closing brace");
  return nodes;
}

/** Extract the parameter requirements for runtime validation. */
function signature(nodes: readonly Node[]): Map<string, Set<string>> {
  const fields = new Map<string, Set<string>>();
  function walk(sequence: readonly Node[]) {
    for (const node of sequence) {
      if (node.kind === "text" || node.kind === "pound") continue;
      const types = fields.get(node.name) ?? new Set<string>();
      types.add(node.kind);
      fields.set(node.name, types);
      if (node.kind === "plural") {
        for (const [selector, body] of node.branches) {
          if (selector.startsWith("=")) types.add("plural:" + selector);
          walk(body);
        }
      }
    }
  }
  walk(nodes);
  return fields;
}

interface CompiledMessage {
  readonly nodes: readonly Node[];
  readonly fields: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Room for every message of both shipped catalogues (about 400). */
const COMPILED_LIMIT = 512;
/** A longer template still renders, but is parsed on each call. Both limits
 * together allow 262,144 characters of kept text. */
const COMPILED_TEMPLATE_LIMIT = 512;
/** Parsed templates by exact text, least recently used first. It holds message
 * contracts only, never parameter values or rendered text. */
const compiledMessages = new Map<string, CompiledMessage>();

/** Parses a template once while it stays in use. The result is shared between
 * calls, so nothing may change it. A refused template throws on every call and
 * is never kept. */
function compile(template: string): CompiledMessage {
  const known = compiledMessages.get(template);
  if (known !== undefined) {
    compiledMessages.delete(template);
    compiledMessages.set(template, known);
    return known;
  }
  const nodes = parse(template);
  const compiled = { nodes, fields: signature(nodes) };
  if (template.length > COMPILED_TEMPLATE_LIMIT) return compiled;
  if (compiledMessages.size >= COMPILED_LIMIT) compiledMessages.delete(compiledMessages.keys().next().value!);
  compiledMessages.set(template, compiled);
  return compiled;
}

export function placeholderSignature(template: string): string {
  // Keep branch-local placeholder contracts too. Reordering natural-language
  // phrases is fine; dropping a count or a value in one branch is not.
  function contract(nodes: readonly Node[]): string[] {
    return nodes.flatMap(node => {
      switch (node.kind) {
        case "text": return [];
        case "pound": return ["#"];
        case "value": case "number": return [node.kind + ":" + node.name];
        case "plural": return ["plural:" + node.name + ":" + JSON.stringify(
          [...node.branches].sort(([a], [b]) => a.localeCompare(b, "en"))
            .map(([selector, body]) => [selector, contract(body)]))];
      }
    }).sort();
  }
  return JSON.stringify(contract(parse(template)));
}

function numeric(value: MessageParameter, name: string): number | bigint {
  if (typeof value === "bigint" || (typeof value === "number" && Number.isFinite(value))) return value;
  throw new TypeError("expected numeric parameter: " + name + " (number or bigint)");
}

function pluralRules(locale: Locale): Intl.PluralRules {
  return new Intl.PluralRules(locale, { maximumFractionDigits: 20 });
}

/** One fixed instance per supported locale, so this table cannot grow. */
const PLURAL_RULES: Readonly<Record<Locale, Intl.PluralRules>> = { en: pluralRules("en"), sv: pluralRules("sv") };

function pluralCategory(value: number | bigint, locale: Locale): string {
  // The only cardinal categories for en and sv are one and other. Intl
  // accepts numbers, not bigint. Map large integers to a representative of
  // the same category, without lossy conversion of the input.
  const representative = typeof value === "bigint" ? (value === 1n || value === -1n ? 1 : value === 0n ? 0 : 2) : value;
  // A value cast to Locale keeps its uncached path, and leaves nothing behind.
  const rules = Object.hasOwn(PLURAL_RULES, locale) ? PLURAL_RULES[locale] : pluralRules(locale);
  return rules.select(representative);
}

/** Small, deliberately strict ICU subset: plain placeholders, number,
 * cardinal plural (one/other and exact integers), nested branches and #.
 * Insertion occurs after parsing, so user data never becomes template syntax. */
export function renderMessage(template: string, params: MessageParameters = {}, locale: Locale = currentLocale()): string {
  const { nodes, fields } = compile(template);
  for (const name of fields.keys()) {
    if (!Object.hasOwn(params, name)) throw new Error("missing message parameter: " + name);
    const value = params[name];
    if (typeof value !== "string" && typeof value !== "bigint" && (typeof value !== "number" || !Number.isFinite(value))) {
      throw new TypeError("invalid message parameter: " + name);
    }
    if ([...fields.get(name)!].some(kind => kind !== "value")) numeric(value, name);
  }
  for (const name of Object.keys(params)) if (!fields.has(name)) throw new Error("unexpected message parameter: " + name);
  function render(sequence: readonly Node[], pound?: number | bigint): string {
    let text = "";
    for (const node of sequence) {
      switch (node.kind) {
        case "text": text += node.text; break;
        case "pound": text += formatNumber(pound!, locale); break;
        case "value": text += String(params[node.name]); break;
        case "number": text += formatNumber(numeric(params[node.name], node.name), locale); break;
        case "plural": {
          const value = numeric(params[node.name], node.name);
          const branch = node.branches.get("=" + String(value)) ?? node.branches.get(pluralCategory(value, locale)) ?? node.branches.get("other")!;
          text += render(branch, value);
          break;
        }
      }
    }
    return text;
  }
  return render(nodes);
}
