import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodeBase58, decodeTokenAccount, encodeBase58, readToken2022Mint } from "@bark/solana";
import * as real from "../src/harness.localnet.js";

// These tests cover the pure helpers of the localnet harness. No validator, socket or child process is ever
// started here. Every "build" is a synthetic text file under one temporary root.
const root = realpathSync(mkdtempSync(join(tmpdir(), "bark-harness-args-")));
after(() => rmSync(root, { recursive: true, force: true }));

// checkProgramArgs finds the programs folder from the path of its own module file. This loads the compiled
// harness a second time, from the same bytes, as if the repository were at `root`. Accepted builds and links
// can then be real files, and nothing is ever written to the repository's programs folder.
const compiled = new URL(import.meta.resolve("../src/harness.localnet.js"));
const repository = fileURLToPath(new URL("../../../../", import.meta.url));
const relocated = pathToFileURL(join(root, relative(repository, fileURLToPath(compiled)))).href;
const hooks = registerHooks({
  resolve: (specifier, context, next) => specifier === relocated
    ? { url: relocated, format: "module", shortCircuit: true }
    : next(specifier, context.parentURL === relocated ? { ...context, parentURL: compiled.href } : context),
  load: (url, context, next) => url === relocated
    ? { format: "module", source: readFileSync(compiled), shortCircuit: true }
    : next(url, context),
});
let harness: typeof real;
try { harness = await import(relocated); } finally { hooks.deregister(); }

const upgradeable = "--upgradeable-program", bpf = "--bpf-program";
// sha256("bark.synthetic.localnet.v1/<name>") in base58, computed outside this repository's code.
const controllerId = "JE3MUiPdbLoFpDQEghisY2D8g9Vz19UomyXzqYyegk1T";
const settlementId = "3ynozbKQigygdfvR14nWkJbZMX32uBUKtc4GzHLT3PhX";
// Ascending bytes, so a reversed, shifted or shortened copy never equals the original.
const key = (first: number) => encodeBase58(Uint8Array.from({ length: 32 }, (_, i) => first + i));
const otherId = key(1), authority = key(40);

function put(...path: string[]) {
  const file = join(root, ...path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "synthetic build, not an ELF");
  return file;
}
const controllerDist = "programs/bark-liquidity-controller/dist";
const receiptDist = "programs/bark-wallet-receipt/dist";
const settlementDist = "programs/bark-settlement/dist";
const controller = put(controllerDist, "run-a/controller.localnet.so");
const receipt = put(receiptDist, "run-a/receipt.localnet.so");
function settlementRun(...path: string[]) {
  return { controller: put(...path, "controller.localnet.so"), settlement: put(...path, "settlement.localnet.so"), dir: join(root, ...path) };
}
const pair = settlementRun(settlementDist, "run-a"), otherPair = settlementRun(settlementDist, "run-b");
const thirdParty = settlementRun("third-party/run-a");

const refusal = "Program outside controller build output";
const notFound = "ENOENT"; // The file slot names nothing on disk, so resolving its real path already fails.
function verdict(args: string[], built?: string, pairedBuild?: string, from = harness) {
  try {
    from.checkProgramArgs(args, built, pairedBuild);
    return "accepted";
  } catch (error) {
    assert.ok(error instanceof Error);
    return (error as NodeJS.ErrnoException).code ?? error.message;
  }
}

test("arguments without a loader flag need no build", () => {
  const plain = ["--quiet", "--ledger", join(root, "ledger"), "--account", otherId, thirdParty.controller];
  for (const args of [[], plain]) for (const built of [undefined, controller]) for (const paired of [undefined, pair.dir]) {
    assert.equal(verdict(args, built, paired), "accepted");
  }
});

test("each program loads from its own build, only below this repository's programs folder", () => {
  const cases: [string[], string, string?][] = [
    [[upgradeable, otherId, controller, authority], controller],
    [[bpf, otherId, receipt], receipt],
    // launch() builds the settlement fixture in exactly this order.
    [[upgradeable, controllerId, pair.controller, authority, bpf, settlementId, pair.settlement], pair.controller, pair.dir],
    [[bpf, settlementId, pair.settlement, upgradeable, controllerId, pair.controller, authority], pair.controller, pair.dir],
  ];
  for (const [args, built, paired] of cases) {
    const all = ["--quiet", ...args, "--account", otherId, join(root, "account.localnet.json")];
    assert.equal(verdict(all, built, paired), "accepted", all.join(" "));
    // The harness in its real place must refuse the same files, because they are outside the repository.
    assert.equal(verdict(all, built, paired, real), refusal, all.join(" "));
  }
});

// Every combination of flag, address, file, expected build and paired folder. Only the four rows in
// `allowed` may pass. All files exist and are canonical, so a read error never causes a refusal.
test("no other combination of flag, address, file and build is accepted", () => {
  const files = [controller, receipt, pair.controller, pair.settlement, otherPair.controller, otherPair.settlement,
    thirdParty.controller, thirdParty.settlement,
    // Valid run folders that hold another program's file name.
    put(controllerDist, "run-a/receipt.localnet.so"), put(receiptDist, "run-a/controller.localnet.so"),
    put(controllerDist, "run-a/settlement.localnet.so"), put(settlementDist, "run-a/receipt.localnet.so")];
  const folders = [undefined, pair.dir, otherPair.dir, thirdParty.dir, dirname(controller), dirname(receipt), dirname(pair.dir), root, ""];
  let checked = 0, accepted = 0;
  for (const flag of [upgradeable, bpf]) for (const id of [controllerId, settlementId, otherId])
    for (const file of files) for (const built of [undefined, "", ...files]) for (const paired of folders) {
      const run = paired === pair.dir ? pair : paired === otherPair.dir ? otherPair : undefined;
      const allowed =
        // A single build passes under any address. The caller picks the controller's, and launch() the receipt's.
        (flag === upgradeable && file === controller && built === controller) ||
        (flag === bpf && file === receipt && built === receipt) ||
        // A paired build passes only under its own pinned address.
        (flag === upgradeable && id === controllerId && file === run?.controller) ||
        (flag === bpf && id === settlementId && file === run?.settlement);
      const args = [flag, id, file, authority];
      assert.equal(verdict(args, built, paired), allowed ? "accepted" : refusal, JSON.stringify({ args, built, paired }));
      checked++;
      if (allowed) accepted++;
    }
  assert.equal(checked, 2 * 3 * 12 * 14 * 9);
  // Single builds: 2 programs, 3 addresses, 9 folders. Paired builds: 2 programs, 2 runs, 14 expected builds.
  assert.equal(accepted, 2 * 3 * 9 + 2 * 2 * 14);
});

test("a loader flag with missing or shifted values is refused", () => {
  const contexts: [string?, string?][] = [[], [controller], [receipt], [pair.controller, pair.dir], ["", ""]];
  for (const flag of [upgradeable, bpf]) for (const [built, paired] of contexts) {
    for (const file of [controller, receipt, pair.controller, pair.settlement]) {
      for (const args of [[flag], [flag, controllerId], [flag, settlementId], [flag, controllerId, ""],
        // The address is missing, swapped with the file, or replaced by another flag.
        [flag, file], [flag, file, controllerId], [flag, file, authority, file], [flag, "--quiet", controllerId, file]]) {
        // With a paired folder the real path is read first, and here the slot holds an address.
        assert.equal(verdict(args, built, paired), paired && args[2] ? notFound : refusal, JSON.stringify({ args, built, paired }));
      }
    }
  }
});

test("every loader flag is checked, wherever it stands", () => {
  const good = [[upgradeable, controllerId, pair.controller, authority], [bpf, settlementId, pair.settlement]];
  const bad = [
    [bpf], [upgradeable],
    [bpf, settlementId, otherPair.settlement], [bpf, controllerId, pair.settlement],
    [upgradeable, controllerId, otherPair.controller, authority], [upgradeable, settlementId, pair.controller, authority],
    [bpf, otherId, thirdParty.settlement],
    // A loader flag still counts where another option expects its value.
    ["--ledger", bpf, otherId, thirdParty.settlement],
  ];
  const check = (groups: string[][]) => verdict(groups.flat(), pair.controller, pair.dir);
  assert.equal(check(good), "accepted");
  assert.equal(check([...good, ...good]), "accepted");
  for (const extra of bad) for (let at = 0; at <= good.length; at++) {
    // A bare flag before another group reads that group's address as its file.
    const expected = extra.length === 1 && at < good.length ? notFound : refusal;
    assert.equal(check([...good.slice(0, at), extra, ...good.slice(at)]), expected, at + ": " + extra.join(" "));
  }
  // Without the paired folder, neither half of a settlement build is a controller or receipt build.
  for (const group of good) for (const built of [undefined, pair.controller, pair.settlement]) {
    assert.equal(verdict(group, built), refusal, group.join(" "));
  }
});

test("a build is accepted only as the named file directly inside a run folder", () => {
  for (const [flag, dist, name] of [[upgradeable, controllerDist, "controller.localnet.so"], [bpf, receiptDist, "receipt.localnet.so"]] as const) {
    const single = (file: string) => verdict([flag, otherId, file], file);
    assert.equal(single(put(dist, "run-Zz09_-", name)), "accepted");
    for (const path of [name, join("run-", name), join("run", name), join("Run-a", name), join("old-run-a", name), join("run-a/nested", name),
      join("nested/run-a", name), join("run-a", name + ".bak"), join("run-a", "x" + name), join("run-a", name.replace(".localnet.", ".")),
      join("run-a", name.replace(".so", "xso")), join("run-a", name.replace(".localnet", "xlocalnet")), join("run-a", name.toUpperCase())]) {
      assert.equal(single(put(dist, path)), refusal, path);
    }
    assert.equal(single(put(dist + "-old", "run-a", name)), refusal);
    assert.equal(single(put(dirname(dist), "run-a", name)), refusal);
  }
  for (const path of [[], ["run-"], ["run"], ["old-run-a"], ["run-a/nested"], ["nested/run-a"]]) {
    const run = settlementRun(settlementDist, ...path);
    assert.equal(verdict([upgradeable, controllerId, run.controller], run.controller, run.dir), refusal, run.dir);
    assert.equal(verdict([bpf, settlementId, run.settlement], run.controller, run.dir), refusal, run.dir);
  }
});

test("links and non-canonical paths to a build are refused", () => {
  const refused = (flag: string, id: string, file: string, built?: string, paired?: string) => {
    // Each path opens a readable file, so only the canonical check can refuse it.
    assert.equal(readFileSync(file, "utf8"), "synthetic build, not an ELF");
    assert.equal(verdict([flag, id, file], built, paired), refusal, file);
  };
  const link = (target: string, ...path: string[]) => {
    const file = join(root, ...path);
    mkdirSync(dirname(file), { recursive: true });
    symlinkSync(target, file);
    return file;
  };
  for (const [flag, dist, own, foreign] of [[upgradeable, controllerDist, controller, thirdParty.controller], [bpf, receiptDist, receipt, thirdParty.settlement]] as const) {
    const name = own.slice(dirname(own).length + 1);
    // A link in a valid place must not smuggle in a file from elsewhere, or alias an accepted build.
    for (const target of [foreign, own]) {
      const file = link(target, dist, target === own ? "run-alias" : "run-foreign", name);
      refused(flag, otherId, file, file);
    }
    link(dirname(own), dist, "run-folder");
    for (const file of [join(root, dist, "run-folder", name), dirname(own) + "/../run-a/" + name, dirname(own) + "//" + name,
      relative(process.cwd(), own)]) refused(flag, otherId, file, file);
    assert.equal(verdict([flag, otherId, own], own), "accepted");
  }
  const linkedRun = link(pair.dir, settlementDist, "run-folder");
  const linkedFiles = join(root, settlementDist, "run-files");
  for (const [flag, id, name, own] of [[upgradeable, controllerId, "controller.localnet.so", pair.controller], [bpf, settlementId, "settlement.localnet.so", pair.settlement]] as const) {
    link(own, settlementDist, "run-files", name);
    for (const dir of [linkedRun, linkedFiles]) {
      refused(flag, id, join(dir, name), join(dir, name), dir);
      refused(flag, id, own, own, dir);
    }
    refused(flag, id, pair.dir + "//" + name, pair.controller, pair.dir);
  }
});

test("a build that is gone from disk is refused", () => {
  const single = put(controllerDist, "run-gone/controller.localnet.so"), run = settlementRun(settlementDist, "run-gone");
  const cases: [string[], string, string?][] = [
    [[upgradeable, otherId, single], single],
    [[upgradeable, controllerId, run.controller], run.controller, run.dir],
    [[bpf, settlementId, run.settlement], run.controller, run.dir],
  ];
  for (const [args, built, paired] of cases) assert.equal(verdict(args, built, paired), "accepted");
  for (const dir of [dirname(single), run.dir]) rmSync(dir, { recursive: true });
  for (const [args, built, paired] of cases) assert.equal(verdict(args, built, paired), notFound);
});

test("settlement fixture addresses are fixed, distinct and derived from their names", () => {
  for (const [name, id] of [["controller", controllerId], ["settlement", settlementId]] as const) {
    assert.equal(real.settlementFixtureId(name), id);
    assert.equal(real.settlementFixtureId(name), id, "a second call");
    assert.deepEqual(Buffer.from(decodeBase58(id)), createHash("sha256").update("bark.synthetic.localnet.v1/" + name).digest());
  }
  assert.notEqual(real.settlementFixtureId("controller"), real.settlementFixtureId("settlement"));
});

const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const amounts = [0n, 1n, 255n, 256n, 2n ** 32n - 1n, 2n ** 32n, 2n ** 53n + 1n, 0x0102030405060708n, 2n ** 63n - 1n, 2n ** 63n, 2n ** 64n - 1n];
const u64 = (value: bigint) => Buffer.from(value.toString(16).padStart(16, "0"), "hex").reverse();
const none = Buffer.alloc(36); // An absent COption<Pubkey>: a zero u32 tag and 32 unused bytes.
const zeroKey = encodeBase58(new Uint8Array(32)), lastKey = encodeBase58(new Uint8Array(32).fill(255));

test("a mint fixture is an initialized SPL mint with exact supply and no authorities", () => {
  for (const address of [key(100), zeroKey, lastKey]) for (const supply of amounts) {
    const account = real.mint(address, supply);
    // Byte layout: mint authority, supply, decimals, initialized flag, freeze authority.
    assert.deepEqual(account, { address, owner: tokenProgram, data: Buffer.concat([none, u64(supply), Buffer.of(0, 1), none]) });
    assert.equal(account.data.length, 82);
    const { mintAuthority, freezeAuthority, supply: read, decimals, extensions } = readToken2022Mint(account.data);
    assert.deepEqual({ mintAuthority, freezeAuthority, read, decimals, extensions },
      { mintAuthority: null, freezeAuthority: null, read: supply, decimals: 0, extensions: [] });
  }
});

test("a token fixture binds the exact account, mint, owner and balance", () => {
  const addresses = [[key(100), key(1), key(40)], [key(100), key(40), key(1)], [zeroKey, lastKey, zeroKey], [lastKey, zeroKey, lastKey]] as const;
  for (const [address, mint, owner] of addresses) for (const balance of amounts) {
    const account = real.token(address, mint, owner, balance);
    // Byte layout: mint, owner, amount, delegate, state, native reserve, delegated amount, close authority.
    assert.deepEqual(account, { address, owner: tokenProgram, data: Buffer.concat([decodeBase58(mint), decodeBase58(owner), u64(balance),
      none, Buffer.of(1), Buffer.alloc(12), u64(0n), none]) });
    assert.equal(account.data.length, 165);
    const read = decodeTokenAccount(account.address, account.data);
    assert.deepEqual([read.address, read.mint, read.owner].map(String), [address, mint, owner]);
    assert.equal(read.amount, balance);
  }
});

test("each fixture owns its bytes", () => {
  for (const build of [() => real.mint(otherId, 7n), () => real.token(otherId, key(2), key(3), 7n)]) {
    const first = build(), before = Buffer.from(first.data);
    first.data.fill(255);
    assert.deepEqual(build().data, before);
  }
});

test("an amount outside u64, or one that is not a bigint, is refused", () => {
  const builders = [(amount: bigint) => real.mint(otherId, amount), (amount: bigint) => real.token(otherId, key(2), key(3), amount)];
  for (const build of builders) {
    for (const amount of [-1n, 2n ** 64n, -(2n ** 63n), 2n ** 128n]) assert.throws(() => build(amount), { name: "RangeError", code: "ERR_OUT_OF_RANGE" });
    for (const amount of [0, 1, 1.5, Number.NaN, "1", null, undefined]) assert.throws(() => build(amount as unknown as bigint), TypeError);
  }
});

test("a token fixture refuses a mint or owner that is not a 32-byte address", () => {
  const invalid: [unknown, object][] = [
    // Each "1" is one zero byte, so these decode to 0, 31, 33 and 45 bytes.
    ...["", "1".repeat(31), "1".repeat(33), "1".repeat(45), encodeBase58(new Uint8Array(33).fill(255)), encodeBase58(new Uint8Array(31).fill(255)),
      undefined, null, 32, new Uint8Array(32), [key(2)]].map((value): [unknown, object] => [value, { name: "Error", message: "Invalid fixture address" }]),
    // Characters outside the base58 alphabet, including a space.
    ...["0", "O", "I", "l", " "].map((char): [unknown, object] => [char + key(2).slice(1), { name: "Base58Error" }]),
  ];
  assert.equal(real.token(otherId, key(2), key(3), 1n).data.length, 165);
  for (const [value, expected] of invalid) {
    assert.throws(() => real.token(otherId, value as string, key(3), 1n), expected, "mint " + String(value));
    assert.throws(() => real.token(otherId, key(2), value as string, 1n), expected, "owner " + String(value));
  }
});
