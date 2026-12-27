import assert from "node:assert/strict";
import { test } from "node:test";
import { createSseFramer, type SseFrame } from "../src/sse-frames.js";

const limit = 1_000;
/** Pushes each part in order and collects what comes out. */
function frames(parts: readonly string[], max = limit) {
  const got: SseFrame[] = [];
  const framer = createSseFramer((frame) => got.push(frame), max);
  const fits = parts.map((part) => framer.push(part));
  return { got, fits, retryMs: framer.retryMs() };
}

const sample = [
  ": welcome", "retry: 3000", "event: hello", "id: 7", "data: {}", "",
  "event: trade", "id: 8", "data: first", "data: second", "", "",
  "id: 9", "", ": idle", "", "data:tail", "",
].join("\n") + "\n";
const expected: SseFrame[] = [
  { event: "hello", data: "{}", id: "7" },
  { event: "trade", data: "first\nsecond", id: "8" },
  { event: "", data: undefined, id: "9" },
  { event: "message", data: "tail", id: "9" },
];

for (const [name, end] of [["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]] as const) {
  test(`every split point gives the same frames with ${name} line ends`, () => {
    const text = sample.replaceAll("\n", end);
    assert.deepEqual(frames([text]), { got: expected, fits: [true], retryMs: 3_000 });
    for (let at = 0; at <= text.length; at += 1) {
      const { got, retryMs } = frames([text.slice(0, at), text.slice(at)]);
      assert.deepEqual(got, expected, `split at ${at}`);
      assert.equal(retryMs, 3_000);
    }
    assert.deepEqual(frames([...text]).got, expected, "one character at a time");
    assert.deepEqual(frames([...text].flatMap((one) => [one, ""])).got, expected, "empty chunks between");
  });
}

test("a CR and LF in separate chunks end only one line", () => {
  assert.deepEqual(frames(["data: a\r", "\n"]).got, []);
  assert.deepEqual(frames(["data: a\r", "\n", "\n"]).got, [{ event: "message", data: "a", id: undefined }]);
  assert.deepEqual(frames(["data: a\r", "\r"]).got, [{ event: "message", data: "a", id: undefined }]);
});

test("a frame is delivered as soon as its blank line arrives", () => {
  assert.deepEqual(frames(["data: a\n"]).got, []);
  assert.equal(frames(["data: a\n\n"]).got.length, 1);
  assert.equal(frames(["data: a\r\r"]).got.length, 1);
});

test("data lines join with a line feed, and only one leading space is removed", () => {
  assert.equal(frames(["data:  two\ndata\ndata:\ndata: a:b\n\n"]).got[0]?.data, " two\n\n\na:b");
  assert.equal(frames(["data:\n\n"]).got[0]?.data, "");
});

test("comments, unknown fields and an event without data deliver nothing", () => {
  assert.deepEqual(frames([":\n\n: data: x\n\nother: 1\n\nDATA: x\n\nevent: trade\n\n\n\n"]).got, []);
  // The dropped event name must not leak into a later frame.
  assert.equal(frames(["event: trade\n\ndata: x\n\n"]).got[0]?.event, "message");
});

test("an id containing NUL is ignored and an empty id clears the last one", () => {
  assert.deepEqual(frames(["id: 1\ndata: a\n\nid: 2\0\ndata: b\n\nid: 3\0\n\nid\ndata: c\n\n"]).got, [
    { event: "message", data: "a", id: "1" },
    { event: "message", data: "b", id: "1" },
    { event: "message", data: "c", id: "" },
  ]);
});

test("a retry value counts only as one to nine ASCII digits", () => {
  for (const bad of ["", "-1", "+1", "1.5", "1e3", "0x10", " 5", "5 ", "1234567890", "\u0665", "soon"]) {
    assert.equal(frames([`retry: ${bad}\n`]).retryMs, undefined, JSON.stringify(bad));
    assert.equal(frames([`retry: 2500\nretry: ${bad}\n`]).retryMs, 2_500, JSON.stringify(bad));
  }
  assert.equal(frames(["retry: 1\nretry: 999999999\n"]).retryMs, 999_999_999);
  assert.equal(frames(["retry: 0\n"]).retryMs, 0);
  assert.equal(frames(["retry: 40"]).retryMs, undefined, "the line has not ended");
});

test("a heartbeat delivers its id without data", () => {
  assert.deepEqual(frames(["id: 41\n\n"]).got, [{ event: "", data: undefined, id: "41" }]);
  assert.deepEqual(frames(["event: beat\nid: 42\n\n"]).got, [{ event: "", data: undefined, id: "42" }]);
});

test("a frame over the limit returns false whether or not its line has ended", () => {
  const fit = "data: " + "x".repeat(14);              // 20 characters
  assert.deepEqual(frames([fit], 20).fits, [true]);
  assert.deepEqual(frames([fit + "\n\n"], 20).fits, [true]);
  assert.deepEqual(frames([fit + "x"], 20).fits, [false], "unfinished line");
  const ended = frames([fit + "x\n\n"], 20);
  assert.deepEqual(ended, { got: [], fits: [false], retryMs: undefined }, "finished line");
  assert.deepEqual(frames([fit + "\n", "d"], 20).fits, [true, false], "limit covers all lines of a frame");
  assert.deepEqual(frames([":" + "x".repeat(20)], 20).fits, [false], "comments count too");
});

test("the limit is per frame, and frames before an oversized one are delivered", () => {
  const small = "data: ok\n\n";
  assert.deepEqual(frames([small.repeat(50)], 10).fits, [true]);
  const { got, fits } = frames([small + "data: " + "x".repeat(10) + "\n\n" + small], 10);
  assert.deepEqual(fits, [false]);
  assert.deepEqual(got.map(({ data }) => data), ["ok"]);
});
