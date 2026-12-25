import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");

export function checkFrontierSource(path, source, ids) {
  const frontier = /^packages\/frontier-[^/]+\//.test(path);
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  function fail(node, reason) {
    throw new Error(path + ":" + (ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1) + " " + reason);
  }
  function visit(node) {
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
        && node.argumentExpression.text === "requireAssumption") fail(node, "Use a direct named assumption call");
    if (ts.isIdentifier(node) && node.text === "requireAssumption") {
      const parent = node.parent;
      if (ts.isCallExpression(parent) || ts.isPropertyAccessExpression(parent) && parent.name === node) {
        const call = ts.isCallExpression(parent) ? parent : parent.parent;
        if (!ts.isCallExpression(call) || call.expression !== (parent === call ? node : parent) || !call.arguments[0] || !ts.isStringLiteralLike(call.arguments[0])
            || !ids.has(call.arguments[0].text)) fail(node, "Use a registered literal assumption");
      } else if (!(ts.isFunctionDeclaration(parent) && parent.name === node ||
          ts.isImportSpecifier(parent) && !parent.propertyName)) fail(node, "Use direct named assumption calls");
    }
    // Require explicit reads, so destructuring, aliasing and computed environment names cannot hide secrets.
    const restricted = frontier && path !== "packages/frontier-gates/src/keys.ts";
    if (restricted && ts.isIdentifier(node) && node.text === "process"
        && !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node)
        && !(ts.isElementAccessExpression(node.parent) && ts.isStringLiteralLike(node.parent.argumentExpression)))
      fail(node, "Use explicit process property access");
    if (restricted &&
        ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === "env") && !ts.isPropertyAssignment(node.parent)) {
      const access = node.parent;
      const read = access.parent;
      const key = ts.isPropertyAccessExpression(read) && read.expression === access ? read.name.text :
        ts.isElementAccessExpression(read) && read.expression === access && ts.isStringLiteralLike(read.argumentExpression)
          ? read.argumentExpression.text : undefined;
      const flagRead = path === "packages/frontier-gates/src/flags.ts" && read.getText(ast) === 'process.env[`BARK_FRONTIER_${item}`]';
      if (!flagRead && (!key || /KEY|SECRET|SEED/i.test(key))) fail(node, "Use explicit non-secret environment names");
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}
