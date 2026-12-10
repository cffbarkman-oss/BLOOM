import { marketSchemas, marketWire } from "./market.js";
import { socialSchemas, socialWire } from "./social.js";
import { paperSchemas, paperWire } from "./paper.js";
import { conditionalSchemas, conditionalWire } from "./conditional.js";

export const r2Schemas = { ...marketSchemas, ...socialSchemas, ...paperSchemas, ...conditionalSchemas };
export const r2Wire = { ...marketWire, ...socialWire, ...paperWire, ...conditionalWire };
