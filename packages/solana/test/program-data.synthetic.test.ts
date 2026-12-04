import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { programDataLines, type ProgramDataLine } from "../src/program-data.js";

const fixture = {
  synthetic: true,
  programs: ["11111111111111111111111111111111", "ComputeBudget111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"],
} as const;

test("AUD-068: interleaved CPI traces attribute ordinary data to the active invocation", () => {
  // Model complete transactions with nested invocations of several programs.
  // Generic observation bytes here carry no event discriminator or trade layout.
  const node = fc.record({ program: fc.constantFrom(...fixture.programs), exitWithError: fc.boolean() });
  const tree = fc.array(fc.tuple(node, fc.array(node, { maxLength: 4 })), { maxLength: 8 });
  fc.assert(fc.property(tree, roots => {
    const logs: string[] = [];
    const expected: ProgramDataLine[] = [];
    function data(programId: string | null) {
      const encoded = Buffer.from(String(expected.length)).toString("base64");
      logs.push("Program data: " + encoded);
      expected.push({ programId, encoded });
    }
    function leave(program: string, exitWithError: boolean) {
      logs.push(exitWithError ? `Program ${program} failed: synthetic test` : `Program ${program} success`);
    }
    data(null); // prefix fragment
    for (const [root, children] of roots) {
      logs.push(`Program ${root.program} invoke [1]`);
      data(root.program);
      for (const child of children) {
        logs.push(`Program ${child.program} invoke [2]`, "Program log: success");
        data(child.program);
        leave(child.program, child.exitWithError);
        data(root.program);
      }
      leave(root.program, root.exitWithError);
      data(null); // between top-level invocations
    }
    assert.deepEqual([...programDataLines(logs)], expected);
  }), { seed: 6801 });
});

test("AUD-068: partial invocation traces lose context until a new rooted frame", () => {
  const [root, child] = fixture.programs;
  const logs = [
    `Program ${child} invoke [2]`,
    "Program data: AAAA",
    `Program ${root} invoke [1]`,
    "Program data: AQAA",
    `Program ${child} invoke [3]`, // incomplete trace skipped a frame
    "Program data: AgAA",
    `Program ${root} invoke [1]`,
    "Program data: AwAA",
    `Program ${child} success`, // missing active context
    "Program data: BAAA",
    `Program ${root} invoke [1]`,
    "Log truncated",
    "Program data: BQAA",
    `Program ${root} invoke [1]`,
    "Program invalid-program invoke [2]",
    "Program data: BgAA",
  ];
  assert.deepEqual([...programDataLines(logs)].map(data => data.programId),
    [null, root, null, root, null, null, null]);
});
