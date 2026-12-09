// Review helper (not a test). Builds review-tests/programs/host-model/ with the host C
// compiler into a private temporary directory and runs one named scenario.
//
// The model links the unmodified program sources; see host-model/host.c for the syscall
// doubles and their limits. Nothing is written inside the repository.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const model = fileURLToPath(new URL("./host-model/", import.meta.url));
const programs = fileURLToPath(new URL("../../programs/", import.meta.url));
const controller = join(programs, "bark-liquidity-controller");
const settlement = join(programs, "bark-settlement");
const flags = ["-std=c11", "-O1", "-Wno-unused-function", "-Wno-unused-const-variable", "-Wno-sign-compare"];

const binaries = new Map();
// "paired" is the controller pinned in programs/bark-settlement/elf.localnet.sha256
// (-DBARK_SETTLEMENT_FIXTURE). "standalone" is the A12b/A35 controller build, the only one
// that still carries opcode 1 (claim_fees).
function build(variant) {
  if (binaries.has(variant)) return binaries.get(variant);
  const out = mkdtempSync(join(tmpdir(), "claude-review-host-model-"));
  process.once("exit", () => rmSync(out, { recursive: true, force: true }));
  const cc = (...args) => execFileSync("cc", [...flags, ...args], { stdio: ["ignore", "inherit", "inherit"] });
  cc("-I", controller, ...(variant === "paired" ? ["-DBARK_SETTLEMENT_FIXTURE"] : []), "-Dentrypoint=controller_entrypoint",
    "-c", join(model, "controller_tu.c"), "-o", join(out, "controller.o"));
  cc("-I", settlement, "-Dentrypoint=settlement_entrypoint",
    "-c", join(model, "settlement_tu.c"), "-o", join(out, "settlement.o"));
  cc("-I", controller, join(model, "host.c"), join(out, "controller.o"), join(out, "settlement.o"),
    "-o", join(out, "host"));
  binaries.set(variant, join(out, "host"));
  return binaries.get(variant);
}

export function scenario(name, variant = "paired") {
  if (variant !== "paired" && variant !== "standalone") throw Error("Unknown controller build");
  const result = JSON.parse(execFileSync(build(variant), [name], { encoding: "utf8" }));
  if (result.hostModel !== true || result.scenario !== name) throw Error("Unexpected host model output");
  return result;
}
