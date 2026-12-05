// Offline report. S80 v1 provides capture candidates only, with no economic decoding.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { candidatePrograms } from "../devnet-programs.mjs";
import { readProgramCorpus } from "../recorded-corpus.mjs";
import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { runSynthetic, assessRecorded } from "../../packages/frontier-curve/dist/src/corpus.js";

const reports = [];
for (const path of ["dbc-damm", "launchlab-cpmm"]) {
  const candidates = [];
  for (const program of Object.values(candidatePrograms)) {
    if (program.name.startsWith("Meteora") !== (path === "dbc-damm")) continue;
    const directory = fileURLToPath(new URL("../../fixtures/recorded/devnet/" + program.id, import.meta.url));
    if (!existsSync(directory)) continue;
    for (const { fixture, classification, observations, recordSha256 } of readProgramCorpus(directory, program.id).records) {
      candidates.push({ lane: "recorded", synthetic: false, profile: "devnet", path, id: fixture.signature,
        program: program.id, slot: fixture.slot, recordSha256, classification,
        pre: fixture.preTokenBalances, instructionWitnesses: observations, post: fixture.postTokenBalances,
        providerIntegers: fixture.providerIntegers, accountDataHashes: fixture.rawAccountDataHashes,
        admission: "missing-bound-state-and-intent" });
    }
  }
  const synthetic = runSynthetic(path, await generate(path));
  reports.push({ synthetic, recorded: assessRecorded(path, candidates) });
  if (synthetic.verdict !== "synthetic-pass") process.exitCode = 1;
}
console.log(JSON.stringify(reports, (_, value) => typeof value === "bigint" ? value.toString() : value, 2));
