// Isolated mutation run over compiled synthetic modules. Only temp copies are changed.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join,resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
const synthetic = { synthetic:true,profile:"test" };
assert.equal(synthetic.profile,"test");
const model = "model.synthetic", journal = "journal.synthetic", guards = "guards.synthetic";
const vectors = "reconciliation-vectors.synthetic", schedules = "store-schedules.synthetic", matrix = "guard-matrix.synthetic";
const mutations = [
  ["missing-finality",model,'if (w.commitment === "confirmed")','w = { ...w,commitment:"finalized" }; if (w.commitment === "confirmed")',vectors,"finality, execution"],
  ["timeout-as-proof",journal,"const phase = this.#phase(id);\n        if (!phase", 'if (ref === "expired") return result("matched"); const phase = this.#phase(id);\n        if (!phase',schedules,"two project reservations"],
  ["missing-obligation",model,"if (missing || flows.size)","if (flows.size)",vectors,"N02 transit"],
  ["lossy-amount",model,"actual.amount - e.amount","BigInt(Number(actual.amount) - Number(e.amount))",vectors,"per-leg signed"],
  ["first-wins",journal,'const disputed =','if (e.id === id && e.phase === "observation") return this.status(id); const disputed =',schedules,"contradictory finalized"],
  ["reset-retry-budget","store","total(op.spent, row.resource), 0n, row.units","0n, 0n, row.units","store.synthetic","Table D committed-only"],
  ["duplicate-post","store","if (canonicalJson(existing) === canonicalJson(event))","if (canonicalJson(existing) === canonicalJson(event)) this.#events = [...this.#events, structuredClone(event)]; if (canonicalJson(existing) === canonicalJson(event))","store.synthetic","Table D committed-only"],
  ["release-mismatch",journal,'|| negative || outcome === "matched"','|| negative || outcome === "mismatch" || outcome === "matched"',schedules,"mismatch on one launch"],
  ["stale-snapshot",journal,"owners.get(store)?.anchor === anchor","true",schedules,"restart at every effect"],
  ["reset-anchor",journal,'anchor = e.next;', 'anchor = this.state(p.project) === "awaiting-reconciliation" ? "draft" : e.next;',schedules,"pre-exposure prevention"],
  ["infer-spendability",guards,"p.receipts.spendable === p.receipts.reviewedCredit","true",matrix,"publication requires independent"],
  ["alias-source",journal,"#related(p, other) {","#related(p, other) { if (p.project !== other.project) return false;",schedules,"two project reservations"],
  ["reissue-milestone",journal,"if (!distinctTrade &&","if (outcome !== \"matched\" && !distinctTrade &&",schedules,"mismatch on one launch"],
  ["fee-only-protection",guards,'if (guard === "observeGraduation" ||','if (guard === "observeGraduation" && proof?.receipts?.spendable === 1n) return {allowed:true,next:"graduated"}; if (guard === "observeGraduation" ||',matrix,"publication requires independent"],
];
const temp = mkdtempSync(join(tmpdir(),"bark-f4-synthetic-"));
try {
  symlinkSync(resolve("node_modules"),join(temp,"node_modules"),"dir");
  for (const pkg of ["frontier-reconcile","frontier-fees"]) {
    cpSync(resolve("packages",pkg),join(temp,pkg),{ recursive:true });
  }
  for (const [name,module,from,to,suite,trace] of mutations) {
    const pkg = module === "store" ? "frontier-fees" : "frontier-reconcile";
    const source = join(temp,pkg,"dist/src",module+".js");
    const original = readFileSync(source,"utf8");
    assert.equal(original.split(from).length,2,"unique mutation site for "+name);
    const run = () => spawnSync(process.execPath,["--test","--test-reporter=tap","--test-name-pattern",trace,join(temp,pkg,"dist/test",suite+".test.js")],{ encoding:"utf8",env:{ BARK_FRONTIER_PROFILE:"test" } });
    writeFileSync(source,original.replace(from,to));
    const killed = run();
    assert.equal(killed.status,1,name+" survived");
    assert.match(killed.stdout,/ERR_ASSERTION/,name+" did not fail its safety assertion: "+killed.stdout);
    writeFileSync(source,original);
    const restored = run();
    assert.equal(restored.status,0,name+" unmutated failure: "+restored.stdout);
    assert.match(restored.stdout,/# pass 1\b/);
    console.log(name+": "+trace);
  }
} finally {
  rmSync(temp,{ recursive:true,force:true });
}
