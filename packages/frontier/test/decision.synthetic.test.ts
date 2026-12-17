import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import * as frontier from "../src/index.js";
import type { FrontierQuestion, OwnerQuestionN } from "../src/index.js";
import { evaluateOwnerDecision, parseDecisionRegister } from "../src/decision.js";

const ownerQuestions: readonly OwnerQuestionN[] = [
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9",
];
const questions: readonly (FrontierQuestion | OwnerQuestionN)[] = [
  "Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q08", "Q09",
  "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17", ...ownerQuestions,
];

const synthetic = {
  synthetic: true,
  register: {
    decisions: questions.map(question => ({ question, status: "unanswered", source: null, answeredOn: null, fenceRelease: false })),
  },
  answer: {
    question: "Q03", status: "answered", source: "synthetic status record",
    answeredOn: "2000-02-29", decisionId: "synthetic-answer-1", fenceRelease: false,
  },
};
// The reviewed register leaves just Q03 and Q17 unanswered, under owner picks D3 and D4 of 8 Dec 2026.
const unanswered: readonly string[] = ["Q03", "Q17"];
function checkedInRegister() {
  return parseDecisionRegister(JSON.parse(readFileSync(new URL("../src/decisions.json", import.meta.url), "utf8")));
}
function withAnswer(answer: unknown) {
  return { decisions: synthetic.register.decisions.map(record => record.question === "Q03" ? answer : record) };
}

function assertPending(action: () => unknown, question: FrontierQuestion | OwnerQuestionN, site: string, reason?: RegExp) {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof frontier.FrontierPendingError);
    assert.ok(frontier.isFrontierPending(error));
    assert.equal(error.name, "NotImplementedError");
    assert.equal(error.question, question);
    assert.equal(error.site, site);
    assert.equal(error.item, undefined);
    if (reason) assert.match(error.message, reason);
    return true;
  });
}

test("the shared recon owner-decision fence is exported from the public index", () => {
  assert.equal(typeof frontier.requireOwnerDecision, "function", "shared recon owner-decision fence must be exported");
});

test("every Q and N decision throws the shared pending error with question and site", () => {
  // Recording an answer releases no fence: without its pinned ID an answered row denies on the ID.
  // The child test below pins every reviewed ID and expects the G6 review denial under each profile.
  const recorded = checkedInRegister().decisions;
  assert.deepEqual(recorded.filter(record => !frontier.isAnswered(record)).map(record => record.question), unanswered);
  for (const question of questions) {
    const site = "synthetic-fence:" + question;
    const record = recorded.find(row => row.question === question)!;
    const reason = frontier.isAnswered(record) ? /expected decision ID missing or mismatched/ : /unanswered or unknown question/;
    assertPending(() => frontier.requireOwnerDecision(question, site), question, site, reason);
    assertPending(() => frontier.requireOwnerDecision(question, site, "synthetic-expected-id"), question, site, reason);
  }
});

test("unregistered question inputs remain pending at runtime", () => {
  const unknown = "Q99" as FrontierQuestion;
  assertPending(() => frontier.requireOwnerDecision(unknown, "synthetic-unknown"), unknown, "synthetic-unknown");
});

test("no profile selection or frontier flags release a recorded or unanswered recon decision", () => {
  const entry = new URL("../src/index.js", import.meta.url).href;
  // Each question with the reviewed decision ID pinned when it has one, and a synthetic ID otherwise.
  // An answered row must still deny pending independent G6 review, and an unanswered row as unanswered.
  const pinned = checkedInRegister().decisions.map(record => frontier.isAnswered(record)
    ? [record.question, record.decisionId, "independent review (G6)"]
    : [record.question, "synthetic-id", "unanswered or unknown question"]);
  const testedProfiles = [undefined, "test", "localnet", "devnet", "", "unsupported", "production"];
  for (const profile of testedProfiles) {
    const flags = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [
      "BARK_FRONTIER_F" + String(i + 1).padStart(2, "0"), profile ?? "test",
    ]));
    // Fresh isolate, minimal child environment, no runtime credentials and a cwd outside the repo.
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import { requireOwnerDecision, FrontierPendingError, isFrontierPending } from ${JSON.stringify(entry)};
      for (const [question, id, reason] of ${JSON.stringify(pinned)}) {
        assert.throws(() => requireOwnerDecision(question, "synthetic-child", id),
          error => error instanceof FrontierPendingError && isFrontierPending(error)
            && error.question === question && error.site === "synthetic-child" && error.message.includes(reason));
      }
    `], {
      cwd: tmpdir(), encoding: "utf8", timeout: 5000,
      env: {
        PATH: "/usr/bin:/bin", ...flags, NODE_ENV: "test",
        ...(profile === undefined ? {} : { BARK_FRONTIER_PROFILE: profile }),
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, String(profile) + ": " + result.stderr);
  }
});

test("the packaged decision register exactly matches the checked-in register and complete schema", () => {
  const checkedIn = readFileSync(new URL("../../../../docs/frontier/decisions.json", import.meta.url), "utf8");
  const packaged = readFileSync(new URL("../src/decisions.json", import.meta.url), "utf8");
  assert.equal(packaged, checkedIn);
  // The schema check keeps every reviewed field, with notes and `fenceRelease: false` included.
  assert.deepEqual(parseDecisionRegister(JSON.parse(packaged)), JSON.parse(checkedIn));
});

test("isolated packaged copy denies missing, malformed, unanswered and recorded-answer registers", async () => {
  const directory = mkdtempSync(join(tmpdir(), "bark-recon-decisions.synthetic."));
  try {
    cpSync(new URL("../src/", import.meta.url), directory, { recursive: true });
    writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module", synthetic: true }));
    const artifact = join(directory, "decisions.json");
    const entry = pathToFileURL(join(directory, "index.js")).href;
    const copy: typeof frontier = await import(entry);
    const site = "synthetic-packaged-copy";
    const check = (reason: RegExp, expectedDecisionId?: string) => {
      assert.throws(() => copy.requireOwnerDecision("Q03", site, expectedDecisionId), (error: unknown) => {
        assert.ok(error instanceof copy.FrontierPendingError);
        assert.equal(error.question, "Q03");
        assert.equal(error.site, site);
        assert.match(error.message, reason);
        return true;
      });
    };
    check(/unanswered/);
    rmSync(artifact);
    check(/register unavailable or invalid/);
    writeFileSync(artifact, "{");
    check(/register unavailable or invalid/);
    writeFileSync(artifact, "{}");
    check(/invalid decision register/);
    writeFileSync(artifact, JSON.stringify(withAnswer(synthetic.answer)));
    check(/expected decision ID missing or mismatched/);
    check(/independent review \(G6\)/, synthetic.answer.decisionId);
    // A row that claims a release, or keeps the old `date` field, invalidates the whole register.
    const { answeredOn, ...legacy } = synthetic.answer;
    for (const answer of [{ ...synthetic.answer, fenceRelease: true }, { ...legacy, date: answeredOn }]) {
      writeFileSync(artifact, JSON.stringify(withAnswer(answer)));
      check(/invalid decision register/, synthetic.answer.decisionId);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("decision register validation rejects missing, duplicated, unknown, and malformed rows", () => {
  const { decisions } = synthetic.register;
  const first = decisions[0]!;
  const invalid = [
    null, [], {}, { decisions: null }, { decisions: [] },
    { decisions: decisions.slice(1) },
    { decisions: [first, ...decisions.slice(0, -1)] },
    { decisions: [{ ...first, question: "N10" }, ...decisions.slice(1)] },
    { decisions: [{ ...first, status: "assumed" }, ...decisions.slice(1)] },
    { decisions: [{ ...first, source: "synthetic" }, ...decisions.slice(1)] },
    { decisions: [{ ...first, answeredOn: "2000-01-01" }, ...decisions.slice(1)] },
    { decisions: [{ question: first.question, status: "unanswered", source: null, date: null, fenceRelease: false }, ...decisions.slice(1)] },
    ...[true, undefined, null, "false", 0].map(fenceRelease => ({ decisions: [{ ...first, fenceRelease }, ...decisions.slice(1)] })),
    { decisions: [{ question: first.question, status: "unanswered", source: null, answeredOn: null }, ...decisions.slice(1)] },
    ...["", " ", " synthetic", null, 1].map(note => ({ decisions: [{ ...first, note }, ...decisions.slice(1)] })),
    { decisions: [{ ...first, decisionId: "synthetic" }, ...decisions.slice(1)] },
    { decisions, extra: true },
    withAnswer({ ...synthetic.answer, status: "unanswered" }),
    withAnswer({ ...synthetic.answer, decisionId: undefined }),
    withAnswer({ ...synthetic.answer, decisionId: "" }),
    withAnswer({ ...synthetic.answer, decisionId: " " }),
    withAnswer({ ...synthetic.answer, source: null }),
    withAnswer({ ...synthetic.answer, source: " " }),
    withAnswer({ ...synthetic.answer, answeredOn: null }),
    withAnswer({ ...synthetic.answer, answeredOn: "2024-02-30" }),
    withAnswer({ ...synthetic.answer, answeredOn: "not a date" }),
    withAnswer({ ...synthetic.answer, extra: true }),
    withAnswer({ ...synthetic.answer, fenceRelease: true }),
    withAnswer({ ...synthetic.answer, fenceRelease: undefined }),
    withAnswer({ ...synthetic.answer, note: "" }),
    { decisions: decisions.map(record => record.question === "Q01" || record.question === "Q02"
      ? { ...synthetic.answer, question: record.question } : record) },
  ];
  for (const input of invalid) assert.throws(() => parseDecisionRegister(input));
  assert.deepEqual(parseDecisionRegister(withAnswer(synthetic.answer)).decisions[2], synthetic.answer);
  // A note is optional on either status and is kept as recorded; it never changes the answer.
  const noted = { ...synthetic.answer, note: "synthetic open part" };
  assert.deepEqual(parseDecisionRegister(withAnswer(noted)).decisions[2], noted);
  assert.deepEqual(parseDecisionRegister({ decisions: [{ ...first, note: "synthetic reason" }, ...decisions.slice(1)] }).decisions[0],
    { ...first, note: "synthetic reason" });
});

test("answered metadata without the expected decision id or independent release cannot authorize effects", () => {
  const register = withAnswer(synthetic.answer);
  const site = "synthetic-answered";
  for (const expected of [undefined, "", "synthetic-other-id"]) {
    assertPending(() => evaluateOwnerDecision(register, "Q03", site, expected), "Q03", site, /expected decision ID missing or mismatched/);
  }
  assertPending(() => evaluateOwnerDecision(register, "Q03", site, synthetic.answer.decisionId), "Q03", site, /independent review \(G6\)/);
  // A malformed register is not an authorization and retains the pending classification.
  assertPending(() => evaluateOwnerDecision(null, "Q03", site, synthetic.answer.decisionId), "Q03", site, /invalid decision register/);
  assertPending(() => evaluateOwnerDecision(synthetic.register, "Q03", site, synthetic.answer.decisionId), "Q03", site, /unanswered/);
});
