import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReleaseScreen, type Page } from "../src/screens.js";
import { readExamples, ReadStatus, type Example } from "../src/read-status.js";

function render(page:Page,project:string|null=null) {
  return renderToStaticMarkup(createElement(ReleaseScreen,{page,project,stage:"Draft"}));
}
test("a missing in-memory project binding reveals no scoped record", () => {
  for (const page of ["project","lifecycle","claims","community"] as const) {
    assert.match(render(page),/Select a project/);
    assert.doesNotMatch(render(page),/Orchard Almanac|Copper Finch|Requested base units/);
    assert.match(render(page,"Copper Finch"),/Copper Finch/);
  }
});
test("blocked review retains the complete waterfall, caps and recovery terms without authority", () => {
  const markup = render("review");
  for (const label of ["Service","Creator","Restricted support","Venue or LP","Provider","Gas","Bridge",
    "Spread or impact","Financing","Maximum gross debit per payer, source and asset","Quote ID and full hash",
    "Original aggregate retry cap","Remaining aggregate retry cap","Cancellation and recovery conditions"]) {
    assert.ok(markup.includes("<dt>"+label+"</dt><dd>Unknown — no observation</dd>"),label);
  }
  assert.doesNotMatch(markup,/<button|type="checkbox"|type="submit"/);
});
test("each injected read condition gives a named, accessible response across release-one pages", () => {
  for (const page of ["register","studio","project","review","activity","lifecycle","claims","account","community","support"] as const) {
    for (const example of Object.keys(readExamples) as Example[]) {
      const html = renderToStaticMarkup(createElement(ReadStatus,{page,example}));
      if (example==="archive") assert.equal(html,"");
      else assert.match(html,/role="(?:alert|status)"/);
    }
  }
});

test("claim, recovery and case inspection never expose payout or credential inputs", () => {
  for (const [page,expected] of [["claims","Inspect claim disclosures"],["account","Inspect recovery and exit"],
    ["support","View receipt inquiry"],["community","Inspect appeal support options"]] as const) {
    const html=render(page,"Copper Finch");
    assert.ok(html.includes(expected));
    assert.doesNotMatch(html,/<input|type="password"|<textarea/);
  }
  const offline=renderToStaticMarkup(createElement(ReleaseScreen,{page:"claims",project:"Copper Finch",stage:"migrating",available:false}));
  assert.match(offline,/<button disabled="">Inspect claim disclosures/);
});
