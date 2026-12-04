/** Read-only local snapshot inspection; never opens a file for writing. */
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { FileLedgerStore, claimStatus, type ClaimStatus } from "@bark/ledger";
import { parseHarnessConfig } from "./config.js";
import { buildDataset, serializeDataset, SEED_FILENAME, type SeedDataset } from "./seed.js";

export class ReadDataError extends Error {
  constructor(readonly exitCode: 3 | 4, message: string) { super(message); }
}
function unavailable(error: unknown): boolean {
  return ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException)?.code ?? "");
}
function directoryPath(path: string): string {
  try {
    const absolute = resolve(path);
    const status = lstatSync(absolute);
    if (!status.isDirectory() || status.isSymbolicLink() || realpathSync(absolute) !== absolute) {
      throw new ReadDataError(4, "Refusing linked or non-directory data path");
    }
    return absolute;
  } catch (error) {
    if (error instanceof ReadDataError) throw error;
    if (unavailable(error)) throw new ReadDataError(3, "Data directory unavailable");
    throw new ReadDataError(4, "Data directory integrity failure");
  }
}
function regularFile(path: string) {
  const status = lstatSync(path);
  if (!status.isFile() || status.isSymbolicLink() || status.nlink !== 1) {
    throw new ReadDataError(4, "Refusing linked or non-regular data file");
  }
  return status;
}
function readSnapshot(path: string): string {
  const status = regularFile(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== status.dev || opened.ino !== status.ino) {
      throw new ReadDataError(4, "Data file changed during open");
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(fd));
  } finally { closeSync(fd); }
}

/** Only datasets the seed generator could have produced are admitted. The root
 * marker is necessary but not sufficient; never echo unadmitted input. */
export function openSeedReadModel(path: string, allowRealData = false) {
  const directory = directoryPath(path);
  let dataset: SeedDataset;
  try {
    const bytes = readSnapshot(join(directory, SEED_FILENAME));
    const raw: unknown = JSON.parse(bytes);
    if (typeof raw !== "object" || raw === null || !Object.hasOwn(raw, "synthetic") ||
        (raw as { synthetic: unknown }).synthetic !== true) {
      if (!allowRealData) throw new ReadDataError(4, "Refusing data without synthetic marker");
      // TODO(frontier: F14): opt-in is not approval of a real-data format, access or retention policy.
      throw new ReadDataError(3, "Real-data read model unavailable (F14)");
    }
    const version = (raw as { schemaVersion?: unknown }).schemaVersion;
    if (version !== 1 && version !== 2) throw new ReadDataError(4, "Unsupported synthetic dataset schema");
    dataset = buildDataset(parseHarnessConfig((raw as { config?: unknown }).config), version);
    if (serializeDataset(dataset) !== bytes) throw new ReadDataError(4, "Synthetic dataset integrity failure");
  } catch (error) {
    if (error instanceof ReadDataError) throw error;
    if (unavailable(error)) throw new ReadDataError(3, "Synthetic dataset unavailable");
    throw new ReadDataError(4, "Synthetic dataset integrity failure");
  }
  return {
    // Keep the admitted snapshot private; caller edits to the display data
    // do not alter subsequent record-only queries.
    dataset: structuredClone(dataset),
    /** Optional local record-only journal; absence is not an empty ledger. */
    claimStatus(projectId: string, beneficiary: string): ClaimStatus {
      const path = join(directory, "ledger.synthetic.jsonl");
      let before;
      try { before = regularFile(path); }
      catch (error) {
        if (error instanceof ReadDataError) throw error;
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT" && dataset.ledgerRecords !== undefined) {
          return claimStatus({ records: () => dataset.ledgerRecords! }, projectId, beneficiary);
        }
        if (unavailable(error)) return claimStatus({ records: () => { throw new Error("Unavailable"); } }, projectId, beneficiary);
        throw new ReadDataError(4, "Ledger record integrity failure");
      }
      try {
        const records = new FileLedgerStore(path).records();
        const after = regularFile(path);
        if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size ||
            before.mtimeMs !== after.mtimeMs || records.some(record => record.synthetic !== true)) {
          throw new ReadDataError(4, "Ledger record integrity or synthetic marker failure");
        }
        return claimStatus({ records: () => records }, projectId, beneficiary);
      } catch (error) {
        if (error instanceof ReadDataError) throw error;
        throw new ReadDataError(4, "Ledger record integrity failure");
      }
    },
  };
}
