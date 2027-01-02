import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

// The settlement program is C with no JavaScript build, so these tests compile its unmodified source, and the paired
// controller's, with the host C compiler and drive them through the host model in review-tests/programs/host-model/.
// That is not SBF or validator execution (settlement.localnet.mjs is), and every key and amount is synthetic.
const repository = fileURLToPath(new URL("../../../../", import.meta.url));
const model = join(repository, "review-tests/programs/host-model");
const scratch = mkdtempSync(join(tmpdir(), "bark-settlement-program-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

type Program = "settlement" | "controller";
const sources: Record<Program, string> = {
  settlement: "bark-settlement/settlement.localnet.c",
  controller: "bark-liquidity-controller/controller.localnet.c",
};
const cc = (...args: string[]) => execFileSync("cc", ["-std=c11", "-O1", ...args], { stdio: ["ignore", "ignore", "inherit"] });
const objects = new Map<string, string>();
function once(name: string, build: (out: string) => void) {
  let out = objects.get(name);
  if (out === undefined) {
    out = join(scratch, name);
    build(out);
    objects.set(name, out);
  }
  return out;
}
function compile(program: Program, programs: string, out: string) {
  cc("-I", join(programs, sources[program], ".."), "-DBARK_SETTLEMENT_FIXTURE", "-Dentrypoint=" + program + "_entrypoint",
    "-c", join(model, program + "_tu.c"), "-o", out);
}
const unmodified = (program: Program) =>
  once(program + ".o", out => compile(program, join(repository, "programs"), out));
const harness = () => once("properties.o", out =>
  cc("-I", join(repository, "programs/bark-liquidity-controller"), "-c", join(model, "settlement.properties.c"), "-o", out));
const properties = () => once("properties", out => cc(harness(), unmodified("settlement"), unmodified("controller"), "-o", out));
const run = (binary: string, mode: "cases" | "histories") => spawnSync(binary, [mode], { encoding: "utf8" });

test("5,000 random histories keep exact vault, deposit and paid totals", () => {
  const result = run(properties(), "histories");
  assert.equal(result.stderr, "");
  assert.equal(result.status, 0);
  const { answers, settled, directPayments, fallbackPayments, ...evidence } = JSON.parse(result.stdout);
  assert.deepEqual(evidence, { synthetic: true, hostModel: true, histories: 5000, steps: 32 });
  // The histories reach every answer below often, so no property above holds only because nothing happened.
  const reached = Object.entries<Record<string, number>>(answers)
    .map(([kind, counts]) => [kind, Object.entries(counts).filter(([, count]) => count >= 1000).map(([code]) => Number(code))]);
  assert.deepEqual(Object.fromEntries(reached),
    { seal: [0, 5, 6], deposit: [0, 5, 11, 12], outsiderDeposit: [5, 8], claim: [0, 5, 10, 11, 12] });
  for (const count of [settled, directPayments, fallbackPayments]) assert.ok(count >= 1000, String(count));
  assert.equal(directPayments + fallbackPayments, answers.claim[0]);
});

// The program's own answers: 4 wrong accounts, 5 wrong address, 6 seal refused, 8 not the controller's deposit, 10 cursor
// or receiver refused, 11 not the sealed claim, 12 over the deposits. The controller answers 11 over its allowance. The
// harness has already checked that each refusal left every byte of every account as it was, before any rollback.
const expectedCases: [string, number][] = [
  ["seal before the launch is funded", 4], ["deposit before the seal", 5], ["outsider deposit before the seal", 5],
  ["claim before the seal", 5], ["unsigned seal", 6], ["seal signed by an outsider", 6], ["seal signed by another project", 5],
  ["seal with another vault bump", 5], ["seal over a vault that holds a unit", 6], ["seal", 0],
  ["second seal with other claims", 6], ["second seal", 6], ["outsider deposit from the intake", 8], ["outsider deposit from its own account", 8],
  ["deposit naming the intake owner unsigned", 8], ["zero deposit", 11], ["deposit over the allowance", 11],
  ["first deposit", 0], ["claim over the deposits", 12], ["fallback claim over the deposits", 12], ["second deposit", 0],
  ["deposit after the allowance is spent", 11], ["wrong amount, lower", 11], ["wrong amount, higher", 11], ["zero amount", 10],
  ["wrong cursor", 10], ["wrong cursor, last value", 10], ["second claim before the first", 10],
  ["second claim at the first cursor", 11], ["wrong destination, same owner", 11], ["wrong destination, another owner", 11],
  ["wrong owner named", 10], ["wrong next claim", 11], ["destination given to another owner", 11], ["closed destination", 10],
  ["fallback account of another owner", 10], ["fallback account and owner of another claim", 11],
  ["fallback claim with a wrong amount", 11], ["fallback account with a delegate", 10], ["fallback claim", 0],
  ["claim replay", 10], ["claim replay at the next cursor", 11],
  ["last claim pays the open destination, not the fallback", 0], ["claim after the last", 11],
  ["seal after every claim is paid", 6], ["seal the largest claim", 0], ["largest deposit", 0], ["largest claim", 0],
  ["deposit after the largest", 11],
];
test("each named refusal changes nothing and the corrected call beside it is accepted", () => {
  const result = run(properties(), "cases");
  assert.equal(result.stderr, "");
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { synthetic: true, hostModel: true, cases: expectedCases });
});

// Each row takes one guard out of a private copy of a program. The named case must then be accepted where the unmodified
// program refuses it, and the random histories must find the hole without being told where it is.
const guards: { guard: string; program: Program; from: string; to: string; at: string; refusal: number }[] = [
  { guard: "available cap", program: "settlement", from: "if (qty > s->available || qty >", to: "if (qty >",
    at: "claim over the deposits", refusal: 12 },
  { guard: "claim hash", program: "settlement", from: "if (sol_sha256(leaf,6,&derived) || !same(&derived,&s->head)) return 11;",
    to: "if (sol_sha256(leaf,6,&derived)) return 11;", at: "wrong amount, lower", refusal: 11 },
  { guard: "seal once", program: "settlement", from: "if (s->sealed || !a[1].signer ||", to: "if (!a[1].signer ||",
    at: "second seal with other claims", refusal: 6 },
  { guard: "seal signer", program: "settlement", from: "if (s->sealed || !a[1].signer ||", to: "if (s->sealed ||",
    at: "unsigned seal", refusal: 6 },
  { guard: "fallback owner", program: "settlement", from: "!plain(&a[5],&s->mint,a[6].key) : !direct",
    to: "!plain(&a[5],&s->mint,(const Key *)(a[5].data+32)) : !direct", at: "fallback account of another owner", refusal: 10 },
  { guard: "controller-only deposit", program: "settlement",
    from: "if (!a[6].signer || !same(a[6].key,&project->intake_owner)\n            || !same(a[5].key,&project->intake) ||",
    to: "if (!a[6].signer ||", at: "outsider deposit from its own account", refusal: 8 },
  { guard: "controller allowance", program: "controller",
    from: "if (!qty || qty > s->remaining || !same(a[5].key,&s->fees)\n            || !plain(&a[5],&s->fee_mint,&authority) || !same(",
    to: "if (!qty || !same(a[5].key,&s->fees)\n            || !plain(&a[5],&s->fee_mint,&authority) || !same(",
    at: "deposit over the allowance", refusal: 11 },
];
test("the properties fail when any guard is removed from a copy of the program", async t => {
  for (const { guard, program, from, to, at, refusal } of guards) {
    await t.test(guard, () => {
      const copy = join(scratch, guard.replaceAll(" ", "-"));
      cpSync(join(repository, "programs"), copy, { recursive: true });
      const source = join(copy, sources[program]), parts = readFileSync(source, "utf8").split(from);
      assert.equal(parts.length, 2, "the guard is no longer in the program exactly once");
      writeFileSync(source, parts.join(to));
      compile(program, copy, copy + ".o");
      cc(harness(), copy + ".o", unmodified(program === "settlement" ? "controller" : "settlement"), "-o", copy + ".bin");

      const named = run(copy + ".bin", "cases");
      assert.equal(named.status, 1);
      const { step, ...failure } = JSON.parse(named.stderr);
      assert.deepEqual(failure, { failed: "a refusal changes nothing", at, history: 0, expected: refusal, got: 0 });
      assert.equal(expectedCases[step]?.[0], at);

      const random = run(copy + ".bin", "histories");
      assert.equal(random.status, 1);
      const found = JSON.parse(random.stderr);
      assert.equal(found.expected, refusal);
      assert.ok(found.history >= 1 && found.history <= 5000);
    });
  }
});

test("the review tests 001, 002 and 003 pass on the repaired host model", () => {
  // No gate ran them, so a larger controller State broke the model unnoticed. This test makes that visible.
  const files = ["001", "002", "003"].map(id => join(repository, "review-tests/programs/CLAUDE-programs-" + id + ".review.test.mjs"));
  // Only these two names reach the child, because an inherited NODE_TEST_CONTEXT would make it skip the files.
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...files],
    { encoding: "utf8", env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const total = (name: string) => Number(new RegExp("^# " + name + " (\\d+)$", "m").exec(result.stdout)?.[1]);
  assert.deepEqual(["tests", "pass", "fail", "skipped", "todo", "cancelled"].map(total), [16, 16, 0, 0, 0, 0]);
});
