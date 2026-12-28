#!/usr/bin/env node
/** Generate the recon Q05 call-site inventory and require coverage for tagged routes.
 * No code under review is executed; TS symbol identity distinguishes actual imports
 * from comments, strings and shadowed functions. */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { trackedPaths, readTreePath } from "./security-scan-io.mjs";

const TARGET = "docs/compliance-hook-sites.md";
const ROOT = "/synthetic-compliance-inventory/";
const validSource = /^packages\/(?!frontier-)[^/]+\/src\/.*\.ts$/u;
const hookNames = new Set(["requireReconCompliance", "reconCompliance"]);
const server = "packages/server/src/routes/";
const site = (file, scope, category, selector) => ({ file: server + file, scope, category, selector });
const listing = site("listing/http.ts", "createListingHandler", "listing");
const marketListing = site("market/http.ts", "createMarketHandler", "listing");
const marketPromotion = site("market/http.ts", "createMarketHandler", "promotion");
const socialWrite = (selector) => site("social/http.ts", "prepareMutation", "publication", selector);
const socialRead = (selector) => site("social/http.ts", "query", "publication", selector);
const room = (scope, selector) => ({
  ...site("social/http.ts", scope, "(delegated)", selector),
  additional: [{ file: "packages/messaging/src/gates.ts", scope: "requireRoomCompliance", category: "eligibility-restricted" }],
});
const notification = { ...site("notify/http.ts", "createNotificationHandler", "(delegated)"),
  additional: [{ file: "packages/notify/src/engine.ts", scope: "notificationCategoryAllows", category: "promotion" },
    { file: "packages/notify/src/engine.ts", scope: "notificationCategoryAllows", category: "publication" }] };
const privacy = (selector) => site("privacy/http.ts", "createPrivacyHandler", "privacy", selector);

// Independent expected mapping from the tagged operation to concrete call
// sites. Shared route branches (e.g. all listing transitions) have one common
// guard; per-case routes name their literal selector. Domain coverage is
// inventoried separately below; this mapping is not generated from tags.
export const ROUTE_REQUIREMENTS = [
  ["POST", "/v1/listing/requests", "effectful", listing],
  ...["review", "decide", "remove", "appeal", "appeal-decision"].map(action =>
    ["POST", "/v1/listing/requests/{requestId}/" + action, "effectful", listing]),
  ["GET", "/v1/listing/projects/{projectId}/removal-notice", "publication", site("listing/http.ts", "createListingHandler", "publication")],
  ["POST", "/market/projects/{projectId}/admission", "effectful", marketListing],
  ["POST", "/market/projects/{projectId}/delist", "effectful", marketListing],
  ["GET", "/market/discovery", "publication", marketPromotion],
  ["GET", "/market/search", "publication", marketPromotion],
  ["POST", "/v1/privacy/requests", "effectful", privacy("/v1/privacy/requests")],
  ["POST", "/v1/privacy/admin/requests/{requestId}/run", "effectful", privacy("/v1/privacy/admin/requests/:requestId/run")],
  ["GET", "/v1/privacy/requests/{requestId}/bundle", "effectful", privacy("/v1/privacy/requests/:requestId/bundle")],
  ["POST", "/v1/creator/projects/{projectId}/announcements/{announcementId}/publish", "publication",
    site("creator/http.ts", "createCreatorHandler", "publication", "/v1/creator/projects/:projectId/announcements/:announcementId/publish")],
  ...["/social/profile", "/social/profile/wallet", "/social/posts", "/social/posts/:postId/edit"].map(path =>
    ["POST", path.replace(/:(\w+)/g, "{$1}"), "publication", socialWrite(path)]),
  ...["/social/profiles/:principalId", "/social/posts/:postId", "/social/feed/home", "/social/feed/profile/:principalId", "/social/feed/asset/:assetId"].map(path =>
    ["GET", path.replace(/:(\w+)/g, "{$1}"), "publication", socialRead(path)]),
  ["GET", "/v1/views/r1/community/{projectId}", "publication", site("r1/http.ts", "createR1Handler", "publication")],
  ["GET", "/v1/views/r2/marketplace", "publication", site("r2/market.ts", "readMarket", "promotion")],
  ["GET", "/v1/views/r2/embed/{projectId}", "publication", site("r2/conditional.ts", "readEmbed", "promotion")],
  ["GET", "/notifications/inbox", "publication", notification],
  ["POST", "/notifications/inbox/{notificationId}/ack", "effectful", notification],
  ...["/v1/paper/leaderboard", "/v1/creators/rankings"].map(path =>
    ["GET", path, "publication", site("rankings/http.ts", "createRankingHandler", "publication")]),
  ...["/v1/wallet-tracking/{trackingId}/portfolio", "/v1/wallet-tracking/{trackingId}/portfolio/history"].map(path =>
    ["GET", path, "publication", site("wallet-tracking/http.ts", "createWalletTrackingHandler", "privacy")]),
  ...["/v1/alerts/watchlists", "/v1/alerts/watchlists/{watchlistId}"].map(path =>
    ["GET", path, "publication", site("watchlists/http.ts", "createWatchlistHandler", "privacy")]),
  ...["/v1/alerts/watchlists/create", "/v1/alerts/watchlists/{watchlistId}/update", "/v1/alerts/watchlists/{watchlistId}/delete"].map(path =>
    ["POST", path, "effectful", site("watchlists/http.ts", "createWatchlistHandler", "privacy")]),
  ...["/v1/webhooks/subscriptions", "/v1/webhooks/subscriptions/{subscriptionId}", "/v1/webhooks/subscriptions/{subscriptionId}/deliveries"].map(path =>
    ["GET", path, "publication", site("webhooks/http.ts", "createWebhookHandler", "publication")]),
  ...["/v1/webhooks/subscriptions/create", "/v1/webhooks/subscriptions/{subscriptionId}/update", "/v1/webhooks/subscriptions/{subscriptionId}/delete"].map(path =>
    ["POST", path, "effectful", site("webhooks/http.ts", "createWebhookHandler", "publication")]),
  ["GET", "/v1/views/r2/community/{projectId}", "publication", site("r2/social.ts", "communityView", "publication")],
  ["GET", "/v1/views/r2/profile/{principalId}", "publication", site("r2/social.ts", "readSocial", "publication")],
  ...["/social/rooms/create", "/social/rooms/:roomId/memberships/:principalId", "/social/rooms/:roomId/messages/send",
      "/social/rooms/:roomId/messages/:messageId/edit", "/social/rooms/:roomId/messages/:messageId/deletion"].map(path =>
    ["POST", path.replace(/:(\w+)/g, "{$1}"), "publication", room("prepareMessagingMutation", path)]),
  ...["/social/rooms/:roomId/eligibility", "/social/rooms/:roomId/messages", "/social/rooms/:roomId/events"].map(path =>
    ["GET", path.replace(/:(\w+)/g, "{$1}"), "publication", room("messagingQuery", path)]),
  ...["/v1/help-content", "/v1/help-content/search", "/v1/help-content/{slug}", "/v1/help-content/editor", "/v1/help-content/editor/{slug}"].map(path =>
    ["GET", path, "publication", site("help-content/http.ts", "createHelpContentHandler", "publication")]),
  ["POST", "/v1/help-content/{slug}/publish", "publication", site("help-content/http.ts", "createHelpContentHandler", "publication")],
  ...["/v1/help-content/create", "/v1/help-content/{slug}/update", "/v1/help-content/{slug}/review", "/v1/help-content/{slug}/delete"].map(path =>
    ["POST", path, "effectful", site("help-content/http.ts", "createHelpContentHandler", "publication")]),
  ["GET", "/v1/search", "publication", { file: "packages/search/src/search.ts", scope: "searchDocumentAllows", category: "(computed)", additional: [
    site("search/http.ts", "createSearchHandler", "(delegated)")
  ] }],
];

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, child => walk(child, visit));
}
function scopeOf(node) {
  const names = [];
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isClassDeclaration(p) || ts.isFunctionDeclaration(p) ||
         ts.isMethodDeclaration(p)) && p.name) names.unshift(p.name.getText());
  }
  return names.join(".") || "<module>";
}
function selectorsOf(node) {
  const selected = new Set();
  for (let parent = node.parent; parent; parent = parent.parent) {
    const condition = ts.isCaseClause(parent) ? parent.expression : ts.isIfStatement(parent) ? parent.expression : undefined;
    const select = child => {
      if (ts.isStringLiteralLike(child) && child.text.startsWith("/")) selected.add(child.text);
    };
    if (condition) walk(condition, select);
    // A shared switch body can serve the adjacent, empty fall-through cases.
    if (ts.isCaseClause(parent) && ts.isCaseBlock(parent.parent)) {
      const clauses = parent.parent.clauses;
      for (let i = clauses.indexOf(parent) - 1; i >= 0 && clauses[i].statements.length === 0; i--) {
        if (ts.isCaseClause(clauses[i])) walk(clauses[i].expression, select);
      }
    }
  }
  return [...selected].sort();
}

export function scanComplianceSites(sources) {
  // The TS checker resolves local import bindings even with no module graph.
  // All current hooks use explicit named imports; unsupported indirect calls
  // do not satisfy the route gate. Alias declarations resolve by identity.
  const files = new Map([...sources].filter(([path]) => validSource.test(path))
    .map(([path, source]) => [ROOT + path, source]));
  const program = ts.createProgram([...files.keys()], {
    noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  }, {
    getSourceFile: (file, languageVersion) => files.has(file) ? ts.createSourceFile(file, files.get(file), languageVersion, true) : undefined,
    getDefaultLibFileName: () => ROOT + "lib.d.ts",
    getCurrentDirectory: () => ROOT,
    getCanonicalFileName: name => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: file => files.has(file),
    readFile: file => files.get(file),
    writeFile: () => { throw new Error("read-only inventory"); },
  });
  const checker = program.getTypeChecker();
  const rows = [];
  for (const sf of program.getSourceFiles()) {
    const file = sf.fileName.slice(ROOT.length);
    walk(sf, node => {
      if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return;
      const symbol = checker.getSymbolAtLocation(node.expression);
      const declaration = symbol?.declarations?.[0];
      if (!declaration || !ts.isImportSpecifier(declaration)) return;
      const importDecl = declaration.parent.parent.parent;
      if (!ts.isImportDeclaration(importDecl) || !ts.isStringLiteral(importDecl.moduleSpecifier)) return;
      const hook = (declaration.propertyName ?? declaration.name).text;
      const module = importDecl.moduleSpecifier.text;
      const delegated = (module === "@bark/search" && hook === "searchDocumentAllows") ||
        (module === "@bark/messaging" && hook === "requireRoomCompliance") ||
        (module === "@bark/notify" && hook === "notificationCategoryAllows") ||
        (file.startsWith("packages/messaging/src/") && module === "./gates.js" && hook === "requireRoomCompliance");
      if (!delegated && (!hookNames.has(hook) || (module !== "@bark/compliance" &&
          !(file.startsWith("packages/compliance/src/") && module === "./recon.js")))) return;
      const argument = node.arguments[0];
      const category = delegated ? "(delegated)" : argument && ts.isStringLiteralLike(argument) ? argument.text : "(computed)";
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      rows.push({file, scope: scopeOf(node), line, hook, category, selectors: selectorsOf(node)});
    });
  }
  return rows.sort(byKey);
}

// Rows are keyed by file and enclosing scope, never by line; the line only
// orders calls within one scope, which are then numbered #1, #2, ... in source order.
function byKey(a, b) {
  return a.file.localeCompare(b.file, "en") || (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0) || a.line - b.line;
}
function keyOf(row, index, ordered) {
  const same = other => other && other.file === row.file && other.scope === row.scope;
  if (!same(ordered[index - 1]) && !same(ordered[index + 1])) return "";
  let ordinal = 1;
  while (same(ordered[index - ordinal])) ordinal += 1;
  return " #" + ordinal;
}

export function validateComplianceSites(document, sites, requirements = ROUTE_REQUIREMENTS) {
  const tagged = new Map();
  for (const [path, operations] of Object.entries(document.paths)) {
    for (const [method, op] of Object.entries(operations)) {
      const tags = (op.tags ?? []).filter(tag => tag === "effectful" || tag === "publication");
      if (tags.length > 1) throw new Error("ambiguous compliance tags: " + method + " " + path);
      if (tags.length) tagged.set(method.toUpperCase() + " " + path, tags[0]);
    }
  }
  for (const [method, path, tag, expected] of requirements) {
    const key = method + " " + path;
    if (tagged.get(key) !== tag) throw new Error("missing or changed OpenAPI compliance tag: " + key);
    for (const boundary of [expected, ...expected.additional ?? []]) {
      const covered = sites.some(row => row.file === boundary.file && row.scope === boundary.scope &&
        row.category === boundary.category && (!boundary.selector || row.selectors.includes(boundary.selector)));
      if (!covered) throw new Error("missing compliance hook: " + key + " -> " + boundary.file + "#" + boundary.scope);
    }
    tagged.delete(key);
  }
  if (tagged.size) throw new Error("unmapped tagged compliance routes: " + [...tagged.keys()].join(", "));
}

export function renderComplianceSites(sites, requirements = ROUTE_REQUIREMENTS) {
  return [
    "# Recon compliance hook sites", "",
    "Generated by `node scripts/compliance-sites.mjs --write`; `--check` rejects stale content and missing hooks.",
    "Q05 categories follow the [F14 counsel packet](frontier/F14-COUNSEL-PACKET.md).",
    "These are explicit static call sites, not authorization or proof of control flow; route and",
    "domain regression tests exercise invocation, refusal and historical replay. Test sources are excluded.",
    "An unclassified publication is restricted, not an unrestricted fact. Mixed read results filter",
    "restricted rows before rank/count/pagination. Private status/history and factual research reads",
    "keep their existing authorization. No matrix, terms or legal rule is inferred.", "",
    "## Tagged OpenAPI route coverage", "",
    "The tags describe the Q05 effect/publication scope of S102, not every unrelated local metadata write.",
    "Shared route guards intentionally cover multiple operations. No tagged operation may be unmapped.", "",
    "| Operation | Tag | Hook boundary | Category |",
    "| --- | --- | --- | --- |",
    ...requirements.map(([method, path, tag, row]) =>
      "| `" + method + " " + path + "` | " + tag + " | " + [row, ...row.additional ?? []].map(site => "`" + site.file + "#" + site.scope + "`").join("; ") + " | " + row.category + " |"),
    "", "## Runtime hook calls", "",
    "Each call is keyed by file and enclosing scope (named classes, functions and methods, outermost",
    "first; `<module>` outside them). When one scope holds several calls, `#1`, `#2` and so on number",
    "them in source order. There are no line numbers or totals, so unrelated line shifts leave this",
    "register unchanged; search the file for the scope.", "",
    "| Source | Scope | Hook | Category |",
    "| --- | --- | --- | --- |",
    ...[...sites].sort(byKey).map((row, index, ordered) => "| `" + row.file + "` | `" + row.scope + "`" + keyOf(row, index, ordered) +
      " | `" + row.hook + "` | " + row.category + " |"),
    "",
  ].join("\n");
}

export function checkComplianceSites(existing, sites, requirements = ROUTE_REQUIREMENTS) {
  if (existing !== renderComplianceSites(sites, requirements))
    throw new Error(TARGET + " is stale; run node scripts/compliance-sites.mjs --write");
}

function main() {
  if (process.argv.length !== 3 || !["--check", "--write"].includes(process.argv[2]))
    throw new Error("usage: node scripts/compliance-sites.mjs --write | --check");
  const sources = new Map(trackedPaths().filter(path => validSource.test(path))
    .map(path => [path, readTreePath(path).toString("utf8")]));
  const sites = scanComplianceSites(sources);
  validateComplianceSites(JSON.parse(readFileSync("docs/openapi.json", "utf8")), sites);
  if (process.argv[2] === "--write") writeFileSync(TARGET, renderComplianceSites(sites));
  else checkComplianceSites(readFileSync(TARGET, "utf8"), sites);
  console.log("compliance-sites: " + ROUTE_REQUIREMENTS.length + " tagged routes; " + sites.length + " runtime calls");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
