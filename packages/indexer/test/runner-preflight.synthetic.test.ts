import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = new URL("../../../../scripts/runner-preflight.mjs", import.meta.url);
const { parseStatus, inspectTree } = await import(script.href) as {
  parseStatus: (status: Buffer) => Array<{
    status: string; path: string; classification: string; originalPath?: string;
    originalClassification?: string; pathBytesHex?: string;
  }>;
  inspectTree: (cwd: string) => { clean: boolean; entries: ReturnType<typeof parseStatus> };
};
const porcelain = (...records: string[]) => Buffer.from(records.join("\0") + "\0");

describe("synthetic runner preflight", () => {
  it("classifies every file, including staged and untracked entries, without broad directory guesses", () => {
    const entries = parseStatus(porcelain(
      " M docs/handoff/INDEX.md", "M  docs/frontier/STATUS.md", "?? .bark-demo.html",
      "?? docs/handoff/wave4-new.md", "?? docs/evidence/unrecognized.json", "?? packages/indexer/new.ts",
      " D labels.jsonl", "UU docs/audit/findings.json",
    ));
    assert.deepEqual(entries.map(({ status, path, classification }) => [status, path, classification]), [
      [" M", "docs/handoff/INDEX.md", "generated register"],
      ["M ", "docs/frontier/STATUS.md", "generated register"],
      ["??", ".bark-demo.html", "known tool output"],
      ["??", "docs/handoff/wave4-new.md", "unknown"],
      ["??", "docs/evidence/unrecognized.json", "unknown"],
      ["??", "packages/indexer/new.ts", "unknown"],
      [" D", "labels.jsonl", "known tool output"],
      ["UU", "docs/audit/findings.json", "generated register"],
    ]);
    const directory = "fixtures/recorded/devnet/" + "1".repeat(32) + "/";
    const capture = "fixtures/recorded/devnet/" + "1".repeat(32) + "-" + "2".repeat(12) + ".recorded.json";
    const evidence = parseStatus(porcelain(
      "?? " + directory + "manifest.recorded.json", "?? " + directory + "a".repeat(32) + ".recorded.json",
      "?? " + directory + "unrelated.json", "?? docs/eval/holdout-2026-12-06.md", "?? docs/eval/holdout-note.md",
      "?? docs/audit/labels-audit-key.jsonl", "?? docs/frontier/unknown.md", "?? " + capture,
    ));
    assert.deepEqual(evidence.map(entry => entry.classification), [
      "known tool output", "known tool output", "unknown", "known tool output", "unknown", "known tool output", "unknown", "known tool output",
    ]);
  });
  it("preserves NUL-delimited path spelling and finds unknown rename or copy sources", () => {
    const entries = parseStatus(porcelain(
      "R  docs/handoff/INDEX.md", "notes with\ttab\nand newline.txt",
      " C .bark-demo.html", "docs/handoff/INDEX.md", "?? ünicode file.json", " M path -> text.ts",
    ));
    assert.equal(entries.length, 4);
    assert.equal(entries[0]?.originalPath, "notes with\ttab\nand newline.txt");
    assert.equal(entries[0]?.classification, "unknown");
    assert.equal(entries[0]?.originalClassification, "unknown");
    assert.equal(entries[1]?.path, ".bark-demo.html");
    assert.equal(entries[1]?.originalClassification, "generated register");
    assert.equal(entries[1]?.classification, "unknown");
    assert.equal(entries[2]?.path, "ünicode file.json");
    assert.equal(entries[3]?.path, "path -> text.ts");
  });
  it("does not treat non-UTF-8 paths as exact known output names", () => {
    const entries = parseStatus(Buffer.concat([Buffer.from("?? file-"), Buffer.from([0xff, 0])]));
    assert.equal(entries[0]?.classification, "unknown");
    assert.equal(entries[0]?.pathBytesHex, Buffer.concat([Buffer.from("file-"), Buffer.from([0xff])]).toString("hex"));
  });
  it("rejects malformed or truncated porcelain rather than reporting false clean", () => {
    assert.deepEqual(parseStatus(Buffer.alloc(0)), []);
    assert.throws(() => inspectTree(fileURLToPath(script)), /cleanliness is unknown/);
    for (const invalid of [Buffer.from("?? incomplete"), porcelain("R  dest"), porcelain("invalid"), porcelain("?? "), porcelain("xx invalid")]) {
      assert.throws(() => parseStatus(invalid), /porcelain/);
    }
  });
  it("agrees with the real read-only Git status and CLI exit code in the current checkout", () => {
    const cwd = fileURLToPath(new URL("../../../../", import.meta.url));
    const actual = inspectTree(cwd);
    const raw = spawnSync("git", ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"], { cwd });
    assert.equal(raw.status, 0);
    assert.deepEqual(actual.entries, parseStatus(raw.stdout));
    assert.equal(actual.clean, raw.stdout.length === 0);
    const cli = spawnSync(process.execPath, [fileURLToPath(script), "--json"], { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    assert.equal(cli.status, actual.clean ? 0 : 1);
    assert.deepEqual(JSON.parse(cli.stdout), actual);
    const bad = spawnSync(process.execPath, [fileURLToPath(script), "--json", "--delete"], { cwd, encoding: "utf8" });
    assert.equal(bad.status, 2);
    assert.equal(JSON.parse(bad.stdout).clean, false);
  });
});
