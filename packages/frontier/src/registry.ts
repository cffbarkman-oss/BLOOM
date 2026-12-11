import { readFileSync } from "node:fs";

export interface FrontierRegistryRow {
  readonly site: string;
  readonly item: string;
  readonly title: string;
  readonly questions: string;
  readonly design: string;
}
const ROW = /^\| \[([^\]]+)\]\(\.\.\/([^)]+)\) \| ([^|]+) \| \[(F(?:[1-9]|1[0-7])): ([^\]]+)\]\(([^)]+)\) \| ([^|]+) \|$/;

/** Reverse the registry's Markdown escaping of a symbol cell (`&amp;` last). */
function unescape(cell: string): string {
  return cell.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&#124;", "|")
    .replaceAll("&#96;", "`").replaceAll("&amp;", "&");
}

/**
 * Read the prompt-16 generated registry, not a fresh source scan or a permission list.
 * Rows are keyed by file and enclosing symbol (no line numbers), so `site` is
 * `<file> > <symbol>`, for example `packages/x/src/a.ts > Client > request #2`.
 */
export function readFrontierRegistry(): readonly FrontierRegistryRow[] {
  const text = readFileSync(new URL("../../../../docs/frontier-todos.md", import.meta.url), "utf8");
  if (!text.includes("\n| Source | Symbol | FRONTIER-WORK item | Question(s) |\n")) throw new Error("Invalid frontier registry header");
  const rows = text.split("\n").filter(line => line.startsWith("| [")).map(line => {
    const match = ROW.exec(line);
    if (!match || match[1] !== match[2]) throw new Error("Invalid frontier registry row");
    return { site: `${match[1]!} > ${unescape(match[3]!)}`, item: match[4]!, title: match[5]!, design: match[6]!, questions: match[7]! };
  });
  if (new Set(rows.map(row => row.site)).size !== rows.length) throw new Error("Invalid frontier registry: repeated site");
  return rows;
}
