import assert from "node:assert/strict";
import { test } from "node:test";
import { scanComplianceSites, validateComplianceSites, renderComplianceSites, checkComplianceSites } from "./compliance-sites.mjs";

const fixture = { synthetic: true, file: "packages/server/src/synthetic.ts", path: "/synthetic-publication" };
const requirements = [["POST", fixture.path, "publication", {
  file: fixture.file, scope: "handler", category: "publication", selector: fixture.path,
}]];
const document = { paths: { [fixture.path]: { post: { tags: ["publication"] } } } };
function scan(source) { return scanComplianceSites(new Map([[fixture.file, source]])); }

test("compliance-sites resolves hook import identity, route selector and alias", () => {
  const sites = scan(`
    import { requireReconCompliance as guard } from "@bark/compliance";
    function handler(route) { if (route === "/synthetic-publication") guard("publication"); }
    function unrelated(guard) { guard("publication"); }
    // guard("publication");
    const value = "guard('publication')";
  `);
  assert.equal(sites.length, 1);
  assert.equal(sites[0].hook, "requireReconCompliance");
  validateComplianceSites(document, sites, requirements);
  assert.doesNotThrow(() => checkComplianceSites(renderComplianceSites(sites, requirements), sites, requirements));
  assert.throws(() => checkComplianceSites("", sites, requirements), /stale/);
});

test("compliance-sites rejects missing, shadowed, misplaced and wrong-category hooks", () => {
  for (const source of [
    `// requireReconCompliance("publication")`,
    `import { requireReconCompliance } from "@bark/compliance";
      function handler(route, requireReconCompliance) { if (route === "/synthetic-publication") requireReconCompliance("publication"); }`,
    `import { requireReconCompliance } from "@bark/compliance";
      function unrelated(route) { if (route === "/synthetic-publication") requireReconCompliance("publication"); }`,
    `import { requireReconCompliance } from "@bark/compliance";
      function handler(route) { if (route === "/not-publication") requireReconCompliance("publication"); }`,
    `import { requireReconCompliance } from "@bark/compliance";
      function handler(route) { if (route === "/synthetic-publication") requireReconCompliance("unrestricted"); }`,
  ]) assert.throws(() => validateComplianceSites(document, scan(source), requirements), /missing compliance hook/);
});

test("compliance-sites refuses a missing tag or a newly tagged operation with no mapped guard", () => {
  const sites = scan(`import { requireReconCompliance } from "@bark/compliance";
    function handler(route) { if (route === "/synthetic-publication") requireReconCompliance("publication"); }`);
  assert.throws(() => validateComplianceSites({ paths: {} }, sites, requirements), /missing or changed/);
  assert.throws(() => validateComplianceSites({ paths: {
    ...document.paths, "/synthetic-extra": { get: { tags: ["effectful"] } },
  } }, sites, requirements), /unmapped tagged/);
});

const runtime = source => renderComplianceSites(scan(source), requirements).split("## Runtime hook calls")[1];
const hooked = body => ['import { requireReconCompliance } from "@bark/compliance";', ...body].join("\n");
const handler = [
  "export class Service {",
  "  list() {",
  "    requireReconCompliance(\"privacy\");",
  "  }",
  "}",
  "function handler(route) {",
  "  if (route === \"/synthetic-publication\") requireReconCompliance(\"publication\");",
  "}",
  "function other() {}",
];

test("compliance-sites runtime register is keyed by file and scope, not by line, and has no totals", () => {
  const rendered = runtime(hooked(handler));
  assert.ok(rendered.includes("| `" + fixture.file + "` | `Service.list` | `requireReconCompliance` | privacy |"));
  assert.ok(rendered.includes("| `" + fixture.file + "` | `handler` | `requireReconCompliance` | publication |"));
  assert.doesNotMatch(rendered, /synthetic\.ts:\d|#L\d|\d+ (?:runtime )?calls/);
  // Inserting lines above a site leaves the register unchanged.
  assert.equal(runtime(hooked(["// synthetic shift", "", ...handler.slice(0, 2), "    const unrelated = 1;", ...handler.slice(2)])), rendered);
  // Adding a site changes it.
  assert.notEqual(runtime(hooked([...handler, "function added() { requireReconCompliance(\"listing\"); }"])), rendered);
  // Moving a site to another function changes it.
  const moved = runtime(hooked([...handler.slice(0, 5), "function handler(route) {}",
    "function other(route) {", "  if (route === \"/synthetic-publication\") requireReconCompliance(\"publication\");", "}"]));
  assert.notEqual(moved, rendered);
  assert.ok(moved.includes("| `other` | `requireReconCompliance` | publication |"));
});

test("compliance-sites numbers several calls in one scope in source order", () => {
  const sites = scan(hooked([
    "function handler(route) {",
    "  requireReconCompliance(\"privacy\");",
    "  requireReconCompliance(\"publication\");",
    "}",
    "requireReconCompliance(\"listing\");",
  ]));
  const rendered = renderComplianceSites(sites, requirements);
  assert.ok(rendered.includes("| `handler` #1 | `requireReconCompliance` | privacy |"));
  assert.ok(rendered.includes("| `handler` #2 | `requireReconCompliance` | publication |"));
  assert.ok(rendered.includes("| `<module>` | `requireReconCompliance` | listing |"));
  assert.equal(renderComplianceSites([...sites].reverse(), requirements), rendered);
});
