import type { ColorName } from "./tokens.ts";

const kebab = (s: string): string => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** The CSS custom property that holds a colour token, e.g. `textMuted` -> `--tb-text-muted`. */
export function cssVarName(name: ColorName): `--tb-${string}` {
  return `--tb-${kebab(name)}`;
}

/** `var(--tb-…)` for a colour token, for the rare inline style (e.g. a content-type mark). */
export function cssVar(name: ColorName): string {
  return `var(${cssVarName(name)})`;
}
