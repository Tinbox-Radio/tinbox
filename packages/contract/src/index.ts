export * from "./primitives.ts";
export * from "./box-v1.ts";

/** API path prefix for box endpoints. Bump with a new module (box-v2.ts), never edit v1 in place incompatibly. */
export const BOX_API_PREFIX = "/box/v1";
