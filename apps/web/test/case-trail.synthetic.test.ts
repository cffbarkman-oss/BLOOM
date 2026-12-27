// Reconciles whole:apps/web/ protected digest on main after #981 merged atop #979 and 10wh-web-load.
import assert from "node:assert/strict";
import test from "node:test";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CaseTrail } from "../src/case-trail.js";

type Props = ComponentProps<typeof CaseTrail>;
type Subject = NonNullable<Props["initialSubject"]>;
type Host = ReactElement<Record<string, unknown>>;
type Step = (tree: ReactNode) => void;

// Written out here so that a changed source line fails.
const summaries: Readonly<Record<Subject, string>> = {
  Receipt: "Review the recorded receipt and outstanding reconciliation.",
  Recovery: "Check which recovery options are available.",
  Moderation: "Request an independent review of a moderation record.",
};
const subjects = ["Receipt", "Recovery", "Moderation"] as const;
const warning = "<p>Case intake and replies unavailable. "
  + "Do not enter any password, private key, "
  + "seed phrase or recovery secret.</p>";
const sampleSection = "<section><h2>Receipt inquiry · Open</h2><p>Synthetic case S-1 · Financial impact unknown</p><ol>"
  + "<li><time dateTime=\"2026-12-03T14:01:00Z\">2026-12-03T14:01:00Z</time> · Requester · Opened a receipt inquiry.</li>"
  + "<li><time dateTime=\"2026-12-03T14:02:00Z\">2026-12-03T14:02:00Z</time> · Support · Support requested reconciliation review.</li></ol>"
  + "<p>Response target unknown. Correction, compensation and payout each require separate evidence.</p></section>";
const recordedEntry = "<li>Requester recorded this synthetic example for this visit.</li>";
const correctedEntry = "<li>Requester corrected the synthetic record. The original entry is retained.</li>";
const escalatedEntry = "<li>Requester asked for independent assessment. Assignment unknown.</li>";

function hosts(node: ReactNode, type: string): Host[] {
  if (Array.isArray(node)) return node.flatMap(child => hosts(child as ReactNode, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [...(node.type === type ? [node] : []), ...hosts(node.props.children as ReactNode, type)];
}
function textOf(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(child => textOf(child as ReactNode)).join("");
  if (isValidElement<Record<string, unknown>>(node)) return textOf(node.props.children as ReactNode);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
}
function only(found: readonly Host[], label: string): Host {
  assert.equal(found.length, 1, "exactly one " + label);
  return found[0];
}
function handler(host: Host, name: string): (event?: unknown) => void {
  const value = host.props[name];
  assert.equal(typeof value, "function", name + " is wired");
  return value as (event?: unknown) => void;
}
// Like a browser, each step refuses a disabled or missing control.
function press(label: string): Step {
  return tree => {
    const button = only(hosts(tree, "button").filter(host => textOf(host) === label), label);
    assert.notEqual(button.props.disabled, true, label + " is enabled");
    handler(button, "onClick")();
  };
}
function choose(value: Subject): Step {
  return tree => {
    const select = only(hosts(tree, "select"), "category select");
    assert.ok(hosts(select, "option").some(option => textOf(option) === value), value + " is offered");
    handler(select, "onChange")({target: {value}});
  };
}
const submit: Step = tree => {
  const form = only(hosts(tree, "form"), "draft form");
  assert.notEqual(only(hosts(form, "button"), "submit button").props.disabled, true, "the submit button is enabled");
  let prevented = 0;
  handler(form, "onSubmit")({preventDefault: () => { prevented += 1; }});
  assert.equal(prevented, 1, "submitting never navigates away");
};
const openSample = press("View receipt inquiry");
const prepare = press("Prepare fixture case");
const viewLocal = press("View local case");
const append = press("Append fixture correction");
const escalate = press("Record fixture escalation");

function initial(props: Props = {}): string {
  return renderToStaticMarkup(createElement(CaseTrail, props));
}
/**
 * Markup after the given steps. The wrapper owns the CaseTrail hooks and runs one real handler per pass;
 * the server renderer applies such render-phase updates by rendering again before it writes markup.
 * `later` replaces the props once every step has run.
 */
function after(props: Props, steps: readonly Step[], later: Props = props): string {
  let done = 0;
  function Driver(): ReactElement {
    const tree = CaseTrail(done < steps.length ? props : later);
    if (done < steps.length) steps[done++](tree);
    return tree;
  }
  const html = renderToStaticMarkup(createElement(Driver));
  assert.equal(done, steps.length, "every step ran");
  return html;
}
// Every button in document order: [label, enabled].
function buttons(html: string): [string, boolean][] {
  return [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(match => [match[2], !match[1].includes("disabled=\"\"")]);
}
function form(selected: Subject, enabled = true): string {
  return "<form><label>Case category<select>"
    + subjects.map(value => "<option" + (value === selected ? " selected=\"\"" : "") + ">" + value + "</option>").join("")
    + "</select></label><p>Case summary · " + summaries[selected] + "</p><p>Financial impact unknown. Linked evidence unqualified.</p>"
    + "<button" + (enabled ? "" : " disabled=\"\"") + ">Record local example</button></form>";
}
function assertNoRecord(html: string): void {
  assert.doesNotMatch(html, /S-1|Receipt inquiry|Synthetic case|<time|<li>|<ol|Local case|View local case|Append fixture|Record fixture/);
}

test("the first render is closed and shows no record for any valid subject", () => {
  const closed = initial();
  assert.equal(closed, "<section class=\"card\"><h2>Fixture cases</h2>" + warning
    + "<button aria-expanded=\"false\">View receipt inquiry</button><button>Prepare fixture case</button>"
    + "<nav class=\"related\" aria-label=\"Related screens\"><a href=\"#activity\">Activity and receipts</a>"
    + "<a href=\"#account\">Account and recovery</a></nav></section>");
  assertNoRecord(closed);
  for (const initialSubject of subjects) {
    // The subject is private to the draft, so nothing about it shows before the user opens one.
    assert.equal(initial({initialSubject}), closed, initialSubject);
    assert.equal(after({initialSubject}, []), closed, "the step driver renders the same component");
  }
});

test("each valid subject opens its own draft and an omitted subject means Receipt", () => {
  for (const initialSubject of subjects) {
    const html = after({initialSubject}, [prepare]);
    assert.ok(html.includes(form(initialSubject)), initialSubject);
    for (const other of subjects) {
      assert.equal(html.includes(summaries[other]), other === initialSubject, initialSubject + " draft and " + other + " summary");
    }
    assertNoRecord(html);
  }
  const receipt = after({initialSubject: "Receipt"}, [prepare]);
  assert.equal(after({}, [prepare]), receipt);
  assert.equal(after({initialSubject: undefined}, [prepare]), receipt);
});

test("a recorded case keeps the category chosen in the draft", () => {
  for (const initialSubject of subjects) {
    for (const chosen of subjects) {
      const label = initialSubject + " to " + chosen;
      assert.ok(after({initialSubject}, [prepare, choose(chosen)]).includes(form(chosen)), label);
      const html = after({initialSubject}, [prepare, choose(chosen), submit]);
      assert.ok(html.includes("<section><h2 tabindex=\"-1\">" + chosen + " · Local case</h2><p>" + summaries[chosen]
        + "</p><ol aria-live=\"polite\">" + recordedEntry + "</ol>"), label);
      assert.ok(html.includes("<p>Delivery, assignment and financial outcome unknown.</p>"), label);
      assert.doesNotMatch(html, /<form|<select/, "the draft closes once recorded");
      // One local case per visit: the prepare action gives way to viewing the record.
      assert.deepEqual(buttons(html), [["View receipt inquiry", true], ["View local case", true],
        ["Append fixture correction", true], ["Record fixture escalation", true]], label);
    }
  }
});

test("the sample case is labelled synthetic and leaves unknown facts unknown", () => {
  const html = after({}, [openSample]);
  assert.ok(html.includes("<button aria-expanded=\"true\">View receipt inquiry</button>"));
  assert.ok(html.includes(sampleSection));
  // The reference never appears without its synthetic label.
  assert.equal(html.split("S-1").length, 2);
  assert.equal(html.split("Synthetic case S-1 · Financial impact unknown").length, 2);
  assert.doesNotMatch(html, /\b(?:resolved|approved|refunded|paid|confirmed|verified|safe|guaranteed)\b/i);
  assert.equal(after({}, [openSample, openSample]), initial(), "a second press closes the sample completely");
});

test("the sample and the local case are never shown together", () => {
  const local = after({}, [prepare, submit]);
  assert.doesNotMatch(local, /S-1|Synthetic case|<time/);
  const sample = after({}, [prepare, submit, openSample]);
  assert.ok(sample.includes(sampleSection));
  assert.doesNotMatch(sample, / · Local case|recorded this synthetic example|Append fixture|Record fixture/);
  assert.equal(after({}, [prepare, submit, openSample, viewLocal]), local, "the local record survives a look at the sample");
  // Reading the sample keeps an open draft; recording that draft then replaces the sample.
  const reading = after({}, [prepare, choose("Recovery"), openSample]);
  assert.ok(reading.includes(form("Recovery")) && reading.includes(sampleSection));
  assert.equal(after({}, [prepare, choose("Recovery"), openSample, submit]), after({initialSubject: "Recovery"}, [prepare, submit]));
});

test("corrections and escalations append once and never rewrite the record", () => {
  const actions = (html: string) => buttons(html).slice(2);
  const corrected = after({}, [prepare, submit, append]);
  assert.ok(corrected.includes("<ol aria-live=\"polite\">" + recordedEntry + correctedEntry + "</ol>"));
  assert.deepEqual(actions(corrected), [["Append fixture correction", false], ["Record fixture escalation", true]]);
  const both = after({}, [prepare, submit, append, escalate]);
  assert.ok(both.includes("<ol aria-live=\"polite\">" + recordedEntry + correctedEntry + escalatedEntry + "</ol>"));
  assert.deepEqual(actions(both), [["Append fixture correction", false], ["Record fixture escalation", false]]);
  const escalated = after({}, [prepare, submit, escalate]);
  assert.ok(escalated.includes("<ol aria-live=\"polite\">" + recordedEntry + escalatedEntry + "</ol>"));
  assert.deepEqual(actions(escalated), [["Append fixture correction", false], ["Record fixture escalation", false]]);
  assert.throws(() => after({}, [prepare, submit, escalate, append]), /Append fixture correction is enabled/);
});

test("an unavailable service reveals no record and accepts none", () => {
  for (const initialSubject of subjects) {
    const props = {initialSubject, available: false};
    const closed = initial(props);
    assert.ok(closed.includes(warning));
    assertNoRecord(closed);
    // The closed panel holds no write action, so it reads the same either way.
    assert.equal(closed, initial({initialSubject, available: true}));
    const draft = after(props, [prepare]);
    assert.ok(draft.includes(form(initialSubject, false)), initialSubject);
    assertNoRecord(draft);
    assert.throws(() => after(props, [prepare, submit]), /the submit button is enabled/);
  }
  // The bundled sample stays readable on request, with the same labels.
  const sample = after({available: false}, [openSample]);
  assert.equal(sample, after({available: true}, [openSample]));
  assert.deepEqual(buttons(sample), [["View receipt inquiry", true], ["Prepare fixture case", true]]);
});

test("losing availability keeps the local record but disables its actions", () => {
  for (const [steps, entries] of [
    [[prepare, submit], recordedEntry],
    [[prepare, submit, append], recordedEntry + correctedEntry],
  ] as const) {
    const html = after({available: true}, steps, {available: false});
    assert.ok(html.includes("<ol aria-live=\"polite\">" + entries + "</ol>"));
    assert.deepEqual(buttons(html), [["View receipt inquiry", true], ["View local case", true],
      ["Append fixture correction", false], ["Record fixture escalation", false]]);
  }
});

test("every state keeps the secret warning and offers no free-text entry", () => {
  const paths: readonly (readonly Step[])[] = [[], [openSample], [prepare], [prepare, openSample], [prepare, submit],
    [prepare, submit, openSample], [prepare, submit, append], [prepare, submit, append, escalate]];
  for (const [index, steps] of paths.entries()) {
    const html = after({}, steps);
    assert.equal(html.split(warning).length, 2, "path " + index);
    assert.doesNotMatch(html, /<input|<textarea|contenteditable|type="password"/i, "path " + index);
  }
});
