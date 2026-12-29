import type {
  Amount, IdentityDisclosure, ProjectConfiguration, WalletAssociation, TeamVestingPolicy,
} from "./types.js";

export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

const REQUIRED = ["identity", "warnings", "authority", "fees"] as const;
const OPTIONAL = ["content", "links"] as const;
const SECTIONS = [...REQUIRED, ...OPTIONAL] as const;
const unknown = Object.freeze({ status: "unknown" } as const);
/** Shown identity must be the stored string. The blank Braille cell (U+2800) is not default-ignorable. */
const invisibleText = /[\p{Default_Ignorable_Code_Point}\p{Cc}\u2800]/u;

/**
 * Copies the own fields as descriptors onto the same prototype, so no accessor runs and
 * validation refuses the copy wherever it would refuse the original.
 * `nested` names a data field whose value is copied too.
 */
function copyOwnFields<T>(value: T, nested?: string): T {
  // Never a valid section, whatever it holds: validation must still see it as it is.
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const fields: Record<string, PropertyDescriptor> = Object.getOwnPropertyDescriptors(value);
  const inner = nested === undefined ? undefined : fields[nested];
  // Before the copy exists, because a frozen input gives fields that cannot be redefined.
  if (inner && "value" in inner) inner.value = copyOwnFields<unknown>(inner.value);
  return Object.create(Object.getPrototypeOf(value) as object | null, fields) as T;
}

/** Holds copies of its inputs: a later edit by the caller never reaches the configuration. */
export function quickPreset(input: {
  identity: IdentityDisclosure;
  fixedSupply: Amount;
}): ProjectConfiguration {
  return {
    identity: copyOwnFields(input.identity),
    warnings: unknown,
    authority: {
      creatorMintAuthority: "none", creatorFreezeAuthority: "none",
      observedMintAuthority: unknown, observedFreezeAuthority: unknown,
    },
    fees: { sheetReference: unknown, description: unknown, referralSource: "barkServiceContribution" },
    requiredDisclosures: { identity: true, warnings: true, authority: true, fees: true },
    layout: { sectionOrder: [...SECTIONS], hiddenSections: [] },
    content: [],
    supply: { fixedSupply: copyOwnFields(input.fixedSupply, "asset"), team: { kind: "none", allocationBps: 0 }, ecosystemBps: 0 },
    creatorBuy: false,
    path: {
      kind: "curve", quoteReference: unknown, poolId: unknown, lpControl: unknown,
      curveStateReference: unknown, migrationTime: unknown,
    },
  };
}

/**
 * Public only from an own data field equal to "public". An accessor never runs and counts as
 * private, like a missing or inherited field. A null association throws, because nothing was checked.
 */
export function walletVisibility(association: WalletAssociation): "private" | "public" {
  const field = Object.getOwnPropertyDescriptor(association, "visibility");
  return typeof association === "object" && field !== undefined && "value" in field && field.value === "public"
    ? "public" : "private";
}

type Dict = Record<string, unknown>;
type Check = (value: unknown, path: string) => void;

/** Match the repository's dense plain-data array contract. */
function plainArray(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getOwnPropertySymbols(value).length !== 0 ||
      Object.getOwnPropertyNames(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, String(i));
    if (!property?.enumerable || !("value" in property)) return false;
  }
  return true;
}

class StructuralChecks {
  readonly issues: ValidationIssue[] = [];

  reject(path: string, message: string): void {
    this.issues.push({ path, message });
  }

  object(value: unknown, path: string, keys: readonly string[]): Dict | undefined {
    if (value === null || typeof value !== "object" || Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      this.reject(path, "expected a plain object");
      return;
    }
    const object = value as Dict;
    let plain = Object.getOwnPropertySymbols(object).length === 0;
    if (!plain) this.reject(path, "symbol fields are not supported");
    for (const key of Object.getOwnPropertyNames(object)) {
      const fieldPath = path ? path + "." + key : key;
      if (!keys.includes(key)) this.reject(fieldPath, "unexpected field");
      const property = Object.getOwnPropertyDescriptor(object, key);
      if (!property?.enumerable || !("value" in property)) {
        this.reject(fieldPath, "expected an enumerable data field");
        plain = false;
      }
    }
    for (const key of keys) {
      if (!Object.hasOwn(object, key)) this.reject(path ? path + "." + key : key, "required field");
    }
    return plain ? object : undefined;
  }

  plainText(value: unknown, path: string, allowEmpty = false): void {
    if (typeof value !== "string" || (!allowEmpty && value.trim().length === 0)) {
      this.reject(path, "expected plain text");
    } else if (/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|&(?:lt|gt|#0*60|#0*62|#x0*3[ce]);?|(?:javascript|vbscript|data)\s*:|\bon[a-z]+\s*=/i.test(value)) {
      this.reject(path, "markup, script content and active URI schemes are not allowed");
    }
  }

  /** A name or symbol that renders as another token's text is not that token's identity. */
  identityText(value: unknown, path: string): void {
    this.plainText(value, path);
    if (typeof value === "string" && invisibleText.test(value)) {
      this.reject(path, "invisible and bidirectional control characters are not allowed");
    }
  }

  timestamp(value: unknown, path: string): void {
    if (typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
      this.reject(path, "expected a UTC ISO timestamp with milliseconds");
    }
  }

  integer(value: unknown, path: string, min: number, max: number): value is number {
    // Match the repository's canonical numeric representation (which excludes negative zero).
    if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < min || value > max) {
      this.reject(path, "expected an integer in " + min + ".." + max);
      return false;
    }
    return true;
  }

  literal(value: unknown, path: string, expected: unknown): void {
    if (!Object.is(value, expected)) this.reject(path, "expected " + String(expected));
  }

  evidence(value: unknown, path: string, check: Check): void {
    const field = value === null || value === undefined ? undefined : Object.getOwnPropertyDescriptor(value, "status");
    if (field && !("value" in field)) {
      // Never run it: it may throw, or answer differently for the next reader.
      this.reject(path + ".status", "expected an enumerable data field");
      return;
    }
    const status: unknown = field?.value;
    if (status === "unknown") {
      this.object(value, path, ["status"]);
    } else if (status === "unavailable") {
      const state = this.object(value, path, ["status", "reason"]);
      if (state) this.plainText(state.reason, path + ".reason");
    } else if (status === "observed") {
      const state = this.object(value, path, ["status", "value", "evidence"]);
      if (state) {
        check(state.value, path + ".value");
        const ref = this.object(state.evidence, path + ".evidence", ["id", "source", "observedAt"]);
        if (ref) {
          this.plainText(ref.id, path + ".evidence.id");
          this.plainText(ref.source, path + ".evidence.source");
          this.timestamp(ref.observedAt, path + ".evidence.observedAt");
        }
      }
    } else {
      this.reject(path, "expected unknown, unavailable or observed evidence");
    }
  }

  strings(value: unknown, path: string): void {
    if (!plainArray(value)) this.reject(path, "expected a dense plain text array without additional properties");
    else for (let i = 0; i < value.length; i++) this.plainText(value[i], path + "." + i);
  }

  positiveSupply(value: unknown, path: string): void {
    const amount = this.object(value, path, ["asset", "units"]);
    if (!amount) return;
    if (typeof amount.units !== "bigint" || amount.units <= 0n) {
      this.reject(path + ".units", "fixed supply must be a positive bigint in base units");
    }
    const kind = (amount.asset as Dict | null)?.kind;
    if (kind !== "projectToken" && kind !== "chainAsset") {
      this.reject(path + ".asset", "expected an identified asset");
      return;
    }
    const identityKey = kind === "projectToken" ? "projectId" : "assetId";
    const asset = this.object(amount.asset, path + ".asset", ["kind", "chain", identityKey, "decimals"]);
    if (asset) {
      this.plainText(asset.chain, path + ".asset.chain");
      this.plainText(asset[identityKey], path + ".asset." + identityKey);
      this.integer(asset.decimals, path + ".asset.decimals", 0, Number.MAX_SAFE_INTEGER);
    }
  }

  supply(value: unknown, teamPolicy?: TeamVestingPolicy): void {
    const supply = this.object(value, "supply", ["fixedSupply", "team", "ecosystemBps"]);
    if (!supply) return;
    this.positiveSupply(supply.fixedSupply, "supply.fixedSupply");
    const ecosystemValid = this.integer(supply.ecosystemBps, "supply.ecosystemBps", 0, 10000);
    const kind = (supply.team as Dict | null)?.kind;
    let teamBps: number | undefined;
    if (kind === "none") {
      const team = this.object(supply.team, "supply.team", ["kind", "allocationBps"]);
      if (team) this.literal(team.allocationBps, "supply.team.allocationBps", 0);
      teamBps = 0;
    } else if (kind === "linear") {
      const team = this.object(supply.team, "supply.team", ["kind", "allocationBps", "cliffMonths", "linearMonths"]);
      if (team) {
        if (this.integer(team.allocationBps, "supply.team.allocationBps", 1, 10000)) teamBps = team.allocationBps;
        this.integer(team.cliffMonths, "supply.team.cliffMonths", 0, Number.MAX_SAFE_INTEGER);
        this.integer(team.linearMonths, "supply.team.linearMonths", 1, Number.MAX_SAFE_INTEGER);
        const allocation = teamBps;
        if (allocation !== undefined) {
          // Explicit policy input: this is pilot validation, not a production policy decision.
          if (!teamPolicy || teamPolicy.status !== "preferred" || teamPolicy.inventorySource !== "fixedSupply" ||
              !Array.isArray(teamPolicy.pilots) || !teamPolicy.pilots.some(pilot =>
                pilot != null &&
                ((pilot.maxAllocationBps === 500 && pilot.cliffMonths === 3 && pilot.linearMonths === 12) ||
                 (pilot.maxAllocationBps === 1000 && pilot.cliffMonths === 6 && pilot.linearMonths === 24)) &&
                team.cliffMonths === pilot.cliffMonths && team.linearMonths === pilot.linearMonths &&
                allocation <= pilot.maxAllocationBps)) {
            this.reject("supply.team", "positive team allocation must match an explicitly supplied preferred pilot and its percentage cap");
          }
        }
      }
    } else {
      this.reject("supply.team", "expected none or linear team schedule");
    }
    if (teamBps !== undefined && ecosystemValid && teamBps + (supply.ecosystemBps as number) > 10000) {
      this.reject("supply", "inventory shares exceed the fixed supply");
    }
  }

  layout(value: unknown): void {
    const layout = this.object(value, "layout", ["sectionOrder", "hiddenSections"]);
    if (!layout) return;
    const order = layout.sectionOrder;
    if (!plainArray(order) || order.some(s => !SECTIONS.some(section => section === s)) ||
        new Set(order).size !== order.length || REQUIRED.some(s => !order.includes(s))) {
      this.reject("layout.sectionOrder", "must contain each required disclosure, with no duplicates or unknown sections");
    }
    const hidden = layout.hiddenSections;
    if (!plainArray(hidden) || hidden.some(s => !OPTIONAL.some(section => section === s)) || new Set(hidden).size !== hidden.length) {
      this.reject("layout.hiddenSections", "only optional sections can be hidden");
    }
  }

  path(value: unknown): void {
    const kind = (value as Dict | null)?.kind;
    if (kind !== "curve" && kind !== "directPool") {
      this.reject("path.kind", "expected curve or directPool");
      return;
    }
    const keys = ["kind", "quoteReference", "poolId", "lpControl"];
    if (kind === "curve") keys.push("curveStateReference", "migrationTime");
    const path = this.object(value, "path", keys);
    if (!path) return;
    this.evidence(path.quoteReference, "path.quoteReference", (v, p) => this.plainText(v, p));
    this.evidence(path.poolId, "path.poolId", (v, p) => {
      const pool = this.object(v, p, ["chain", "address"]);
      if (pool) {
        this.plainText(pool.chain, p + ".chain");
        this.plainText(pool.address, p + ".address");
      }
    });
    this.evidence(path.lpControl, "path.lpControl", (v, p) => {
      const controlKind = (v as Dict | null)?.kind;
      if (controlKind !== "controlled" && controlKind !== "locked" && controlKind !== "burned") {
        this.reject(p, "expected a control, lock or burn reference");
        return;
      }
      const key = controlKind === "controlled" ? "controller" : "reference";
      const control = this.object(v, p, ["kind", key]);
      if (control) this.plainText(control[key], p + "." + key);
    });
    if (kind === "curve") {
      this.evidence(path.curveStateReference, "path.curveStateReference", (v, p) => this.plainText(v, p));
      this.evidence(path.migrationTime, "path.migrationTime", (v, p) => this.timestamp(v, p));
    }
  }
}

/** Checks only stored/requested structure. Passing this check is not permission to launch. */
export function validateProjectConfig(input: unknown, teamPolicy?: TeamVestingPolicy): readonly ValidationIssue[] {
  const checks = new StructuralChecks();
  const config = checks.object(input, "", [
    "identity", "warnings", "authority", "fees", "requiredDisclosures", "layout", "content",
    "supply", "creatorBuy", "path",
  ]);
  if (!config) return checks.issues;
  const identity = checks.object(config.identity, "identity", ["name", "symbol", "description"]);
  if (identity) {
    checks.identityText(identity.name, "identity.name");
    checks.identityText(identity.symbol, "identity.symbol");
    checks.plainText(identity.description, "identity.description", true);
  }
  checks.evidence(config.warnings, "warnings", (v, p) => checks.strings(v, p));
  const authority = checks.object(config.authority, "authority", [
    "creatorMintAuthority", "creatorFreezeAuthority", "observedMintAuthority", "observedFreezeAuthority",
  ]);
  if (authority) {
    checks.literal(authority.creatorMintAuthority, "authority.creatorMintAuthority", "none");
    checks.literal(authority.creatorFreezeAuthority, "authority.creatorFreezeAuthority", "none");
    checks.evidence(authority.observedMintAuthority, "authority.observedMintAuthority", (v, p) => checks.plainText(v, p));
    checks.evidence(authority.observedFreezeAuthority, "authority.observedFreezeAuthority", (v, p) => checks.plainText(v, p));
  }
  const fees = checks.object(config.fees, "fees", ["sheetReference", "description", "referralSource"]);
  if (fees) {
    checks.evidence(fees.sheetReference, "fees.sheetReference", (v, p) => checks.plainText(v, p));
    checks.evidence(fees.description, "fees.description", (v, p) => checks.plainText(v, p));
    checks.literal(fees.referralSource, "fees.referralSource", "barkServiceContribution");
  }
  const disclosures = checks.object(config.requiredDisclosures, "requiredDisclosures", REQUIRED);
  if (disclosures) {
    for (const name of REQUIRED) checks.literal(disclosures[name], "requiredDisclosures." + name, true);
  }
  checks.layout(config.layout);
  checks.strings(config.content, "content");
  checks.supply(config.supply, teamPolicy);
  if (typeof config.creatorBuy !== "boolean") checks.reject("creatorBuy", "expected an explicit boolean");
  checks.path(config.path);
  return checks.issues;
}
