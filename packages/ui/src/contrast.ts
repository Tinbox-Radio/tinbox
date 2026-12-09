import type { Hex } from "./tokens.ts";

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexChannel(h: string | undefined): number {
  return channel(Number.parseInt(h ?? "0", 16));
}

/** WCAG 2.x relative luminance of a #RRGGBB colour. */
export function luminance(hex: Hex): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`Not a #RRGGBB colour: ${hex}`);
  return 0.2126 * hexChannel(m[1]) + 0.7152 * hexChannel(m[2]) + 0.0722 * hexChannel(m[3]);
}

/** WCAG 2.x contrast ratio between two colours (1 to 21). */
export function contrastRatio(a: Hex, b: Hex): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
