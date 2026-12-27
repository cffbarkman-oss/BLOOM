import assert from "node:assert/strict";
import { test } from "node:test";
import { domainToASCII } from "node:url";
import fc from "fast-check";
import {
  conservativeContentDecision, InMemoryCommunityRepository, loadChatPolicy, PostingService, sanitize,
  type CommunityRecord, type MarkupNode,
} from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

// Synthetic names only; none is looked up. A host name can end in an internationalized label,
// written in its own script or in the ASCII form that browsers also accept ("xn--..."), and many
// scripts write vowels as marks. Each of these names is a bare domain and must wait for review.
const HOLD = { decision: "hold", reasons: ["Q04 link safety unavailable"] };
const nodes = (text: string): MarkupNode[] => [{ kind: "text", text }];
const decide = (text: string) => conservativeContentDecision(nodes(text)).decision;
function held(text: string): void { assert.deepEqual(conservativeContentDecision(nodes(text)), HOLD, JSON.stringify(text)); }
function allowed(text: string): void { assert.equal(decide(text), "allow", JSON.stringify(text)); }

/** Ten internationalized top-level labels with their ASCII form. */
const TLDS = [
  ["рф", "xn--p1ai"], ["укр", "xn--j1amh"], ["ελ", "xn--qxam"], ["გე", "xn--node"], ["中国", "xn--fiqs8s"],
  ["香港", "xn--j6w193g"], ["한국", "xn--3e0b707e"], ["ไทย", "xn--o3cw4h"], ["موقع", "xn--4gbrim"], ["भारत", "xn--h2brj9c"],
] as const;

/** Fourteen names in as many scripts, each ending in a mark. */
const VOWEL_SIGN_DOMAINS = [
  "डेटा.com", "বাংলা.com", "ગુજરાતી.com", "ਪੰਜਾਬੀ.com", "ଗାଡ଼ି.com", "தமிழ்.com", "తెలుగు.com",
  "ಸುದ್ದಿ.com", "കേരളം.com", "ලංකා.com", "ที่นี่.com", "ຂ່າວດີ.com", "မြန်မာ.com", "កម្ពុជា.com",
];

const REMOVED = ["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff", "\u00ad", "\ufe0f", "\u034f"];
const fullWidth = (text: string) => text.replace(/[!-~]/g, char => String.fromCharCode(char.charCodeAt(0) + 0xfee0));

/** Where a name usually stands. */
const PLACES: readonly ((name: string) => string)[] = [
  name => name, name => name + "/claim", name => name + "/claim?a=1#b", name => name + ":8080", name => name + ":8080/claim", name => "(" + name + ")",
  name => "[" + name + "]", name => "<" + name + ">", name => '"' + name + '"', name => name + ".", name => name + "./claim", name => name + "!",
  name => "go to " + name + " now", name => "one\n" + name + "\ntwo", name => "me@" + name,
];
/** With a subdomain that is no name itself. The text "drop.claim" is held whatever follows it. */
const SUBDOMAIN = "drop.7.";

test("synthetic: the ASCII form of an internationalized ending is held in every usual spelling", () => {
  assert.equal(TLDS.length, 10);
  // Only the ending may cause the hold: with an incomplete one, the same text is allowed.
  for (const place of PLACES) for (const before of ["evil.", "EVIL.", "Evil.", SUBDOMAIN]) allowed(place(before + "xn--"));
  for (const [unicode, ascii] of TLDS) {
    assert.equal(domainToASCII("evil." + unicode), "evil." + ascii, "the two forms are one name");
    held("evil." + unicode);
    for (const name of ["evil." + ascii, "evil." + ascii.toUpperCase(), "EVIL." + ascii.replace("x", "X"), "Evil." + ascii.replace("n", "N"),
      SUBDOMAIN + ascii, SUBDOMAIN + ascii.toUpperCase(), SUBDOMAIN + ascii.replace("x", "X"), SUBDOMAIN + ascii.replace("n", "N")]) {
      for (const place of PLACES) held(place(name));
      // The dot is what makes it a name.
      allowed(name.replaceAll(".", " "));
    }
    held("xn--e1afmkfd." + ascii);
    held("пример." + ascii);
    held("7." + ascii);
  }
});

test("synthetic: an ASCII form is held when split up or disguised", () => {
  for (const [, ascii] of TLDS) for (const name of ["evil." + ascii, "EVIL." + ascii.toUpperCase()]) {
    for (let at = 1; at < name.length; at++) {
      const head = name.slice(0, at), tail = name.slice(at);
      for (const kind of ["text", "strong", "emphasis", "code"] as const) {
        assert.deepEqual(conservativeContentDecision([{ kind: "text", text: head }, { kind, text: tail }]), HOLD, head + "|" + tail);
      }
      for (const sign of REMOVED) held(head + sign + tail);
      // Marks that fold into no letter: an enclosing circle, a stroke.
      for (const mark of ["\u20dd", "\u0335", "\u0489"]) held(head + mark + tail);
    }
    for (const dot of ["\u3002", "\uff0e", "\uff61", "\u2024"]) held(name.replace(".", dot));
    held(fullWidth(name));
    held(name.replace("--", "\uff0d\ufe63"));
    held([...name].join("\u00ad"));
  }
  // The same through the markup parser.
  for (const text of ["evil.**xn--**p1ai", "evil*.xn*--p1ai/claim", "`evil`.xn--p1ai", "evil.x\u200dn--p1ai", "ｅｖｉｌ。ｘｎ－－ｐ１ａｉ"]) {
    assert.deepEqual(conservativeContentDecision(sanitize(text)), HOLD, text);
  }
});

test("synthetic: an ASCII ending obeys the limits of a host label", () => {
  for (const tail of ["a", "7", "a-b", "a--b", "a".repeat(59), "a-".repeat(29) + "a"]) held("evil.xn--" + tail);
  for (const tail of ["", "-", "a-", "a".repeat(60), "a-".repeat(29), "é", "aé", "рф"]) allowed("evil.xn--" + tail);
  for (const text of ["xn--", "xn--p1ai", "XN--P1AI", ".xn--p1ai", "-.xn--p1ai", "evil-.xn--p1ai", "evil..xn--p1ai", "evil. xn--p1ai", "evil.xn-p1ai", "evil.xm--p1ai", "evil.axn--p1ai1"]) allowed(text);
  // The name before the dot keeps its own limit.
  held("a".repeat(63) + ".xn--p1ai");
  allowed("a".repeat(64) + ".xn--p1ai");
});

test("synthetic: a name written with vowel signs is held", () => {
  assert.equal(VOWEL_SIGN_DOMAINS.length, 14);
  for (const name of VOWEL_SIGN_DOMAINS) {
    const [label] = name.split(".") as [string];
    assert.match(label.normalize("NFKC"), /\p{M}$/u, "a mark stands before the dot: " + name);
    for (const text of [name, "drop." + name, name + "/claim", name + ":8080", "(" + name + ")", name + ".", "go to " + name + " now",
      name.normalize("NFD"), name.replace(".", "\u3002"), name.replace(".", "\u200d."), label + ".xn--p1ai", label + "." + label]) held(text);
    assert.deepEqual(conservativeContentDecision([{ kind: "strong", text: label }, { kind: "text", text: ".com" }]), HOLD);
    allowed(label);
    allowed(label + " com");
    allowed(label + ". com");
  }
  // The ending itself has vowel signs, also where one letter stands before the first of them.
  for (const ending of ["भारत", "ভারত", "భారత్", "ലങ്കാ", "ලංකා", "বাংলা", "कॉम", "नेट", "संगठन", "ഭാരതം", "இலங்கை"]) {
    held("evil." + ending);
    held("evil." + ending + "/claim");
    held("डेटा." + ending);
  }
});

test("synthetic: a mark hides no name, and may still end one", () => {
  for (const name of ["evil.com", "drop.evil.com/claim", "evil.рф", "evil.中国"]) {
    for (let at = 0; at <= name.length; at++) for (const mark of ["\u20dd", "\u0489", "\u093f", "\u20dd".repeat(40), "\u0335".repeat(200)]) {
      held(name.slice(0, at) + mark + name.slice(at));
    }
  }
  // Without the mark, "evil.com2" and "evil.com-x" are no names.
  for (const text of ["evil.com\u20dd2", "evil.com\u20dd-x", "evil.xn--p1ai\u20dd-", "evil.xn--p1ai\u20ddé"]) held(text);
  for (const text of ["evil.com2", "evil.com-x", "evil.xn--p1ai-", "evil.xn--p1aié"]) allowed(text);
});

test("synthetic: ordinary text stays allowed", () => {
  for (const text of [
    "e.g.", "e.g. the curve, i.e. before graduation", "3.5", "bought at 3.5 and sold at 4", "wait...what", "1.2.3.4", "xn--p1ai", "evil.xn--",
    "evil.com-", "evil.com2", "a.b.c1", "a.m. or p.m.?", "U.S. hours", "Thanks.\nSee you tomorrow", "v1.2 is out",
    // Abbreviations with vowel signs, followed by a space or built from single letters.
    "डॉ. राम", "रु. 500", "पी. एम. मोदी", "कि.मी. दूर", "बी.जे.पी. नेता", "ডা. রহমান", "డా. రావు", "திரு. குமார்", "இ.ஆ.ப. அதிகாரி",
    "พ.ศ. 2569", "น.ส. มาลี", "ดร. สมชาย", "ที่นี่ ราคา 3.5", "नमस्ते। आप कैसे हैं?", "1\ufe0f\u20e3. Buy 2\ufe0f\u20e3. Hold", "cafe\u0301. Then home",
  ]) allowed(text);
  // A dot between two words is held in every script.
  for (const text of ["end.Start", "नमस्ते.आप", "पी.एम."]) held(text);
  // Numeric hosts in unusual notation are not part of this rule. Allowed never means safe.
  for (const text of ["2130706433/x", "0x7f.1/x", "[::1]/x"]) allowed(text);
});

test("synthetic: a structured link never excuses an internationalized name", () => {
  const hosts = ["docs.example"], decision = (text: string) => conservativeContentDecision(sanitize(text, hosts), true);
  assert.equal(decision("[the docs](https://docs.example/start)").decision, "allow");
  for (const text of ["[evil.xn--p1ai](https://docs.example/start)", "[the docs](https://docs.example/start) or evil.xn--p1ai",
    "evil.[xn--p1ai](https://docs.example/start)", "[डेटा.com](https://docs.example/start)"]) assert.deepEqual(decision(text), HOLD, text);
});

test("synthetic: a held name is never posted", () => {
  const repository = new InMemoryCommunityRepository<CommunityRecord>(() => new Date(f.now * 1000).toISOString());
  const service = new PostingService(repository, () => f.now, loadChatPolicy()), author = f.actor("synthetic-author");
  const post = (idempotencyKey: string, text: string) =>
    service.post(author, { projectId: f.project, kind: "chat", text, source: { origin: "bark" }, idempotencyKey });
  ["claim at evil.xn--p1ai", "claim at EVIL.**XN--P1AI**/x", "claim at डेटा.com"].forEach((text, i) =>
    assert.throws(() => post("synthetic-held-" + i, text), /link safety unavailable/, text));
  assert.equal(repository.all().length, 0);
  assert.equal(post("synthetic-allowed", "डॉ. राम says gm").content[0]?.text, "डॉ. राम says gm");
  assert.equal(repository.all().length, 1);
});

test("synthetic: only text with loose marks is read a second time", () => {
  const native = RegExp.prototype.test;
  const reads = (text: string): string[] => {
    const seen: string[] = [];
    RegExp.prototype.test = function (this: RegExp, input: string) { seen.push(input); return native.call(this, input); };
    try { conservativeContentDecision(nodes(text)); } finally { RegExp.prototype.test = native; }
    return seen;
  };
  for (const text of ["plain words", "e.g. 3.5", "привет", "cafe\u0301"]) assert.deepEqual(reads(text), Array(3).fill(text.normalize("NFKC")));
  assert.deepEqual(reads("डॉ. राम"), [...Array(3).fill("डॉ. राम"), "ड. रम"]);
});

// The rule once more, read label by label instead of by one expression.
function namesHost(text: string): boolean {
  const chars = [...text], inLabel = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}-]/u.test(char);
  const label = (part: readonly string[]) => part.length > 0 && part.length < 64 && part[0] !== "-" && part[part.length - 1] !== "-";
  return chars.some((char, dot) => {
    let from = dot, to = dot + 1;
    if (char !== ".") return false;
    while (inLabel(chars[from - 1])) from--;
    while (inLabel(chars[to])) to++;
    const last = chars.slice(dot + 1, to);
    return label(chars.slice(from, dot)) && label(last) && last.length > 1 && (last.every(part => /\p{L}/u.test(part)) ||
      (last.slice(0, 4).join("").toLowerCase() === "xn--" && last.every(part => /[a-z0-9-]/i.test(part))));
  });
}

test("property: the decision equals the label rule with or without marks", () => {
  const part = fc.constantFrom("a", "Z", "x", "n", "N", "xn--", "XN--", "xn--p1ai", "-", "--", ".", "1", "com", "é", "ट", "टा", "भारत", "рф", "中",
    "\u20dd", "\u093f", "e\u0301", " ", "_", "a".repeat(58), "a".repeat(63), "\u20dd".repeat(40));
  const seen = { hold: 0, allow: 0, ascii: 0, marks: 0 };
  const side = fc.array(part, { minLength: 1, maxLength: 4 }).map(parts => parts.join(""));
  fc.assert(fc.property(side, fc.constantFrom(".", ".", ".", ". ", ""), side, (before, between, after) => {
    const text = before + between + after, visible = text.normalize("NFKC"), bare = visible.replace(/\p{M}/gu, "");
    const expected = namesHost(visible) || namesHost(bare) ? "hold" : "allow";
    assert.equal(decide(text), expected, JSON.stringify(text));
    seen[expected]++;
    if (expected === "hold" && !namesHost(visible.replace(/xn--/gi, "1--"))) seen.ascii++;
    if (expected === "hold" && !namesHost(visible)) seen.marks++;
  }), { seed: 20261227, numRuns: 20_000 });
  assert.ok(seen.hold > 2_000 && seen.allow > 2_000 && seen.ascii > 200 && seen.marks > 200, "every branch is covered: " + JSON.stringify(seen));
});
