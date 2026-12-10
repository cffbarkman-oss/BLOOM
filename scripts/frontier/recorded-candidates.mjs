import { lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { candidatePrograms } from "../devnet-programs.mjs";
import { readProgramCorpus } from "../recorded-corpus.mjs";

export function readRecordedInventory(path, root = new URL("../../fixtures/recorded/devnet/", import.meta.url)) {
  if (!["dbc-damm", "launchlab-cpmm"].includes(path)) throw Error("Unknown recorded path");
  const programs = [];
  const candidates = [];
  for (const program of Object.values(candidatePrograms)) {
    if (program.name.startsWith("Meteora") !== (path === "dbc-damm")) continue;
    const directory = fileURLToPath(new URL(program.id, root));
    if (!lstatSync(directory, { throwIfNoEntry: false })) {
      programs.push({ program: program.id, status: "unavailable", count: null });
      continue;
    }
    const { records } = readProgramCorpus(directory, program.id);
    programs.push({ program: program.id, status: "manifest-checked", count: records.length });
    for (const { fixture, status, classification, observations, recordSha256 } of records) {
      candidates.push({ lane: "recorded", recorded: true, synthetic: false, profile: "devnet", path, id: fixture.signature,
        program: program.id, slot: fixture.slot, recordSha256, status, classification,
        provenance: { signature: fixture.signature, slot: fixture.slot, programId: program.id,
          capturedAt: fixture.capturedAt, captureProfile: fixture.captureProfile,
          decoderVersion: "recorded-corpus-v1/recorded-tx-v2:" + program.idlSha256 },
        pre: fixture.preTokenBalances, instructionWitnesses: observations, post: fixture.postTokenBalances,
        providerIntegers: fixture.providerIntegers, accountDataHashes: fixture.rawAccountDataHashes,
        admission: "missing-bound-state-and-intent" });
    }
  }
  const complete = programs.length > 0 && programs.every(program => program.status === "manifest-checked");
  return { candidates, discovery: { status: complete ? "manifest-checked" : "incomplete",
    count: complete ? candidates.length : null, programs } };
}

export function readRecordedCandidates(path) {
  return readRecordedInventory(path).candidates;
}
