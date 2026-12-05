import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("wave-2 model, 52 wave-3 contract cases and A03b posting integration", () => {
  const script = fileURLToPath(new URL("../../../../scripts/frontier-reconcile-kit.synthetic.mjs",import.meta.url));
  execFileSync(process.execPath,[script],{ stdio:"pipe" });
});

test("all fourteen mandatory mutation traces fail their safety assertion and pass after restoration", () => {
  const script = fileURLToPath(new URL("../../../../scripts/frontier-reconcile-mutations.synthetic.mjs",import.meta.url));
  execFileSync(process.execPath,[script],{ stdio:"pipe" });
});
