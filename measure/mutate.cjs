// Usage: node mutate.cjs <beforeTree> <afterTree> <pkg> <cap>
// Would a mistake that a removed (or trimmed) test caught still be caught? Mutates the compiled source lines those tests cover.
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const [before, after, pkg, capArg] = process.argv.slice(2), cap = Number(capArg ?? 150);
const ts = require(path.join(before, "node_modules/typescript"));
const walk = d => fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).filter(f => f.endsWith(".ts")).map(f => path.join(d, f)) : [];
function tests(file) {
  const out = new Map(); if (!fs.existsSync(file)) return out;
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (n, prefix) => {
    if (ts.isCallExpression(n) && /^(test|it|describe|suite)(\.\w+)?$/.test(n.expression.getText(sf)) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
      const title = n.arguments[0].text, kind = n.expression.getText(sf).split(".")[0];
      if (kind === "describe" || kind === "suite") { n.arguments.forEach(a => ts.forEachChild(a, c => visit(c, prefix + title + " "))); return; }
      out.set(prefix + title, { title, text: n.getText(sf) }); return;
    }
    ts.forEachChild(n, c => visit(c, prefix));
  };
  visit(sf, ""); return out;
}
const picked = [];
for (const file of walk(path.join(before, "packages", pkg, "test"))) {
  const rel = path.relative(before, file), a = tests(path.join(after, rel));
  const changed = [...tests(file)].filter(([k, v]) => a.get(k)?.text !== v.text).map(([, v]) => v.title);
  if (changed.length) picked.push({ js: rel.replace("/test/", "/dist/test/").replace(/\.ts$/, ".js"), changed });
}
if (!picked.length) { console.log(JSON.stringify({ pkg, none: true })); process.exit(0); }
const esc = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
const runRemoved = (extra = []) => {
  let bad = false;
  for (const p of picked) {
    const r = spawnSync("node", ["--test", ...extra, ...p.changed.map(t => "--test-name-pattern=" + esc(t)), p.js], { cwd: before, encoding: "utf8", env, timeout: 60000, maxBuffer: 1 << 28 });
    if (r.status !== 0) bad = true; if (extra.length) p.out = r.stdout;
    if (bad && !extra.length) return true;
  }
  return bad;
};
const lcovArgs = ["--experimental-test-coverage", "--test-coverage-include=packages/" + pkg + "/dist/src/**", "--test-reporter=lcov"];
if (runRemoved(lcovArgs)) { console.log(JSON.stringify({ pkg, error: "removed tests fail unmutated" })); process.exit(1); }
const lines = new Map();
for (const p of picked) { let f; for (const l of p.out.split("\n")) {
  if (l.startsWith("SF:")) f = l.slice(3).replace(/^.*?(packages\/)/, "$1");
  else if (l.startsWith("DA:")) { const [n, c] = l.slice(3).split(","); if (Number(c) > 0) { if (!lines.has(f)) lines.set(f, new Set()); lines.get(f).add(Number(n)); } }
} }
const muts = [];
const BIN = { "===": "!==", "!==": "===", "<": "<=", "<=": "<", ">": ">=", ">=": ">", "&&": "||", "||": "&&", "+": "-", "-": "+", "*": "+", "/": "*", "??": "&&" };
for (const [f, set] of lines) {
  const src = fs.readFileSync(path.join(before, f), "utf8"), sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const line = pos => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const add = (s, e, to, why) => { if (set.has(line(s))) muts.push({ f, s, e, to, why: line(s) + ": " + why }); };
  const visit = n => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isBinaryExpression(n)) { const op = n.operatorToken.getText(sf); if (BIN[op]) add(n.operatorToken.getStart(sf), n.operatorToken.end, BIN[op], op + " -> " + BIN[op]); }
    if (ts.isIfStatement(n)) { add(n.expression.getStart(sf), n.expression.end, "false", "if(false)"); add(n.expression.getStart(sf), n.expression.end, "true", "if(true)"); }
    if (n.kind === ts.SyntaxKind.TrueKeyword) add(n.getStart(sf), n.end, "false", "true -> false");
    if (n.kind === ts.SyntaxKind.FalseKeyword) add(n.getStart(sf), n.end, "true", "false -> true");
    if (ts.isNumericLiteral(n) && !ts.isPropertyAssignment(n.parent)) add(n.getStart(sf), n.end, "(" + n.text + "+1)", "n+1");
    if (ts.isBigIntLiteral(n)) add(n.getStart(sf), n.end, "(" + n.text + "+1n)", "n+1n");
    if (ts.isStringLiteral(n) && (ts.isReturnStatement(n.parent) || ts.isPropertyAssignment(n.parent) && n.parent.initializer === n || ts.isNewExpression(n.parent) || ts.isConditionalExpression(n.parent))) add(n.getStart(sf), n.end, JSON.stringify(n.text + "~"), "string");
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const step = Math.max(1, muts.length / cap), sample = []; for (let i = 0; i < muts.length; i += step) sample.push(muts[Math.floor(i)]);
const suite = fs.readdirSync(path.join(after, "packages", pkg, "dist/test")).filter(f => f.endsWith(".test.js")).map(f => "packages/" + pkg + "/dist/test/" + f);
const runAfter = () => spawnSync("node", ["--test", "--test-concurrency=4", ...suite], { cwd: after, encoding: "utf8", env, timeout: 240000, maxBuffer: 1 << 28 }).status !== 0;
if (runAfter()) { console.log(JSON.stringify({ pkg, error: "after suite fails unmutated" })); process.exit(1); }
let caughtByRemoved = 0; const lost = [], deadline = Date.now() + 50 * 60000; let done = 0;
for (const m of sample) {
  if (Date.now() > deadline) break; done++;
  const src = fs.readFileSync(path.join(before, m.f), "utf8"), mutated = src.slice(0, m.s) + m.to + src.slice(m.e);
  const orig = fs.readFileSync(path.join(after, m.f), "utf8"); if (orig !== src) throw new Error("source differs " + m.f);
  try {
    fs.writeFileSync(path.join(before, m.f), mutated);
    if (!runRemoved()) continue;
    caughtByRemoved++;
    fs.writeFileSync(path.join(after, m.f), mutated);
    if (!runAfter()) { lost.push(m.f + ":" + m.why); console.error("LOST", m.f, m.why, "|", src.split("\n")[Number(m.why.split(":")[0]) - 1].trim().slice(0, 140)); }
  } finally { fs.writeFileSync(path.join(before, m.f), src); fs.writeFileSync(path.join(after, m.f), orig); }
}
console.log(JSON.stringify({ pkg, files: picked.length, titles: picked.reduce((n, p) => n + p.changed.length, 0), possible: muts.length, tried: done, caughtByRemoved, lost }));
