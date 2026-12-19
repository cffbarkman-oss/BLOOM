import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ALPHA_NOTICE_LANGUAGE,
  ALPHA_NOTICE_PENDING_POINTS,
  ALPHA_NOTICE_POINTS,
  ALPHA_NOTICE_SOURCE,
  ALPHA_NOTICE_VERSION,
  alphaNoticeCanonicalText,
  alphaNoticeVersion,
  checkNoticeAgreement,
  noticeAgreed,
} from "../src/alpha-notice.js";
import type { AlphaNoticePoint } from "../src/alpha-notice.js";

// Synthetic agreements only. The pinned digest below is the version of the A20 notice as approved on 10 Dec 2026.
const PINNED_VERSION = "39114d9a0923c3e8e27011447994b17d5e2cefd431596bfa9ac16f25a2f651a7";

// Independent rebuild of the canonical text, so the module is not checked against itself.
function expectedCanonical(points: readonly { number: number; status: string; text: string }[]): string {
  const lines = ["bark-alpha-participant-notice\tformat-1\ten"];
  for (const entry of points) lines.push(`${entry.number}\t${entry.status}\t${entry.text}`);
  return lines.join("\n") + "\n";
}

function sha256(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function copyPoints(): AlphaNoticePoint[] {
  return ALPHA_NOTICE_POINTS.map(entry => ({ ...entry }));
}

function draftA20Texts(): string[] {
  const draft = readFileSync(new URL("../../../../docs/bark/product/private-alpha/DRAFT-Q11-Q16.md", import.meta.url), "utf8");
  const start = draft.indexOf("- **A20.**");
  const end = draft.indexOf("- **A21.**");
  assert.ok(start >= 0 && end > start, "rule A20 is present in the draft");
  const found: string[] = [];
  for (const line of draft.slice(start, end).split("\n")) {
    const match = /^ {2}(\d+)\. (.+)$/u.exec(line);
    if (match) {
      assert.equal(Number(match[1]), found.length + 1, "draft points are numbered in order");
      found.push(match[2] ?? "");
    }
  }
  return found;
}

test("the notice digest is stable, pinned and equal to an independent SHA-256 of the canonical text", () => {
  assert.equal(ALPHA_NOTICE_LANGUAGE, "en");
  assert.equal(ALPHA_NOTICE_SOURCE, "docs/bark/product/private-alpha/DRAFT-Q11-Q16.md#A20");
  assert.match(ALPHA_NOTICE_VERSION, /^[0-9a-f]{64}$/u);
  assert.equal(ALPHA_NOTICE_VERSION, PINNED_VERSION);
  assert.equal(alphaNoticeCanonicalText(ALPHA_NOTICE_POINTS), expectedCanonical(ALPHA_NOTICE_POINTS));
  assert.equal(sha256(expectedCanonical(ALPHA_NOTICE_POINTS)), PINNED_VERSION);
  // Recomputing from a fresh copy and twice in a row gives the same version.
  assert.equal(alphaNoticeVersion(copyPoints()), PINNED_VERSION);
  assert.equal(alphaNoticeVersion(ALPHA_NOTICE_POINTS), alphaNoticeVersion(ALPHA_NOTICE_POINTS));
});

test("the notice points are the A20 points of the approved draft, byte for byte", () => {
  assert.deepEqual(ALPHA_NOTICE_POINTS.map(entry => entry.text), draftA20Texts());
  assert.deepEqual(ALPHA_NOTICE_POINTS.map(entry => entry.number), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("point 5 asks for a wallet kept only for the alpha and states the never-ask-for-seed rule", () => {
  const walletPoint = ALPHA_NOTICE_POINTS[4];
  assert.equal(walletPoint?.number, 5);
  assert.equal(walletPoint?.status, "approved");
  assert.ok(walletPoint?.text.startsWith("Use a wallet that you keep only for this test. "));
  assert.ok(walletPoint?.text.includes("Bark never asks for your seed phrase."));
  assert.ok(walletPoint?.text.endsWith("Anyone who asks for it is not Bark."));
});

test("the data-use points wait for Q05 and are not invented, and every other point is approved", () => {
  assert.deepEqual(ALPHA_NOTICE_PENDING_POINTS, [6, 7]);
  assert.ok(ALPHA_NOTICE_POINTS[5]?.text.startsWith("What Bark records about you"));
  for (const entry of ALPHA_NOTICE_POINTS) {
    assert.equal(entry.status, entry.number === 6 || entry.number === 7 ? "pending-Q05" : "approved", `point ${entry.number}`);
  }
  // Resolving a pending point with the same words is still a new version, so participants agree again.
  const resolved = copyPoints();
  resolved[5] = { ...resolved[5]!, status: "approved" };
  assert.notEqual(alphaNoticeVersion(resolved), ALPHA_NOTICE_VERSION);
});

test("the notice constant is deeply frozen", () => {
  assert.ok(Object.isFrozen(ALPHA_NOTICE_POINTS));
  assert.ok(Object.isFrozen(ALPHA_NOTICE_PENDING_POINTS));
  for (const entry of ALPHA_NOTICE_POINTS) assert.ok(Object.isFrozen(entry), `point ${entry.number}`);
  assert.throws(() => { (ALPHA_NOTICE_POINTS as AlphaNoticePoint[]).push(ALPHA_NOTICE_POINTS[0]!); }, TypeError);
  assert.throws(() => { (ALPHA_NOTICE_POINTS[0] as { text: string }).text = "Edited."; }, TypeError);
  assert.throws(() => { (ALPHA_NOTICE_POINTS[5] as { status: string }).status = "approved"; }, TypeError);
  assert.equal(alphaNoticeVersion(ALPHA_NOTICE_POINTS), PINNED_VERSION);
});

test("any one-character edit of any point gives a new, distinct version", () => {
  const seen = new Set<string>([ALPHA_NOTICE_VERSION]);
  let edits = 0;
  for (let index = 0; index < ALPHA_NOTICE_POINTS.length; index += 1) {
    const original = ALPHA_NOTICE_POINTS[index]!.text;
    for (let at = 0; at < original.length; at += 1) {
      // Replace one character with another printable one; never produces outer spaces.
      const replacement = original[at] === "x" ? "y" : "x";
      const points = copyPoints();
      points[index] = { ...points[index]!, text: original.slice(0, at) + replacement + original.slice(at + 1) };
      const version = alphaNoticeVersion(points);
      assert.equal(seen.has(version), false, `point ${index + 1}, character ${at}`);
      seen.add(version);
      edits += 1;
    }
  }
  assert.equal(seen.size, edits + 1);
});

test("structural edits give new versions: appended text, a status flip, reordering, a dropped or added point", () => {
  const variants: AlphaNoticePoint[][] = [];
  const appended = copyPoints();
  appended[8] = { ...appended[8]!, text: appended[8]!.text + " More." };
  variants.push(appended);
  const flipped = copyPoints();
  flipped[0] = { ...flipped[0]!, status: "pending-Q05" };
  variants.push(flipped);
  const swapped = copyPoints();
  swapped[1] = { ...swapped[1]!, text: ALPHA_NOTICE_POINTS[2]!.text };
  swapped[2] = { ...swapped[2]!, text: ALPHA_NOTICE_POINTS[1]!.text };
  variants.push(swapped);
  variants.push(copyPoints().slice(0, 8));
  variants.push([...copyPoints(), { number: 10, text: "An extra point.", status: "approved" }]);
  const versions = variants.map(points => alphaNoticeVersion(points));
  assert.equal(new Set([...versions, ALPHA_NOTICE_VERSION]).size, variants.length + 1);
});

test("an agreement to the current version counts, and an agreement to an older version is refused", () => {
  const older = copyPoints();
  older[3] = { ...older[3]!, text: "Missing information is shown as \"unknown\"." };
  const olderVersion = alphaNoticeVersion(older);
  assert.notEqual(olderVersion, ALPHA_NOTICE_VERSION);

  assert.equal(noticeAgreed({ noticeVersion: ALPHA_NOTICE_VERSION }, ALPHA_NOTICE_VERSION), true);
  assert.deepEqual(checkNoticeAgreement({ noticeVersion: ALPHA_NOTICE_VERSION, agreedAt: 1n }, ALPHA_NOTICE_VERSION), { agreed: true });
  assert.equal(noticeAgreed({ noticeVersion: olderVersion }, ALPHA_NOTICE_VERSION), false);
  assert.deepEqual(checkNoticeAgreement({ noticeVersion: olderVersion }, ALPHA_NOTICE_VERSION), { agreed: false, reason: "other-version" });
  // After the notice changes, the agreement to today's version becomes the older one.
  assert.equal(noticeAgreed({ noticeVersion: ALPHA_NOTICE_VERSION }, olderVersion), false);
});

test("missing, malformed or hostile agreements are refused, never treated as agreed", () => {
  const current = ALPHA_NOTICE_VERSION;
  const refusals: [unknown, string][] = [
    [undefined, "no-agreement"],
    [null, "no-agreement"],
    [current, "malformed-agreement"],
    [42, "malformed-agreement"],
    [() => current, "malformed-agreement"],
    [{}, "malformed-agreement"],
    [[current], "malformed-agreement"],
    [{ noticeVersion: current.toUpperCase() }, "malformed-agreement"],
    [{ noticeVersion: current.slice(1) }, "malformed-agreement"],
    [{ noticeVersion: current + "0" }, "malformed-agreement"],
    [{ noticeVersion: ` ${current}` }, "malformed-agreement"],
    [{ noticeVersion: new String(current) }, "malformed-agreement"],
    [{ noticeVersion: null }, "malformed-agreement"],
    [Object.create({ noticeVersion: current }), "malformed-agreement"],
  ];
  for (const [agreement, reason] of refusals) {
    assert.deepEqual(checkNoticeAgreement(agreement, current), { agreed: false, reason });
    assert.equal(noticeAgreed(agreement, current), false);
  }

  let getterCalls = 0;
  const withGetter = { get noticeVersion() { getterCalls += 1; return current; } };
  assert.deepEqual(checkNoticeAgreement(withGetter, current), { agreed: false, reason: "malformed-agreement" });
  assert.equal(getterCalls, 0);

  const hostile = new Proxy({ noticeVersion: current }, {
    getOwnPropertyDescriptor() { throw new Error("hostile trap"); },
  });
  assert.deepEqual(checkNoticeAgreement(hostile, current), { agreed: false, reason: "malformed-agreement" });
});

test("a malformed current version is refused, even when the agreement holds the same string", () => {
  for (const currentVersion of ["", "unknown", ALPHA_NOTICE_VERSION.toUpperCase(), ALPHA_NOTICE_VERSION.slice(2)]) {
    assert.deepEqual(checkNoticeAgreement({ noticeVersion: currentVersion }, currentVersion), {
      agreed: false,
      reason: "malformed-current-version",
    });
  }
  assert.equal(noticeAgreed({ noticeVersion: ALPHA_NOTICE_VERSION }, undefined as unknown as string), false);
});

test("a malformed notice has no version: the canonical text refuses it", () => {
  const withText = (text: string) => {
    const points = copyPoints();
    points[0] = { ...points[0]!, text };
    return points;
  };
  const cases: [string, unknown][] = [
    ["no points", []],
    ["not an array", { length: 1, 0: ALPHA_NOTICE_POINTS[0] }],
    ["a hole", [ALPHA_NOTICE_POINTS[0], undefined]],
    ["a wrong number", [{ ...ALPHA_NOTICE_POINTS[1]!, number: 1 }, ALPHA_NOTICE_POINTS[0]]],
    ["a string number", [{ ...ALPHA_NOTICE_POINTS[0]!, number: "1" }]],
    ["an unknown status", [{ ...ALPHA_NOTICE_POINTS[0]!, status: "final" }]],
    ["an empty text", withText("")],
    ["a line break", withText("One.\n2\tapproved\tTwo.")],
    ["a tab", withText("One.\tTwo.")],
    ["a carriage return", withText("One.\rTwo.")],
    ["a line separator", withText("One. Two.")],
    ["a C1 control", withText("One.\u0085Two.")],
    ["a leading space", withText(" One.")],
    ["a trailing space", withText("One. ")],
    ["a non-NFC text", withText("Café.")],
    ["a non-string text", withText(7 as unknown as string)],
  ];
  for (const [label, points] of cases) {
    assert.throws(() => alphaNoticeVersion(points as AlphaNoticePoint[]), RangeError, label);
  }
  // The NFC form of the same words is accepted.
  assert.match(alphaNoticeVersion(withText("Café.")), /^[0-9a-f]{64}$/u);
});
