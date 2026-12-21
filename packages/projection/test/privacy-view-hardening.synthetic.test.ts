import assert from "node:assert/strict";
import test from "node:test";
import type { ProjectId } from "@bark/project";
import {
  managedProjectView, privacySubjectActive,
  type PrivacyVisibility, type Projection, type ProjectState,
} from "../src/index.js";

// Offline synthetic inputs only: plain objects stand in for replayed state.
const ids = ["synthetic-project-a", "synthetic-project-b"] as unknown as readonly ProjectId[];
const owners = new Map<ProjectId, string | null>([[ids[0]!, "u1"], [ids[1]!, "u2"]]);
const ownerOf = (id: ProjectId): string | null => owners.get(id) ?? null;

function project(id: ProjectId): ProjectState {
  return { id, confirmed: { marker: "confirmed" }, finalized: { marker: "finalized" } } as unknown as ProjectState;
}
function projection(projects: unknown): Projection {
  return { synthetic: true, projects, streamCoverage: [] } as unknown as Projection;
}
function sidecar(states: Record<string, "active" | "tombstoned" | "unknown">): PrivacyVisibility & { calls: string[] } {
  const calls: string[] = [];
  return {
    synthetic: true,
    calls,
    state(subject: string) {
      calls.push(subject);
      return Object.hasOwn(states, subject) ? states[subject]! : "unknown";
    },
  };
}
const validProjects = () => new Map(ids.map(id => [id, project(id)]));

test("privacy port: only a well-formed subject that the sidecar marks active returns true", () => {
  const port = sidecar({ u1: "active", u2: "tombstoned", "u 3": "active", "user.example:1": "active" });
  assert.equal(privacySubjectActive(port, "u1"), true);
  assert.equal(privacySubjectActive(port, "u 3"), true, "inner spaces belong to the opaque id");
  assert.equal(privacySubjectActive(port, "user.example:1"), true);
  assert.equal(privacySubjectActive(port, "u2"), false);
  assert.equal(privacySubjectActive(port, "missing"), false);
  assert.deepEqual(port.calls, ["u1", "u 3", "user.example:1", "u2", "missing"]);
});

test("privacy port: edge whitespace and Unicode control characters fail closed before any lookup", () => {
  // Every probe below maps to "active", so only the subject guard can refuse it.
  const malformed = [
    "user\n", "\nuser", " u1", "u1 ", "\tu1", "u1\u00a0", "\ufeffu1", "u1\u2028",
    "u\u00001", "u\u00011", "u\u001b1", "u\u001f1", "u\u007f1", "u\u00851", "u\u009f1", "u1\r",
    "", " ", "\u0000",
  ];
  const port = sidecar(Object.fromEntries(malformed.map(subject => [subject, "active" as const])));
  for (const subject of malformed) {
    assert.equal(privacySubjectActive(port, subject), false, JSON.stringify(subject));
  }
  assert.deepEqual(port.calls, [], "a malformed subject never reaches the sidecar");
});

test("privacy port: non-string subjects fail closed", () => {
  const port = sidecar({ u1: "active" });
  for (const subject of [null, undefined, 1, {}, ["u1"], { toString: () => "u1" }] as unknown[]) {
    assert.equal(privacySubjectActive(port, subject as string | null), false);
  }
  assert.deepEqual(port.calls, []);
});

test("privacy port: null, non-object and malformed ports fail closed without throwing", () => {
  const active = () => "active" as const;
  const ports: unknown[] = [
    null, undefined, 0, "active", true, Symbol("port"), active,
    {}, { synthetic: true }, { synthetic: true, state: "active" }, { synthetic: true, state: null },
    { synthetic: false, state: active }, { synthetic: "true", state: active }, { state: active },
    Object.assign(() => "active", { synthetic: true, state: active }),
  ];
  for (const port of ports) {
    assert.doesNotThrow(() => privacySubjectActive(port as PrivacyVisibility, "u1"));
    assert.equal(privacySubjectActive(port as PrivacyVisibility, "u1"), false, String(typeof port));
  }
});

test("privacy port: hostile getters, traps and state answers fail closed", () => {
  const throwing = { synthetic: true, state() { throw new Error("sidecar unavailable"); } };
  const getterThrows = { synthetic: true, get state(): never { throw new Error("getter"); } };
  const syntheticThrows = { get synthetic(): never { throw new Error("getter"); }, state: () => "active" };
  const trap = new Proxy({}, { get() { throw new Error("trap"); } });
  const answers = ["ACTIVE", "active ", true, 1, null, undefined, { valueOf: () => "active" }]
    .map(answer => ({ synthetic: true, state: () => answer }));
  for (const port of [throwing, getterThrows, syntheticThrows, trap, ...answers]) {
    assert.equal(privacySubjectActive(port as unknown as PrivacyVisibility, "u1"), false);
  }
});

test("privacy port: state is read exactly once, so a swapping getter cannot pass", () => {
  let reads = 0;
  const port = {
    synthetic: true as const,
    get state() {
      reads += 1;
      return reads === 1 ? () => "tombstoned" as const : () => "active" as const;
    },
  };
  assert.equal(privacySubjectActive(port, "u1"), false);
  assert.equal(reads, 1);
});

test("privacy port: state is called with the port as receiver", () => {
  const port = {
    synthetic: true as const,
    active: new Set(["u1"]),
    state(this: { active: Set<string> }, subject: string) { return this.active.has(subject) ? "active" as const : "unknown" as const; },
  };
  assert.equal(privacySubjectActive(port, "u1"), true);
  assert.equal(privacySubjectActive(port, "u2"), false);
});

test("managed view: missing, null and non-Map project collections all return an empty Map", () => {
  const port = sidecar({ u1: "active", u2: "active" });
  const collections: unknown[] = [
    null, undefined, 0, "projects", [], [[ids[0], project(ids[0]!)]],
    Object.fromEntries(ids.map(id => [id, project(id)])),
    new Set(ids), new WeakMap(),
    { [Symbol.iterator]: function* () { yield [ids[0], project(ids[0]!)]; } },
  ];
  for (const projects of collections) {
    let view: ReadonlyMap<ProjectId, ProjectState> | undefined;
    assert.doesNotThrow(() => { view = managedProjectView(projection(projects), ownerOf, port); });
    assert.ok(view instanceof Map);
    assert.equal(view.size, 0, Object.prototype.toString.call(projects));
  }
  assert.equal(managedProjectView({ synthetic: true } as unknown as Projection, ownerOf, port).size, 0);
  assert.deepEqual(port.calls, [], "no owner is looked up for a malformed projection");
});

test("managed view: a non-synthetic or absent projection returns an empty Map", () => {
  const port = sidecar({ u1: "active", u2: "active" });
  const projections: unknown[] = [
    null, undefined, 1, "projection",
    { projects: validProjects() }, { synthetic: false, projects: validProjects() },
    { synthetic: "true", projects: validProjects() },
  ];
  for (const candidate of projections) {
    const view = managedProjectView(candidate as Projection, ownerOf, port);
    assert.ok(view instanceof Map);
    assert.equal(view.size, 0);
  }
  assert.deepEqual(port.calls, []);
});

test("managed view: a missing or non-function owner binding also returns an empty Map", () => {
  const port = sidecar({ u1: "active", u2: "active" });
  for (const binding of [null, undefined, "u1", { u1: true }, owners]) {
    const view = managedProjectView(projection(validProjects()), binding as unknown as typeof ownerOf, port);
    assert.ok(view instanceof Map);
    assert.equal(view.size, 0);
  }
  assert.deepEqual(port.calls, []);
});

test("managed view: forged Maps and hostile getters yield an empty view", () => {
  const port = sidecar({ u1: "active", u2: "active" });
  const forged = Object.create(Map.prototype) as Map<ProjectId, ProjectState>;
  class HostileMap extends Map<ProjectId, ProjectState> {
    override *[Symbol.iterator](): MapIterator<[ProjectId, ProjectState]> {
      yield [ids[0]!, project(ids[0]!)];
      throw new Error("iterator broke after one row");
    }
  }
  const hostile = new HostileMap(validProjects());
  const getterThrows = { synthetic: true, get projects(): never { throw new Error("getter"); } };
  const trap = new Proxy({ synthetic: true }, { get(target, key) {
    if (key === "projects") throw new Error("trap");
    return Reflect.get(target, key);
  } });
  for (const candidate of [projection(forged), projection(hostile), getterThrows, trap]) {
    let view: ReadonlyMap<ProjectId, ProjectState> | undefined;
    assert.doesNotThrow(() => { view = managedProjectView(candidate as unknown as Projection, ownerOf, port); });
    assert.ok(view instanceof Map);
    assert.equal(view.size, 0);
  }
});

test("managed view: well-formed input keeps active owners and refuses all malformed owner ids", () => {
  const third = "synthetic-project-c" as unknown as ProjectId;
  const fourth = "synthetic-project-d" as unknown as ProjectId;
  const bindings = new Map<ProjectId, string | null>([
    [ids[0]!, "u1"], [ids[1]!, "u1\n"], [third, " u1"], [fourth, "u2"],
  ]);
  const source = new Map([ids[0]!, ids[1]!, third, fourth].map(id => [id, project(id)]));
  const port = sidecar({ u1: "active", "u1\n": "active", " u1": "active", u2: "tombstoned" });
  const view = managedProjectView(projection(source), id => bindings.get(id) ?? null, port);
  assert.deepEqual([...view.keys()], [ids[0]]);
  assert.deepEqual(view.get(ids[0]!), project(ids[0]!));
  assert.notEqual(view.get(ids[0]!), source.get(ids[0]!), "rows are copies, not live references");
  assert.deepEqual(port.calls, ["u1", "u2"], "malformed owner ids never reach the sidecar");
});

test("managed view: a throwing owner binding or mismatched row refuses only that row", () => {
  const port = sidecar({ u1: "active", u2: "active" });
  const source = validProjects();
  const view = managedProjectView(projection(source), id => {
    if (id === ids[1]) throw new Error("owner binding unavailable");
    return ownerOf(id);
  }, port);
  assert.deepEqual([...view.keys()], [ids[0]]);

  const mismatched = new Map([[ids[0]!, project(ids[1]!)], [ids[1]!, project(ids[1]!)]]);
  assert.deepEqual([...managedProjectView(projection(mismatched), ownerOf, port).keys()], [ids[1]]);
  const nullRow = new Map<ProjectId, ProjectState>([[ids[0]!, null as unknown as ProjectState], [ids[1]!, project(ids[1]!)]]);
  assert.deepEqual([...managedProjectView(projection(nullRow), ownerOf, port).keys()], [ids[1]]);
});
