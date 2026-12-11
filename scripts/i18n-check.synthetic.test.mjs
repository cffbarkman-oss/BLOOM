import assert from "node:assert/strict";
import { test } from "node:test";
import { collectMessageIds, checkCatalogues } from "./i18n-check.mjs";

test("i18n scan: runtime literals count; comments and unrelated calls do not", () => {
  const source = `
    import { translate as t } from "@bark/i18n";
    // t("comment.fake");
    t("notice.title");
    t(\`notice.body\`, {});
    unrelated("not.used");
    const data = "t('string.fake')";
  `;
  const result = collectMessageIds("packages/example/src/index.ts", source);
  assert.deepEqual([...result.ids], ["notice.title", "notice.body"]);
  assert.deepEqual(result.problems, []);
});

test("i18n scan: dynamic IDs and aliases through values fail closed", () => {
  const source = `
    import { translate } from "@bark/i18n";
    translate(dynamicId);
    const alias = translate;
    alias("would.hide");
  `;
  assert.equal(collectMessageIds("example.ts", source).problems.length, 2);
  assert.equal(collectMessageIds("example.ts", 'import * as i18n from "@bark/i18n"; i18n.translate("a.b");').problems.length, 1);
});

test("i18n inventory: the actual source and both catalogues agree", () => {
  assert.deepEqual(checkCatalogues(), []);
});
