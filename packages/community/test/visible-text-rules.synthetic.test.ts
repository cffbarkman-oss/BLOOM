import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import {
  CommunityQueries, CreatorContent, FileCommunityRepository, InMemoryCommunityRepository, ModerationService, PostingService, PreferenceStore,
  SocialBackend, SocialService,
  assessAbuse, communityPostId, comparableText, hiddenTextReason, loadChatPolicy, sanitize, textReadings,
  type AbusePolicy, type AbusePrior, type CommunityRecord, type ContentPolicy, type MarkupNode, type PostKind, type SocialRecord,
} from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";
import { abuseCorpus as corpus } from "./fixtures/abuse.synthetic.js";

// Synthetic text only. Invisible characters are always written as escapes.
const ZWJ = "\u200d", ZWNJ = "\u200c", FILLER = "\u3164", VS16 = "\ufe0f";
const ENGLAND = "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}";
const SCOTLAND = "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}";
const NOTHING = "No visible text", STRAY = "Invisible character outside emoji and script spelling";
const REMOVED = "Announcement removed by moderation";

/** Every one of these passes sanitize() and String.trim(), and a reader sees nothing. */
const LISTED: readonly (readonly [string, string])[] = [
  ["combining grapheme joiner", "\u034f"], ["Hangul choseong filler", "\u115f"], ["Hangul jungseong filler", "\u1160"],
  ["Khmer inherent vowel AQ", "\u17b4"], ["Khmer inherent vowel AA", "\u17b5"],
  ["Mongolian variation selector one", "\u180b"], ["Mongolian variation selector two", "\u180c"],
  ["Mongolian variation selector three", "\u180d"], ["Mongolian variation selector four", "\u180f"],
  ["zero-width non-joiner", ZWNJ], ["zero-width joiner", ZWJ], ["blank Braille cell", "\u2800"],
  ["Hangul filler", FILLER], ["half-width Hangul filler", "\uffa0"],
];
/** The whole refused set, written out, so that a change of a pattern or of the engine fails here. */
const DRAWS_NOTHING: readonly (readonly [number, number])[] = [
  [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200f],
  [0x202a, 0x202e], [0x2060, 0x206f], [0x2800, 0x2800], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0],
  [0xfff0, 0xfffb], [0x1bca0, 0x1bca3], [0x1d159, 0x1d159], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
];

const author = f.actor("synthetic-author");
const creator = f.actor("synthetic-creator", [{ role: "creator", projectId: f.project }]);
const staff = f.actor("synthetic-staff", [{ role: "bark-moderator" }]);
const viewer = f.actor("synthetic-viewer");
const nodes = (text: string): MarkupNode[] => [{ kind: "text", text }];
const iso = (now: number) => new Date(now * 1000).toISOString();
const refused = (reason: string, code = "denied") => ({ name: "PostingDenied", code, reasons: [reason] });
const input = (key: string, text: string, kind: PostKind = "chat") =>
  ({ projectId: f.project, kind, text, source: { origin: "bark" as const }, idempotencyKey: key });
const escaped = (text: string) => JSON.stringify(text).replace(/[^\x20-\x7e]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

const abusePolicy: AbusePolicy = {
  synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 30, massMentionMin: 3, addressEdgeLength: 5,
  shortenerHosts: [corpus.shortenerHost], protectedHosts: [corpus.protectedHost],
  roomMax: 100, newAccountSeconds: 1, newAccountMax: 100, slowModeSeconds: 1,
};
const signals = (text: string, prior: readonly string[] = []) => assessAbuse({
  now: 1000, authorId: "synthetic-author", accountCreatedAt: 100, room: false, content: nodes(text),
  prior: prior.map((value): AbusePrior => ({ authorId: "synthetic-peer", at: 998, accountCreatedAt: 100, content: nodes(value) })),
}, abusePolicy).reasons;

function setup(options: { abuse?: boolean; content?: ContentPolicy; hosts?: readonly string[] } = {}) {
  const host = { now: f.now };
  const clock = () => host.now;
  const repo = new InMemoryCommunityRepository<CommunityRecord>(() => iso(host.now));
  const preferences = PreferenceStore.memory(() => iso(host.now));
  const policy = { ...loadChatPolicy(), maxPostsPerWindow: 1000, allowedHosts: options.hosts ?? [] };
  const posting = new PostingService(repo, clock, policy, options.content, options.abuse ? { policy: abusePolicy, preferences } : undefined);
  return { host, repo, posting, queries: new CommunityQueries(repo, preferences), moderation: new ModerationService(repo, clock) };
}

test("each of the 14 listed characters alone is refused, and so is a mix", () => {
  assert.equal(new Set(LISTED.map(([, char]) => char)).size, 14);
  const s = setup();
  const texts = [...LISTED.map(([, char]) => char), LISTED.map(([, char]) => char).join(""), " " + FILLER + "\n\u2800\t", "**" + FILLER + "** `" + ZWJ + "`",
    VS16, "\u206a", "\u{1d159}", "\u{e0020}"];
  for (const text of texts) {
    assert.notEqual(text.trim(), "", "the older blank check does not see " + escaped(text));
    assert.doesNotThrow(() => sanitize(text), "nor does the sanitiser");
    assert.throws(() => s.posting.post(author, input("blank", text)), refused(NOTHING), escaped(text));
    assert.throws(() => s.posting.post(creator, input("blank", text, "announcement")), refused(NOTHING), escaped(text));
    assert.throws(() => s.posting.checkAnnouncement(creator, input("blank", text, "announcement")), refused(NOTHING), escaped(text));
  }
  assert.deepEqual(s.repo.all(), []);
  // The character is refused, not the key: the same key takes a readable text.
  assert.equal(s.posting.post(author, input("blank", "Synthetic text")).kind, "chat");
});

test("the refused set is exactly the characters that draw nothing", () => {
  const hidden = (code: number) => DRAWS_NOTHING.some(([first, last]) => code >= first && code <= last);
  let chunk = "x";
  for (let code = 0; code < 0x110000; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const char = String.fromCodePoint(code);
    if (!hidden(code)) chunk += char + "\n"; // One line each, so that no character leans on the next.
    else if (hiddenTextReason(nodes(char)) !== NOTHING || hiddenTextReason(nodes("BO" + char + "NK")) !== STRAY) assert.fail("accepted U+" + code.toString(16));
    if (chunk.length > 8192 || code === 0x10ffff) {
      assert.equal(hiddenTextReason(nodes(chunk)), null, "refused before U+" + code.toString(16));
      chunk = "x";
    }
  }
});

test("a link needs a label that a reader can see", () => {
  const s = setup({ hosts: ["docs.example"], content: { decide: () => ({ decision: "allow", reasons: ["synthetic policy fixture"] }) } });
  for (const label of [FILLER, " ", ZWNJ, "\u2800\u2800"]) {
    assert.throws(() => s.posting.post(author, input("link", "سلام[" + label + "](https://docs.example/start)دنیا")), refused(NOTHING), escaped(label));
  }
  assert.equal(s.posting.post(author, input("link", "سلام [راهنما](https://docs.example/start)")).content[1]?.kind, "link");
});

/** Samples with what makes each one a trap: the invisible characters that its spelling needs. */
const SAMPLES: readonly (readonly [string, string])[] = [
  ["family emoji", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}\u200d\u{1f466} family"],
  ["tone and profession", "\u{1f469}\u{1f3fd}\u200d\u{1f680} \u{1f9d1}\u{1f3ff}\u200d\u2695\ufe0f \u{1f575}\ufe0f\u200d\u2642\ufe0f"],
  ["heart, text style and keycaps", "\u2764\ufe0f \u2764\ufe0f\u200d\u{1f525} \u2764\ufe0e 1\ufe0f\u20e3 #\ufe0f\u20e3"],
  ["letter flags", "\u{1f1e9}\u{1f1ea} \u{1f1ee}\u{1f1f7} \u{1f1f0}\u{1f1f7}"],
  ["joined flags", "\u{1f3f3}\ufe0f\u200d\u{1f308} \u{1f3f4}\u200d\u2620\ufe0f"],
  ["tag flags", ENGLAND + SCOTLAND + " \u{1f3f4}\u{e0067}\u{e0062}\u{e0077}\u{e006c}\u{e0073}\u{e007f}"],
  ["Persian", "می\u200cخواهم کتاب\u200cها را بخوانم، ۲۴\u200cساعته"],
  ["Persian plural of a Latin word", "قیمت NFT\u200cها و ه\u200d.ش"],
  ["Hindi", "क्\u200dष और क्\u200cष, नमस्ते दुनिया"],
  ["Bengali, Malayalam and Sinhala", "র\u200d্যাব ന്\u200d ශ්\u200dරී"],
  ["Korean", "안녕하세요 비트코인"],
  ["Korean letters", "\u1112\u1161\u11ab \u1112\u1160 \u115f\u1161 \u115f\u1160\u11ab"],
  ["Khmer", "សួស្តី ប៊\u200cី ក\u17b4"],
  ["Mongolian", "ᠮᠣᠩᠭᠣᠯ ᠪᠢ\u180bᠴᠢᠭ ᠠ\u180b\u200d"],
  ["Japanese name variant", "葛\u{e0100}城市 辻\u{e0101}"],
  ["Braille", "⠃⠁⠗⠅\u2800⠃⠥⠽\n\u2800\u2800⣠⣤\n\u2800\u2800\u2800\n\u2800⠿"],
];

test("emoji, flags and script spellings are accepted and stored as written", () => {
  const s = setup();
  for (const [name, text] of SAMPLES) for (const [who, kind] of [[author, "chat"], [creator, "announcement"]] as const) {
    const post = s.posting.post(who, input(name.replaceAll(/[ ,]+/g, "-"), text, kind));
    assert.equal(post.content.map(node => node.text).join(""), text, name);
    const stored = s.repo.get(post.id);
    assert.equal(stored?.kind === "post" && stored.original, text, name);
  }
  assert.equal(s.queries.chat(viewer, f.project, { limit: 100 }).items.length, SAMPLES.length);
  // The same invisible characters do nothing for Latin letters, and are refused there.
  const used = new Set(SAMPLES.flatMap(([, text]) => [...text].filter(char => hiddenTextReason(nodes(char)) === NOTHING && char.trim())));
  assert.ok(used.size >= 18, "the samples use many of them: " + used.size);
  for (const char of used) assert.throws(() => s.posting.post(author, input("stray", "bark" + char + "coin")), refused(STRAY), escaped(char));
});

test("recommended emoji sequences are all accepted", () => {
  const recommended = new RegExp("^\\p{RGI_Emoji}$", "v"); // The engine's own list, not the rule under test.
  const people = ["\u{1f468}", "\u{1f469}", "\u{1f9d1}"], tones = ["", "\u{1f3fb}", "\u{1f3ff}"];
  const signs = ["\u2640\ufe0f", "\u2642\ufe0f", "\u2695\ufe0f", "\u2708\ufe0f", "\u{1f33e}", "\u{1f4bb}", "\u{1f680}", "\u{1f9af}", "\u{1f9b0}", "\u{1f9b3}", "\u{1f91d}\u200d\u{1f9d1}"];
  let joined = 0;
  for (let code = 0x23; code < 0x1fb00; code++) {
    const char = String.fromCodePoint(code);
    if (!/\p{Emoji}/u.test(char)) continue;
    for (const end of ["", VS16, VS16 + "\u20e3", ...tones.slice(1), ...signs.flatMap(sign => tones.map(tone => tone + ZWJ + sign)), VS16 + ZWJ + signs[0], VS16 + ZWJ + signs[1]]) {
      if (!recommended.test(char + end)) continue;
      assert.equal(hiddenTextReason(nodes("gm " + char + end + " bark")), null, escaped(char + end));
      if (end.includes(ZWJ)) joined++;
    }
  }
  for (const a of people) for (const b of people) for (const child of ["\u{1f466}", "\u{1f467}"]) for (const text of [[a, b, child], [a, b, child, child]]) {
    if (recommended.test(text.join(ZWJ))) { joined++; assert.equal(hiddenTextReason(nodes(text.join(ZWJ))), null); }
  }
  assert.ok(joined > 150, "joined sequences are covered: " + joined);
});

test("invisible characters next to a valid sequence are still refused", () => {
  const s = setup();
  for (const text of [
    "bark" + ZWJ + "coin", "bark" + FILLER + "coin", "bark " + ZWNJ + " coin", "bark" + VS16, "bark\u2800coin", "bark\u17b5", "bark\u{e0061}\u{e0062}",
    "\u{1f468}" + ZWJ, ZWJ + "\u{1f468}", "\u{1f468}" + ZWJ + ZWJ + "\u{1f469}", "\u{1f468}" + ZWJ + "x", "\u2764" + VS16 + VS16, // broken emoji
    "1" + VS16, "1" + VS16 + "000", "\u{1f1e9}" + VS16, "5\u{e0100}", // a digit or flag letter with a selector
    "\u{1f3f4}\u{e0070}\u{e0061}\u{e0079}\u{e007f}", ENGLAND.slice(0, -2), ENGLAND + "\u{e007f}", // tags that spell no flag
    "می" + ZWNJ + ZWNJ + "روم", "می " + ZWNJ + " روم", "می" + ZWJ + ZWNJ + "روم", "،" + ZWNJ + " ", "می" + VS16, "می\u034f", // Persian
    "한" + FILLER, "한\u115f국", "\u1160\u1161", "가\uffa0", "\u115f\u1160 한", // Korean fillers with no letter to fill
    "ᠮ\u180b\u180c", "ᠮ᠂\u180b", "a\u180b", "ក្\u17b4", "漢\u{e0100}\u{e0101}", "bark\u2800 x ⠃", "⠃ x\u2800y", "क्\u034fष",
  ]) {
    assert.throws(() => s.posting.post(author, input("stray", text)), refused(STRAY), escaped(text));
  }
  // Markup does not split the text: the joiner between two nodes is judged with its neighbours.
  assert.throws(() => s.posting.post(author, input("stray", "bark**" + ZWJ + "**coin")), refused(STRAY));
  assert.equal(hiddenTextReason([{ kind: "text", text: "می" }, { kind: "strong", text: ZWNJ + "روم" }]), null);
  assert.deepEqual(s.repo.all(), []);
});

test("a mention split by a joiner is held like @everyone", () => {
  const split = "gm @e" + ZWJ + "veryone";
  assert.deepEqual(signals("gm @everyone"), ["mass-mention"]);
  for (const text of [split, "gm @every" + FILLER + "one", "gm @h\u2060ere", "gm ＠everyone", "gm @ＥＶＥＲＹｏｎｅ", "gm @\u034feveryone" + VS16,
    "gm" + FILLER + "@everyone", "gm" + ZWJ + "@everyone", "gm\u2800@here", // a filler is a gap, so this is a mention as well
    "@one" + ZWNJ + "@two" + ZWNJ + "@three", "@o" + ZWJ + "ne @t" + ZWJ + "wo @t" + ZWJ + "hree"]) {
    assert.deepEqual(signals(text), ["mass-mention"], escaped(text));
  }
  for (const text of ["gm @every", "@one @two", "gm every" + ZWJ + "one", "name@here" + ZWJ + "after.invalid"]) assert.ok(!signals(text).includes("mass-mention"), escaped(text));

  // The social service holds both alike: nobody reads the post, and its text stays as written.
  const records = new InMemoryCommunityRepository<SocialRecord>(() => iso(f.now));
  const social = new SocialService(records, () => f.now, { allowedHosts: [], abuse: abusePolicy });
  for (const actor of [author, viewer]) social.upsertProfile(actor, { handle: actor.principalId.replace("-", "_"), displayName: "Synthetic person",
    bio: "Synthetic profile", privacy: { visibility: "public" } });
  const publish = (text: string) => social.publish(author, { kind: "ruff", text, link: { kind: "asset", id: "synthetic-thread" }, visibility: "public" });
  const shown = publish("gm every one");
  for (const text of ["gm @everyone", split]) {
    const held = publish(text);
    assert.equal(social.post(viewer, held.id), null, escaped(text));
    assert.deepEqual(held.content, nodes(text));
    assert.deepEqual(social.ownAbuseHolds(author).find(item => item.postId === held.id)?.evidence.assessment.reasons, ["mass-mention"]);
  }
  assert.deepEqual(social.feed(viewer, "asset", "synthetic-thread").items, [shown]);
  assert.deepEqual(records.all().flatMap(record => record.kind === "post" ? [record.original] : []), ["gm every one", "gm @everyone", split]);
});

test("project chat refuses the split mention and holds the folded one without rewriting it", () => {
  const s = setup({ abuse: true });
  assert.throws(() => s.posting.post(author, input("split", "gm @e" + ZWJ + "veryone")), refused(STRAY));
  assert.deepEqual(s.repo.all(), [], "a refusal leaves no record and no evidence");
  const texts = ["gm @everyone", "gm ＠ｅveryone می" + ZWNJ + "روم"];
  const held = texts.map((text, i) => { s.host.now += 2; return s.posting.post(author, input("held-" + i, text)); });
  held.forEach((post, i) => {
    const stored = s.repo.get(post.id);
    assert.ok(stored?.kind === "post");
    assert.deepEqual(stored.abuse?.assessment.reasons, ["mass-mention"]);
    assert.equal(stored.original, texts[i]);
    assert.deepEqual(stored.post.content, nodes(texts[i]!));
  });
  // Held is held: in no public view, but its author sees the hold.
  assert.deepEqual(s.queries.chat(viewer, f.project).items, []);
  assert.deepEqual(s.queries.chat(author, f.project).items, []);
  assert.equal(s.queries.ownAbuseHolds(author, f.project).length, 2);
  s.host.now += 2;
  assert.equal(s.posting.post(author, input("plain", "gm every one")).id, s.queries.chat(viewer, f.project).items[0]?.id);
});

test("addresses, repeats and host names are compared without their invisible characters", () => {
  const hide = (text: string, char: string) => text.slice(0, 9) + char + text.slice(9);
  const wide = (text: string) => text.replace(/[!-~]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  for (const change of [(t: string) => hide(t, ZWJ), (t: string) => hide(t, FILLER), (t: string) => hide(t, "\u2800"), wide, (t: string) => "to" + FILLER + t, (t: string) => "to" + ZWNJ + t]) {
    assert.deepEqual(signals(change(corpus.similarAddress), [corpus.address]), ["address-poisoning"], escaped(change(corpus.similarAddress)));
    assert.deepEqual(signals("send " + corpus.similarAddress, [change(corpus.address)]), ["address-poisoning"]);
    // An address is no imitation of itself, however it is written.
    assert.deepEqual(signals("send " + corpus.address, [change(corpus.address)]), []);
    assert.deepEqual(signals(change(corpus.address) + " again", [corpus.address]), []);
    assert.deepEqual(signals(change(corpus.otherAddress), [corpus.address]), []);
  }
  for (const text of ["SYNTHETIC community" + FILLER + "update", "synthetic com" + ZWJ + "munity update\u2800", "ｓynthetic  community\nupdate"]) {
    assert.deepEqual(signals(text, [corpus.repeat]), ["repeated-content"], escaped(text));
    assert.deepEqual(signals(corpus.repeat, [text]), ["repeated-content"], escaped(text));
  }
  assert.deepEqual(signals("synthetic community updates", [corpus.repeat]), []);
  assert.deepEqual(signals("see go" + ZWJ + ".invalid/stub"), ["link-shortener"]);
  assert.deepEqual(signals("see commun" + ZWJ + "lty.invalid"), ["lookalike-domain"]);
});

test("a removed announcement stays out with a joiner, a filler or changed case", () => {
  const original = "Synthetic Straße launch Σίσυφος café کتاب" + ZWNJ + "ها \u2764" + VS16;
  const invisible = ["Synthetic Str" + ZWJ + "aße", "Syn" + FILLER + "thetic Straße", "Synthetic" + FILLER + "Straße", "Synthetic\u2800Straße"]
    .map(start => original.replace("Synthetic Straße", start)).concat(original + FILLER, ZWJ + original);
  const readable = [original, original.toUpperCase(), original.toLowerCase(), original.replace(ZWNJ, ""), original.replace(VS16, ""), original.replace("launch", "la**un**ch"),
    original.replace("Synthetic", "Ｓynthetic"), original.normalize("NFD"), original.normalize("NFD").toUpperCase(), original.replaceAll(" ", " \n "), original.replace(" launch", "launch")];
  const s = setup();
  const first = s.posting.post(creator, input("first", original, "announcement"));
  const act = (id: string, action: "remove" | "hide") => s.moderation.moderate(staff, { id, role: "bark-moderator", projectId: f.project, action,
    target: { kind: "post", postId: first.id }, ground: "scam-report", reason: "Synthetic review" });
  act("synthetic-remove", "remove");
  s.host.now += 1000; // Far past the duplicate window.
  const before = s.repo.all();
  for (const [i, text] of [...readable, ...invisible].entries()) {
    const copy = input("copy-" + i, text, "announcement");
    assert.throws(() => s.posting.checkAnnouncement(creator, copy), refused(REMOVED), escaped(text));
    assert.throws(() => s.posting.post(creator, copy), refused(i < readable.length ? REMOVED : STRAY), escaped(text));
  }
  assert.deepEqual(s.repo.all(), before);
  assert.deepEqual(s.queries.announcements(viewer, f.project).items, []);
  // Another text is another announcement.
  s.posting.post(creator, input("other", original.replace("launch", "launches"), "announcement"));

  // Only the reversal lets the text back, and then still without a stray character.
  s.moderation.reverse(staff, "synthetic-reverse", "synthetic-remove", "bark-moderator", "Synthetic reversal");
  assert.throws(() => s.posting.checkAnnouncement(creator, input("again", invisible[0]!, "announcement")), refused(STRAY));
  s.posting.checkAnnouncement(creator, input("again", readable[1]!, "announcement"));
  assert.equal(s.posting.post(creator, input("again", readable[1]!, "announcement")).content[0]?.text, readable[1]);
});

test("the scheduler shows an announcement with hidden text as held, never scheduled or due", () => {
  let now = f.now;
  const clock = () => now, journal = new InMemoryCommunityRepository<CommunityRecord>(() => iso(now));
  const content = new CreatorContent({ synthetic: true, clock, ownerOf: () => creator.principalId, existingTickers: () => [] });
  const { scheduler } = SocialBackend.memory(clock, {
    workspace: { synthetic: true, slaSeconds: { low: 1000, medium: 100, high: 10 }, reviewers: { isAssigned: () => false } },
    announcements: { synthetic: true, content, journal, preferences: PreferenceStore.memory(() => iso(now)),
      tokenOf: () => ({ status: "observed", value: { chain: "synthetic-chain", address: "synthetic-mint" },
        evidence: { id: "synthetic-evidence", source: "synthetic", observedAt: "2026-01-01T00:00:00Z" } }) },
  }).announcements!;
  const save = (id: string, text: string) => scheduler.save(creator.principalId, f.project, id, "save-" + id, { expectedVersion: 0, text, publishAt: f.now + 10 });
  const label = ({ status, admission }: ReturnType<typeof save>) => [status, admission];
  const read = (id: string) => label(scheduler.read(creator.principalId, f.project, id));
  const publish = (id: string) => scheduler.publish(creator.principalId, f.project, id, "publish-" + id, { expectedVersion: 1 });
  assert.deepEqual(label(save("hidden", "Synthetic lau" + ZWJ + "nch")), ["held", "deny"]);
  assert.deepEqual(label(save("blank", FILLER)), ["held", "deny"]);
  assert.deepEqual(label(save("clean", "Synthetic launch \u2764" + VS16)), ["scheduled", "allow"]);
  now += 10;
  for (const id of ["hidden", "blank"]) {
    assert.deepEqual(read(id), ["held", "deny"]);
    assert.throws(() => publish(id), { name: "CreatorContentError", code: "denied" });
  }
  assert.deepEqual(read("clean"), ["due", "allow"]);
  assert.deepEqual(journal.all(), []);
  assert.deepEqual(label(publish("clean")), ["published-local", "allow"]);
});

test("the duplicate window compares what a reader sees", () => {
  const same: readonly (readonly [string, string])[] = [
    ["Synthetic text", "SYNTHETIC  text"], ["Synthetic text", "Ｓynthetic text"], ["کتاب" + ZWNJ + "ها", "کتابها"], ["gm \u2764" + VS16, "gm \u2764"],
    ["straße", "STRASSE"], ["cafe\u0301", "CAFÉ"], ["ᠮ\u180bᠣ", "ᠮᠣ"], ["\u1112\u1160 gm", "\u1112 gm"],
  ];
  const different: readonly (readonly [string, string])[] = [
    ["Synthetic text", "Synthetic texts"], ["Go " + ENGLAND, "Go " + SCOTLAND], ["Go " + ENGLAND, "Go \u{1f3f4}"], ["cafe", "café"],
    ["gm \u{1f44d}\u{1f3fb}", "gm \u{1f44d}\u{1f3ff}"], ["up 1", "up 2"],
  ];
  for (const [first, second] of [...same, ...same.map(([a, b]) => [b, a] as const)]) {
    const s = setup();
    s.posting.post(author, input("first", first));
    assert.throws(() => s.posting.post(author, input("second", second)), refused("Duplicate content", "conflict"), escaped(second));
    s.host.now += loadChatPolicy().duplicateWindowSeconds;
    assert.deepEqual(s.posting.post(author, input("second", second)).content, nodes(second));
  }
  for (const [first, second] of different) {
    const s = setup();
    s.posting.post(author, input("first", first));
    assert.equal(s.posting.post(author, input("second", second)).kind, "chat", escaped(second));
  }
});

test("a journal with old invisible characters still opens, keeps its text and is compared as shown", () => {
  const folder = mkdtempSync(join(tmpdir(), "bark-visible-text-"));
  try {
    const path = join(folder, "community.synthetic.jsonl");
    let now = f.now;
    const old = new FileCommunityRepository<CommunityRecord>(path, () => iso(now));
    const store = (kind: PostKind, key: string, text: string) => {
      const authorId = kind === "chat" ? author.principalId : creator.principalId, id = communityPostId(authorId, f.project, key);
      const base = f.post(kind, id);
      assert.ok(base.kind === "post");
      // As the service wrote it before this rule: the checks of that time let each of these texts through.
      old.append({ ...base, original: text, post: { ...base.post, authorId, content: sanitize(text) } });
      return id;
    };
    const chats = [FILLER, "bark" + ZWJ + "coin", "\u2800 gm", "@e" + ZWJ + "veryone"];
    const chatIds = chats.map((text, i) => store("chat", "old-" + i, text));
    const notices = ["Syn" + ZWJ + "thetic launch" + FILLER + "notice", "Synthetic" + FILLER + "other notice"];
    const [removed, kept] = notices.map((text, i) => store("announcement", "notice-" + i, text));
    new ModerationService(old, () => now).moderate(staff, { id: "synthetic-remove", role: "bark-moderator", projectId: f.project, action: "remove",
      target: { kind: "post", postId: removed! }, ground: "scam-report", reason: "Synthetic review" });

    const repo = new FileCommunityRepository<CommunityRecord>(path, () => iso(now));
    const queries = new CommunityQueries(repo, PreferenceStore.memory(() => iso(now)));
    const posting = new PostingService(repo, () => now);
    assert.deepEqual(queries.chat(viewer, f.project).items.map(post => [post.id, post.content[0]?.text]).reverse(), chatIds.map((id, i) => [id, chats[i]]));
    assert.deepEqual(queries.announcements(viewer, f.project).items.map(post => post.id), [kept]);
    const before = repo.all();
    // The exact retry of a stored post is answered as before, and the scheduler's question too.
    chats.forEach((text, i) => assert.equal(posting.post(author, input("old-" + i, text)).id, chatIds[i]));
    assert.equal(posting.post(creator, input("notice-1", notices[1]!, "announcement")).id, kept);
    posting.checkAnnouncement(creator, input("notice-1", notices[1]!, "announcement"));
    // The same texts are not taken again, and the removed one is known by what it shows.
    now += 1000;
    chats.forEach((text, i) => assert.throws(() => posting.post(author, input("new-" + i, text)), refused(i === 0 ? NOTHING : STRAY)));
    assert.throws(() => posting.post(creator, input("copy", "Synthetic launch notice", "announcement")), refused(REMOVED));
    assert.deepEqual(repo.all(), before);
    assert.equal(posting.post(creator, input("copy", "Synthetic next notice", "announcement")).kind, "announcement");
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("property: invisible characters, spaces and case never change the key, and never pass between Latin letters", () => {
  const visible = fc.constantFrom("a", "B", "ß", "ẞ", "ſ", "İ", "ı", "é", "e\u0301", "Σ", "ς", "ΐ", "ŉ", "¨", "ﷺ", "Я", "ا", "क", "한", "ｱ", "ﬁ", "①", "1", "@", ".", "漢", "\u{1f44d}", "\u{10400}");
  const noise = fc.constantFrom(...LISTED.map(([, char]) => char), " ", "\n", "\u3000", VS16, "\u200b", "\u00ad", "\u{e0061}", "\u{1d159}");
  fc.assert(fc.property(fc.array(fc.tuple(visible, fc.array(noise, { maxLength: 3 })), { minLength: 1, maxLength: 12 }), pairs => {
    const plain = pairs.map(([char]) => char).join(""), noisy = pairs.map(([char, after]) => char + after.join("")).join("");
    const key = comparableText(plain);
    assert.notEqual(key, "");
    for (const text of [noisy, noisy.toUpperCase(), noisy.toLowerCase(), noisy.normalize("NFD"), noisy.normalize("NFKC"), key]) assert.equal(comparableText(text), key, escaped(text));
    assert.equal(hiddenTextReason(nodes(plain)), null);
    assert.equal(textReadings(noisy)[0], noisy, "the text as written is always read too");
  }), { seed: 6907, numRuns: 400 });
  fc.assert(fc.property(fc.stringMatching(/^[A-Za-z .,!]{1,20}$/), fc.nat(), fc.constantFrom(...LISTED.map(([, char]) => char), VS16, "\u206f", "\u{e0100}"), (text, place, char) => {
    const at = place % (text.length + 1), hidden = text.slice(0, at) + char + text.slice(at);
    assert.equal(hiddenTextReason(nodes(hidden)), text.trim() ? STRAY : NOTHING);
  }), { seed: 6908, numRuns: 400 });
});

test("the cost of a long text grows with its length, not with its square", () => {
  // Counted in processor time with a wide margin: one pass takes milliseconds, a square takes many seconds.
  for (const unit of ["\u0301\u0327", "\u0301" + ZWJ, ZWJ, FILLER, "\u2800", "\u2800 ", " ", "1" + VS16, "\u{1f469}" + ZWJ, "\u115f", "ب" + "\u064b".repeat(99) + ZWNJ, "a.", "@a "]) {
    const text = "x" + unit.repeat(Math.ceil(100_000 / unit.length));
    for (const read of [() => hiddenTextReason(nodes(text)), () => comparableText(text), () => textReadings(text)]) {
      const start = process.cpuUsage();
      read();
      const used = process.cpuUsage(start);
      assert.ok((used.user + used.system) / 1e6 < 2, escaped(unit.slice(0, 4)) + " took " + (used.user + used.system) / 1e6 + " s");
    }
  }
});
