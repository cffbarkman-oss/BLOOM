import { readFileSync } from "node:fs";

export interface FrontierRegistryRow {
  readonly site: string;
  readonly item: string;
  readonly title: string;
  readonly questions: string;
  readonly design: string;
}
/** Read the prompt-16 generated registry, not a fresh source scan or a permission list. */
export function readFrontierRegistry(): readonly FrontierRegistryRow[] {
  const text = readFileSync(new URL("../../../../docs/frontier-todos.md", import.meta.url), "utf8");
  const count = /^\*\*(\d+) markers\*\*/m.exec(text);
  const rows = text.split("\n").filter(line => line.startsWith("| [")).map(line => {
    const match = /^\| \[([^\]]+)\]\([^)]+\) \| \[(F(?:[1-9]|1[0-7])): ([^\]]+)\]\(([^)]+)\) \| ([^|]+) \|$/.exec(line);
    if (!match) throw new Error("Invalid frontier registry row");
    return { site: match[1]!, item: match[2]!, title: match[3]!, design: match[4]!, questions: match[5]! };
  });
  if (!count || Number(count[1]) !== rows.length) throw new Error("Invalid frontier registry count");
  return rows;
}
