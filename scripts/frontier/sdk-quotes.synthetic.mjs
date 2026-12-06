// Offline fixture generator. Run with the two pinned SDK archives and bn.js-5.2.2.tgz
// in the supplied directory. Execute only the named MIT arithmetic declarations.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { readPinnedIdl, releases } from "../verify-meteora-idls.mjs";
import { profile } from "@bark/frontier-gates/profile";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
requireAssumption("DECISION-Q01-VENUE-QUALIFICATION");
const dir = resolve(process.argv[2]);
const unpack = (file, member) => execFileSync("tar", ["-xOf", resolve(dir, file), member], { encoding: "utf8", maxBuffer: 32 << 20 });
const bnFile = "bn.js-5.2.2.tgz";
assert.equal(createHash("sha512").update(readFileSync(resolve(dir, bnFile))).digest("base64"),
  "v2YAxEmKaBLahNwE1mjp4WON6huMNeuDvagFZW+ASCuA/ku0bXR9hSMw0XpiqMoA3+rmnyck/tPRSFQkoC9Cuw==");
assert.equal(JSON.parse(unpack(bnFile, "package/package.json")).license, "MIT");
const bnModule = { exports: {} };
runInNewContext(unpack(bnFile, "package/lib/bn.js"), { module: bnModule, exports: bnModule.exports });
const BN = bnModule.exports;
function arithmetic(release, map, selections, result) {
  readPinnedIdl(dir, release);
  const { sources, sourcesContent } = JSON.parse(unpack(release.filename, map));
  const declarations = [];
  for (const [file, names] of selections) {
    const source = sourcesContent[sources.indexOf("../src/" + file + ".ts")];
    const ast = ts.createSourceFile(file + ".ts", source, ts.ScriptTarget.Latest, true);
    for (const name of names) {
      const matches = ast.statements.filter(s => s.name?.text === name);
      assert.equal(matches.length, 1, name);
      declarations.push(matches[0].getText(ast).replace(/^export /u, ""));
    }
  }
  const code = ts.transpile(declarations.join("\n"), { target: ts.ScriptTarget.ES2022 });
  return runInNewContext(code + "\n(" + result + ")", { BN, RESOLUTION: 64, ZERO: new BN(0),
    U64_MAX: new BN(1).shln(64).subn(1), U128_MAX: new BN(1).shln(128).subn(1) });
}
const [cp, dbc] = releases;
const buy = arithmetic(dbc, "package/dist/chunk-UIIH6IPO.js.map", [
  ["types", ["Rounding"]], ["math/safeMath", ["SafeMath"]], ["math/utilsMath", ["mulDiv"]],
  ["math/bounds", ["requireU64", "requireU128"]],
  ["math/curve", ["getDeltaAmountBaseUnsigned", "getDeltaAmountBaseUnsigned256", "getDeltaAmountQuoteUnsigned256",
    "requireSwapInputs", "getNextSqrtPriceFromInput", "getNextSqrtPriceFromQuoteAmountInRoundingDown",
    "getNextSqrtPriceFromBaseAmountInRoundingUp"]],
  ["math/swapQuote", ["calculateQuoteToBaseFromAmountIn"]]], "calculateQuoteToBaseFromAmountIn");
const swap = arithmetic(cp, cp.map, [["types", ["Rounding"]], ["math/utilsMath", ["mulDiv"]],
  ["math/liquidity/compoundingLiquidity", ["calculateAtoBFromAmountInForCompoundingLiquidity"]]],
"calculateAtoBFromAmountInForCompoundingLiquidity");
const q = new BN(1).shln(64);
const rows = [];
for (const n of [1, 42, 314159, 20261203, 2147483647]) {
  const reserve = new BN(n).muln(6);
  const debit = new BN(n).addn(3);
  const endpoint = q.muln(2);
  const quote = buy({ curve: [{ sqrtPrice: endpoint, liquidity: reserve.mul(q) }] }, q, debit, endpoint);
  assert(quote.amountLeft.isZero());
  rows.push({ n, debit: debit.toString(), sqrt: quote.nextSqrtPrice.toString(),
    receipt: quote.outputAmount.toString(),
    successorReceipt: swap(reserve, reserve, debit).outputAmount.toString() });
}
console.log(JSON.stringify({ synthetic: true, profile, source: "synthetic-sdk-model", rows }, null, 2));
