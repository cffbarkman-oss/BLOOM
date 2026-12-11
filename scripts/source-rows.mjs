/** Shared parser and offline classification for the dated Appendix B source rows. */

export const sourceTableHeader = "| Status | Source | Last checked |";
export const sourceTableDivider = "| --- | --- | --- |";
const statusPattern = /^(?:\d{3}|0|5xx|gated|dead)$/;

export function classifySourceStatus(status) {
  if (status === "gated") return "gated";
  if (status === "dead" || status === "5xx" || status === "0") return "dead";
  if (!statusPattern.test(status)) throw new Error("unknown source status: " + status);
  const code = Number(status);
  if (code >= 200 && code < 400) return "resolve";
  if (code === 401 || code === 403 || code === 429) return "gated";
  return "dead";
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function parseSourceRows(mapText) {
  const at = mapText.indexOf("## Appendix B");
  if (at < 0) throw new Error("Appendix B is missing");
  const lines = mapText.slice(at).split(/\r?\n/);
  const header = lines.indexOf(sourceTableHeader);
  if (header < 0 || lines[header + 1] !== sourceTableDivider) {
    throw new Error("Appendix B source table header is missing or malformed");
  }
  const rows = [];
  for (const [i, line] of lines.entries()) {
    if (!line.startsWith("|") || i === header || i === header + 1) continue;
    const match = line.match(/^\| (\S+) \| <([^>]+)> \| (\d{4}-\d{2}-\d{2}) \|$/);
    if (i <= header || match === null || !statusPattern.test(match[1]) || !isDate(match[3])) {
      throw new Error("malformed Appendix B source row: " + line);
    }
    let url;
    try {
      url = new URL(match[2]);
    } catch {
      throw new Error("invalid Appendix B source URL: " + match[2]);
    }
    if (!/^https?:\/\//.test(match[2]) || !url.hostname) {
      throw new Error("Appendix B row is not an HTTP(S) URL: " + match[2]);
    }
    rows.push({ status: match[1], url: match[2], lastChecked: match[3], line });
  }
  if (rows.length === 0) throw new Error("no Appendix B source rows found");
  return rows;
}
