// Offline end-to-end tests of the live devnet mode. They mount the real <App> with react-dom on the small document below,
// and press its controls the way a keyboard user does. The market client, its response validators and the balance feed are
// the real ones. The network behind them is synthetic: `Devnet` keeps one market, a few accounts and one test wallet.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign as signBytes, verify as verifyBytes, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { LiveBalanceFeed } from "@bark/projection";
import fc from "fast-check";
import { createElement } from "react";

// ---- A small document ----

type Run = (event: FakeEvent) => unknown;
class FakeEvent {
  target: Target | null = null;
  defaultPrevented = false;
  cancelBubble = false;
  readonly timeStamp = 0;
  constructor(readonly type: string, readonly bubbles = false, readonly persisted = false) {}
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.cancelBubble = true; }
}
class Target {
  readonly listeners: {readonly type: string; readonly run: Run; readonly capture: boolean}[] = [];
  above(): Target | null { return null; }
  addEventListener(type: string, run: Run, options?: boolean | {capture?: boolean}) {
    this.listeners.push({type, run, capture: typeof options === "object" ? options.capture === true : options === true});
  }
  removeEventListener(type: string, run: Run) {
    const at = this.listeners.findIndex(row => row.type === type && row.run === run);
    if (at >= 0) this.listeners.splice(at, 1);
  }
  dispatchEvent(event: FakeEvent) {
    event.target ??= this;
    const path: Target[] = [];
    for (let node: Target | null = this; node; node = node.above()) path.push(node);
    for (const capture of [true, false]) for (const node of capture ? [...path].reverse() : path) {
      if (event.cancelBubble || (!capture && node !== this && !event.bubbles)) continue;
      for (const row of [...node.listeners]) if (row.type === event.type && row.capture === capture) row.run.call(node, event);
    }
    return !event.defaultPrevented;
  }
}
class FakeNode extends Target {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  nodeValue: string | null = null;
  constructor(readonly nodeType: number, readonly nodeName: string) { super(); }
  get ownerDocument() { return page; }
  get firstChild(): FakeNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): FakeNode | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): FakeNode | null { const row = this.parentNode?.childNodes; return row?.[row.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue! : this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value: string) {
    for (const node of [...this.childNodes]) this.removeChild(node);
    if (value !== "") this.appendChild(page.createTextNode(value));
  }
  override above(): Target | null { return this.parentNode; }
  contains(node: FakeNode | null): boolean { return node !== null && (node === this || this.contains(node.parentNode)); }
  appendChild(node: FakeNode) { return this.insertBefore(node, null); }
  insertBefore(node: FakeNode, before: FakeNode | null) {
    node.parentNode?.removeChild(node);
    const at = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    assert.ok(at >= 0, "inserted before a node of another parent");
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node: FakeNode) {
    const at = this.childNodes.indexOf(node);
    assert.ok(at >= 0, "removed a node of another parent");
    this.childNodes.splice(at, 1);
    node.parentNode = null;
    return node;
  }
}
class FakeElement extends FakeNode {
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly attributes: Record<string, string> = {};
  readonly style = {};
  selected = false;
  defaultSelected = false;
  multiple = false;
  selectionStart = 0;
  selectionEnd = 0;
  #typed: string | null = null;
  constructor(readonly tagName: string) { super(1, tagName); }
  getAttribute(name: string) { return this.attributes[name.toLowerCase()] ?? null; }
  hasAttribute(name: string) { return this.getAttribute(name) !== null; }
  setAttribute(name: string, value: unknown) { this.attributes[name.toLowerCase()] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name.toLowerCase()]; }
  get options() { return this.childNodes as FakeElement[]; }
  get value(): string {
    return this.nodeName === "SELECT" ? (this.options.find(row => row.selected) ?? this.options[0])!.value : this.#typed ?? this.getAttribute("value") ?? "";
  }
  set value(value: string) {
    if (this.nodeName === "SELECT") for (const row of this.options) row.selected = row.value === value;
    else this.#typed = String(value);
  }
  get defaultValue() { return this.getAttribute("value") ?? ""; }
  set defaultValue(value: string) { this.setAttribute("value", value); }
  get type() { return this.getAttribute("type") ?? ({INPUT: "text", BUTTON: "submit", SELECT: "select-one"} as Record<string, string>)[this.nodeName]; }
  set type(value) { this.setAttribute("type", value); }
  get disabled() { return this.hasAttribute("disabled"); }
  get canFocus() {
    return page.contains(this) && !this.disabled
      && (["BUTTON", "INPUT", "SELECT"].includes(this.nodeName) || this.nodeName === "A" && this.hasAttribute("href") || this.hasAttribute("tabindex"));
  }
  /** Reads a plain list of tag names. The application asks for nothing else. */
  closest(selector: string): FakeElement | null {
    assert.match(selector, /^[a-z]+(,[a-z]+)*$/);
    return selector.toUpperCase().split(",").includes(this.nodeName) ? this : this.parentNode instanceof FakeElement ? this.parentNode.closest(selector) : null;
  }
  focus() { if (this.canFocus) page.focused = this; }
  blur() { if (page.focused === this) page.focused = null; }
  showModal() { this.setAttribute("open", ""); }
  close() { this.removeAttribute("open"); }
}
class FakeDocument extends FakeNode {
  readonly oninput = null;
  title = "";
  visibilityState = "visible";
  focused: FakeElement | null = null;
  constructor() { super(9, "#document"); }
  override above() { return browser; }
  get defaultView() { return browser; }
  get documentElement() { return this.childNodes[0] as FakeElement; }
  get body() { return this.documentElement.childNodes[0] as FakeElement; }
  // A browser moves the focus to the body when the focused control goes away or is disabled.
  get activeElement() { return this.focused?.canFocus ? this.focused : this.body; }
  createElement(name: string) { return new FakeElement(name.toUpperCase()); }
  createElementNS(_space: string, name: string) { return this.createElement(name); }
  createTextNode(text: string) { const node = new FakeNode(3, "#text"); node.nodeValue = text; return node; }
  getElementById(id: string) { return elements().find(node => node.getAttribute("id") === id) ?? null; }
}
const history = {state: null, replaceState() {}, pushState() {}};
const location = {origin: "https://bark.test", href: "https://bark.test/", protocol: "https:", pathname: "/", search: "", hash: ""};
const browserNavigator = {onLine: true, userAgent: "offline test", platform: "test"};
const browser = Object.assign(new Target(), {location, history, navigator: browserNavigator, scrollY: 0, scrollTo() {}, event: undefined,
  HTMLIFrameElement: class {}, getSelection: () => null});
const page = new FakeDocument();
const elements = (root: FakeNode = page): FakeElement[] => root.childNodes.flatMap(node => node instanceof FakeElement ? [node, ...elements(node)] : []);
Object.assign(browser, {document: page});
page.appendChild(page.createElement("html"));
page.documentElement.appendChild(page.createElement("body"));
for (const [name, value] of Object.entries({window: browser, document: page, location, history, navigator: browserNavigator,
  localStorage: {getItem: () => null, setItem() {}}})) Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});

// react-dom looks for a browser while it loads, so it comes after the document.
const {createRoot} = await import("react-dom/client");
const {App, readUnsigned, WRAPPED_SOL} = await import("../src/index.js");
const {base58, isAddress, liveReads, liveToken} = await import("../src/data.js");
const {parseAmount} = await import("../src/web-live-devnet-workspace.js");
type LiveDevnetPorts = import("../src/index.js").LiveDevnetPorts;
type LiveAccount = import("../src/index.js").LiveAccount;
type LiveConfirmation = import("../src/index.js").LiveConfirmation;
type LiveVenue = import("../src/index.js").LiveVenue;
type LiveWallet = import("../src/index.js").LiveWallet;
type TransactionRequest = import("../src/index.js").TransactionRequest;

// ---- Reading and using the page ----

const BLOCKS = new Set(["P", "DIV", "LI", "DT", "DD", "TH", "TD", "SECTION", "H1", "H2", "H3", "BUTTON", "LABEL", "SMALL", "CAPTION", "OPTION", "A"]);
function visible(node: FakeNode): boolean {
  return !(node instanceof FakeElement && (node.hasAttribute("hidden") || node.nodeName === "DIALOG" && !node.hasAttribute("open"))) && (node.parentNode === null || visible(node.parentNode));
}
function read(node: FakeNode): string {
  if (node.nodeType === 3) return node.nodeValue!;
  if (!visible(node)) return "";
  const inner = node.childNodes.map(read).join("");
  return BLOCKS.has(node.nodeName) ? "\n" + inner + "\n" : inner;
}
const screen = () => read(page.body).replace(/\s*\n\s*/g, "\n").trim();
const find = (...names: readonly string[]) => elements().filter(node => names.includes(node.nodeName) && visible(node));
/** The name that a screen reader gives a control. */
function nameOf(node: FakeElement): string {
  const label = node.getAttribute("aria-label"), by = node.getAttribute("aria-labelledby");
  if (label !== null) return label;
  if (by !== null) return page.getElementById(by)?.textContent ?? "";
  if (!["INPUT", "SELECT"].includes(node.nodeName)) return node.textContent;
  const id = node.getAttribute("id");
  const owner = find("LABEL").find(row => row.contains(node) || id !== null && row.getAttribute("for") === id);
  return owner?.childNodes.filter(row => !row.contains(node)).map(row => row.textContent).join("") ?? "";
}
function control(name: string, ...kinds: readonly string[]): FakeElement {
  const found = find(...kinds).filter(node => nameOf(node) === name);
  assert.equal(found.length, 1, `${found.length} controls are named "${name}" in:\n${screen()}`);
  return found[0]!;
}
const button = (name: string) => control(name, "BUTTON");
const offers = (name: string) => find("BUTTON").some(node => nameOf(node) === name && !node.disabled);
/** What Enter does on a focused button or link. A browser sends no click to a disabled button. */
function activate(node: FakeElement) {
  if (node.disabled || !node.dispatchEvent(new FakeEvent("click", true))) return;
  if (node.nodeName === "A") return go(node.getAttribute("href")!);
  let form: FakeNode | null = node;
  while (form && form.nodeName !== "FORM") form = form.parentNode;
  if (form && node.type === "submit") form.dispatchEvent(new FakeEvent("submit", true));
}
function press(name: string, kind = "BUTTON") {
  const node = control(name, kind);
  node.focus();
  assert.ok(page.activeElement === node, `"${name}" cannot take the keyboard focus`);
  activate(node);
}
function type(name: string, value: string) {
  const node = control(name, "INPUT");
  node.focus();
  assert.ok(page.activeElement === node, `"${name}" cannot take the keyboard focus`);
  // Like a browser, this changes the class property below the tracker that React adds.
  Object.getOwnPropertyDescriptor(FakeElement.prototype, "value")!.set!.call(node, value);
  node.dispatchEvent(new FakeEvent("input", true));
}
function choose(name: string, value: string) {
  const node = control(name, "SELECT");
  node.value = value;
  node.dispatchEvent(new FakeEvent("change", true));
}
function go(hash: string) { location.hash = hash; browser.dispatchEvent(new FakeEvent("hashchange")); }
function connection(online: boolean) { browserNavigator.onLine = online; browser.dispatchEvent(new FakeEvent(online ? "online" : "offline")); }
/** The facts of one section, as "value | note" by name. */
function facts(title: string): Record<string, string> {
  const home = find("SECTION").filter(node => nameOf(node) === title);
  assert.equal(home.length, 1, `${home.length} sections are named "${title}" in:\n${screen()}`);
  return Object.fromEntries(elements(home[0]).filter(node => node.nodeName === "DT" && node.parentNode!.parentNode!.parentNode === home[0]).map(node =>
    [node.textContent, node.nextSibling!.childNodes.map(part => (part.nodeName === "SMALL" ? " | " : "") + part.textContent).join("")]));
}
const says = (text: string) => screen().includes(text);
/** Waits for something to show. Each turn lets every finished promise run; nothing sleeps. */
async function until(what: string, ready: () => boolean = () => says(what)) {
  for (const end = performance.now() + 30_000; !ready(); await turns(1)) assert.ok(performance.now() < end, `Never seen: ${what}. The page says:\n${screen()}`);
}
async function turns(count = 12) { for (let turn = 0; turn < count; turn++) await new Promise(resolve => { setImmediate(resolve); }); }
/** A promise that the test settles. */
function gate<T>() {
  let open!: (value: T | Promise<T>) => void;
  const wait = new Promise<T>(resolve => { open = resolve; });
  return {wait, open};
}

/** Every control of the live screen works from the keyboard and has a name. Every reference points somewhere. */
function assertAccessible() {
  const main = page.getElementById("content")!, inside = elements(main).filter(visible), ids = inside.flatMap(node => node.getAttribute("id") ?? []);
  assert.equal(new Set(ids).size, ids.length, "an id appears twice");
  for (const node of inside) {
    if (node.getAttribute("tabindex") !== null) assert.ok(["0", "-1"].includes(node.getAttribute("tabindex")!), "a tab order is forced");
    for (const name of ["aria-labelledby", "aria-describedby", "for"]) for (const id of node.getAttribute(name)?.split(" ") ?? []) {
      assert.ok(page.getElementById(id), `${name} points to a missing ${id}`);
    }
  }
  const controls = inside.filter(node => ["BUTTON", "INPUT", "SELECT", "A"].includes(node.nodeName)), names = controls.map(nameOf);
  assert.ok(names.every(name => name.trim() !== ""), "a control has no name");
  assert.equal(new Set(names).size, names.length, "two controls share a name: " + names.join(" / "));
  // Every section is a landmark with a name. Only native controls react to a click.
  assert.ok(inside.filter(node => node.nodeName === "SECTION").every(node => nameOf(node).trim() !== ""), "a section has no name");
  for (const node of inside) if (node.getAttribute("role") === "button" || node.hasAttribute("contenteditable")) assert.fail("a control is not native");
}

// ---- A synthetic devnet ----

const NOW = Date.parse("2026-12-30T09:00:00Z");
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const SYSTEM = "11111111111111111111111111111111";
const BUDGET = "ComputeBudget111111111111111111111111111111";
const TOKENS = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKENS_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const CREATE = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const RENT = 2_039_280n;
const LETTERS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Base58 to 32 bytes, written apart from the code under test. */
function bytesOf(address: string): Uint8Array {
  let value = 0n;
  for (const letter of address) value = value * 58n + BigInt(LETTERS.indexOf(letter));
  return Uint8Array.from(Buffer.from(value.toString(16).padStart(64, "0"), "hex"));
}
const place = (fill: number) => base58(new Uint8Array(32).fill(fill));
const u64 = (value: bigint, width = 8) => Uint8Array.from({length: width}, (_, index) => Number(value >> BigInt(8 * index) & 255n));
const MOTH = place(7), FERN = place(8), VENUE = place(30), HOLDER = place(41), WRAPPED = place(42), STRANGER = place(66);
const ids: Record<string, string> = {[MOTH]: "moth-lamp", [FERN]: "fern-bell"};

type Json = Record<string, unknown>;
const fact = (value: unknown, change: Json = {}) => ({kind: "fact", source: "devnet indexer", observedAt: NOW / 1000, method: "account read",
  coverage: {examined: 1, total: 1}, modelCard: null, state: "observed", value, confidence: null, ...change});
const unread = {kind: "fact", source: null, observedAt: null, method: "account read", coverage: {examined: null, total: null}, modelCard: null, state: "unknown", value: null, confidence: null};
const age = {observedAt: NOW / 1000 - 4, asOf: NOW / 1000, ageSeconds: 4, freshness: "fresh", limitSeconds: 60};
const listing = (status = "listed") => ({status, admission: {state: "admitted", reason: "external-origin-observed", evidenceReferences: []}, originState: "observed", delistReason: null, history: []});
const ranks = {recency: unread, volume: unread, holders: unread, graduationProgress: unread};
const ages = {name: age, symbol: age, address: age, stage: age, rankingInputs: {recency: age, volume: age, holders: age, graduationProgress: age}};
const row = (mint: string, symbol: string, name: string, change: Json = {}) => ({id: ids[mint] ?? "other", name: fact(name), symbol: fact(symbol),
  address: fact({chain: "solana-devnet", address: mint}), rankingInputs: ranks, listing: fact(listing()), commitment: "confirmed", stage: fact("graduated"), group: "graduated",
  streamCoverage: unread, projectionAge: age, fieldAges: ages, match: "browse", ...change});
const found = (results: readonly Json[], change: Json = {}) => ({query: "", sort: "recency", ordering: ["selected-data-desc", "project-id-asc"], rankingInputs: ["recency"],
  total: results.length, results, state: "observed", coverage: {examined: results.length, total: results.length}, ...change});
const project = ({match: _match, ...rest}: Json) => ({...rest, priceUsd: fact(0.0042), liquidityUsd: unread, chart: unread, history: unread,
  fieldAges: {...ages, priceUsd: age, liquidityUsd: age, chart: age, history: age}});
const tokenPage = (mint: string, decimals = 6) => ({page: {identity: {mint, symbol: "MOTH", name: "Moth Lamp", decimals}, phase: "graduated", candles: [], markers: [],
  cost: {platformFeeBps: 0, priorityLamports: "0", rentLamports: "0", totalLamports: "0"}, risks: [], highestRisk: null, concentration: {holders: 0, top10Bps: 0, hhi: 0},
  flow: {lateBuyerNetLamports: "0", earlyBuyerNetLamports: "0", topClusterVolumeBps: 0}, launch: {targetLamports: "0", raisedLamports: "0", reservedReleasedBps: 0},
  authenticity: {verified: false, warnings: []}, generatedAt: NOW / 1000}, missing: []});
const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "no-store", ...headers}});

/** The live form of the list. Its rows give the chain's time of the last trade, and no age. */
const LIVE_TYPE = "application/vnd.bark.live-market+json", SECOND = NOW / 1000;
const liveRow = ({match: _match, streamCoverage: _coverage, projectionAge: _age, fieldAges: _ages, ...facts}: Json, observedAt: unknown = SECOND - 4): Json => ({...facts, observedAt});
const snapshot = (change: Json = {}, items: readonly unknown[] = [liveRow(row(MOTH, "MOTH", "Moth Lamp")), liveRow(row(FERN, "FERN", "Fern Bell"))]): Json => ({kind: "snapshot", synthetic: false,
  network: "solana-devnet", status: "live", staleReasons: [], observedAt: SECOND - 2, asOf: SECOND, sort: "recency", total: items.length, truncated: false, streamCoverage: null, resync: false, items, resume: "synthetic-resume", ...change});
const stale = (reasons: readonly unknown[] = ["feed-stale"], change: Json = {}) => snapshot({status: "stale", staleReasons: reasons, ...change});
const gone = (reason: unknown, change: Json = {}): Json => ({kind: "unavailable", synthetic: false, network: "solana-devnet", status: "unavailable", reason, asOf: SECOND, ...change});

type Call = {readonly program: string; readonly accounts: readonly string[]; readonly data: Uint8Array | readonly number[]};
type Wire = {readonly legacy?: boolean; readonly signers?: number; readonly slot?: number; readonly tail?: readonly number[]; readonly lookups?: number; readonly accounts?: readonly string[]; readonly version?: number};
/** Compiles unsigned bytes. It shares no code with the reader under test. */
function compile(payer: string, calls: readonly Call[], {legacy = false, signers = 1, slot = 0, tail = [], lookups = 0, accounts, version = 128}: Wire = {}): Uint8Array {
  const all = accounts ?? [...new Set([payer, ...calls.flatMap(call => [...call.accounts, call.program])])];
  assert.ok(all.length < 128 && calls.length < 128);
  return Uint8Array.from([signers, ...new Array<number>(64 * signers).fill(slot), ...(legacy ? [] : [version]), signers, 0, 0, all.length, ...all.flatMap(account => [...bytesOf(account)]),
    ...bytesOf(place(99)), calls.length, ...calls.flatMap(call => [all.indexOf(call.program), call.accounts.length, ...call.accounts.map(account => all.indexOf(account)), call.data.length, ...call.data]),
    ...(legacy ? [] : [lookups]), ...tail]);
}
const limit = (units: bigint): Call => ({program: BUDGET, accounts: [], data: [2, ...u64(units, 4)]});
const price = (micro: bigint): Call => ({program: BUDGET, accounts: [], data: [3, ...u64(micro)]});
const create = (wallet: string, account: string, mint: string): Call => ({program: CREATE, accounts: [wallet, account, wallet, mint, SYSTEM, TOKENS], data: [1]});
const transfer = (from: string, to: string, lamports: bigint): Call => ({program: SYSTEM, accounts: [from, to], data: [2, 0, 0, 0, ...u64(lamports)]});
const sync = (account: string): Call => ({program: TOKENS, accounts: [account], data: [17]});
const close = (account: string, to: string, owner = to): Call => ({program: TOKENS, accounts: [account, to, owner], data: [9]});
type Swap = {readonly from: string; readonly to: string; readonly input: string; readonly output: string; readonly amount: bigint; readonly least: bigint; readonly fee?: bigint};
const swap = (wallet: string, {from, to, input, output, amount, least, fee = 0n}: Swap): Call => ({program: VENUE, accounts: [wallet, from, to, input, output], data: [77, ...u64(amount), ...u64(least), ...u64(fee)]});
const venue: LiveVenue = {programId: VENUE, name: "Test curve", readTrade: ({accounts: [, from, to, inputMint, outputMint], data}) => {
  const number = (at: number) => Buffer.from(data).readBigUInt64LE(at);
  return data.length === 25 && data[0] === 77 ? {from: from!, to: to!, inputMint: inputMint!, outputMint: outputMint!, amountIn: number(1), minimumOut: number(9), addedFee: number(17)} : null;
}};
/** What an honest builder answers: wrap, trade, unwrap. */
function callsFor({wallet, side, inputMint, outputMint, amount, minimumOut}: TransactionRequest): Call[] {
  const buy = side === "buy", trade = {from: buy ? WRAPPED : HOLDER, to: buy ? HOLDER : WRAPPED, input: inputMint, output: outputMint, amount: BigInt(amount), least: BigInt(minimumOut)};
  return [limit(200_000n), price(50_000n), create(wallet, WRAPPED, WRAPPED_SOL), ...(buy ? [create(wallet, HOLDER, outputMint), transfer(wallet, WRAPPED, BigInt(amount)), sync(WRAPPED)] : []),
    swap(wallet, trade), close(WRAPPED, wallet)];
}
const FEE = 15_000n; // One signature, and 200,000 units at 50,000 micro-lamports.

class Account {
  readonly #signer: KeyObject;
  readonly #verifier: KeyObject;
  readonly address: string;
  constructor() {
    const pair = generateKeyPairSync("ed25519");
    this.#signer = pair.privateKey;
    this.#verifier = pair.publicKey;
    this.address = base58(Buffer.from(pair.publicKey.export({format: "jwk"}).x!, "base64url"));
  }
  sign(transaction: Uint8Array): Uint8Array {
    const signed = transaction.slice();
    signed.set(signBytes(null, transaction.subarray(65), this.#signer), 1);
    return signed;
  }
  signed(transaction: Uint8Array) { return verifyBytes(null, transaction.subarray(65), this.#verifier, transaction.subarray(1, 65)); }
}
const onDevnet = ({address}: Account): LiveAccount => ({address, chains: ["solana:devnet"]});

class FakeWallet implements LiveWallet {
  readonly name = "Orchard Wallet";
  readonly alice = new Account();
  readonly bob = new Account();
  selected: LiveAccount | null = null;
  connects = 0;
  readonly listeners = new Set<() => void>();
  readonly asked: {readonly chain: string; readonly address: string; readonly transaction: Uint8Array}[] = [];
  onConnect: () => Promise<LiveAccount> = async () => onDevnet(this.alice);
  onSign: (transaction: Uint8Array) => Promise<Uint8Array | "declined"> = async transaction => this.alice.sign(transaction);
  connect = async () => { this.connects++; return this.selected = await this.onConnect(); };
  account = () => this.selected;
  subscribe = (changed: () => void) => { this.listeners.add(changed); return () => { this.listeners.delete(changed); }; };
  signTransaction: LiveWallet["signTransaction"] = async request => { this.asked.push(request); return this.onSign(request.transaction); };
  change(account: LiveAccount | null) { this.selected = account; for (const listener of [...this.listeners]) listener(); }
}

type Holding = {readonly owner: string; readonly mint: string; amount: bigint};
class Devnet {
  now = NOW;
  genesis = DEVNET_GENESIS;
  readonly wallet = new FakeWallet();
  /** Wallet lamports, by address. */
  readonly sol: Record<string, bigint> = {[this.wallet.alice.address]: 2_000_000_000n, [this.wallet.bob.address]: 7_000_000_000n};
  readonly holdings: Record<string, Holding> = {};
  readonly decimals: Record<string, number> = {[MOTH]: 6, [FERN]: 6};
  readonly reads: URL[] = [];
  readonly requests: RequestInit[] = [];
  readonly built: TransactionRequest[] = [];
  readonly sent: Uint8Array[] = [];
  readonly lookups: string[] = [];
  /** The accounts that each test run added up. */
  readonly counted: (readonly string[])[] = [];
  genesisReads = 0;
  balanceReads = 0;
  /** Replaces the answer of the reads whose path matches. */
  answer: (path: string) => Response | Promise<Response> | null = () => null;
  /** What the live list answers. Null is an older host, which knows only the plain list. */
  live: Json | null = null;
  rows: Json[] = [row(MOTH, "MOTH", "Moth Lamp"), row(FERN, "FERN", "Fern Bell")];
  onGenesis: () => Promise<string> = async () => this.genesis;
  onBalances: () => Promise<void> = async () => {};
  /** Runs before every answer of devnet or the builder. `sent` is the content of the call. */
  onCall: (name: string, sent: string) => Promise<void> = async () => {};
  /** Whether the balance feed can list the token accounts. */
  lists = true;
  /** The calls that the builder answers with, and that the test run and the landing carry out. */
  plan: (request: TransactionRequest) => Call[] = callsFor;
  onBuild: (request: TransactionRequest) => Promise<Uint8Array> = async request => compile(request.wallet, this.plan(request));
  onSimulate: (lamports: bigint, after: bigint) => ReturnType<NonNullable<LiveDevnetPorts["transport"]>["simulate"]> =
    async (lamportsBefore, lamportsAfter) => ({status: "succeeded", lamportsBefore, lamportsAfter});
  onSend: (signature: string) => Promise<LiveConfirmation | "timeout" | "unknown"> = async signature => ({signature, confirmationStatus: "finalized", execution: "succeeded"});
  onFind: (signature: string) => Promise<LiveConfirmation | "not-executed" | "unknown"> = async () => "unknown";

  readonly fetch = (async (input, init) => {
    const url = new URL(String(input));
    this.reads.push(url);
    this.requests.push(init!);
    const wantsLive = url.pathname === "/market/discovery" && new Headers(init?.headers).get("accept")!.startsWith(LIVE_TYPE);
    return await this.answer(url.pathname) ?? (wantsLive && this.live ? json(this.live, {"Content-Type": LIVE_TYPE}) : this.market(url));
  }) as typeof fetch;
  market({pathname, searchParams}: URL): Response {
    if (pathname === "/market/discovery") return json(found(this.rows));
    if (pathname === "/market/search") {
      const query = searchParams.get("q")!;
      return json(found(this.rows.filter(item => JSON.stringify(item).toLowerCase().includes(query.toLowerCase())), {query}));
    }
    if (pathname.startsWith("/tokens/")) return json(tokenPage(pathname.slice(8), this.decimals[pathname.slice(8)]));
    const [, , , id, quote] = pathname.split("/"), item = this.rows.find(entry => entry.id === id);
    if (!item) return json({error: {code: "not-found", message: "Unknown project", requestId: "r1"}}, {}, 404);
    return json(quote ? this.quote(id!, searchParams) : project(item));
  }
  quote(projectId: string, query: URLSearchParams, change: {readonly quote?: Json; readonly fees?: Json; readonly expiry?: Json; readonly top?: Json} = {}) {
    const amount = query.get("amount")!, buy = query.get("inputMint") === WRAPPED_SOL, seconds = this.now / 1000;
    const seen = (value: unknown) => fact(value, {observedAt: seconds});
    // One lamport buys 32 base units, and a sell reverses it. The worst output is one percent lower.
    const out = buy ? BigInt(amount) * 32n : BigInt(amount) / 32n;
    return {projectId, listing: seen(listing()), state: "observed", coverage: {examined: 1, total: 1}, preview: {kind: "route-quote-preview", state: "observed", coverage: {examined: 1, total: 1},
      request: {inputMint: query.get("inputMint"), outputMint: query.get("outputMint"), amount, network: "devnet"},
      quote: {inAmount: seen(amount), outAmount: seen(String(out)), otherAmountThreshold: seen(String(out * 99n / 100n)), slippageBps: seen(100), priceImpactPct: unread, swapUsdValue: unread,
        contextSlot: unread, timeTaken: unread, routePlan: unread, ...change.quote},
      fees: {feeBps: seen(25), feeMint: unread, signatureFeeLamports: seen("5000"), prioritizationFeeLamports: seen("10000"), rentFeeLamports: seen(buy ? String(RENT) : "0"), ...change.fees},
      expiry: {expiresAt: seen(seconds + 30), lastValidBlockHeight: unread, ...change.expiry}}, ...change.top};
  }

  /** The four reads of the balance feed, with the account bytes of the SPL Token layout. */
  readonly rpc: NonNullable<ConstructorParameters<typeof LiveBalanceFeed>[0]>["fetchImpl"] = async (_url, init) => {
    const {id, method, params} = JSON.parse(init.body) as {id: number; method: string; params: unknown[]};
    this.balanceReads++;
    await this.onCall(method, init.body);
    if (method === "getBalance") await this.onBalances();
    if (method === "getTokenAccountsByOwner" && !this.lists) return {ok: false, status: 503, text: async () => ""};
    const context = {slot: 1_000 + this.sent.length};
    const image = (address: string) => {
      const holding = this.holdings[address], decimals = this.decimals[address];
      const account = (owner: string, lamports: bigint, data: Uint8Array) => ({owner, lamports: Number(lamports), executable: false, rentEpoch: 0, space: data.length, data: [Buffer.from(data).toString("base64"), "base64"]});
      if (address === CLOCK) return account("Sysvar1111111111111111111111111111111111111", 1n, Uint8Array.from([...u64(BigInt(context.slot)), ...u64(0n), ...u64(700n), ...u64(701n), ...u64(BigInt(this.now / 1000))]));
      if (holding) return account(TOKENS, RENT, Uint8Array.from([...bytesOf(holding.mint), ...bytesOf(holding.owner), ...u64(holding.amount), ...new Array<number>(36).fill(0), 1, ...new Array<number>(56).fill(0)]));
      if (decimals !== undefined) return account(TOKENS, RENT, Uint8Array.from([...new Array<number>(36).fill(0), ...u64(10n ** 15n), decimals, 1, ...new Array<number>(36).fill(0)]));
      return this.sol[address] ? account(SYSTEM, this.sol[address], new Uint8Array(0)) : null;
    };
    const answers: Record<string, () => unknown> = {
      getGenesisHash: () => this.genesis,
      getBalance: () => ({context, value: Number(this.sol[params[0] as string] ?? 0n)}),
      getMultipleAccounts: () => ({context, value: (params[0] as string[]).map(image)}),
      getTokenAccountsByOwner: () => ({context, value: (params[1] as {programId: string}).programId !== TOKENS ? []
        : Object.entries(this.holdings).filter(([, holding]) => holding.owner === params[0]).map(([pubkey]) => ({pubkey, account: image(pubkey)}))}),
    };
    return {ok: true, status: 200, text: async () => JSON.stringify({jsonrpc: "2.0", id, result: answers[method]!()})};
  };
  /** Every lamport of an account. A token account holds its rent, and a wrapped one its SOL on top. */
  lamports(address: string): bigint {
    const holding = this.holdings[address];
    return holding ? RENT + (holding.mint === WRAPPED_SOL ? holding.amount : 0n) : this.sol[address] ?? 0n;
  }
  /** What the plan does to the lamports, by the rules of each program. Closing pays out all that an account holds. */
  effect(request: TransactionRequest): (address: string) => bigint {
    const after: Record<string, bigint> = {}, at = (address: string) => after[address] ?? this.lamports(address);
    const move = (from: string, to: string, lamports: bigint) => { after[from] = at(from) - lamports; after[to] = at(to) + lamports; };
    after[request.wallet] = at(request.wallet) - FEE;
    for (const {program, accounts, data} of this.plan(request)) {
      const [first, second, third] = accounts as [string, string, string], bytes = Buffer.from(data);
      if (program === CREATE && at(second) === 0n) move(first, second, RENT);
      if (program === SYSTEM) move(first, second, bytes.readBigUInt64LE(4));
      if (program === TOKENS && bytes[0] === 9) move(first, second, at(first));
      // A sell pays out what a buy costs.
      if (program === VENUE) request.side === "buy" ? after[second] = at(second) - bytes.readBigUInt64LE(1) : after[third] = at(third) + bytes.readBigUInt64LE(1) / 32n;
    }
    return at;
  }
  readonly ports: LiveDevnetPorts = {
    market: liveReads("https://bark.test", this.fetch),
    balances: new LiveBalanceFeed({env: {BARK_RPC_URL: "https://api.devnet.solana.com"}, fetchImpl: this.rpc!, now: () => this.now, minIntervalMs: 0, backoffMs: 0, maxAttempts: 1}),
    wallets: [this.wallet], venues: [venue], clock: () => this.now,
    builder: {build: async request => { this.built.push(request); await this.onCall("build", request.wallet); return this.onBuild(request); }},
    transport: {
      getGenesisHash: async () => { this.genesisReads++; await this.onCall("network check", ""); return this.onGenesis(); },
      simulate: async (transaction, accounts) => {
        assert.ok(transaction.subarray(1, 65).every(byte => byte === 0));
        this.counted.push(accounts);
        await this.onCall("simulate", accounts.join());
        const after = this.effect(this.built.at(-1)!), sum = (at: (address: string) => bigint) => accounts.reduce((total, address) => total + at(address), 0n);
        return this.onSimulate(sum(address => this.lamports(address)), sum(after));
      },
      sendAndConfirm: async (signed, {maxRetries, skipPreflight}) => {
        assert.deepEqual([maxRetries, skipPreflight], [0, false]);
        this.sent.push(signed);
        const answer = await this.onSend(base58(signed.subarray(1, 65)));
        if (typeof answer === "object" && answer.execution === "succeeded") this.land();
        return answer;
      },
      findTransaction: async signature => { this.lookups.push(signature); return this.onFind(signature); },
    },
  };
  land() {
    const trade = this.built.at(-1)!, {wallet, side} = trade, units = BigInt(trade.amount), after = this.effect(trade), wrapped = after(WRAPPED);
    this.sol[wallet] = after(wallet);
    this.holdings[HOLDER] = {owner: wallet, mint: side === "buy" ? trade.outputMint : trade.inputMint, amount: (this.holdings[HOLDER]?.amount ?? 0n) + (side === "buy" ? units * 32n : -units)};
    if (wrapped === 0n) delete this.holdings[WRAPPED];
    else this.holdings[WRAPPED] = {owner: wallet, mint: WRAPPED_SOL, amount: wrapped - RENT};
  }
}

// ---- Steps that several tests share ----

const BUY = "Amount of devnet SOL to spend", SELL = "Amount of MOTH to sell", CONNECT = "Connect Orchard Wallet";
const PREPARE = "Prepare and check the transaction", SIGN = "Sign in Orchard Wallet and send to devnet", MATCHES = "The transaction matches the ticket you reviewed. It is not signed.";
const DROPPED = "The open trade review was dropped. Nothing was sent.";
/** Words that only the fixture preview uses. */
const FIXTURE = /synthetic|simulation|Orchard Almanac|Copper Finch|Midnight Grove|Thistle Creek|LNTN/i;

/** Mounts the application. It fails the test for any error that React or the page reports. */
function mount(t: TestContext, live: LiveDevnetPorts | undefined, hash = "#live") {
  const errors: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => { errors.push(args); });
  location.hash = hash;
  browserNavigator.onLine = true;
  page.focused = null;
  const home = page.body.appendChild(page.createElement("div")), root = createRoot(home as unknown as Element);
  root.render(createElement<{live?: LiveDevnetPorts}>(App, live && {live}));
  t.after(async () => {
    root.unmount();
    await turns();
    page.body.removeChild(home);
    assert.deepEqual(errors, []);
    assert.deepEqual(browser.listeners, [], "a window listener is left behind");
  });
  return (ports: LiveDevnetPorts) => root.render(createElement<{live?: LiveDevnetPorts}>(App, {live: ports}));
}
async function openToken(t: TestContext, net: Devnet) {
  const render = mount(t, net.ports);
  await until("the live tokens", () => offers("Select MOTH"));
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  return render;
}
async function connect(net: Devnet, balance = "2 devnet SOL") {
  press(CONNECT);
  await until("the wallet's balances", () => facts("Your wallet").SOL === balance);
  assert.equal(net.wallet.listeners.size, 1);
}
/** Reads the balances again and waits until that reading ends. Until then the button has another name. */
async function refreshNow() {
  press("Refresh balances");
  await turns(1);
  await until("the end of the reading", () => offers("Refresh balances"));
}
async function quote(amount = "0.5", label = BUY) {
  type(label, amount);
  press(find("BUTTON").some(node => nameOf(node) === "Get a quote") ? "Get a quote" : "Get a new quote");
  // The press clears the older ticket and reason within one turn.
  await turns(1);
  await until("the ticket", () => ticketOpen() || problem() !== null);
}
const reviewIt = async (side = "buy") => { press(`Mark ${side} ticket as reviewed`); await until("Nothing was signed or sent. A new quote needs a new review."); };
const problem = () => page.getElementById("live-problem")?.textContent ?? null;
// Asserts get plain values only. A page node is a cyclic graph. Printing one after a failure takes forever.
const ticketOpen = () => page.getElementById("live-ticket") !== null;
async function toReview(t: TestContext, net: Devnet) {
  const render = await openToken(t, net);
  await connect(net);
  await quote();
  await reviewIt();
  return render;
}
async function toCheck(t: TestContext, net: Devnet) {
  const render = await toReview(t, net);
  press(PREPARE);
  await until(MATCHES);
  return render;
}
/** Presses a button and waits for the reason that the trade gives for stopping. */
async function refusal(name: string): Promise<string> {
  press(name);
  await turns(1);
  await until("a reason", () => problem() !== null);
  return problem()!;
}
function assertNothingSent(net: Devnet) { assert.deepEqual([net.sent.length, net.lookups.length], [0, 0]); }

// ---- Tests ----

test("the live mode opens only on request, says what it is and never shows a fixture", async t => {
  const net = new Devnet();
  mount(t, net.ports, "");
  await until("Project register");
  assert.match(screen(), /Simulation/);
  await turns();
  assert.deepEqual([net.reads.length, net.balanceReads, net.wallet.connects, net.genesisReads], [0, 0, 0, 0], "the preview used the live ports");

  press("Live devnet", "A");
  await until("the live tokens", () => offers("Select MOTH"));
  assert.equal(page.title, "Live devnet · Bark");
  assert.equal(control("Live devnet", "A").getAttribute("aria-current"), "page");
  assert.equal(page.activeElement.getAttribute("id"), "route-title");
  assert.doesNotMatch(screen(), FIXTURE);
  assert.ok(says("Live · Solana devnet · Test network"));
  // One announcement holds the network and the risk. The same facts stay on the page.
  const spoken = find("DIV", "P").filter(node => node.getAttribute("role") === "status").map(node => node.textContent);
  assert.ok(spoken.some(text => /Solana's test network, not real funds.*you can lose everything you trade.*approve it in your wallet/.test(text)), spoken.join("\n"));
  for (const line of ["Solana devnet · A test network, not real funds", "No wallet connected", "Bark fee 0% (0 bps) · Venue and network fees apply",
    "Anyone can create a token and copy a name. Compare the mint address. You can lose everything you trade."]) assert.ok(says(line), line);
  assertAccessible();

  press("Project register", "A");
  await until("the announcement of the preview", () => find("DIV").some(node => node.getAttribute("role") === "status" && node.textContent === "Fixture preview. Synthetic data only."));
  assert.match(screen(), /Simulation/);
  assert.ok(!says("MOTH"));
});

test("a buy goes from search to a final result with the keyboard alone", async t => {
  const net = new Devnet(), {alice} = net.wallet;
  mount(t, net.ports);
  await until("the live tokens", () => offers("Select FERN"));
  type("Search by name, symbol or mint address", "moth");
  press("Search live tokens");
  await until("1 tokens found for moth");
  assert.ok(!offers("Select FERN"));
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  assert.equal(page.activeElement.getAttribute("id"), "live-token");
  assert.deepEqual(facts("MOTH"), {Name: "Moth Lamp | Chosen by the creator. Anyone can copy it.", Mint: MOTH, Stage: "graduated", Listing: "listed", Decimals: "6",
    Observation: "confirmed · Fresh · observed 4 s before the answer", "Indicative price": "0.0042 USD", "Indicative liquidity": "Unknown — no observation"});
  assertAccessible();

  await connect(net);
  assert.equal(page.activeElement.getAttribute("id"), "live-wallet");
  assert.equal(facts("Your wallet").Address, alice.address);
  assert.ok(says("This wallet holds no tokens."));
  assert.ok(says("Wallet connected · Every signature needs your approval"));

  await quote();
  assert.equal(page.activeElement.getAttribute("id"), "live-ticket");
  const ticket = facts("Buy ticket");
  assert.match(ticket["Amount you pay"]!, /^0\.5 devnet SOL \|/);
  assert.match(ticket["Expected output"]!, /^16000 MOTH \|/);
  assert.match(ticket["Worst output"]!, /^15840 MOTH \|/);
  assert.match(ticket["Bark fee"]!, /^0% \(0 bps\)/);
  assert.match(ticket["Venue fee"]!, /^0\.25% \(25 bps\) reported by the venue/);
  assert.ok(button(PREPARE).disabled, "a trade could be prepared before its review");
  assertAccessible();
  await reviewIt();
  press(PREPARE);
  await until(MATCHES);
  assert.equal(page.activeElement.getAttribute("id"), "live-check");
  net.now += 1_000;
  press("Mark buy ticket as reviewed again");
  await until("the later review", () => says("Buy ticket · 2026-12-30T09:00:01Z · Nothing was signed or sent.") && offers(SIGN));
  assert.deepEqual(net.built, [{network: "devnet", wallet: alice.address, side: "buy", inputMint: WRAPPED_SOL, outputMint: MOTH, amount: "500000000", minimumOut: "15840000000", barkFeeBps: 0}]);
  assert.deepEqual(facts("Check and sign"), {
    "You spend exactly": "0.5 devnet SOL", "You receive at least": "15840 MOTH | Otherwise the trade fails and does not happen.",
    "Most SOL this can take": "0.50205428 devnet SOL | Network fee 15000 lamports · new account rent 2039280 lamports · your payment",
    "Bark fee": "0% (0 bps)", Network: "Solana devnet", Venue: "Test curve | Program " + VENUE, Signature: "1, from Orchard Wallet only",
    "After you sign": "Bark sends the trade once. It cannot be cancelled or undone."});
  assertAccessible();
  assert.deepEqual(net.wallet.asked, [], "the wallet was asked before the user pressed Sign");
  assertNothingSent(net);

  press(SIGN);
  await until("The trade succeeded and is final.");
  await until("the new balances", () => facts("Your wallet").SOL === "1.49794572 devnet SOL");
  // The wallet saw the exact bytes that were checked, and devnet got them with nothing but the signature added.
  const unsigned = compile(alice.address, callsFor(net.built[0]!));
  assert.deepEqual(net.wallet.asked, [{chain: "solana:devnet", address: alice.address, transaction: unsigned}]);
  assert.equal(net.sent.length, 1);
  assert.deepEqual(net.sent[0]!.subarray(65), unsigned.subarray(65));
  assert.ok(alice.signed(net.sent[0]!));
  assert.equal(page.activeElement.getAttribute("id"), "live-result");
  assert.deepEqual(facts("Last trade"), {Trade: "Buy MOTH with devnet SOL", Wallet: alice.address,
    "Transaction id": base58(net.sent[0]!.subarray(1, 65)) + " | Copy it before you close this page. Bark keeps it only while the page is open.", Sent: "2026-12-30T09:00:01Z"});
  assert.ok(says("16000 · Mint " + MOTH));
  assert.ok(!ticketOpen(), "the used ticket is still open");
  assert.equal(control(BUY, "INPUT").value, "");
  assert.doesNotMatch(screen(), FIXTURE);
  assertAccessible();
});

test("a sell spends the token, pays out devnet SOL, and never spends more than the wallet holds", async t => {
  const net = new Devnet(), {alice} = net.wallet;
  net.holdings[HOLDER] = {owner: alice.address, mint: MOTH, amount: 16_000_000_000n};
  await openToken(t, net);
  await connect(net);
  choose("Side", "sell");
  await until("You hold 16000 MOTH in 1 token accounts.");
  await quote("16000.000001", SELL);
  await reviewIt("sell");
  assert.equal(await refusal(PREPARE), "You hold less than this trade sells.");
  net.decimals[MOTH] = 9;
  assert.equal(await refusal(PREPARE), "Devnet reports other decimals for this token, so the amount would mean something else.");
  net.decimals[MOTH] = 6;
  await quote("4000", SELL);
  assert.match(facts("Sell ticket")["Worst output"]!, /^0\.12375 devnet SOL \|/);
  await reviewIt("sell");
  press(PREPARE);
  await until(MATCHES);
  const check = facts("Check and sign");
  assert.equal(check["You spend exactly"], "4000 MOTH");
  assert.equal(check["You receive at least"], "0.12375 devnet SOL | Otherwise the trade fails and does not happen.");
  assert.equal(check["Most SOL this can take"], "0.000015 devnet SOL | Network fee 15000 lamports · new account rent 0 lamports");
  press(SIGN);
  await until("The trade succeeded and is final.");
  await until("the new balances", () => facts("Your wallet").SOL === "2.124985 devnet SOL");
  assert.ok(says("You hold 12000 MOTH in 1 token accounts."));
  assert.deepEqual([net.built.at(-1)!.inputMint, net.built.at(-1)!.outputMint, net.sent.length], [MOTH, WRAPPED_SOL, 1]);
});

test("without ports the live mode reads the page's own market and keeps wallet and trading closed", async t => {
  const net = new Devnet();
  net.now = Math.floor(Date.now() / 1000) * 1000; // Without ports the page uses the browser's clock.
  t.mock.method(globalThis, "fetch", net.fetch);
  mount(t, undefined);
  await until("the live tokens", () => offers("Select MOTH"));
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  assert.ok(says("This host does not offer a wallet connection."));
  await quote();
  await reviewIt();
  assert.ok(button(PREPARE).disabled);
  assert.ok(says("Connect a wallet to continue."));
  assert.deepEqual(net.reads.map(String), ["https://bark.test/market/discovery?sort=recency&limit=50", "https://bark.test/market/projects/moth-lamp", "https://bark.test/tokens/" + MOTH,
    `https://bark.test/market/projects/moth-lamp/quote?inputMint=${WRAPPED_SOL}&outputMint=${MOTH}&amount=500000000&network=devnet`]);
  for (const init of net.requests) {
    assert.deepEqual([init.method, init.credentials, init.redirect, init.cache, init.referrerPolicy, init.body], ["GET", "omit", "error", "no-store", "no-referrer", undefined]);
  }
  assertAccessible();
});

test("a live read that fails or is not live devnet data never turns into a fixture", async t => {
  const net = new Devnet();
  const refused = (code: string, status: number) => json({error: {code, message: "internal detail", requestId: "r1"}}, status === 429 ? {"Retry-After": "5"} : {}, status);
  const silent = "The live source did not answer, or its answer was not live data.", invalid = "The live source gave an answer that failed validation.", absent = "This host does not offer the read.";
  const failures: readonly (readonly [string, () => Response | Promise<Response>, string])[] = [
    ["no connection", () => Promise.reject(Error("internal detail")), silent],
    ["a server error", () => refused("internal", 500), "The live source reported an error."],
    ["too many requests", () => refused("rate_limited", 429), "The live source refuses more requests for now. Wait before you try again."],
    ["a closed route", () => refused("not_implemented", 501), absent],
    ["a host without the route", () => new Response("<h1>internal detail</h1>", {status: 404, headers: {"content-type": "text/html"}}), absent],
    ["a body with another shape", () => json({results: []}), invalid],
    ["a storable answer", () => Response.json(found(net.rows)), invalid],
    ["a labelled synthetic answer", () => json(found(net.rows), {"X-Bark-Synthetic": "true"}), silent],
    ["a scenario of the contract server", () => json(found(net.rows), {"X-Bark-Scenario": "fresh"}), silent],
    ["no observation", () => json(found([], {state: "unavailable", coverage: {examined: null, total: null}})), "The live source has no observation for this search."],
  ];
  net.answer = () => failures[0]![1]();
  mount(t, net.ports);
  await until("the live screen", () => offers("Search live tokens"));
  for (const [name, answer, reason] of failures) {
    net.answer = () => answer();
    press("Search live tokens");
    await turns();
    await until(name, () => find("DIV").some(node => node.getAttribute("role") === "alert"));
    const alert = find("DIV").find(node => node.getAttribute("role") === "alert")!.textContent;
    assert.equal(alert, `Read failed Live tokens · ${reason} No fixture data is shown instead.`, name);
    assert.equal(find("TABLE").length, 0, name);
    assert.doesNotMatch(screen(), /LNTN|Copper Finch|MOTH|internal detail/, name);
    net.answer = path => path === "/market/discovery" ? json(found([])) : null;
    press("Search live tokens");
    await until("No live devnet token matches this search.");
  }

  // Rows of another network, synthetic rows and rows without an exact mint are counted, not shown.
  net.answer = () => null;
  net.rows = [row(MOTH, "MOTH", "Moth Lamp"), row(FERN, "FERN", "Main twin", {id: "a", address: fact({chain: "solana-mainnet", address: FERN})}),
    row(FERN, "FERN", "Practice row", {id: "b", address: fact({chain: "solana-devnet", address: FERN}, {source: "Orchard fixture archive"})}),
    row(FERN, "FERN", "No mint", {id: "c", address: unread}), row(FERN, "FERN", "Short mint", {id: "d", address: fact({chain: "solana-devnet", address: "fern"})})];
  press("Search live tokens");
  await until("4 not shown: on another network, synthetic, or without an exact mint address.");
  assert.deepEqual(find("BUTTON").map(nameOf).filter(name => name.startsWith("Select ")), ["Select MOTH"]);
});

test("a name cannot stand in for a mint, and creator text cannot hide or pose as SOL", async t => {
  const net = new Devnet();
  net.rows = [row(MOTH, "MOTH", "Moth Lamp"), row(FERN, "S\u200BOL", "devnet SOL"), row(place(9), "Dev-SOL", "Verified safe", {id: "sol-twin"})];
  mount(t, net.ports);
  await until("the live tokens", () => offers("Select MOTH"));
  assert.deepEqual(find("BUTTON").filter(node => nameOf(node).startsWith("Select ")).map(node => page.getElementById(node.getAttribute("aria-describedby")!)!.textContent),
    [`Moth Lamp · Mint ${MOTH}`, `devnet SOL · Mint ${FERN}`, `Name withheld · Mint ${place(9)}`]);
  // Both twins are listed by their mint address. The hidden character and the claim are withheld whole.
  assert.ok(offers("Select " + FERN) && offers("Select " + place(9)));
  assert.doesNotMatch(screen(), /Dev-SOL|Verified safe|\u200B/);

  // Answers for a token are used only when they name this exact mint.
  net.answer = path => path === "/market/projects/moth-lamp" ? json({...project(row(MOTH, "MOTH", "Moth Lamp")), address: fact({chain: "solana-devnet", address: FERN})})
    : path.startsWith("/tokens/") ? json(tokenPage(FERN, 0)) : null;
  press("Select MOTH");
  await until("The live source answered for another token.");
  assert.ok(!says("0.0042 USD"));
  assert.equal(facts("MOTH").Decimals, "Unknown. The live source answered for another token.");
  await quote();
  assert.equal(problem(), "The token's decimals are unknown, so an amount cannot be read. The live source answered for another token.");
  assert.ok(!net.reads.some(url => url.pathname.endsWith("/quote")));
});

test("an amount or quote that does not fit gives a reason and no ticket", async t => {
  const net = new Devnet();
  await openToken(t, net);
  for (const text of ["", "0", "-1", "1e3", "0.0000000001", "1,5", "18446744074", " ", "0x10", "٣"]) {
    await quote(text);
    assert.equal(problem(), "Enter a positive amount with at most 9 decimals.", text);
    assert.equal(page.activeElement.getAttribute("id"), "live-amount");
    assert.equal(control(BUY, "INPUT").getAttribute("aria-describedby"), "live-problem");
    assertAccessible();
  }
  assert.ok(!net.reads.some(url => url.pathname.endsWith("/quote")));
  const query = new URLSearchParams({inputMint: WRAPPED_SOL, outputMint: MOTH, amount: "500000000"});
  const answers: readonly (readonly [string, Json, string])[] = [
    ["another project", {top: {projectId: "fern-bell"}}, "The live source has no quote for this trade."],
    ["no preview", {top: {preview: null}}, "The live source has no quote for this trade."],
    ["a delisted token", {top: {listing: fact(listing("delisted"))}}, "The quote does not show this token as listed for trading."],
    ["an unread listing", {top: {listing: unread}}, "The quote does not show this token as listed for trading."],
    ["a synthetic output", {quote: {outAmount: fact("16000000000", {method: "synthetic route"})}}, "The quote is synthetic, so it cannot be used here."],
    ["a synthetic worst output", {quote: {otherAmountThreshold: fact("15840000000", {source: "mock venue"})}}, "The quote is synthetic, so it cannot be used here."],
  ];
  for (const [name, change, reason] of answers) {
    net.answer = path => path.endsWith("/quote") ? json(net.quote("moth-lamp", query, change)) : null;
    await quote();
    assert.equal(problem(), reason, name);
    assert.ok(!ticketOpen(), name);
  }
  // The ticket itself explains a quote for another trade, and offers no review.
  net.answer = path => path.endsWith("/quote") ? json(net.quote("moth-lamp", new URLSearchParams({inputMint: WRAPPED_SOL, outputMint: MOTH, amount: "500000001"}))) : null;
  await quote();
  await until("The quote is for a different amount. A quote for this exact trade is needed.");
  assert.ok(button("Cannot mark as reviewed").disabled && button(PREPARE).disabled);

  net.answer = () => null;
  net.rows = [row(MOTH, "MOTH", "Moth Lamp", {listing: fact(listing("pending"))})];
  press("Search live tokens");
  await until("graduated · pending");
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  await quote();
  assert.equal(problem(), "This token is not listed for trading.");
});

test("a page without a web origin keeps its preview and refuses live reads", async t => {
  t.after(() => { location.origin = "https://bark.test"; });
  location.origin = "null";
  mount(t, undefined, "");
  await until("Simulation");
  await turns();
  go("#live");
  await until("This page cannot ask the live source. No fixture data is shown instead.");
});

type Step = "ticket" | "network" | "building" | "checked" | "signing";
/** Every way to leave a trade, and whether a step still offers it. */
const changes: Record<string, {readonly run: (net: Devnet, render: (ports: LiveDevnetPorts) => void) => void; readonly locked?: true}> = {
  "the wallet switches to another account": {run: net => net.wallet.change(onDevnet(net.wallet.bob))},
  "the wallet leaves devnet": {run: net => net.wallet.change({address: net.wallet.alice.address, chains: ["solana:mainnet"]})},
  "the wallet disconnects": {run: net => net.wallet.change(null)},
  "the user disconnects": {run: () => press("Disconnect")},
  "the user picks another token": {run: () => press("Select FERN")},
  "the user picks the same token again": {run: () => press("Select MOTH")},
  "the user cancels": {run: () => press("Cancel this trade")},
  "the user edits the amount": {run: () => type(BUY, "0.6"), locked: true},
  "the user changes the side": {run: () => choose("Side", "sell"), locked: true},
  "the connection drops": {run: () => connection(false)},
  "the page comes back from the browser's cache": {run: () => { browser.dispatchEvent(new FakeEvent("pageshow", false, true)); }},
  "the user leaves the live mode": {run: () => go("#register")},
  "the host points to another network": {run: (net, render) => render({...net.ports})},
};
for (const [name, {run, locked}] of Object.entries(changes)) test(`${name}: the pending review ends at every step, and late answers count for nothing`, async t => {
  for (const step of ["ticket", "network", "building", "checked", "signing"] as const satisfies readonly Step[]) await t.test(step, async t => {
    const net = new Devnet(), late = gate<void>();
    const render = await (step === "checked" || step === "signing" ? toCheck : toReview)(t, net);
    if (step === "network") {
      net.onGenesis = async () => { await late.wait; return net.genesis; };
      press(PREPARE);
      await until("the network check", () => net.genesisReads === 1);
    }
    if (step === "building") {
      net.onBuild = async request => { await late.wait; return compile(request.wallet, callsFor(request)); };
      press(PREPARE);
      await until("the builder's turn", () => net.built.length === 1);
    }
    if (step === "signing") {
      net.wallet.onSign = async transaction => { await late.wait; return net.wallet.alice.sign(transaction); };
      press(SIGN);
      await until("the wallet's turn", () => net.wallet.asked.length === 1);
    }
    const asked = net.wallet.asked.length, network = net.genesisReads;
    if (locked && (step === "network" || step === "building" || step === "signing")) {
      // The controls are locked for this moment, so the open trade cannot change under the user.
      assert.ok(control("Side", "SELECT").disabled && control(BUY, "INPUT").hasAttribute("readonly"));
      late.open();
      return until(step === "signing" ? "The trade succeeded and is final." : MATCHES);
    }
    run(net, render);
    await until("the end of the review", () => !ticketOpen());
    // A route change shows the new page first. It closes the session right after.
    if (step === "network") await turns();
    late.open();
    // The page looks at a late signature only to tell the user that it was dropped.
    if (step === "signing") await until("a look at the late signature", () => net.genesisReads > network);
    await turns();
    assert.ok(!ticketOpen());
    assert.ok(!says(MATCHES) && !says("Last trade"));
    assert.equal(net.wallet.asked.length, asked, "the wallet was asked again");
    if (step === "network") assert.deepEqual(net.built, [], "a trade that ended was built");
    assertNothingSent(net);
    if (name === "the connection drops") {
      assert.ok(says("The connection changed. " + DROPPED) || step === "signing");
      assert.ok(says("Offline. Live reads and trading are paused. No fixture data is shown instead."));
      assert.ok(button("Get a quote").disabled && button("Search live tokens").disabled);
    }
    if (name.startsWith("the wallet switches")) {
      await until("Bob's balances", () => facts("Your wallet").SOL === "7 devnet SOL");
      assert.equal(facts("Your wallet").Address, net.wallet.bob.address);
    } else if (name.includes("wallet leaves") || name.includes("disconnects") || name.includes("another network") || name.includes("live mode")) {
      assert.equal(net.wallet.listeners.size, 0, "the page still watches the wallet");
      assert.equal(net.ports.balances!.read().status, "idle", "the page still reads balances");
      assert.ok(!says(net.wallet.alice.address));
    } else assert.equal(facts("Your wallet").Address, net.wallet.alice.address);
    if (step === "signing" && name !== "the user leaves the live mode") await until("A signature arrived for a trade that you had left. Bark dropped it and sent nothing.");
  });
});

test("late answers of an older search, token, quote, account or balance reading are ignored", async t => {
  const net = new Devnet(), search = gate<Response>(), details = gate<Response>(), quoted = gate<Response>(), account = gate<LiveAccount>(), balances = gate<void>();
  mount(t, net.ports);
  await until("the live tokens", () => offers("Select MOTH"));
  net.answer = path => path === "/market/search" ? search.wait : null;
  type("Search by name, symbol or mint address", "fern");
  press("Search live tokens");
  net.answer = path => path === "/market/projects/moth-lamp" ? details.wait : null;
  type("Search by name, symbol or mint address", "");
  press("Search live tokens");
  await until("2 tokens found");
  search.open(json(found([row(FERN, "FERN", "Fern Bell")], {query: "fern"})));
  await turns();
  assert.ok(offers("Select MOTH") && says("2 tokens found"));

  press("Select MOTH");
  await turns();
  press("Select FERN");
  await until("Fern's details", () => says("0.0042 USD"));
  details.open(json(project(row(MOTH, "MOTH", "Moth Lamp"))));
  await turns();
  assert.equal(facts("FERN").Mint, FERN);

  net.answer = path => path.endsWith("/quote") ? quoted.wait : null;
  type(BUY, "0.5");
  press("Get a quote");
  await until("the quote's turn", () => net.reads.at(-1)!.pathname.endsWith("/quote"));
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  quoted.open(json(net.quote("fern-bell", new URLSearchParams({inputMint: WRAPPED_SOL, outputMint: FERN, amount: "500000000"}))));
  await turns();
  assert.deepEqual([ticketOpen(), problem()], [false, null]);

  net.wallet.onConnect = () => account.wait;
  press(CONNECT);
  await until("Waiting for your wallet.");
  press("Stop waiting");
  account.open(onDevnet(net.wallet.alice));
  await until("the wallet's own answer", () => net.wallet.selected !== null);
  await turns();
  assert.ok(offers(CONNECT) && !says(net.wallet.alice.address));
  assert.equal(net.wallet.listeners.size, 0);

  net.wallet.onConnect = async () => onDevnet(net.wallet.alice);
  net.onBalances = () => balances.wait;
  press(CONNECT);
  await until("Reading your balances from devnet.");
  net.onBalances = async () => {};
  net.wallet.change(onDevnet(net.wallet.bob));
  balances.open();
  await until("Bob's balances", () => facts("Your wallet").SOL === "7 devnet SOL");
  await turns();
  assert.deepEqual([facts("Your wallet").Address, facts("Your wallet").SOL], [net.wallet.bob.address, "7 devnet SOL"]);
});

test("one press asks the wallet once, and only a valid signature is ever sent", async t => {
  const net = new Devnet(), {alice, bob} = net.wallet;
  await toCheck(t, net);
  const answers: readonly (readonly [string, (transaction: Uint8Array) => Promise<Uint8Array | "declined">, string])[] = [
    ["a refusal", async () => "declined", "You declined the trade in your wallet. Bark sent nothing."],
    ["an error", () => Promise.reject(Error("internal wallet detail")), "The wallet returned no signature. Bark sent nothing."],
    ["no bytes", async () => undefined as never, "The wallet returned no signature. Bark sent nothing."],
    ["the unsigned bytes", async bytes => bytes, "The wallet returned a signature that does not fit this trade. Bark did not send it."],
    ["a signature of another account", async bytes => bob.sign(bytes), "The wallet returned a signature that does not fit this trade. Bark did not send it."],
    ["a cut transaction", async bytes => alice.sign(bytes).slice(0, -1), "The wallet returned a different transaction. Bark did not send it."],
    ["a changed transaction with a valid signature", async bytes => { const other = bytes.slice(); other[other.length - 8]! ^= 1; return alice.sign(other); }, "The wallet returned a different transaction. Bark did not send it."],
  ];
  for (const [index, [name, onSign, reason]] of answers.entries()) {
    const answer = gate<void>();
    net.wallet.onSign = async bytes => { await answer.wait; return onSign(bytes); };
    press(SIGN);
    await until("the wallet's turn", () => net.wallet.asked.length === index + 1);
    assert.equal(button("Waiting for Orchard Wallet").getAttribute("aria-disabled"), "true");
    for (let more = 0; more < 3; more++) activate(button("Waiting for Orchard Wallet"));
    answer.open();
    await until("a reason", () => problem() !== null);
    assert.equal(problem(), reason, name);
    assert.equal(page.activeElement.getAttribute("id"), "live-ticket", name);
    assert.equal(net.wallet.asked.length, index + 1, name);
    assert.ok(!offers(SIGN), "the checked bytes can be used twice");
    press(PREPARE);
    await until(MATCHES);
  }
  assertNothingSent(net);
  // The bytes were asked for again each time, and the trade still works after every refusal.
  net.wallet.onSign = async bytes => alice.sign(bytes);
  press(SIGN);
  await until("The trade succeeded and is final.");
  assert.equal(net.sent.length, 1);
});

test("another network ends the trade before the check, before the wallet and before sending", async t => {
  const left = "The connection does not lead to Solana devnet, so your wallet was disconnected from this page.";
  for (const moment of ["check", "wallet", "send"] as const) await t.test(moment, async t => {
    const net = new Devnet();
    await (moment === "check" ? toReview : toCheck)(t, net);
    if (moment === "send") net.wallet.onSign = async bytes => { net.genesis = MAINNET_GENESIS; return net.wallet.alice.sign(bytes); };
    else net.genesis = MAINNET_GENESIS;
    press(moment === "check" ? PREPARE : SIGN);
    await until(left);
    assert.equal(net.wallet.asked.length, moment === "send" ? 1 : 0);
    assert.equal(net.built.length, moment === "check" ? 0 : 1);
    assert.ok(offers(CONNECT) && !says(net.wallet.alice.address));
    assert.ok(!ticketOpen());
    assertNothingSent(net);
  });
  await t.test("a network that cannot be read", async t => {
    const net = new Devnet(), unread = "The network could not be checked. Bark sent nothing.";
    await toReview(t, net);
    net.onGenesis = () => Promise.reject(Error("internal endpoint detail"));
    assert.equal(await refusal(PREPARE), unread);
    assert.deepEqual(net.built, []);
    net.onGenesis = async () => net.genesis;
    press(PREPARE);
    await until(MATCHES);
    net.onGenesis = () => Promise.reject(Error("internal endpoint detail"));
    assert.equal(await refusal(SIGN), unread);
    assert.deepEqual(net.wallet.asked, []);
    assertNothingSent(net);
  });
});

test("the check takes four round trips, and the address goes out only after a network check", async t => {
  const net = new Devnet(), {address} = net.wallet.alice, trips: Record<number, string[]> = {};
  t.mock.timers.enable({apis: ["setTimeout", "setInterval"]});
  await turns(1); // Node prints its warning about mock timers now, before the test collects errors.
  await toReview(t, net);
  // Every call now takes 50 ms on a clock that only this test moves.
  let ms = 0;
  net.onCall = (name, sent) => {
    (trips[ms] ??= []).push(name + (sent.includes(address) ? " with the address" : ""));
    return new Promise(resolve => { setTimeout(resolve, 50); });
  };
  press(PREPARE);
  await turns();
  for (; !says(MATCHES) && ms < 1_000; await turns()) { ms += 10; t.mock.timers.tick(10); }
  assert.ok(ms < 240, `the check took ${ms} ms: ${JSON.stringify(trips)}`);
  assert.equal(problem(), null);
  for (const names of Object.values(trips)) names.sort();
  assert.deepEqual(trips, {0: ["getGenesisHash", "network check"],
    50: ["build with the address", "getBalance with the address", "getTokenAccountsByOwner with the address", "getTokenAccountsByOwner with the address"],
    100: ["getMultipleAccounts with the address"], 150: ["simulate with the address"]});
  assert.equal(ms, 200);
  assert.deepEqual([net.built.length, net.built[0]!.barkFeeBps, net.wallet.asked.length], [1, 0, 0]);
  assertNothingSent(net);
});

test("nothing is built before devnet and a fresh ticket are confirmed, though the balances are already loading", async t => {
  const cases: readonly (readonly [string, (net: Devnet) => string | Promise<string>, string])[] = [
    ["mainnet", () => MAINNET_GENESIS, "The connection does not lead to Solana devnet, so your wallet was disconnected from this page."],
    ["no hash", () => undefined as never, "The connection does not lead to Solana devnet, so your wallet was disconnected from this page."],
    ["an error", () => Promise.reject(Error("internal endpoint detail")), "The network could not be checked. Bark sent nothing."],
    ["a quote that expired meanwhile", net => { net.now += 30_000; return DEVNET_GENESIS; }, "The quote expired at 2026-12-30T09:00:30Z. A new quote is needed."],
  ];
  for (const [name, answer, reason] of cases) await t.test(name, async t => {
    const net = new Devnet(), network = gate<string>();
    await toReview(t, net);
    const before = net.balanceReads;
    net.onGenesis = () => network.wait;
    press(PREPARE);
    await turns();
    assert.ok(net.balanceReads > before, "the balances wait for the network check");
    assert.deepEqual([net.built.length, says("Checking the transaction"), says(MATCHES)], [0, true, false]);
    network.open(answer(net));
    await until(reason);
    await turns();
    assert.deepEqual([net.built.length, net.counted.length, net.wallet.asked.length], [0, 0, 0]);
    assert.ok(!says(MATCHES) && !offers(SIGN) && !says("internal"));
    assertNothingSent(net);
  });
});

test("bytes built while the balances loaded are dropped unread when the balances or the quote fail", async t => {
  const failed = "Your balances could not be read just now, so the trade cannot be checked.";
  /** A check whose balances are held back. The builder's turn comes without them. */
  const loading = async (t: TestContext) => {
    const net = new Devnet(), balances = gate<void>();
    await toReview(t, net);
    net.onCall = async name => { if (name === "getGenesisHash") await balances.wait; };
    // These bytes pay 13,000 lamports. A later honest answer pays 15,000.
    net.onBuild = async request => compile(request.wallet, [limit(200_000n), price(40_000n), ...callsFor(request).slice(2)]);
    return {net, balances};
  };
  const start = async (net: Devnet) => {
    press(PREPARE);
    await turns();
    assert.equal(net.built.length, 1, "the builder waits for the balances");
    assertUnseen(net);
  };
  const assertUnseen = (net: Devnet) => {
    assert.deepEqual([net.counted.length, net.wallet.asked.length], [0, 0], "the bytes went on");
    assert.ok(!says("You spend exactly") && !says("13000 lamports") && !says(MATCHES) && !offers(SIGN), screen());
    assertNothingSent(net);
  };
  await t.test("the balances fail", async t => {
    const {net, balances} = await loading(t);
    await start(net);
    balances.open(Promise.reject(Error("internal")));
    await until("a reason", () => problem() !== null);
    assert.equal(problem(), failed);
    assert.ok(says("These balances may have changed since they were read."));
    await turns();
    assertUnseen(net);
    // The next check asks for new bytes and shows only those.
    net.onCall = async () => {};
    net.onBuild = async request => compile(request.wallet, callsFor(request));
    press(PREPARE);
    await until(MATCHES);
    assert.equal(net.built.length, 2);
    assert.match(facts("Check and sign")["Most SOL this can take"]!, /Network fee 15000 lamports/);
  });
  await t.test("the quote expires", async t => {
    const {net, balances} = await loading(t);
    await start(net);
    net.now += 30_000;
    balances.open();
    await until("a reason", () => problem() !== null);
    assert.equal(problem(), "The quote expired at 2026-12-30T09:00:30Z. A new quote is needed.");
    await turns();
    assertUnseen(net);
    assert.ok(button(PREPARE).disabled);
  });
  const answers: readonly (readonly [string, Devnet["onBuild"]])[] = [["answers", async request => compile(request.wallet, callsFor(request))], ["fails too", () => Promise.reject(Error("internal"))]];
  for (const [ends, answer] of answers) await t.test("the balances fail before the builder " + ends, async t => {
    const {net, balances} = await loading(t), builder = gate<void>();
    net.onBuild = async request => { await builder.wait; return answer(request); };
    await start(net);
    balances.open(Promise.reject(Error("internal")));
    // The reason shows before the builder answers, and that late answer changes nothing.
    for (const step of [() => {}, () => { builder.open(); }]) {
      step();
      await turns();
      assert.equal(problem(), failed);
      assertUnseen(net);
    }
  });
  await t.test("the builder fails while the balances still load", async t => {
    const {net, balances} = await loading(t), reason = "The transaction could not be built. Get a new quote and try again.";
    net.onBuild = () => Promise.reject(Error("internal"));
    await start(net);
    for (const step of [() => {}, () => { balances.open(); }]) {
      step();
      await turns();
      assert.equal(problem(), reason);
      assertUnseen(net);
    }
    assert.equal(facts("Your wallet").SOL, "2 devnet SOL");
  });
  await t.test("a newer balance reading fails while the builder still works", async t => {
    const {net, balances} = await loading(t), builder = gate<void>();
    net.onBuild = async request => { await builder.wait; return compile(request.wallet, callsFor(request)); };
    balances.open();
    await start(net);
    net.onCall = () => Promise.reject(Error("internal"));
    await refreshNow();
    await until("These balances may have changed since they were read.");
    assert.equal(problem(), null);
    net.onCall = async () => {};
    builder.open();
    await until("a reason", () => problem() !== null);
    assert.equal(problem(), failed);
    assertUnseen(net);
  });
});

test("a wallet without a devnet account is not used", async t => {
  const net = new Devnet(), {alice} = net.wallet;
  await openToken(t, net);
  const accounts: readonly unknown[] = [{address: alice.address, chains: ["solana:mainnet"]}, {address: alice.address, chains: []}, {address: "alice", chains: ["solana:devnet"]},
    {address: alice.address, chains: "solana:devnet"}, null];
  for (const account of accounts) {
    net.wallet.onConnect = async () => account as LiveAccount;
    press(CONNECT);
    await until("This wallet has no account on Solana devnet. Switch it to devnet and connect again.");
    assert.equal(net.wallet.listeners.size, 0);
    net.wallet.onConnect = () => Promise.reject(Error("internal wallet detail"));
    press(CONNECT);
    await until("The wallet did not connect.");
  }
  assert.equal(net.balanceReads, 0);
  net.wallet.onConnect = async () => onDevnet(alice);
  net.wallet.subscribe = () => { throw Error("no events"); };
  press(CONNECT);
  await until("This wallet cannot report a change of account, so it is not used.");
  assert.ok(offers(CONNECT) && !says("internal wallet detail"));
});

test("the check refuses any transaction other than the reviewed trade", () => {
  const wallet = place(1), buy: TransactionRequest = {network: "devnet", wallet, side: "buy", inputMint: WRAPPED_SOL, outputMint: MOTH, amount: "500000000", minimumOut: "15840000000", barkFeeBps: 0};
  const sell: TransactionRequest = {...buy, side: "sell", inputMint: MOTH, outputMint: WRAPPED_SOL, amount: "4000000000", minimumOut: "123750000"};
  type Tokens = Parameters<typeof readUnsigned>[3];
  const holding = (amount: bigint, change: Json = {}) => ({status: "observed", account: HOLDER, mint: MOTH, amount, ...change}) as unknown as Tokens[number];
  const held: Tokens = [holding(4_000_000_000n)];
  const plan = {from: WRAPPED, to: HOLDER, input: WRAPPED_SOL, output: MOTH, amount: 500_000_000n, least: 15_840_000_000n};
  const [units, micro, wrap, account, fund, synced, trade, unwrap] = callsFor(buy) as [Call, Call, Call, Call, Call, Call, Call, Call];
  const rest = [wrap, account, fund, synced, trade, unwrap];
  const check = (transaction: Uint8Array, request = buy, tokens: Tokens = [], venues = [venue]) => readUnsigned(transaction, request, venues, tokens);

  // What is accepted: both versions, a venue that takes SOL from the wallet itself, and a plain venue call.
  for (const legacy of [false, true]) {
    const bytes = compile(wallet, callsFor(buy), {legacy}), checked = check(bytes);
    assert.deepEqual([checked.amountIn, checked.minimumOut, checked.networkFee, checked.newAccounts, checked.venue, checked.venueProgram, checked.blockhash],
      [500_000_000n, 15_840_000_000n, FEE, 1, "Test curve", VENUE, place(99)]);
    assert.deepEqual(checked.wire, bytes);
    assert.notEqual(checked.wire, bytes, "the checked bytes can be changed from outside");
    assert.deepEqual(checked.wire.slice(checked.payerAt, checked.payerAt + 32), bytesOf(wallet));
  }
  assert.equal(check(compile(wallet, [account, swap(wallet, {...plan, from: wallet})])).networkFee, 5_000n);
  assert.equal(check(compile(wallet, [swap(wallet, {...plan, from: wallet, least: 15_840_000_001n})]), buy, held).minimumOut, 15_840_000_001n);
  assert.equal(check(compile(wallet, callsFor(sell)), sell, held).newAccounts, 0);
  // The test run counts the wrapped account when SOL can come back through it. What it cannot see there is the credit.
  const wrappedSol: Tokens = [holding(1_000_000_000n, {account: WRAPPED, mint: WRAPPED_SOL})], paid = swap(wallet, {from: HOLDER, to: wallet, input: MOTH, output: WRAPPED_SOL, amount: 4_000_000_000n, least: 123_750_000n});
  const unseen = (status: string) => ({status, account: WRAPPED}) as unknown as Tokens[number];
  const counts: readonly (readonly [string, readonly Call[], TransactionRequest, Tokens, readonly string[], bigint])[] = [
    ["a buy that closes the account", callsFor(buy), buy, [], [wallet, WRAPPED], 0n],
    ["a buy that closes an account from before", callsFor(buy), buy, wrappedSol, [wallet, WRAPPED], 0n],
    ["a buy from an open account", [account, trade], buy, wrappedSol, [wallet, WRAPPED], 0n],
    ["a buy from an account that was not read", [wrap, account, transfer(wallet, WRAPPED, 100_000_000n), synced, trade], buy, [], [wallet], 400_000_000n],
    ["a buy from the wallet itself", [account, swap(wallet, {...plan, from: wallet})], buy, wrappedSol, [wallet], 0n],
    ["a sell that closes the account", callsFor(sell), sell, held, [wallet, WRAPPED], 123_750_000n],
    ["a sell to the wallet itself", [paid], sell, held, [wallet], 123_750_000n],
    ["a sell that leaves its SOL wrapped", callsFor(sell).slice(0, -1), sell, held, [wallet], 0n],
    ["a sell that opens a closed account again", callsFor(sell).slice(0, -1), sell, [...held, unseen("missing")], [wallet], 0n],
    ["a sell into an open account", callsFor(sell).slice(0, -1), sell, [...held, ...wrappedSol], [wallet, WRAPPED], 123_750_000n],
    ["a sell into an account that could not be read", callsFor(sell).slice(0, -1), sell, [...held, unseen("unreadable")], [wallet, WRAPPED], 123_750_000n],
    ["a sell to the wallet itself that names a wrapped account", [{...paid, accounts: [...paid.accounts, WRAPPED]}], sell, [...held, ...wrappedSol], [wallet, WRAPPED], 123_750_000n],
  ];
  for (const [name, calls, request, tokens, solAccounts, credit] of counts) {
    const checked = check(compile(wallet, calls), request, tokens);
    assert.deepEqual([checked.solAccounts, checked.credit], [solAccounts, credit], name);
    // Only a wrapped account that stays open, and that the balances do not show, is left out.
    assert.equal(checked.uncounted, ["a buy from an account that was not read", "a sell that leaves its SOL wrapped", "a sell that opens a closed account again"].includes(name), name);
  }
  // The highest priority fee is 0.01 SOL. It is rounded up to whole lamports.
  assert.equal(check(compile(wallet, [limit(1_000_000n), price(10_000_000n), ...rest])).networkFee, 10_005_000n);
  assert.equal(check(compile(wallet, [limit(1n), price(1n), ...rest])).networkFee, 5_001n);

  const single = "The transaction must hold exactly one trade on a venue that this page knows.";
  const foreign = "The transaction changes a token account outside this trade.", moved = "The transaction moves SOL outside this trade.";
  const refusals: readonly (readonly [string, readonly Call[] | Uint8Array, string, Wire?])[] = [
    ["another payer", compile(STRANGER, callsFor(buy)), "Another account pays for the transaction."],
    ["a second signer", callsFor(buy), "The transaction needs a signature from somebody else.", {signers: 2}],
    ["a filled signature slot", callsFor(buy), "The transaction is already signed.", {slot: 9}],
    ["a newer version", callsFor(buy), "The transaction has a version that this page cannot read.", {version: 129}],
    ["a lookup table", callsFor(buy), "The transaction loads accounts from a lookup table, which this page cannot show you.", {lookups: 1}],
    ["bytes after the end", callsFor(buy), "The transaction has bytes after its end.", {tail: [0]}],
    ["an account named twice", callsFor(buy), "The transaction names an account twice.", {accounts: [...new Set([wallet, ...callsFor(buy).flatMap(call => [...call.accounts, call.program])]), wallet]}],
    ["a padded length", Uint8Array.from([129, 0, ...compile(wallet, callsFor(buy)).subarray(1)]), "The transaction has a malformed length."],
    ["too many bytes", new Uint8Array(1_233), "The transaction is larger than the network accepts."],
    ["no bytes", new Uint8Array(0), "The transaction is incomplete."],
    ["an account index out of range", (() => { const bytes = compile(wallet, [trade]); bytes[bytes.length - 28] = 250; return bytes; })(), "The transaction points to an account that it does not name."],
    ["no trade", [wrap, account], single],
    ["two trades", [...rest, trade], single],
    ["an unread venue instruction", [account, {...trade, data: [78, ...new Array<number>(24).fill(0)]}], "The transaction holds a venue instruction that this page cannot read."],
    ["another token", [...rest.slice(0, 4), swap(wallet, {...plan, output: FERN})], "The transaction trades other tokens than the ones you reviewed."],
    ["the opposite side", [...rest.slice(0, 4), swap(wallet, {...plan, input: MOTH, output: WRAPPED_SOL})], "The transaction trades other tokens than the ones you reviewed."],
    ["one lamport more", [...rest.slice(0, 4), swap(wallet, {...plan, amount: 500_000_001n})], "The transaction spends another amount than the one you reviewed."],
    ["one lamport less", [...rest.slice(0, 4), swap(wallet, {...plan, amount: 499_999_999n})], "The transaction spends another amount than the one you reviewed."],
    ["a lower minimum", [...rest.slice(0, 4), swap(wallet, {...plan, least: 15_839_999_999n})], "The transaction accepts less than the worst output you reviewed."],
    ["an added fee", [...rest.slice(0, 4), swap(wallet, {...plan, fee: 1n})], "The transaction adds a fee for Bark or a referrer, or does not rule it out. Bark charges no fee."],
    ["a foreign paying account", [account, swap(wallet, {...plan, from: STRANGER})], "The transaction pays from an account that is not known to be yours."],
    ["a foreign receiving account", [wrap, fund, swap(wallet, {...plan, to: STRANGER})], "The transaction pays out to an account that is not known to be yours."],
    ["the wallet itself as token account", [wrap, fund, swap(wallet, {...plan, to: wallet})], "The transaction pays out to an account that is not known to be yours."],
    ["a new account for a stranger", [{...account, accounts: [wallet, HOLDER, STRANGER, MOTH]}, trade], "The transaction creates an account that this trade does not need."],
    ["a new account of another token", [create(wallet, HOLDER, FERN), trade], "The transaction creates an account that this trade does not need."],
    ["a stranger's transfer", [...rest, transfer(wallet, STRANGER, 1n)], moved],
    ["another System instruction", [...rest, {program: SYSTEM, accounts: [wallet, WRAPPED], data: [1, 0, 0, 0, ...u64(1n)]}], moved],
    ["a transfer to the wallet itself", [account, swap(wallet, {...plan, from: wallet}), transfer(wallet, wallet, 1n)], moved],
    ["more SOL than the trade", [...rest, transfer(wallet, WRAPPED, 1n)], "The transaction moves more SOL than this trade spends."],
    ["a token approval", [...rest, {program: TOKENS, accounts: [HOLDER, STRANGER, wallet], data: [4, ...u64(1n)]}], foreign],
    ["a token transfer", [...rest, {program: TOKENS_2022, accounts: [HOLDER, STRANGER, wallet], data: [3, ...u64(1n)]}], foreign],
    ["a new account owner", [...rest, {program: TOKENS, accounts: [WRAPPED, wallet], data: [6, 2, 1, ...bytesOf(STRANGER)]}], foreign],
    ["a closed account that pays a stranger", [...rest.slice(0, 5), close(WRAPPED, STRANGER, wallet)], foreign],
    ["a closed token account", [...rest, close(HOLDER, wallet)], foreign],
    ["a wrapped account that opens again after its close", [...rest, wrap], foreign],
    ["a wrapped account closed before the trade", [unwrap, wrap, account, fund, synced, trade], foreign],
    ["an unknown program", [...rest, {program: STRANGER, accounts: [wallet], data: []}], "The transaction calls a program that this page does not know: " + STRANGER],
    ["a priority fee above the limit", [limit(1_400_000n), price(7_142_858n), ...rest], "The priority fee of 0.010000002 devnet SOL is higher than the limit of 0.01 devnet SOL."],
    ["a priority fee without its units", [micro, ...rest], "The transaction sets a priority fee without its limit."],
    ["two unit limits", [units, units, ...rest], "The transaction has an unknown compute budget."],
    ["an unknown budget instruction", [{program: BUDGET, accounts: [], data: [9]}, ...rest], "The transaction has an unknown compute budget."],
  ];
  for (const [name, input, message, wire] of refusals) {
    assert.throws(() => check(input instanceof Uint8Array ? input : compile(wallet, input, wire)), {message}, name);
  }
  assert.throws(() => check(undefined as never), {message: "The builder returned no transaction."});
  assert.throws(() => check(compile(wallet, rest), buy, [], []), /exactly one trade on a venue/);
  assert.throws(() => check(compile(wallet, rest), buy, [], [{...venue, readTrade: () => { throw Error("internal"); }}]), {message: "The transaction holds a venue instruction that this page cannot read."});
  // A sell needs an observed account with enough of the token. A frozen reading or another owner's list is no proof.
  for (const tokens of [[], [holding(3_999_999_999n)], [{status: "unavailable", account: HOLDER} as unknown as Tokens[number]], [holding(4_000_000_000n, {mint: FERN})]]) {
    assert.throws(() => check(compile(wallet, callsFor(sell)), sell, tokens), /You hold less than this trade sells\.|not known to be yours\./);
  }
});

test("a changed or cut transaction is refused or still carries the reviewed terms", () => {
  const wallet = place(1), request: TransactionRequest = {network: "devnet", wallet, side: "buy", inputMint: WRAPPED_SOL, outputMint: MOTH, amount: "500000000", minimumOut: "15840000000", barkFeeBps: 0};
  const honest = compile(wallet, callsFor(request));
  let refused = 0, kept = 0;
  const examine = (bytes: Uint8Array) => {
    try {
      const checked = readUnsigned(bytes, request, [venue], []);
      assert.deepEqual([checked.amountIn, checked.venueProgram], [500_000_000n, VENUE]);
      assert.ok(checked.minimumOut >= 15_840_000_000n && checked.networkFee <= 10_005_000n && checked.newAccounts <= 2);
      assert.deepEqual(checked.wire.slice(checked.payerAt, checked.payerAt + 32), bytesOf(wallet));
      kept++;
    } catch (error) {
      // Any other error type is a crash of the reader, not a decision.
      assert.equal((error as Error).constructor.name, "Refusal", String(error));
      refused++;
    }
  };
  for (let at = 0; at < honest.length; at++) {
    for (const flip of [1, 128, 255]) { const bytes = honest.slice(); bytes[at]! ^= flip; examine(bytes); }
    examine(honest.slice(0, at));
  }
  assert.ok(refused > 1_000 && kept > 50, `${refused} refused, ${kept} kept`);
  fc.assert(fc.property(fc.uint8Array({maxLength: 1_300}), bytes => { examine(bytes); }), {numRuns: 500, seed: 41});
});

test("the test run and the balances decide whether there is anything to sign", async t => {
  const net = new Devnet(), {alice} = net.wallet, home = alice.address;
  await toReview(t, net);
  const run = (change: bigint) => async (before: bigint, after: bigint) => ({status: "succeeded", lamportsBefore: before, lamportsAfter: after + change} as const);
  const honest = net.onSimulate, build = net.onBuild;
  const cases: readonly (readonly [string, () => void, string])[] = [
    ["a failed run", () => { net.onSimulate = async () => ({status: "failed"}); }, "The transaction failed in a devnet test run, so there is nothing to sign."],
    ["an unknown run", () => { net.onSimulate = async () => ({status: "unknown"}); }, "The transaction could not be test-run on devnet, so there is nothing to sign."],
    ["an error", () => { net.onSimulate = () => Promise.reject(Error("internal")); }, "The transaction could not be test-run on devnet, so there is nothing to sign."],
    ["no lamports", () => { net.onSimulate = async () => ({status: "succeeded"}) as never; }, "The test run did not report your SOL, so there is nothing to sign."],
    ["one lamport too many", () => { net.onSimulate = run(-1n); }, "In a test run the transaction took 0.002039281 devnet SOL more than the trade and its fees."],
    ["a build error", () => { net.onBuild = () => Promise.reject(Error("internal")); }, "The transaction could not be built. Get a new quote and try again."],
    ["another trade", () => { net.onBuild = async request => compile(request.wallet, callsFor({...request, amount: "500000001"})); }, "The transaction spends another amount than the one you reviewed."],
    ["a higher network fee", () => { net.onBuild = async request => compile(request.wallet, [limit(200_000n), price(50_001n), ...callsFor(request).slice(2)]); }, "The transaction pays a higher network fee than your reviewed quote."],
    ["too little SOL", () => { net.sol[home] = 500_014_999n; }, "This trade can take 0.500015 devnet SOL and your wallet holds 0.500014999 devnet SOL."],
    ["an unread balance", () => { net.onBalances = () => Promise.reject(Error("internal")); net.genesis = MAINNET_GENESIS; net.onGenesis = async () => DEVNET_GENESIS; }, "Your balances could not be read just now, so the trade cannot be checked."],
  ];
  for (const [name, arrange, reason] of cases) {
    arrange();
    assert.equal(await refusal(PREPARE), reason, name);
    assert.ok(!offers(SIGN), name);
    net.onSimulate = honest;
    net.onBuild = build;
    net.onBalances = async () => {};
    net.genesis = DEVNET_GENESIS;
    net.sol[home] = 2_000_000_000n;
    assert.ok(!says("internal"), name);
  }
  assert.deepEqual(net.wallet.asked, []);
  assertNothingSent(net);
  // The same review still counts, and an honest answer goes through.
  press(PREPARE);
  await until(MATCHES);
});

test("the test run finds a debit that the trade's own SOL would hide", async t => {
  const debit = "Most SOL this can take", more = (amount: string) => `In a test run the transaction took ${amount} devnet SOL more than the trade and its fees.`;
  const direct = ({wallet, inputMint, outputMint, amount, minimumOut}: TransactionRequest) =>
    [limit(200_000n), price(50_000n), swap(wallet, {from: HOLDER, to: wallet, input: inputMint, output: outputMint, amount: BigInt(amount), least: BigInt(minimumOut)})];
  const unwrapped = (request: TransactionRequest) => callsFor(request).filter(({program, data}) => program !== SYSTEM && !(program === TOKENS && data[0] === 9));
  const sale = "0.000015 devnet SOL | Network fee 15000 lamports · new account rent 0 lamports";
  const purchase = "0.50205428 devnet SOL | Network fee 15000 lamports · new account rent 2039280 lamports · your payment";
  // A sell pays out 0.125 SOL here, and at least 0.12375 was reviewed. So the first 0.00125 SOL is still a better price.
  const cases: readonly {readonly name: string; readonly side: "buy" | "sell"; readonly wrapped?: true; readonly plan?: Devnet["plan"]; readonly shown: string; readonly after: string;
    readonly hidden: readonly (readonly [bigint, string])[]}[] = [
    {name: "a sell", side: "sell", shown: sale, after: "2.124985 devnet SOL",
      hidden: [[1_250_001n, "0.000000001"], [50_000_000n, "0.04875"], [124_000_000n, "0.12275"], [125_000_000n, "0.12375"]]},
    {name: "a sell paid to the wallet itself", side: "sell", plan: direct, shown: sale, after: "2.124985 devnet SOL", hidden: [[1_250_001n, "0.000000001"], [125_000_000n, "0.12375"]]},
    {name: "a sell that closes a wrapped account from before", side: "sell", wrapped: true, shown: sale, after: "3.12702428 devnet SOL", hidden: [[1_250_001n, "0.000000001"], [900_000_000n, "0.89875"]]},
    {name: "a sell that leaves a wrapped account from before open", side: "sell", wrapped: true, plan: request => callsFor(request).slice(0, -1), shown: sale, after: "1.999985 devnet SOL",
      hidden: [[1_250_001n, "0.000000001"], [900_000_000n, "0.89875"], [1_125_000_000n, "1.12375"]]},
    {name: "a buy that closes a wrapped account from before", side: "buy", wrapped: true, shown: purchase, after: "2.499985 devnet SOL", hidden: [[1n, "0.002039281"], [900_000_000n, "0.90203928"]]},
    {name: "a buy that spends wrapped SOL and leaves the account open", side: "buy", wrapped: true, plan: unwrapped, shown: purchase, after: "1.99794572 devnet SOL", hidden: [[1n, "0.002039281"], [400_000_000n, "0.40203928"]]},
  ];
  for (const {name, side, wrapped, plan, shown, after, hidden} of cases) await t.test(name, async t => {
    const net = new Devnet(), {alice} = net.wallet, honest = net.onSimulate;
    if (side === "sell") net.holdings[HOLDER] = {owner: alice.address, mint: MOTH, amount: 16_000_000_000n};
    if (wrapped) net.holdings[WRAPPED] = {owner: alice.address, mint: WRAPPED_SOL, amount: 1_000_000_000n};
    if (plan) net.plan = plan;
    await openToken(t, net);
    await connect(net);
    if (side === "sell") choose("Side", "sell");
    await quote(...(side === "sell" ? ["4000", SELL] : ["0.5"]));
    await reviewIt(side);
    for (const [extra, amount] of hidden) {
      net.onSimulate = async (lamportsBefore, lamportsAfter) => ({status: "succeeded", lamportsBefore, lamportsAfter: lamportsAfter - extra});
      assert.equal(await refusal(PREPARE), more(amount), String(extra));
      assert.ok(!offers(SIGN), String(extra));
    }
    assertNothingSent(net);
    net.onSimulate = honest;
    press(PREPARE);
    await until(MATCHES);
    assert.equal(facts("Check and sign")[debit], shown);
    assert.deepEqual(net.counted.at(-1), plan === direct ? [alice.address] : [alice.address, WRAPPED]);
    press(SIGN);
    await until("The trade succeeded and is final.");
    await until("the new balances", () => facts("Your wallet").SOL === after);
  });
});

test("an open wrapped account that the balances left out is not taken for a new one", async t => {
  const net = new Devnet(), {alice} = net.wallet;
  net.holdings[WRAPPED] = {owner: alice.address, mint: WRAPPED_SOL, amount: 1_000_000_000n};
  await toReview(t, net);
  // The payment comes from SOL that was wrapped before. The builder knows that account, and this reading does not.
  net.lists = false;
  net.plan = request => callsFor(request).filter(({program, data}) => program !== SYSTEM && !(program === TOKENS && data[0] === 9));
  assert.equal(await refusal(PREPARE), "Some of your balances could not be read, so the trade cannot be checked.");
  assert.ok(says("Some balances are missing from this reading.") && !offers(SIGN));
  assert.deepEqual(net.counted, []);
  // A trade that closes the account counts it without the list. A full reading counts it too.
  for (const [lists, plan] of [[false, callsFor], [true, net.plan]] as const) {
    net.lists = lists;
    net.plan = plan;
    press(PREPARE);
    await until(MATCHES);
    assert.deepEqual(net.counted.at(-1), [alice.address, WRAPPED]);
    await quote();
    await reviewIt();
  }
  assertNothingSent(net);
});

test("an expired quote closes the ticket, the check and the sending", async t => {
  const net = new Devnet();
  await toCheck(t, net);
  // The wallet stays open until the last second of the quote is over.
  net.wallet.onSign = async bytes => { net.now += 30_000; return net.wallet.alice.sign(bytes); };
  assert.equal(await refusal(SIGN), "The quote expired at 2026-12-30T09:00:30Z. A new quote is needed. Bark sent nothing.");
  assertNothingSent(net);
  assert.ok(button(PREPARE).disabled && button("Cannot mark as reviewed").disabled);
  await quote();
  await until("a fresh ticket", () => offers("Mark buy ticket as reviewed"));
  assert.ok(button(PREPARE).disabled, "the review of an older quote still counts");

  await reviewIt();
  net.onBuild = async request => { net.now += 30_000; return compile(request.wallet, callsFor(request)); };
  assert.equal(await refusal(PREPARE), "The quote expired at 2026-12-30T09:01:00Z. A new quote is needed.");
  // Nothing happens when a quote expires on the screen, so the page looks at the clock itself.
  net.onBuild = async request => compile(request.wallet, callsFor(request));
  await quote();
  await until("a fresh ticket", () => offers("Mark buy ticket as reviewed"));
  net.now += 30_000;
  await until("the expiry", () => find("BUTTON").some(node => nameOf(node) === "Cannot mark as reviewed" && node.disabled));
  assert.equal(net.wallet.asked.length, 1);
});

test("an unknown outcome blocks a second trade until devnet gives a final answer", async t => {
  const net = new Devnet(), unknown = "Outcome unknown. Don't retry. The trade may still have gone through.", again = "Check the outcome again";
  const reply = (change: Partial<LiveConfirmation>) => async (signature: string) => ({signature, confirmationStatus: "finalized", execution: "succeeded", ...change}) as LiveConfirmation;
  await toCheck(t, net);
  net.onSend = () => Promise.reject(Error("internal endpoint detail"));
  press(SIGN);
  await until(unknown);
  assert.equal(net.sent.length, 1);
  assert.ok(!says("internal endpoint detail"));
  const signature = base58(net.sent[0]!.subarray(1, 65));
  const quotes = () => net.reads.filter(url => url.pathname.endsWith("/quote")).length;
  const blocked = async () => {
    assert.ok(button("Get a quote").disabled);
    assert.ok(says("Your last trade has no final outcome yet. Check it below before you trade again."));
    // The action itself refuses too, so a form that is sent in another way asks for nothing.
    const before = quotes();
    type(BUY, "0.5");
    control(BUY, "INPUT").parentNode!.dispatchEvent(new FakeEvent("submit", true));
    await until("the refusal", () => problem() === "Your last trade has no final outcome yet. Check it before you trade again.");
    assert.equal(quotes(), before);
  };
  await blocked();
  // Answers that prove nothing: silence, an error, another transaction, a made-up status, another network.
  const nothing: readonly Devnet["onFind"][] = [async () => "unknown", () => Promise.reject(Error("x")), reply({signature: place(5)}), reply({confirmationStatus: "processed" as never}),
    reply({execution: "maybe" as never}), async () => null as never];
  for (const [index, onFind] of nothing.entries()) {
    net.onFind = onFind;
    press(again);
    await until("the lookup", () => net.lookups.length === index + 1 && offers(again) && button(again).getAttribute("aria-disabled") === "false");
    assert.ok(says(unknown));
    await blocked();
  }
  net.genesis = MAINNET_GENESIS;
  net.onFind = reply({});
  press(again);
  await until("the end of the lookup", () => offers(again) && button(again).getAttribute("aria-disabled") === "false");
  assert.equal(net.lookups.length, nothing.length, "another network was asked");
  assert.ok(says(unknown));
  net.genesis = DEVNET_GENESIS;

  // The record survives another token, a disconnect and a visit to the preview.
  press("Select FERN");
  press("Disconnect");
  go("#register");
  await until("Simulation");
  go("#live");
  await until("the live tokens", () => offers("Select MOTH"));
  assert.ok(facts("Last trade")["Transaction id"]!.startsWith(signature));
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  await blocked();
  // A failed trade in a block is not final yet. A check that finds nothing does not undo it.
  net.onFind = reply({confirmationStatus: "confirmed", execution: "failed"});
  press(again);
  await until("A block includes the trade, but it reported an error. Wait for the final result before you try again.");
  await blocked();
  net.onFind = reply({execution: "failed"});
  press(again);
  await until("The trade ran and failed, and that is final. You did not trade. The network may still have charged its fee.");
  assert.ok(offers("Get a quote") && !offers(again));
  assert.equal(net.sent.length, 1);
  assert.deepEqual(new Set(net.lookups), new Set([signature]));
});

test("each outcome of a sent trade reads as what it is", async t => {
  const outcomes: readonly (readonly [string, Awaited<ReturnType<Devnet["onSend"]>> | {readonly [Key in keyof LiveConfirmation]?: string} | null, string, boolean])[] = [
    ["confirmed", {confirmationStatus: "confirmed", execution: "succeeded"}, "The network confirmed the trade. It is not final yet.", true],
    ["failed", {confirmationStatus: "finalized", execution: "failed"}, "The trade ran and failed, and that is final. You did not trade.", true],
    ["a timeout", "timeout", "Outcome unknown. Don't retry.", false],
    ["an unknown answer", "unknown", "Outcome unknown. Don't retry.", false],
    ["a claim that it never ran", "not-executed" as never, "Outcome unknown. Don't retry.", false],
    ["an answer about another trade", {signature: "x", confirmationStatus: "finalized", execution: "succeeded"}, "Outcome unknown. Don't retry.", false],
    ["no answer", null, "Outcome unknown. Don't retry.", false],
  ];
  for (const [name, answer, text, open] of outcomes) await t.test(name, async t => {
    const net = new Devnet();
    await toCheck(t, net);
    net.onSend = async signature => (typeof answer === "object" && answer !== null ? {signature, ...answer} : answer) as LiveConfirmation;
    press(SIGN);
    await until(text);
    assert.equal(net.sent.length, 1);
    assert.equal(!button("Get a quote").disabled, open);
    if (name === "a timeout") {
      net.onFind = async () => "not-executed";
      press("Check the outcome again");
      await until("The trade did not run and can no longer land. A new trade needs your fresh approval.");
      // The old review is gone, so a new trade starts from a new quote.
      assert.ok(offers("Get a quote") && !ticketOpen());
    }
  });
});

test("a late outcome is kept after the host changes its network, and the old feed learns nothing", async t => {
  const before = new Devnet(), after = new Devnet(), answer = gate<LiveConfirmation>();
  const render = await toCheck(t, before);
  before.onSend = () => answer.wait;
  press(SIGN);
  await until("Sent to devnet. Waiting for the network to answer.");
  render(after.ports);
  await until("the end of the old connection", () => offers(CONNECT));
  press(CONNECT);
  await until("the new wallet", () => facts("Your wallet").SOL === "2 devnet SOL");
  const reads = before.balanceReads;
  answer.open({signature: base58(before.sent[0]!.subarray(1, 65)), confirmationStatus: "finalized", execution: "succeeded"});
  await until("The trade succeeded and is final.");
  await turns();
  assert.equal(before.balanceReads, reads);
  assert.equal(before.ports.balances!.read().status, "idle");
  assert.equal(facts("Your wallet").Address, after.wallet.alice.address);
  assert.equal(facts("Last trade").Wallet, before.wallet.alice.address);
  assertNothingSent(after);
});

test("a port that never answers ends at its deadline", async t => {
  const never = new Promise<never>(() => {});
  const waits: readonly (readonly [string, (net: Devnet) => void, "connect" | "check" | "sign", number, string])[] = [
    ["the wallet's connection", net => { net.wallet.onConnect = () => never; }, "connect", 120_000, "The wallet did not connect."],
    ["the network check", net => { net.onGenesis = () => never; }, "check", 15_000, "The network could not be checked. Bark sent nothing."],
    ["the builder", net => { net.onBuild = () => never; }, "check", 15_000, "The transaction could not be built. Get a new quote and try again."],
    ["the test run", net => { net.onSimulate = () => never; }, "check", 15_000, "The transaction could not be test-run on devnet, so there is nothing to sign."],
    ["the sending", net => { net.onSend = () => never; }, "sign", 60_000, "Outcome unknown. Don't retry."],
  ];
  for (const [name, arrange, at, ms, text] of waits) await t.test(name, async t => {
    const net = new Devnet();
    t.mock.timers.enable({apis: ["setTimeout", "setInterval"]});
    await turns(1); // Node prints its warning about mock timers now, before the test collects errors.
    await (at === "connect" ? openToken : at === "check" ? toReview : toCheck)(t, net);
    arrange(net);
    press(at === "connect" ? CONNECT : at === "check" ? PREPARE : SIGN);
    await until("the wait", () => at === "sign" ? net.sent.length === 1 : says(at === "connect" ? "Waiting for your wallet." : "Checking the transaction"));
    await turns();
    t.mock.timers.tick(ms - 1);
    await turns();
    assert.ok(!says(text), "it gave up early");
    t.mock.timers.tick(1);
    await until(text);
    assert.equal(net.sent.length, at === "sign" ? 1 : 0);
  });
});

test("balances of another address, network or a synthetic source are never shown as the wallet's own", async t => {
  const net = new Devnet(), feed = net.ports.balances!;
  let change: Json = {};
  const ports: LiveDevnetPorts = {...net.ports, balances: {view: address => { feed.view(address); }, refresh: () => feed.refresh(), read: () => {
    const view = feed.read();
    return "snapshot" in view ? {...view, snapshot: {...view.snapshot, ...change}} : view;
  }}};
  mount(t, ports);
  await until("the live tokens", () => offers("Select MOTH"));
  await connect(net);
  for (change of [{address: net.wallet.bob.address}, {chain: "solana-localnet"}, {genesisHash: MAINNET_GENESIS}, {synthetic: true}]) {
    await refreshNow();
    await until("The balance reading is for another wallet or network, so it is not shown.");
    assert.ok(!says("2 devnet SOL"), JSON.stringify(change));
    change = {};
    await refreshNow();
    await until("2 devnet SOL");
  }
  // A reading grows old, and it says so.
  net.now += 31_000;
  await until("These balances may have changed since they were read.");
  // A failed reading shows no amount.
  net.genesis = MAINNET_GENESIS;
  press("Disconnect");
  await until("the end of the connection", () => offers(CONNECT));
  press(CONNECT);
  await until("Your balances could not be read. No amount is assumed.");
  assert.ok(!says("2 devnet SOL"));
});

test("holdings show what limits them, and a host without balances offers no trade", async t => {
  const net = new Devnet();
  type View = ReturnType<NonNullable<LiveDevnetPorts["balances"]>["read"]>;
  const holding = (fill: number, change: Json = {}) => ({status: "observed", account: place(fill), mint: MOTH, amount: 1_500_000n, mintFacts: {status: "observed", decimals: 6}, warnings: [], ...change});
  const tokens = [holding(100, {warnings: [{code: "account-frozen", effect: "blocks"}, {code: "transfer-fee", effect: "costs"}]}), holding(101, {mintFacts: {status: "unavailable"}}),
    {status: "missing", account: place(102)}, {status: "unavailable", account: place(103)}, ...Array.from({length: 98}, (_, index) => holding(104 + index))];
  let address: string | null = null;
  const view = () => (address === null ? {status: "idle", address} : {status: "live", address, snapshot: {address, chain: "solana-devnet", genesisHash: DEVNET_GENESIS, synthetic: false,
    sol: {status: "missing"}, tokens, coverage: "partial", gaps: [{}, {}], observedAt: "2026-12-30T09:00:00.000Z", slots: {from: 5, to: 9}}}) as unknown as View;
  const render = mount(t, {...net.ports, balances: {view: next => { address = next; }, refresh: async () => {}, read: view}});
  await until("the live tokens", () => offers(CONNECT));
  press(CONNECT);
  await until("Some balances are missing from this reading. 2 reads failed or were cut.");
  const rows = find("LI").map(node => node.textContent);
  assert.equal(rows.length, 100);
  assert.equal(rows[0], `1.5 · Mint ${MOTH}Account ${place(100)} · This account is frozen (blocks) · The token takes a fee on every transfer (costs)`);
  assert.equal(rows[1], `1500000 base units, decimals unknown · Mint ${MOTH}Account ${place(101)}`);
  assert.deepEqual(rows.slice(2, 4), ["Closed or moved · Account " + place(102), "Could not be read · Account " + place(103)]);
  assert.ok(says("2 more token accounts are not shown."));
  assert.equal(facts("Your wallet").SOL, "No account. This address was never funded, or it was emptied.");
  assert.ok(facts("Your wallet")["Read at"]!.endsWith("Slot 5 to 9 · Devnet confirmed by its genesis hash"));

  net.rows = [row(MOTH, "MOTH", "Moth Lamp")];
  net.answer = path => path === "/market/discovery" ? json(found(net.rows, {total: 73})) : null;
  render({...net.ports, balances: null});
  await until("The first 50 of 73 tokens");
  press(CONNECT);
  await until("This host does not offer live balances.");
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  await quote();
  await reviewIt();
  assert.equal(await refusal(PREPARE), "This host cannot prepare trades.");
  assert.deepEqual([net.built, net.genesisReads], [[], 0]);
});

test("amounts and addresses convert exactly or not at all", () => {
  const units = fc.bigInt({min: 1n, max: 2n ** 64n - 1n}), places = fc.integer({min: 0, max: 30});
  fc.assert(fc.property(units, places, (value, decimals) => {
    // The oracle writes the number out by hand, with every zero.
    const digits = String(value).padStart(decimals + 1, "0"), at = digits.length - decimals, text = digits.slice(0, at) + (decimals > 0 ? "." + digits.slice(at) : "");
    assert.equal(parseAmount(text, decimals), value);
    assert.equal(parseAmount(` ${text} `, decimals), value);
    assert.equal(parseAmount(decimals > 0 ? text + "0" : text + ".0", decimals), null, "more digits than the asset has");
    for (const spoiled of ["-" + text, "+" + text, "0" + text, text + "e1", text + "n", text.replace(/^/, "1,")]) assert.equal(parseAmount(spoiled, decimals), null, spoiled);
  }), {seed: 7});
  assert.equal(parseAmount("18446744073709551615", 0), 2n ** 64n - 1n);
  assert.equal(parseAmount("18446744073709551616", 0), null);
  assert.equal(parseAmount("0." + "0".repeat(80) + "1", 255), null, "no asset can hold less than one base unit of a u64");

  fc.assert(fc.property(fc.uint8Array({minLength: 32, maxLength: 32}), fc.nat(31), (bytes, zeros) => {
    bytes.fill(0, 0, zeros);
    const text = base58(bytes);
    assert.ok(isAddress(text));
    assert.deepEqual(bytesOf(text), bytes);
    assert.ok(!isAddress("1" + text) && !isAddress(text + "0") && !isAddress(" " + text));
  }), {seed: 7});
  for (const length of [31, 33]) assert.ok(!isAddress(base58(new Uint8Array(length).fill(200))));
  for (const other of [null, 7, {}, ["1"], "", "O".repeat(40)]) assert.ok(!isAddress(other));
  assert.equal(liveToken(row(MOTH, "MOTH", "Moth Lamp") as never)!.mint, MOTH);
  assert.equal(liveToken(row(MOTH, "MOTH", "Moth Lamp", {id: " "}) as never), null);
});

test("the live module holds no key material, storage or fixture", () => {
  const source = readFileSync(new URL("../../src/web-live-devnet-workspace.tsx", import.meta.url), "utf8"), reads = readFileSync(new URL("../../src/data.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|document\.cookie|privateKey|secretKey|mnemonic|synthetic\.js|discoveryFixture|readDiscovery/);
  assert.equal(source.match(/signTransaction\(/g)?.length, 1, "the wallet is asked in one place only");
  assert.equal(source.match(/sendAndConfirm\(/g)?.length, 1, "a trade is sent in one place only");
  assert.doesNotMatch(reads.slice(reads.indexOf("export function liveReads")), /discoveryFixture|readDiscovery/);
});

// ---- The state of the live feed ----

const FIELD = "Search by name, symbol or mint address", NO_TRADE = " No trade can start until the feed is live again. To read it again, search with an empty field.";
const LOST = "Its source lost touch with the network.", STALE = "Live feed stale at 2026-12-30T09:00:00Z. " + LOST;
const refusedWith = (code: string, status: number) => json({error: {code, message: "internal detail", requestId: "r1"}}, {}, status);
const alertText = () => find("DIV").find(node => node.getAttribute("role") === "alert")?.textContent ?? null;
const failure = (reason: string) => `Read failed Live tokens · ${reason} No fixture data is shown instead.`;
/** The one line that names the feed's state. */
function feedLine(): string {
  const lines = find("P").map(node => node.textContent).filter(text => /^Feed /.test(text));
  assert.equal(lines.length, 1, `${lines.length} feed lines in:\n${screen()}`);
  return lines[0]!;
}
/** The third column of the list: how current each token is. */
const observations = () => find("TBODY").flatMap(body => elements(body)).filter(node => node.nodeName === "TR").map(line => line.childNodes.at(-1)!.childNodes.slice(1).map(part => part.textContent).join(""));
/** Searches again and waits for the answer to this very press. */
async function searchFor(net: Devnet, query = "") {
  const before = net.reads.length;
  if (control(FIELD, "INPUT").value !== query) type(FIELD, query);
  press("Search live tokens");
  // The press clears the older list within one turn.
  await turns(1);
  await until("the answer", () => net.reads.length > before && find("P").some(node => /^Feed /.test(node.textContent)));
}
const quotesOf = (net: Devnet) => net.reads.filter(url => url.pathname.endsWith("/quote")).length;
let amounts = 0;
/** No quote can be asked for, neither with the button nor with a form that is sent in another way. */
async function assertNoTrade(net: Devnet, reason: string, rest = NO_TRADE) {
  const before = quotesOf(net), form = control(BUY, "INPUT").parentNode!;
  assert.ok(find("BUTTON").filter(node => /^Get a (new )?quote$/.test(nameOf(node))).every(node => node.disabled));
  assert.ok(says("Access blocked " + reason + rest), screen());
  type(BUY, "0." + ++amounts);
  await until("an empty reason", () => problem() === null);
  form.dispatchEvent(new FakeEvent("submit", true));
  await until("the refusal", () => problem() !== null);
  assert.equal(problem(), reason + rest);
  assert.equal(quotesOf(net), before);
}
const NOT_REREAD = STALE + " This token was not fully read again since then.", READ_FIRST = " No trade can start until it is. Search for its mint address and select it again.";
/** The selected token still carries the doubt of the outage, although the feed is live again. */
async function assertStillInDoubt(net: Devnet) {
  assert.match(feedLine(), /^Feed live · /);
  assert.ok(says("Stale observation " + NOT_REREAD + " Everything shown about this token may have changed."), screen());
  assert.equal(facts("MOTH").Observation, `confirmed · ${NOT_REREAD} · Last event 4 s before the answer`);
  await assertNoTrade(net, NOT_REREAD, READ_FIRST);
}
/** What the card says about the token's own state. */
const card = () => { const {Stage, Listing} = facts("MOTH"); return [Stage, Listing]; };
const doubted = () => says("Everything shown about this token may have changed.");
const readsOf = (net: Devnet, path: string) => net.reads.filter(url => url.pathname === path).length;
const DETAILS = "/market/projects/moth-lamp";
/** MOTH before and after it left the curve. */
const early = row(MOTH, "MOTH", "Moth Lamp", {stage: fact("published"), group: "new"}), late = row(MOTH, "MOTH", "Moth Lamp", {listing: fact(listing("delisted"))});
/** Selects MOTH while the feed is stale. */
async function selectInOutage(t: TestContext) {
  const net = new Devnet();
  net.rows = [early];
  net.live = stale(["feed-stale"], {items: [liveRow(early)], total: 1});
  await openToken(t, net);
  assert.deepEqual([card(), doubted()], [["published", "listed"], true]);
  return net;
}

test("an unavailable feed shows no tokens and says so", async t => {
  const cases: readonly (readonly [unknown, string])[] = [
    ["feed-unavailable", "The host has no live data now."], ["read-failed", "The host could not read it."],
    ["nothing-observed", "It has seen no token yet. That does not mean that there are none."],
    ["a later code", "This page does not know its reason."], ["constructor", "This page does not know its reason."], [undefined, "This page does not know its reason."],
  ];
  for (const [reason, text] of cases) await t.test(String(reason), async t => {
    const net = new Devnet();
    net.live = snapshot();
    await openToken(t, net);
    assert.equal(find("TABLE").length, 1);
    // Rows that come along with this state are not shown either.
    net.live = gone(reason, {items: snapshot().items});
    await searchFor(net);
    assert.equal(feedLine(), "Feed unavailable · " + text);
    assert.equal(alertText(), failure("The live feed is unavailable. " + text));
    assert.equal(find("TABLE").length, 0);
    assert.ok(!offers("Select MOTH") && !says("a later code") && !says("No live devnet token matches this search."));
    // The token that was selected before stays on the page, but not as current.
    const doubt = "Live feed unavailable at 2026-12-30T09:00:00Z. " + text;
    assert.ok(says("Stale observation " + doubt + " Everything shown about this token may have changed."), screen());
    assert.equal(facts("MOTH").Observation, `confirmed · ${doubt} · Last event 4 s before the answer`);
    await assertNoTrade(net, doubt);
    assertAccessible();
  });
});

test("a stale feed puts its reason on every token, and no trade can start until it is live again", async t => {
  const net = new Devnet();
  net.live = stale();
  mount(t, net.ports);
  await until("the live tokens", () => offers("Select MOTH"));
  for (const [reasons, text] of [[["feed-stale"], LOST], [["expired"], "Its source has not confirmed the list for too long."], [["clock-mismatch"], "Its last confirmation carries a time in the future."],
    [["refresh-failed", "bank-behind"], "Its newest refresh failed. Its node is behind the network."], [["feed-stale", "expired"], LOST + " Its source has not confirmed the list for too long."],
    [["a later code", "toString", 7], "This page does not know its reason."]] as const) {
    net.live = stale(reasons);
    await searchFor(net);
    assert.equal(feedLine(), `Feed stale · ${text} Last confirmed at 2026-12-30T08:59:58Z.`);
    assert.deepEqual(observations(), Array(2).fill(`confirmed · Live feed stale at 2026-12-30T09:00:00Z. ${text} · Last event 4 s before the answer`));
    assert.ok(!says("a later code") && !says("Fresh"));
  }
  net.live = stale();
  await searchFor(net);
  press("Select MOTH");
  await until("the token's details", () => says("0.0042 USD"));
  await assertNoTrade(net, STALE);
  assertAccessible();

  // A text search and a failed read carry no state, so the feed may still be stale.
  await searchFor(net, "moth");
  assert.equal(feedLine(), "Feed unknown · The last read came without a feed state.");
  assert.deepEqual(observations(), [`confirmed · ${STALE} · Last event 4 s before the answer`], "a token was called fresh");
  await assertNoTrade(net, STALE);
  for (const [answer, line] of [[() => refusedWith("internal", 500), "Feed unknown · The last read came without a feed state."], [() => refusedWith("not_implemented", 501), "Feed not offered · This host has no live list."],
    [() => json(found(net.rows)), "Feed unknown · The last read came without a feed state."]] as const) {
    net.answer = path => path === "/market/discovery" ? answer() : null;
    await searchFor(net);
    assert.equal(feedLine(), line);
    await assertNoTrade(net, STALE);
  }
  // Nor does a report from before the newest one.
  net.answer = () => null;
  net.live = snapshot({asOf: SECOND - 1});
  await searchFor(net);
  assert.equal(alertText(), failure("The live source answered with an older list than before."));
  assert.deepEqual([feedLine(), find("TABLE").length], ["Feed unknown · The last read came without a feed state.", 0]);
  await assertNoTrade(net, STALE);

  const before = readsOf(net, DETAILS);
  net.live = snapshot();
  await searchFor(net);
  assert.match(feedLine(), /^Feed live · /);
  await until("the token read again", () => !doubted());
  assert.equal(readsOf(net, DETAILS), before + 1);
  assert.doesNotMatch(screen(), /stale|No trade can start/i);
  assert.equal(problem(), null);
  assert.equal(facts("MOTH").Observation, "confirmed · Last event 4 s before the answer");
  await quote();
  assert.ok(ticketOpen());
});

test("a live feed ends the doubt about the selected token only after a new read of it", async t => {
  await t.test("the token changed during the outage", async t => {
    const net = await selectInOutage(t), slow = gate<Response>();
    net.rows = [late];
    net.live = snapshot({}, [liveRow(late)]);
    net.answer = path => path === DETAILS ? slow.wait : null;
    await searchFor(net);
    // The list is live, but the second read is still on its way.
    await until("the second read", () => readsOf(net, DETAILS) === 2);
    await assertStillInDoubt(net);
    slow.open(json({...project(late), priceUsd: fact(0.0001)}));
    await until("the token read again", () => !doubted());
    assert.deepEqual([card(), says("0.0001 USD"), says("0.0042 USD")], [["graduated", "delisted"], true, false]);
    // The reason of the refused trade is gone too, and the new listing counts.
    assert.equal(problem(), null);
    assert.equal(await refusal("Get a quote"), "This token is not listed for trading.");
    assert.doesNotMatch(screen(), /Live feed stale|No trade can start/);
    assert.equal(quotesOf(net), 0);
    assertAccessible();
  });

  await t.test("the live list no longer names the token", async t => {
    const net = await selectInOutage(t);
    await assertNoTrade(net, STALE);
    net.live = snapshot({}, []);
    await searchFor(net);
    assert.equal(problem(), null, "the trade still waits for a feed that is live");
    // The same record with another mint is another token. So is the same mint with another record.
    for (const items of [[], [row(FERN, "FERN", "Fern Bell")], [row(STRANGER, "MOTH", "Moth Lamp", {id: "moth-lamp"})], [row(MOTH, "MOTH", "Moth Lamp", {id: "other"})]]) {
      net.live = snapshot({}, items.map(item => liveRow(item)));
      await searchFor(net);
      await turns();
      await assertStillInDoubt(net);
      assert.deepEqual([card(), readsOf(net, DETAILS)], [["published", "listed"], 1]);
      assertAccessible();
    }
    // The way out that the page names: find the token by its mint and select it again.
    await searchFor(net, MOTH);
    press("Select MOTH");
    await until("the token read again", () => !doubted() && says("0.0042 USD"));
    assert.equal(readsOf(net, DETAILS), 2);
    await quote();
    assert.ok(ticketOpen());
  });

  await t.test("the second read fails or is about another token", async t => {
    const net = await selectInOutage(t), page = "/tokens/" + MOTH;
    net.live = snapshot({}, [liveRow(early)]);
    for (const [path, answer] of [[DETAILS, () => refusedWith("internal", 500)], [DETAILS, () => json(project(row(FERN, "FERN", "Fern Bell")))],
      [page, () => refusedWith("internal", 500)], [page, () => json(tokenPage(FERN))]] as const) {
      net.answer = asked => asked === path ? answer() : null;
      const before = readsOf(net, DETAILS);
      await searchFor(net);
      await until("the end of the second read", () => readsOf(net, DETAILS) === before + 1 && !says("Token details · Reading from devnet."));
      await turns();
      await assertStillInDoubt(net);
    }
    net.answer = () => null;
    await searchFor(net);
    await until("the token read again", () => !doubted());
    await quote();
    assert.ok(ticketOpen());
  });
});

test("a read of the selected token that met an outage never counts as current", async t => {
  /** MOTH is selected under a live feed, and its details wait for the test. */
  const waiting = async (t: TestContext) => {
    const net = new Devnet(), slow = gate<Response>();
    net.live = snapshot();
    net.answer = path => path === DETAILS ? slow.wait : null;
    mount(t, net.ports);
    await until("the live tokens", () => offers("Select MOTH"));
    press("Select MOTH");
    await until("the first read", () => readsOf(net, DETAILS) === 1);
    assert.equal(doubted(), false);
    return {net, slow};
  };
  await t.test("the feed turned stale before the answer", async t => {
    const {net, slow} = await waiting(t);
    net.live = stale();
    await searchFor(net);
    slow.open(json(project(early)));
    // The answer still fills the card, but with the doubt.
    await until("0.0042 USD");
    assert.equal(facts("MOTH").Decimals, "6");
    assert.ok(says("Stale observation " + STALE + " Everything shown about this token may have changed."), screen());
    await assertNoTrade(net, STALE);
  });
  await t.test("the feed was live again before the answer, without the token", async t => {
    const {net, slow} = await waiting(t);
    net.live = stale();
    await searchFor(net);
    net.live = snapshot({}, []);
    await searchFor(net);
    slow.open(json(project(early)));
    await until("0.0042 USD");
    await assertStillInDoubt(net);
  });
  await t.test("a second read started before the answer", async t => {
    const {net, slow} = await waiting(t);
    net.live = stale();
    await searchFor(net);
    net.answer = () => null;
    net.live = snapshot();
    await searchFor(net);
    await until("the token read again", () => !doubted() && says("0.0042 USD"));
    slow.open(json({...project(early), priceUsd: fact(0.0001)}));
    await turns();
    assert.deepEqual([doubted(), says("0.0042 USD"), says("0.0001 USD")], [false, true, false]);
  });
  await t.test("a live list came before the answer", async t => {
    const {net, slow} = await waiting(t);
    net.live = snapshot({}, [liveRow(late)]);
    await searchFor(net);
    slow.open(json(project(late)));
    await until("0.0042 USD");
    assert.deepEqual([card(), doubted(), facts("MOTH").Decimals], [["graduated", "delisted"], false, "6"]);
  });
  await t.test("the feed turned stale again during the second read", async t => {
    const net = await selectInOutage(t), slow = gate<Response>();
    net.live = snapshot({}, [liveRow(early)]);
    net.answer = path => path === DETAILS ? slow.wait : null;
    await searchFor(net);
    await until("the second read", () => readsOf(net, DETAILS) === 2);
    net.live = stale();
    await searchFor(net);
    slow.open(json(project(early)));
    await until("0.0042 USD");
    assert.ok(doubted());
    await assertNoTrade(net, STALE);
  });
});

test("the selected token follows each live list, also without an outage", async t => {
  const net = new Devnet();
  net.rows = [early];
  net.live = snapshot({}, [liveRow(early)]);
  await openToken(t, net);
  assert.deepEqual(card(), ["published", "listed"]);
  net.live = snapshot({}, [liveRow(late)]);
  await searchFor(net);
  assert.deepEqual([card(), doubted(), says("0.0042 USD")], [["graduated", "delisted"], false, true]);
  assert.equal(await refusal("Get a quote"), "This token is not listed for trading.");
  assert.deepEqual([quotesOf(net), readsOf(net, DETAILS)], [0, 1]);
});

test("a feed that turns stale stops an open trade at every step before sending", async t => {
  const start = async (t: TestContext, to: typeof toReview) => {
    const net = new Devnet();
    net.live = snapshot();
    await to(t, net);
    return net;
  };
  const turnStale = async (net: Devnet) => { net.live = stale(); await searchFor(net); };
  await t.test("before the check", async t => {
    const net = await start(t, toReview);
    await turnStale(net);
    assert.ok(button(PREPARE).disabled && button("Cannot mark as reviewed").disabled);
    assert.deepEqual([net.built, net.wallet.asked], [[], []]);
  });
  await t.test("during the network check", async t => {
    const net = await start(t, toReview), late = gate<void>();
    net.onGenesis = async () => { await late.wait; return net.genesis; };
    press(PREPARE);
    await until("the network check", () => net.genesisReads === 1);
    await turnStale(net);
    late.open();
    await until("a reason", () => problem() !== null);
    assert.equal(problem(), STALE + NO_TRADE);
    assert.deepEqual([net.built, net.wallet.asked], [[], []]);
  });
  await t.test("during the check", async t => {
    const net = await start(t, toReview), late = gate<void>();
    net.onBuild = async request => { await late.wait; return compile(request.wallet, callsFor(request)); };
    press(PREPARE);
    await until("the builder's turn", () => net.built.length === 1);
    await turnStale(net);
    late.open();
    await until("a reason", () => problem() !== null);
    assert.equal(problem(), STALE + NO_TRADE);
    assert.ok(!offers(SIGN));
  });
  await t.test("before the wallet", async t => {
    const net = await start(t, toCheck);
    await turnStale(net);
    assert.ok(button(SIGN).disabled);
    assert.deepEqual(net.wallet.asked, []);
  });
  await t.test("while the wallet is open", async t => {
    const net = await start(t, toCheck), late = gate<void>();
    net.wallet.onSign = async transaction => { await late.wait; return net.wallet.alice.sign(transaction); };
    press(SIGN);
    await until("the wallet's turn", () => net.wallet.asked.length === 1);
    await turnStale(net);
    late.open();
    await until("a reason", () => problem() !== null);
    assert.equal(problem(), STALE + NO_TRADE + " Bark sent nothing.");
    assertNothingSent(net);
  });
});

test("a live feed whose last trade is an hour old is live, not stale", async t => {
  const net = new Devnet();
  net.live = snapshot({}, [liveRow(row(MOTH, "MOTH", "Moth Lamp"), SECOND - 3_600), liveRow(row(FERN, "FERN", "Fern Bell"), null)]);
  await openToken(t, net);
  const live = "Feed live · Its source confirmed this list at 2026-12-30T08:59:58Z.";
  assert.equal(feedLine(), live);
  // No event time is an unknown age. It is neither fresh nor stale.
  assert.deepEqual(observations(), ["confirmed · Last event 3600 s before the answer", "confirmed · Age unknown"]);
  assert.equal(facts("MOTH").Observation, "confirmed · Last event 3600 s before the answer");
  assert.doesNotMatch(screen(), /stale|fresh/i);
  assertAccessible();
  await quote();
  assert.ok(ticketOpen());

  // An old report is no proof of a live feed now. Nor is any report while the page is offline.
  const past = "Feed unknown · It was live at 2026-12-30T09:00:00Z. Search again to read it now.";
  connection(false);
  await until(past);
  connection(true);
  await until(live);
  net.now += 60_000;
  await turns();
  assert.equal(feedLine(), live);
  net.now += 1_000;
  await until(past);
  net.now = NOW;
  await until(live);
  net.now = NOW - 1_000;
  await until(past);
  net.now = NOW;

  // An empty list of a live feed is a fact about the market.
  net.live = snapshot({}, []);
  await searchFor(net);
  assert.deepEqual([feedLine(), says("No live devnet token matches this search.")], [live, true]);
});

test("a trade at most five seconds ahead of the answer has age 0, and a later one has no age", async t => {
  const net = new Devnet();
  net.live = snapshot({}, [liveRow(row(MOTH, "MOTH", "Moth Lamp"), null)]);
  await openToken(t, net);
  const unknown = "confirmed · Age unknown", seconds = (age: number) => `confirmed · Last event ${age} s before the answer`;
  assert.deepEqual(observations(), [unknown]);
  for (const [ahead, text] of [[-1, seconds(1)], [0, seconds(0)], [1, seconds(0)], [5, seconds(0)], [6, unknown], [3_600, unknown]] as const) {
    net.live = snapshot({}, [liveRow(row(MOTH, "MOTH", "Moth Lamp"), SECOND + ahead)]);
    await searchFor(net);
    assert.deepEqual(observations(), [text], ahead + " s ahead");
    assert.equal(feedLine(), "Feed live · Its source confirmed this list at 2026-12-30T08:59:58Z.", "the feed keeps its own time");
    // The chain's own time stays as it came.
    const {results} = await liveReads("https://bark.test", net.fetch).search("");
    assert.deepEqual([results[0]!.projectionAge.observedAt, results[0]!.projectionAge.asOf], [SECOND + ahead, SECOND]);
  }
});

test("a host without the live form does not offer the read, and a plain answer leaves the feed unknown", async t => {
  const net = new Devnet(), lists = () => net.reads.filter(url => url.pathname === "/market/discovery").length;
  net.answer = path => path === "/market/discovery" ? refusedWith("not_implemented", 501) : null;
  mount(t, net.ports);
  await until("the refusal", () => alertText() !== null);
  for (const answer of [() => refusedWith("not_implemented", 501), () => new Response("<h1>internal detail</h1>", {status: 404, headers: {"content-type": "text/html"}})]) {
    net.answer = path => path === "/market/discovery" ? answer() : null;
    const before = lists();
    await searchFor(net);
    assert.equal(alertText(), failure("This host does not offer the read."));
    assert.equal(feedLine(), "Feed not offered · This host has no live list.");
    assert.equal(find("TABLE").length, 0);
    await turns();
    assert.equal(lists(), before + 1, "the plain list was asked for instead");
  }
  assert.equal(new Headers(net.requests[0]!.headers).get("accept"), LIVE_TYPE + ", application/json;q=0.5");

  // The text search has no live form. Its tokens show as before, and the feed stays unknown.
  await searchFor(net, "moth");
  assert.equal(new Headers(net.requests.at(-1)!.headers).get("accept"), "application/json");
  assert.deepEqual([feedLine(), offers("Select MOTH")], ["Feed unknown · The last read came without a feed state.", true]);
  net.answer = path => path === "/market/search" ? refusedWith("not_implemented", 501) : null;
  await searchFor(net, "moth");
  assert.deepEqual([alertText(), feedLine()], [failure("This host does not offer the read."), "Feed unknown · The last read came without a feed state."]);
  // An older host ignores the wish for the live form.
  net.answer = () => null;
  await searchFor(net);
  assert.deepEqual([feedLine(), offers("Select MOTH")], ["Feed unknown · The last read came without a feed state.", true]);
  assert.doesNotMatch(screen(), /Feed live/);
});

test("a synthetic, foreign or contradictory live answer is refused and ends no doubt", async t => {
  const net = new Devnet(), one = liveRow(row(MOTH, "MOTH", "Moth Lamp"));
  const silent = "The live source did not answer, or its answer was not live data.", invalid = "The live source gave an answer that failed validation.";
  net.live = stale();
  await openToken(t, net);
  const live = (body: unknown, headers: Record<string, string> = {}) => () => json(body, {"Content-Type": LIVE_TYPE, ...headers});
  const cases: readonly (readonly [string, () => Response, string])[] = [
    ["a synthetic list", live(snapshot({synthetic: true})), silent],
    ["a list that does not say", live(snapshot({synthetic: undefined})), silent],
    ["a synthetic outage", live(gone("read-failed", {synthetic: true})), silent],
    ["a synthetic label", live(snapshot(), {"X-Bark-Synthetic": "true"}), silent],
    ["a scenario of the contract server", live(snapshot(), {"X-Bark-Scenario": "fresh"}), silent],
    ["localnet", live(snapshot({network: "solana-localnet"})), silent],
    ["mainnet", live(snapshot({network: "solana"})), silent],
    ["no body", live(null), silent],
    ["a cut body", () => new Response("{", {headers: {"Content-Type": LIVE_TYPE, "Cache-Control": "no-store"}}), silent],
    ["live with a reason for doubt", live(snapshot({staleReasons: ["feed-stale"]})), invalid],
    ["stale without a reason", live(stale([])), invalid],
    ["a state of its own", live(snapshot({status: "fine"})), invalid],
    ["a list that calls itself unavailable", live(snapshot({status: "unavailable"})), invalid],
    ["an outage that calls itself live", live(gone("read-failed", {status: "live"})), invalid],
    ["updates that nobody asked for", live(snapshot({kind: "updates"})), invalid],
    ["no reasons", live(snapshot({staleReasons: null})), invalid],
    ["a time in words", live(snapshot({observedAt: "2026-12-30T09:00:00Z"})), invalid],
    ["a time that no date can hold", live(snapshot({asOf: 8_640_000_000_001})), invalid],
    ["no answer time", live(gone("read-failed", {asOf: undefined})), invalid],
    ["a part of a second", live(snapshot({asOf: SECOND + 0.5})), invalid],
    ["no list", live(snapshot({items: {length: 1}})), invalid],
    ["no total", live(snapshot({total: undefined})), invalid],
    ["a row that is nothing", live(snapshot({}, [null])), invalid],
    ["a row without a listing", live(snapshot({}, [{...one, listing: undefined}])), invalid],
    ["a row with an unknown field", live(snapshot({}, [{...one, verified: true}])), invalid],
    ["a row with an event time in words", live(snapshot({}, [{...one, observedAt: "now"}])), invalid],
    ["an answer that may be stored", live(snapshot(), {"Cache-Control": "max-age=60"}), invalid],
    ["a live body that is labelled as plain JSON", () => json(snapshot()), invalid],
  ];
  for (const [name, answer, reason] of cases) {
    net.answer = path => path === "/market/discovery" ? answer() : null;
    await searchFor(net);
    assert.equal(alertText(), failure(reason), name);
    assert.equal(feedLine(), "Feed unknown · The last read came without a feed state.", name);
    assert.equal(find("TABLE").length, 0, name);
    assert.ok(says("Access blocked " + STALE + NO_TRADE), name);
  }
  // A row of another network or a synthetic row is counted, not shown.
  net.answer = () => null;
  net.live = snapshot({}, [one, liveRow(row(FERN, "FERN", "Main twin", {id: "a", address: fact({chain: "solana-mainnet", address: FERN})})),
    liveRow(row(FERN, "FERN", "Practice row", {id: "b", address: fact({chain: "solana-devnet", address: FERN}, {method: "synthetic replay"})}))]);
  await searchFor(net);
  assert.ok(says("2 not shown: on another network, synthetic, or without an exact mint address."));
  assert.deepEqual([observations().length, offers("Select MOTH")], [1, true]);
});

test("a late feed state is ignored, and a new visit forgets the old one", async t => {
  const net = new Devnet(), slow = gate<Response>();
  net.live = snapshot();
  await openToken(t, net);
  net.answer = path => path === "/market/discovery" ? slow.wait : null;
  const before = net.reads.length;
  press("Search live tokens");
  await until("the slow read", () => net.reads.length > before);
  assert.ok(!find("P").some(node => /^Feed /.test(node.textContent)), "a state is shown while its answer is on the way");
  net.answer = () => null;
  net.live = snapshot({asOf: SECOND + 1});
  await searchFor(net);
  slow.open(json(stale(["expired"], {asOf: SECOND + 2}), {"Content-Type": LIVE_TYPE}));
  await turns();
  assert.match(feedLine(), /^Feed live · /);
  assert.doesNotMatch(screen(), /stale/i);

  net.live = stale(["feed-stale"], {asOf: SECOND + 3});
  await searchFor(net);
  assert.match(feedLine(), /^Feed stale · /);
  go("#register");
  await until("Simulation");
  // The clock of another server may be behind. The state of the last visit is gone, so nothing is older than it.
  net.live = snapshot();
  go("#live");
  await until("Feed live · ");
  assert.doesNotMatch(screen(), /stale/i);
});

test("the feed state is exactly the reported one, for any mix of fields", async () => {
  const codes = fc.constantFrom("feed-stale", "expired", "clock-mismatch", "refresh-failed", "bank-behind", "unheard-of");
  const seconds = fc.oneof({weight: 9, arbitrary: fc.integer({min: 0, max: 8_640_000_000_000})}, {weight: 1, arbitrary: fc.constantFrom(-1, 0.5, 8_640_000_000_001, null, "1")});
  const seen = {live: 0, stale: 0, unavailable: 0, refused: 0}, future = {close: 0, far: 0};
  await fc.assert(fc.asyncProperty(fc.record({kind: fc.constantFrom("snapshot", "snapshot", "unavailable", "updates"), other: fc.constantFrom(null, null, null, "live", "stale", "unavailable"),
    synthetic: fc.constantFrom(false, false, false, false, false, true, null), network: fc.constantFrom("solana-devnet", "solana-devnet", "solana-devnet", "solana-devnet", "solana-localnet"), staleReasons: fc.array(codes, {maxLength: 2}),
    reason: codes, observedAt: seconds, asOf: seconds, made: fc.oneof({weight: 1, arbitrary: fc.integer({min: 0, max: 8_640_000_000_000})}, {weight: 1, arbitrary: fc.constant(null)}, {weight: 3, arbitrary: fc.record({ahead: fc.integer({min: -5, max: 10})})})}), async ({made, other, ...parts}) => {
    // Some trades are close to the answer, before or after it.
    const last = typeof made === "object" && made !== null ? Math.max(0, Number(parts.asOf) + made.ahead) : made, ahead = last === null ? NaN : last - Number(parts.asOf);
    const body = {...parts, status: other ?? (parts.kind === "unavailable" ? "unavailable" : parts.staleReasons.length > 0 ? "stale" : "live")};
    const answer = {...snapshot({}, [liveRow(row(MOTH, "MOTH", "Moth Lamp"), last)]), ...body};
    const result = await liveReads("https://bark.test", async () => json(answer, {"Content-Type": LIVE_TYPE})).search("").catch(() => null);
    const good = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 8_640_000_000_000;
    const honest = body.synthetic === false && body.network === "solana-devnet" && good(body.asOf) && (body.kind === "unavailable" ? body.status === "unavailable"
      : body.kind === "snapshot" && good(body.observedAt) && body.status === (body.staleReasons.length > 0 ? "stale" : "live"));
    if (!honest) { seen.refused++; return assert.equal(result, null); }
    seen[body.status as "live" | "stale" | "unavailable"]++;
    const {state, reason, observedAt, asOf} = result!.feed!;
    assert.deepEqual([state, reason === null, observedAt, asOf], [body.status, body.status === "live", body.kind === "unavailable" ? null : body.observedAt, body.asOf]);
    assert.doesNotMatch(reason ?? "", /unheard-of|feed-stale|undefined/);
    assert.equal(result!.results.length, body.kind === "unavailable" ? 0 : 1);
    if (body.kind === "snapshot") {
      const {ageSeconds, freshness} = liveToken(result!.results[0]!)!.age;
      assert.deepEqual([ageSeconds, freshness], [ahead <= 5 ? Math.max(0, -ahead) : null, "unknown"]);
      if (ahead > 0) future[ahead <= 5 ? "close" : "far"]++;
    }
  }), {seed: 69, numRuns: 1_000});
  assert.ok(Object.values(seen).every(count => count > 40), JSON.stringify(seen));
  assert.ok(Object.values(future).every(count => count > 15), JSON.stringify(future));
});
