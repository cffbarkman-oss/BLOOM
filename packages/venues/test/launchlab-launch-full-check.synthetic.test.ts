import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { PublicKey } from "@bark/solana";
import {
  buildLaunchLabInitializeV2,
  checkConfirmedLaunchLabLaunch,
  checkLaunchLabLaunchSigners,
  LAUNCHLAB_LAUNCH_ACCOUNT_ROLES,
  LaunchLabLaunchIxError,
} from "../src/launchlab-launch-ix.js";
import type { LaunchLabLaunchInstruction, LaunchLabLaunchIxErrorCode, LaunchLabLaunchIxRequest } from "../src/launchlab-launch-ix.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID } from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Nothing is fetched, signed or sent. The GlobalConfig and PlatformConfig bytes are recorded devnet reads. The creator,
// mint, pool and vault addresses are those of the recorded devnet launch in launchlab-launch-ix.synthetic.test.ts.
// SYNTHETIC: the token text, the curve amounts and every altered instruction.

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/venue-fee-configs.devnet.json"), "utf8")) as {
  accounts: { id: string; address: string; dataHex: string }[];
};
function recorded(id: string): { address: string; data: Uint8Array } {
  const found = fixture.accounts.filter(row => row.id === id);
  assert.equal(found.length, 1, id);
  return { address: found[0].address, data: Uint8Array.from(Buffer.from(found[0].dataHex, "hex")) };
}
const GLOBAL = recorded("launchlab-global-config-wsol");
const PLATFORM = recorded("launchlab-platform-config-zero");
/** PlatformConfig.fee_rate, a u64. launchlab-launch-ix.synthetic.test.ts derives such offsets from the IDL excerpt. */
const FEE_RATE_OFFSET = 104;
const CREATOR = "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz";
const MINT = "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH";
const RECORDED_ACCOUNTS = {
  pool_state: "51GYWBkBGVqiYsFA4Eoefdra1n9Ug7VHc5RFQxEUutcD",
  base_vault: "HThrpGeA4tGDUbLoyE7Arp7ddEpfJMhZwVFHnGdrpYmH",
  quote_vault: "AUavPUsr59tECnH6h3mvZdTu3CkmhzoAPCm9HxJ9KjA1",
};
const STRANGER = new PublicKey(new Uint8Array(32).fill(9)).toBase58();

const ROLES = LAUNCHLAB_LAUNCH_ACCOUNT_ROLES.map(row => row.role as string);
const at = (role: string): number => {
  const position = ROLES.indexOf(role);
  assert.notEqual(position, -1, role);
  return position;
};

function confirmedLaunch(overrides: Partial<LaunchLabLaunchIxRequest> = {}): LaunchLabLaunchIxRequest {
  return {
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    creator: CREATOR,
    mint: MINT,
    globalConfig: GLOBAL.address,
    globalConfigData: Uint8Array.from(GLOBAL.data),
    platformConfig: PLATFORM.address,
    platformConfigData: Uint8Array.from(PLATFORM.data),
    token: { name: "Bark Rehearsal Ruff", symbol: "RUFF", uri: "ruff-metadata" },
    curve: { supply: 1_000_000_000_000_000n, totalBaseSell: 793_100_000_000_000n, totalQuoteFundRaising: 500_000_000n },
    plan: { platformConfig: PLATFORM.address, platformFeeRate: 0n, creatorFeeRate: 0n },
    ...overrides,
  };
}

const launch = buildLaunchLabInitializeV2(confirmedLaunch());
type Meta = LaunchLabLaunchInstruction["accounts"][number];
const withAccount = (position: number, change: Partial<Meta>): LaunchLabLaunchInstruction =>
  ({ ...launch, accounts: launch.accounts.map((meta, i) => i === position ? { ...meta, ...change } : meta) });
const withData = (edit: (data: Uint8Array) => void): LaunchLabLaunchInstruction => {
  const data = Uint8Array.from(launch.data);
  edit(data);
  return { ...launch, data };
};

const strict = (instruction: unknown, confirmed: unknown = confirmedLaunch()): LaunchLabLaunchInstruction =>
  checkConfirmedLaunchLabLaunch(instruction as LaunchLabLaunchInstruction, confirmed as LaunchLabLaunchIxRequest);

/** The refusal of the strict check, or undefined when it accepts. Any other error fails the test. */
function refusalOf(instruction: unknown, confirmed: unknown = confirmedLaunch()): LaunchLabLaunchIxError | undefined {
  try {
    strict(instruction, confirmed);
    return undefined;
  } catch (error) {
    assert.ok(error instanceof LaunchLabLaunchIxError, "expected a LaunchLabLaunchIxError, got " + String(error));
    return error;
  }
}

function refused(code: LaunchLabLaunchIxErrorCode, instruction: unknown, confirmed: unknown = confirmedLaunch()): string {
  const error = refusalOf(instruction, confirmed);
  assert.equal(error?.code, code);
  return error?.message ?? "";
}

const differs = (place: string): string => "the instruction is not the confirmed launch: " + place + " differs";
const signersPass = (instruction: LaunchLabLaunchInstruction): boolean => {
  try {
    checkLaunchLabLaunchSigners(instruction, CREATOR, MINT);
    return true;
  } catch (error) {
    assert.ok(error instanceof LaunchLabLaunchIxError && error.code === "signer-set-mismatch", String(error));
    return false;
  }
};

describe("checkConfirmedLaunchLabLaunch", () => {
  test("an unchanged launch passes and comes back rebuilt", () => {
    for (const same of [launch, structuredClone(launch), { ...launch, accounts: launch.accounts.map(meta => ({ ...meta })) }]) {
      const passed = strict(same);
      assert.deepEqual(passed, launch);
      assert.notEqual(passed, same);
      assert.notEqual(passed.data.buffer, same.data.buffer, "the returned bytes are not the caller's");
      assert.ok(Object.isFrozen(passed) && Object.isFrozen(passed.accounts) && passed.accounts.every(meta => Object.isFrozen(meta)));
      for (const [role, address] of Object.entries(RECORDED_ACCOUNTS)) assert.equal(passed.accounts[at(role)].pubkey, address, role);
    }
    // The longest texts and largest amounts pass too, so no part of a valid launch is out of reach.
    const largest = confirmedLaunch({
      token: { name: "n".repeat(32), symbol: "s".repeat(10), uri: "u".repeat(200) },
      curve: { supply: 2n ** 64n - 1n, totalBaseSell: 2n ** 64n - 2n, totalQuoteFundRaising: 2n ** 64n - 1n },
    });
    assert.equal(refusalOf(buildLaunchLabInitializeV2(largest), largest), undefined);
  });

  test("an altered vault is refused, though the signer check still lets it pass", () => {
    const { base_vault: baseVault, quote_vault: quoteVault } = RECORDED_ACCOUNTS;
    for (const [role, address] of [["base_vault", STRANGER], ["quote_vault", STRANGER], ["base_vault", quoteVault], ["quote_vault", baseVault]]) {
      const altered = withAccount(at(role), { pubkey: address });
      assert.ok(signersPass(altered), role);
      assert.equal(refused("launch-mismatch", altered), differs("instruction.accounts." + at(role) + ".pubkey"));
    }
    const exchanged = [...launch.accounts];
    [exchanged[at("base_vault")], exchanged[at("quote_vault")]] = [exchanged[at("quote_vault")], exchanged[at("base_vault")]];
    assert.ok(signersPass({ ...launch, accounts: exchanged }));
    refused("launch-mismatch", { ...launch, accounts: exchanged });
  });

  test("every altered writable flag is refused, though the signer check lets them all pass", () => {
    for (const [position, meta] of launch.accounts.entries()) {
      const altered = withAccount(position, { isWritable: !meta.isWritable });
      assert.ok(signersPass(altered), ROLES[position]);
      assert.equal(refused("launch-mismatch", altered), differs("instruction.accounts." + position + ".isWritable"));
    }
  });

  test("every altered data byte is refused, though the signer check lets them all pass", () => {
    for (let i = 0; i < launch.data.length; i += 1) {
      for (const flip of [1, 0x80, 0xff]) {
        const altered = withData(data => { data[i] ^= flip; });
        assert.ok(signersPass(altered));
        assert.equal(refused("launch-mismatch", altered), differs("instruction.data." + i));
      }
    }
    for (const length of [0, 8, launch.data.length - 1, launch.data.length + 1]) {
      const data = new Uint8Array(length);
      data.set(launch.data.subarray(0, length));
      assert.ok(signersPass({ ...launch, data }));
      assert.equal(refused("launch-mismatch", { ...launch, data }), differs("instruction.data"));
    }
  });

  test("any other address, signer flag, account list or program is refused", () => {
    const passedSigners: string[] = [];
    for (const [position, meta] of launch.accounts.entries()) {
      const moved = withAccount(position, { pubkey: STRANGER });
      assert.equal(refused("launch-mismatch", moved), differs("instruction.accounts." + position + ".pubkey"));
      if (signersPass(moved)) passedSigners.push(ROLES[position]);
      const flag = withAccount(position, { isSigner: !meta.isSigner });
      assert.equal(refused("launch-mismatch", flag), differs("instruction.accounts." + position + ".isSigner"));
    }
    // The documented scope of the signer check: these three addresses, and no others.
    assert.deepEqual(ROLES.filter(role => !passedSigners.includes(role)), ["payer", "creator", "base_mint"]);

    const extra = { pubkey: STRANGER, isSigner: false, isWritable: true };
    for (const accounts of [launch.accounts.slice(0, 17), [...launch.accounts, extra], [], [...launch.accounts].reverse()]) {
      refused("launch-mismatch", { ...launch, accounts });
    }
    assert.equal(refused("launch-mismatch", { ...launch, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID }), differs("instruction.programId"));
  });

  test("a valid instruction for another launch is refused in both directions", () => {
    const own = confirmedLaunch();
    const others: Partial<LaunchLabLaunchIxRequest>[] = [
      { creator: STRANGER }, { mint: STRANGER },
      { token: { ...own.token, name: "Bark Rehearsal Rufe" } }, { token: { ...own.token, symbol: "RUF" } },
      { token: { ...own.token, uri: "ruff-metadatb" } },
      { curve: { ...own.curve, supply: own.curve.supply + 1n } }, { curve: { ...own.curve, totalBaseSell: own.curve.totalBaseSell - 1n } },
      { curve: { ...own.curve, totalQuoteFundRaising: own.curve.totalQuoteFundRaising + 1n } },
    ];
    for (const change of others) {
      const other = confirmedLaunch(change);
      const built = buildLaunchLabInitializeV2(other);
      assert.equal(refusalOf(built, other), undefined, "the other launch is valid on its own");
      refused("launch-mismatch", built, own);
      refused("launch-mismatch", launch, other);
    }
  });

  test("a confirmed launch that the builder refuses accepts nothing and keeps its own code", () => {
    const charging = Uint8Array.from(PLATFORM.data);
    new DataView(charging.buffer).setBigUint64(FEE_RATE_OFFSET, 1n, true);
    // Built while the platform was free. The config bytes were read again after it began to charge.
    refused("fee-mismatch", launch, confirmedLaunch({ platformConfigData: charging }));
    refused("fee-not-zero", launch, confirmedLaunch({ plan: { ...confirmedLaunch().plan, platformFeeRate: 1n } }));
    refused("wrong-program", launch, confirmedLaunch({ programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID }));
    refused("wrong-program", { ...launch, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID }, confirmedLaunch({ programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID }));
    refused("platform-config-not-planned", launch, confirmedLaunch({ platformConfig: STRANGER }));
    refused("invalid-platform-config", launch, confirmedLaunch({ platformConfigData: new Uint8Array(0) }));
    refused("invalid-address", launch, confirmedLaunch({ creator: new PublicKey(CREATOR) as unknown as string }));
    refused("invalid-curve", launch, confirmedLaunch({ curve: { ...confirmedLaunch().curve, supply: 0n } }));
    for (const missing of [null, "launch", 7]) refused("invalid-request", launch, missing);
    assert.throws(() => checkConfirmedLaunchLabLaunch(launch, undefined as unknown as LaunchLabLaunchIxRequest), { code: "invalid-request" });
    refused("wrong-program", launch, {});
    // No plain copy of these exists: a function, a proxy, a throwing getter and a detached array.
    const detached = confirmedLaunch();
    structuredClone(detached.globalConfigData, { transfer: [detached.globalConfigData.buffer as ArrayBuffer] });
    const throwing = Object.defineProperty(confirmedLaunch(), "creator", { enumerable: true, get() { throw new RangeError("unreadable"); } });
    for (const odd of [{ ...confirmedLaunch(), log: () => undefined }, new Proxy(confirmedLaunch(), {}), throwing, detached]) {
      refused("invalid-request", launch, odd);
    }
  });

  test("each field of the confirmed launch is read once, and config bytes come from their own memory", () => {
    const own = confirmedLaunch();
    const reads: Record<string, number> = {};
    /** Gives the real value once. Each later read gives one from a stranger's launch. */
    const shifting = (source: object, later: object, prefix: string): object => {
      const out = {};
      for (const [name, value] of Object.entries(source) as [string, unknown][]) {
        Object.defineProperty(out, name, {
          enumerable: true,
          get() {
            reads[prefix + name] = (reads[prefix + name] ?? 0) + 1;
            return reads[prefix + name] === 1 ? value : Reflect.get(later, name);
          },
        });
      }
      return out;
    };
    const laterToken = { name: "Other", symbol: "OTHER", uri: "other" };
    const laterCurve = { supply: 3n, totalBaseSell: 2n, totalQuoteFundRaising: 1n };
    const later = { ...own, creator: STRANGER, mint: STRANGER, token: laterToken, curve: laterCurve };
    const nested = { token: shifting(own.token, laterToken, "token."), curve: shifting(own.curve, laterCurve, "curve.") };
    assert.deepEqual(strict(launch, shifting({ ...own, ...nested }, later, "")), launch);
    const names = [...Object.keys(own), ...Object.keys(own.token).map(name => "token." + name),
      ...Object.keys(own.curve).map(name => "curve." + name)];
    assert.deepEqual(reads, Object.fromEntries(names.map(name => [name, 1])));

    // This array's real bytes name another quote mint. What it says about itself is the recorded config.
    class Lying extends Uint8Array {
      override subarray(begin?: number, end?: number): Uint8Array<ArrayBuffer> { return Uint8Array.from(GLOBAL.data).subarray(begin, end); }
    }
    const lying = new Lying(GLOBAL.data.length);
    lying.set(GLOBAL.data);
    lying[83] ^= 1;
    refused("unqualified-quote-mint", launch, confirmedLaunch({ globalConfigData: lying }));
    // A Buffer of the real bytes is a valid read.
    assert.equal(refusalOf(launch, confirmedLaunch({ globalConfigData: Buffer.from(GLOBAL.data) })), undefined);
  });

  test("changes made after the check do not reach the returned instruction", () => {
    const accounts = launch.accounts.map(meta => ({ ...meta }));
    const carried = { ...launch, accounts, data: Uint8Array.from(launch.data) };
    const confirmed = confirmedLaunch();
    const passed = strict(carried, confirmed);
    accounts[at("base_vault")].pubkey = STRANGER;
    carried.data.fill(0);
    confirmed.platformConfigData.fill(0);
    confirmed.token.name = "Other";
    assert.deepEqual(passed, launch);
    refused("launch-mismatch", carried);
  });

  test("only plain data can match, and comparing it runs none of its code", () => {
    const { accounts, data } = launch;
    const withFirst = (meta: unknown): unknown => ({ ...launch, accounts: [meta, ...accounts.slice(1)] });
    const hide = (target: object, key: PropertyKey, value: unknown): unknown => Object.defineProperty(target, key, { value, enumerable: false });
    let ran = 0;
    const counting = new Proxy({}, { get: () => { ran += 1; return undefined; } });
    const getter = <T>(target: object, key: string, value: T): unknown =>
      Object.defineProperty(target, key, { enumerable: true, configurable: true, get() { ran += 1; return value; } });
    const laced = accounts.map((meta, i) => i === at("base_vault") ? new Proxy({ ...meta }, counting) : meta);
    const holed = [...accounts];
    delete holed[3];
    class Metas extends Array<unknown> {}
    class Bytes extends Uint8Array {}

    const shapes: [string, unknown][] = [
      ["null", null], ["text", "instruction"], ["empty", {}], ["function", () => launch],
      ["extra field", { ...launch, lookupTables: [] }],
      ["symbol field", { ...launch, [Symbol("extra")]: 1 }],
      ["extra account field", withFirst({ ...accounts[0], note: "" })],
      ["renamed field", withFirst({ pubkey: accounts[0].pubkey, isSigner: true, writable: true })],
      ["missing account", withFirst(undefined)],
      ["truthy flag", withFirst({ ...accounts[0], isSigner: 1 })],
      ["key object", withFirst({ ...accounts[0], pubkey: new PublicKey(accounts[0].pubkey) })],
      ["inherited fields", Object.create(launch)],
      ["no prototype", Object.setPrototypeOf({ ...launch }, null)],
      ["array subclass", { ...launch, accounts: Metas.from(accounts) }],
      ["array-like object", { ...launch, accounts: Object.create(Array.prototype, Object.getOwnPropertyDescriptors<object>(accounts)) as unknown }],
      ["array with a hole", { ...launch, accounts: holed }],
      ["plain data array", { ...launch, data: Array.from(data) }],
      ["data subclass", { ...launch, data: Bytes.from(data) }],
      ["Buffer data", { ...launch, data: Buffer.from(data) }],
      ["data with its own length", { ...launch, data: Object.defineProperty(Uint8Array.from(data), "length", { value: 8 }) }],
      ["borrowed data prototype", { ...launch, data: Object.create(Uint8Array.prototype, Object.getOwnPropertyDescriptors({ ...data })) as unknown }],
      ["wide data", { ...launch, data: Object.setPrototypeOf(Uint16Array.from(data), Uint8Array.prototype) as unknown }],
      ["program getter", getter({ ...launch }, "programId", launch.programId)],
      ["account getter", withFirst(getter({ ...accounts[0] }, "pubkey", accounts[0].pubkey))],
      ["proxy", new Proxy({ ...launch }, counting)], ["nested proxy", { ...launch, accounts: laced }],
      ["hidden accounts", hide({ ...launch }, "accounts", accounts)],
      ["hidden signer flag", withFirst(hide({ ...accounts[0] }, "isSigner", true))],
      ["Map with the fields", Object.assign(Object.setPrototypeOf(new Map(), Object.prototype) as object, launch)],
      ["WeakMap with the fields", Object.assign(Object.setPrototypeOf(new WeakMap(), Object.prototype) as object, launch)],
    ];
    assert.deepEqual(shapes.filter(([, shape]) => refusalOf(shape)?.code !== "launch-mismatch").map(([name]) => name), []);
    assert.throws(() => checkConfirmedLaunchLabLaunch(undefined as unknown as LaunchLabLaunchInstruction, confirmedLaunch()), { code: "launch-mismatch" });
    assert.equal(ran, 0, "the comparison ran code of the instruction it checks");
  });

  test("a value planted on Object.prototype does not turn a getter into plain data", () => {
    const turning = Object.defineProperty({ ...launch }, "programId", { enumerable: true, get: () => LAUNCHLAB_DEVNET_PROGRAM_ID });
    let caught: unknown;
    Object.defineProperty(Object.prototype, "value", { value: LAUNCHLAB_DEVNET_PROGRAM_ID, configurable: true });
    try {
      strict(turning);
    } catch (error) {
      caught = error;
    } finally {
      Reflect.deleteProperty(Object.prototype, "value");
    }
    assert.ok(caught instanceof LaunchLabLaunchIxError, String(caught));
    assert.equal(caught.message, differs("instruction.programId"));
  });

  test("a refusal never repeats the caller's text or addresses", () => {
    const marker = "Zq9MarkerZq9";
    const shapes: unknown[] = [
      { ...launch, programId: marker }, { ...launch, [marker]: 1 }, withAccount(at("quote_vault"), { pubkey: marker }),
      withAccount(0, { [marker]: 1 } as Partial<Meta>), marker,
    ];
    for (const shape of shapes) assert.equal(refused("launch-mismatch", shape).includes(marker), false);
    assert.equal(refused("launch-mismatch", withAccount(at("base_vault"), { pubkey: STRANGER })).includes(STRANGER), false);
    const throwing = Object.defineProperty(confirmedLaunch(), "token", { enumerable: true, get() { throw new Error(marker); } });
    assert.equal(refused("invalid-request", launch, throwing).includes(marker), false);
  });
});
