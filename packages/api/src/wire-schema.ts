/** Small OpenAPI 3.1 / JSON Schema vocabulary shared by the route wire contract and
 * generator. No domain computations or provider schemas are performed here. */
export interface WireSchema {
  readonly type?: "object" | "array" | "string" | "integer" | "number" | "boolean" | "null";
  readonly $ref?: string;
  readonly properties?: Readonly<Record<string, WireSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | WireSchema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly uniqueItems?: boolean;
  readonly items?: WireSchema;
  readonly oneOf?: readonly WireSchema[];
  readonly anyOf?: readonly WireSchema[];
  readonly enum?: readonly (string | number | boolean | null)[];
  readonly const?: string | number | boolean | null;
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly description?: string;
}
export interface QueryDef { readonly schema: WireSchema; readonly required?: true }
export interface WireRoute {
  readonly response?: WireSchema;
  readonly query?: Readonly<Record<string, QueryDef>>;
  readonly body?: WireSchema;
  readonly bodyOptional?: true;
}
export const str = { type: "string" } as const;
export const int = { type: "integer" } as const;
export const num = { type: "number" } as const;
export const bool = { type: "boolean" } as const;
export const nil = { type: "null" } as const;
export const unknown: WireSchema = {};
export const nonnegative = { type: "integer", minimum: 0 } as const;
export const decimal = { type: "string", pattern: "^-?(0|[1-9][0-9]*)$",
  description: "Exact integer base units, not a display amount or JSON number." } as const;
export const positiveDecimal = { type: "string", pattern: "^[1-9][0-9]*$" } as const;
export const literal = (value: string | number | boolean | null): WireSchema => ({ const: value });
export const choices = (...values: string[]): WireSchema => ({ type: "string", enum: values });
export const array = (items: WireSchema): WireSchema => ({ type: "array", items });
export const nullable = (schema: WireSchema): WireSchema => ({ anyOf: [schema, nil] });
export const union = (...schemas: WireSchema[]): WireSchema => ({ oneOf: schemas });
export const obj = (properties: Readonly<Record<string, WireSchema>>, optional: readonly string[] = [],
  additionalProperties: boolean | WireSchema = false): WireSchema => ({ type: "object", properties,
  required: Object.keys(properties).filter(key => !optional.includes(key)), additionalProperties });
export const ref = (name: string): WireSchema => ({ $ref: "#/components/schemas/" + name });
export const query = (schema: WireSchema, required = false): QueryDef => ({ schema, ...(required ? { required: true } : {}) });
export const pagination = { limit: query({ ...int, minimum: 1, maximum: 200 }), cursor: query(str) };
export const page = (item: WireSchema): WireSchema => obj({ items: array(item), nextCursor: str }, ["nextCursor"]);
