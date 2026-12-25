// one JSON line per finished test, plus per-file summaries
export default async function* (source) {
  for await (const { type, data } of source) {
    if (type === "test:pass" || type === "test:fail") {
      const d = data.details ?? {}; const e = d.error;
      yield JSON.stringify({ t: type.slice(5), f: data.file, n: data.name, d: data.nesting, l: data.line, ms: d.duration_ms, k: d.type, skip: data.skip, todo: data.todo,
        ...(type === "test:fail" ? { err: String(e?.cause?.message ?? e?.message ?? "").slice(0, 600), ft: e?.failureType } : {}) }) + "\n";
    } else if (type === "test:summary") yield JSON.stringify({ t: "summary", f: data.file, ms: data.duration_ms, counts: data.counts }) + "\n";
  }
}
