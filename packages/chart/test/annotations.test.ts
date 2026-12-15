import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  assertAnnotationRenderInput,
  isAnnotationAudience,
  isAnnotationKind,
  isPrivateActivityKind,
  retrieveAnnotations,
  type Annotation,
  type AnnotationRequest,
  type AnnotationRetrieval,
  type AnnotationSet,
} from "../src/annotations.js";

// All tests sit inside one describe block. The generated test totals in README.md and
// docs/package-index.md count top-level test() calls only; those files are outside this item's areas.

const ALICE = "acct-alice";
const BOB = "acct-bob";

function pub(id: string, time: number, kind: Annotation["kind"] = "launch"): Annotation {
  return { id, time, kind, audience: "public", label: kind };
}

function own(id: string, time: number, ownerId: string, kind: Annotation["kind"] = "own-fill"): Annotation {
  return { id, time, kind, audience: "private", label: kind, ownerId, amount: 1_000n };
}

/** A store holding market events, a public note, and two accounts' private activity. */
function mixedSource(): Annotation[] {
  return [
    own("a-fill", 150, ALICE),
    pub("launch", 100),
    own("b-order", 120, BOB, "own-order"),
    pub("note-1", 200, "note"),
    own("a-note", 180, ALICE, "note"),
    pub("grad", 300, "graduation"),
    own("b-pos", 250, BOB, "own-position"),
  ];
}

function availableSet(result: AnnotationRetrieval): AnnotationSet {
  assert.equal(result.status, "available", result.status === "unavailable" ? result.detail : "");
  if (result.status !== "available") throw new Error("unreachable");
  return result.set;
}

function ids(set: AnnotationSet): string[] {
  return set.annotations.map((annotation) => annotation.id);
}

describe("annotations (CH11-PRIVACY)", () => {
  test("a public set holds public annotations only, in time order", () => {
    const set = availableSet(retrieveAnnotations(mixedSource(), { audience: "public" }));
    assert.equal(set.audience, "public");
    assert.deepEqual(ids(set), ["launch", "note-1", "grad"]);
    assert.ok(set.annotations.every((annotation) => annotation.audience === "public"));
    assert.ok(set.annotations.every((annotation) => !isPrivateActivityKind(annotation.kind)));
    assert.doesNotThrow(() => assertAnnotationRenderInput(set));
  });

  test("a private set adds the viewer's own private annotations and never another account's", () => {
    const alice = availableSet(retrieveAnnotations(mixedSource(), { audience: "private", viewerId: ALICE }));
    assert.deepEqual(ids(alice), ["launch", "a-fill", "a-note", "note-1", "grad"]);
    assert.ok(alice.annotations.every((a) => a.audience === "public" || a.ownerId === ALICE));
    assert.doesNotThrow(() => assertAnnotationRenderInput(alice));

    const bob = availableSet(retrieveAnnotations(mixedSource(), { audience: "private", viewerId: BOB }));
    assert.deepEqual(ids(bob), ["launch", "b-order", "note-1", "b-pos", "grad"]);

    const stranger = availableSet(retrieveAnnotations(mixedSource(), { audience: "private", viewerId: "acct-carol" }));
    assert.deepEqual(ids(stranger), ["launch", "note-1", "grad"]);
  });

  test("equal times keep source order and the input is not mutated", () => {
    const source = [pub("x", 60, "note"), own("y", 60, ALICE), pub("z", 30)];
    const before = structuredClone(source);
    const set = availableSet(retrieveAnnotations(source, { audience: "private", viewerId: ALICE }));
    assert.deepEqual(ids(set), ["z", "x", "y"]);
    assert.deepEqual(source, before);
    set.annotations[0]!.label = "changed";
    assert.equal(source[2]!.label, "launch");
    assert.equal(set.annotations[2]!.amount, 1_000n);
  });

  test("the same input always gives the same set", () => {
    const first = retrieveAnnotations(mixedSource(), { audience: "private", viewerId: ALICE });
    const second = retrieveAnnotations(mixedSource(), { audience: "private", viewerId: ALICE });
    assert.deepEqual(first, second);
  });

  test("an empty source is an available empty set, an unreadable source is unavailable", () => {
    const empty = availableSet(retrieveAnnotations([], { audience: "public" }));
    assert.deepEqual(empty, { audience: "public", annotations: [] });
    for (const source of [null, undefined]) {
      const result = retrieveAnnotations(source, { audience: "public" });
      assert.equal(result.status, "unavailable");
      assert.equal(result.status === "unavailable" && result.reason, "source-unavailable");
    }
    const notList = retrieveAnnotations({} as unknown as Annotation[], { audience: "public" });
    assert.equal(notList.status === "unavailable" && notList.reason, "invalid-annotation");
  });

  test("a private set without a viewer is unavailable", () => {
    const requests = [
      { audience: "private", viewerId: "" },
      { audience: "private" },
      { audience: "private", viewerId: 7 },
      { audience: "everyone" },
      {},
    ] as unknown as AnnotationRequest[];
    for (const request of requests) {
      const result = retrieveAnnotations(mixedSource(), request);
      assert.equal(result.status, "unavailable");
      assert.equal(result.status === "unavailable" && result.reason, "viewer-required");
    }
  });

  test("private trading activity labelled public refuses the whole set on retrieval", () => {
    for (const kind of ["own-fill", "own-order", "own-position"] as const) {
      const leaked: Annotation = { id: "leak", time: 140, kind, audience: "public", label: "bought", ownerId: ALICE };
      for (const request of [{ audience: "public" }, { audience: "private", viewerId: BOB }] as AnnotationRequest[]) {
        const result = retrieveAnnotations([...mixedSource(), leaked], request);
        assert.equal(result.status, "unavailable");
        assert.equal(result.status === "unavailable" && result.reason, "contradictory-audience");
        assert.match(result.status === "unavailable" ? result.detail : "", /leak/);
      }
    }
  });

  test("a missing or unknown audience is never read as public", () => {
    for (const audience of [undefined, "Public", "", "everyone"]) {
      const odd = { ...pub("odd", 140, "note"), audience } as unknown as Annotation;
      const result = retrieveAnnotations([pub("launch", 100), odd], { audience: "public" });
      assert.equal(result.status === "unavailable" && result.reason, "invalid-annotation");
      const set: AnnotationSet = { audience: "public", annotations: [pub("launch", 100), odd] };
      assert.throws(() => assertAnnotationRenderInput(set), /audience/);
    }
  });

  test("malformed annotations refuse the set with a reason", () => {
    const cases: [unknown, RegExp][] = [
      [{ ...pub("t1", 1), id: "" }, /no id/],
      [{ ...pub("t2", 1), time: -1 }, /time/],
      [{ ...pub("t3", 1), time: Number.NaN }, /time/],
      [{ ...pub("t4", 1), time: Infinity }, /time/],
      [{ ...pub("t5", 1), time: "60" }, /time/],
      [{ ...pub("t6", 1), kind: "whale-alert" }, /kind/],
      [{ ...pub("t7", 1), label: 3 }, /label/],
      [{ ...pub("t8", 1), amount: -1n }, /amount/],
      [{ ...pub("t9", 1), amount: 5 }, /amount/],
      [{ ...own("t10", 1, ALICE), ownerId: undefined }, /owner/],
      [{ ...own("t11", 1, ALICE), ownerId: "" }, /owner/],
      [null, /not an object/],
    ];
    for (const [annotation, detail] of cases) {
      const result = retrieveAnnotations([annotation as Annotation], { audience: "public" });
      assert.equal(result.status, "unavailable");
      assert.equal(result.status === "unavailable" && result.reason, "invalid-annotation");
      assert.match(result.status === "unavailable" ? result.detail : "", detail);
    }
    const twice = retrieveAnnotations([pub("dup", 1), own("dup", 2, ALICE)], { audience: "public" });
    assert.equal(twice.status === "unavailable" && twice.reason, "invalid-annotation");
    assert.match(twice.status === "unavailable" ? twice.detail : "", /dup appears twice/);
  });

  test("render input refuses a public set holding any non-public annotation", () => {
    const smuggledOwn: AnnotationSet = { audience: "public", annotations: [pub("launch", 100), own("a-fill", 150, ALICE)] };
    assert.throws(() => assertAnnotationRenderInput(smuggledOwn), /a-fill is not public/);

    const privateNote: AnnotationSet = { audience: "public", annotations: [own("a-note", 150, ALICE, "note")] };
    assert.throws(() => assertAnnotationRenderInput(privateNote), /a-note is not public/);

    const mislabelled = {
      audience: "public",
      annotations: [{ id: "leak", time: 150, kind: "own-fill", audience: "public", label: "bought" }],
    } as AnnotationSet;
    assert.throws(() => assertAnnotationRenderInput(mislabelled), /private trading activity labelled public/);
  });

  test("render input refuses another account's private annotation in a private set", () => {
    const set: AnnotationSet = {
      audience: "private",
      viewerId: ALICE,
      annotations: [pub("launch", 100), own("a-fill", 150, ALICE), own("b-order", 160, BOB, "own-order")],
    };
    assert.throws(() => assertAnnotationRenderInput(set), /b-order belongs to another account/);
  });

  test("render input refuses broken set shapes, disorder and duplicates", () => {
    const shapes = [
      null,
      { annotations: [] },
      { audience: "everyone", annotations: [] },
      { audience: "public" },
      { audience: "private", annotations: [] },
      { audience: "private", viewerId: "", annotations: [] },
    ] as unknown as AnnotationSet[];
    for (const shape of shapes) {
      assert.throws(() => assertAnnotationRenderInput(shape), /annotation set|viewer/);
    }
    const disorder: AnnotationSet = { audience: "public", annotations: [pub("b", 200), pub("a", 100)] };
    assert.throws(() => assertAnnotationRenderInput(disorder), /time order/);
    const duplicate: AnnotationSet = { audience: "public", annotations: [pub("a", 100), pub("a", 200)] };
    assert.throws(() => assertAnnotationRenderInput(duplicate), /appears twice/);
    const tie: AnnotationSet = { audience: "public", annotations: [pub("a", 100), pub("b", 100)] };
    assert.doesNotThrow(() => assertAnnotationRenderInput(tie));
    assert.doesNotThrow(() => assertAnnotationRenderInput({ audience: "public", annotations: [] }));
  });

  test("market events may be narrowed to private, never private activity widened to public", () => {
    const narrowed = own("my-launch-view", 100, ALICE, "launch");
    assert.equal(retrieveAnnotations([narrowed], { audience: "public" }).status, "available");
    assert.deepEqual(ids(availableSet(retrieveAnnotations([narrowed], { audience: "public" }))), []);
    assert.deepEqual(
      ids(availableSet(retrieveAnnotations([narrowed], { audience: "private", viewerId: ALICE }))),
      ["my-launch-view"],
    );
  });

  test("kind and audience guards", () => {
    assert.ok(isAnnotationAudience("public"));
    assert.ok(isAnnotationAudience("private"));
    assert.ok(!isAnnotationAudience("Public"));
    assert.ok(!isAnnotationAudience(undefined));
    for (const kind of ["own-fill", "own-order", "own-position"]) {
      assert.ok(isPrivateActivityKind(kind));
      assert.ok(isAnnotationKind(kind));
    }
    for (const kind of ["launch", "graduation", "fee-change", "reserve-release", "note"]) {
      assert.ok(!isPrivateActivityKind(kind));
      assert.ok(isAnnotationKind(kind));
    }
    assert.ok(!isAnnotationKind("toString"));
    assert.ok(!isPrivateActivityKind(null));
  });
});
