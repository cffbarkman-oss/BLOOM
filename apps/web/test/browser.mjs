// Run against the local fixture server with the pinned Playwright Chromium headless shell.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import { fixtureServer } from "../dist/src/preview.js";

test("fixture shell keyboard, accessibility tree, reflow and visual baselines", async t => {
  const server = fixtureServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({reducedMotion:"reduce"});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const origin = "http://127.0.0.1:" + server.address().port;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin);
  await page.getByRole("rowheader",{name:"Copper Finch"}).waitFor();
  for (const [width,height] of [[1440,900],[390,844],[320,640]]) {
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const tree = await page.locator("body").ariaSnapshot();
    for (const text of ['heading "Launchpad"','navigation "Workspace"','region "Workspace disclosures"',
      'combobox "Display density"','searchbox "Filter projects"','rowheader "Orchard Almanac"']) assert.ok(tree.includes(text),text);
    const violations = await page.locator("button, a, input, select").evaluateAll(els => els.filter(el => el.checkVisibility()).filter(el => {
      const {width,height} = el.getBoundingClientRect();
      return width < 24 || height < 24 || !(el.labels?.length || el.textContent.trim() || el.getAttribute("aria-label"));
    }).map(el => el.outerHTML));
    assert.deepEqual(violations,[]);
    if (width !== 320) {
      const file = "register-"+width+".synthetic.png";
      const baseline = JSON.parse(readFileSync(new URL("../fixtures/baselines.synthetic.json",import.meta.url),"utf8"));
      const pixels = await page.screenshot({fullPage:true,animations:"disabled"});
      writeFileSync(new URL("../dist/"+file,import.meta.url),pixels);
      assert.equal(createHash("sha256").update(pixels).digest("hex"),baseline.snapshots[file],"visual diff at "+width);
    }
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(":focus").getAttribute("id"),"content");
  await page.getByRole("button",{name:"Preview details"}).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog",{name:"Preview details"}).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(":focus").innerText(),"Preview details");
  await page.getByRole("searchbox").fill("absent");
  await page.getByText("No matching records in this fixture selection.").waitFor();
  await page.getByLabel("Display density").selectOption("Advanced");
  await page.reload();
  assert.equal(await page.getByLabel("Display density").inputValue(),"Advanced");
  await page.getByRole("link",{name:"Read model reference"}).click();
  await page.getByRole("tab",{name:"Read states"}).focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator(":focus").innerText(),"Amount display");
  await page.getByText("9007199254740993.000001 fixture:orchard-credit").waitFor();
  await page.keyboard.press("Home");
  await page.getByLabel("Fixture state").selectOption("error");
  await page.getByRole("alert").waitFor();
  assert.deepEqual(errors,[]);
});
