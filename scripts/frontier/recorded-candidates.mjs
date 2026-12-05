import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { candidatePrograms } from "../devnet-programs.mjs";
import { readProgramCorpus } from "../recorded-corpus.mjs";

export function readRecordedCandidates(path) {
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
  return candidates;
}
