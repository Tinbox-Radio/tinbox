/**
 * Grid design tokens: the single source of truth.
 *
 * Every colour, size and shape in Tinbox comes from this file. CSS variables,
 * the Tailwind theme and tokens.json are generated from it by `bun run gen`
 * (see scripts/generate.ts); never edit the generated files by hand.
 *
 * Source: "Tinbox: product spec and roadmap", section "Design system: Grid",
 * and the Grid / Grid dark sheets on the design canvas (9 Dec 2026).
 *
 * Rules (from the spec):
 * - Colour only for meaning: red only for on air, amber for warnings, five content colours.
 * - Borders, never shadows. 5 px corners on controls, 6 px on panels, 4 px on badges.
 * - 13 px body, 12 px labels, 20 px for the item on air; nothing larger than 20 px in the app.
 *   The one exception is a screen that hangs on a wall, which has a scale of its own (`wall`).
 * - Every text colour meets 4.5:1 on its background in both modes (enforced by tokens.test.ts).
 */

export type Mode = "light" | "dark";

export type Hex = `#${string}`;

export interface ColorToken {
  readonly light: Hex;
  readonly dark: Hex;
  /** What the colour is for. Shown in the design preview. */
  readonly use: string;
}

export const colors = {
  // Surfaces
  ground: { light: "#FFFFFF", dark: "#0A0A0B", use: "Page background" },
  surface: { light: "#FFFFFF", dark: "#111113", use: "Panels and tables" },
  subtle: { light: "#FAFAFA", dark: "#18181B", use: "Table headers, sidebar, tracks" },
  hover: { light: "#F0F0F1", dark: "#1F1F23", use: "Hovered and current nav items" },
  line: { light: "#E4E4E7", dark: "#26262B", use: "Hairline borders and row rules" },
  lineStrong: { light: "#D4D4D8", dark: "#3A3A41", use: "Control outlines (buttons, fields)" },

  // Text
  text: { light: "#09090B", dark: "#FAFAFA", use: "Body text and titles" },
  textSecondary: { light: "#52525B", dark: "#A1A1AA", use: "Artists, readings, help text" },
  textMuted: { light: "#63636B", dark: "#8B8B94", use: "Labels, past items" },

  // Action and selection
  primary: { light: "#09090B", dark: "#FAFAFA", use: "One main action per screen" },
  onPrimary: { light: "#FFFFFF", dark: "#09090B", use: "Text on the primary button" },
  link: { light: "#1D4ED8", dark: "#8FB0FF", use: "Links, selected rows and tabs" },
  linkSoft: { light: "#EEF3FE", dark: "#162037", use: "Selected badge and focus fill" },
  selectedRow: { light: "#F5F8FF", dark: "#141B2D", use: "Background of a selected table row" },

  // State
  onAir: { light: "#C92A2F", dark: "#C92A2F", use: "The live item and the LIVE badge only" },
  onOnAir: { light: "#FFFFFF", dark: "#FFFFFF", use: "Text on the LIVE badge" },
  ok: { light: "#18794E", dark: "#3DD68C", use: "Healthy devices and feeds" },
  okSoft: { light: "#E9F6EE", dark: "#0E2419", use: "OK badge background" },
  warning: { light: "#8A5500", dark: "#F5B544", use: "Stale bulletins, file faults" },
  warningSoft: { light: "#FFF4D6", dark: "#2A1F08", use: "Warning badge and alert background" },
  error: { light: "#CD2B31", dark: "#FF6369", use: "Offline devices, dead air" },
  errorSoft: { light: "#FFEBEC", dark: "#2C1214", use: "Error badge and alert background" },
  neutralSoft: { light: "#F4F4F5", dark: "#1F1F23", use: "Neutral badge background" },

  // Content types: marks in logs and the hour bar
  music: { light: "#3B5BDB", dark: "#6E8BFF", use: "Content: music" },
  news: { light: "#0C8599", dark: "#22B8CF", use: "Content: news" },
  jingles: { light: "#868E96", dark: "#909296", use: "Content: jingles" },
  ads: { light: "#F59F00", dark: "#FAB005", use: "Content: ads" },
  weather: { light: "#74C0FC", dark: "#74C0FC", use: "Content: weather" },
} as const satisfies Record<string, ColorToken>;

export type ColorName = keyof typeof colors;

export function isColorName(name: string): name is ColorName {
  return Object.hasOwn(colors, name);
}

/** Every colour token name, in declaration order. */
export const colorNames: readonly ColorName[] = Object.keys(colors).filter(isColorName);

export const contentTypes = ["music", "news", "jingles", "ads", "weather"] as const satisfies readonly ColorName[];
export type ContentType = (typeof contentTypes)[number];

/**
 * Text/background pairs that must meet WCAG AA (4.5:1) in both modes.
 * Add a pair here whenever a component puts a new text colour on a new background.
 */
export const contrastPairs: ReadonlyArray<readonly [fg: ColorName, bg: ColorName]> = [
  ["text", "ground"],
  ["text", "surface"],
  ["text", "subtle"],
  ["text", "hover"],
  ["text", "selectedRow"],
  ["textSecondary", "ground"],
  ["textSecondary", "surface"],
  ["textSecondary", "subtle"],
  ["textSecondary", "hover"],
  ["textMuted", "ground"],
  ["textMuted", "surface"],
  ["textMuted", "subtle"],
  ["onPrimary", "primary"],
  ["link", "surface"],
  ["link", "selectedRow"],
  ["link", "linkSoft"],
  ["onOnAir", "onAir"],
  ["ok", "surface"],
  ["ok", "okSoft"],
  ["warning", "surface"],
  ["warning", "warningSoft"],
  ["error", "surface"],
  ["error", "errorSoft"],
  ["textSecondary", "neutralSoft"],
  ["link", "ground"],
  ["ok", "ground"],
  ["warning", "ground"],
  ["error", "ground"],
  ["textMuted", "hover"],
  ["link", "hover"],
];

export const font = {
  sans: '"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif',
  mono: '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace',
} as const;

/** Type scale. [size px, line-height px, weight]. Nothing in the app is larger than `display`. */
export const type = {
  display: { size: 20, lineHeight: 28, weight: 600, use: "The item on air" },
  title: { size: 13, lineHeight: 20, weight: 600, use: "Panel titles" },
  body: { size: 13, lineHeight: 20, weight: 400, use: "Body text" },
  label: { size: 12, lineHeight: 16, weight: 500, use: "Labels, table headers, badges" },
  mono: { size: 12, lineHeight: 16, weight: 400, use: "Times, lengths, levels (JetBrains Mono)" },
} as const;

/**
 * The wall screen's own scale. A wall screen hangs in a studio and is read from across the room,
 * on whatever screen is there, so its sizes are parts of that screen and not pixels: one unit is
 * a hundredth of the screen's width, or of the width a screen of `shape` and of its height would
 * have where that is less. `least` is the px a step never goes under, on a screen too small to
 * be a wall. Only what stands on a `Wall` uses this scale; every other screen keeps to `type`.
 */
export const wall = {
  /** The shape a unit is cut from, width over height: a television's. */
  shape: 16 / 9,
  type: {
    clock: { units: 6, least: 40, lineHeight: 1, weight: 500, use: "The station's clock" },
    count: { units: 6, least: 40, lineHeight: 1, weight: 500, use: "The time the item on air has left" },
    title: { units: 3.5, least: 24, lineHeight: 1.1, weight: 600, use: "The item on air" },
    lead: { units: 1.75, least: 16, lineHeight: 1.25, weight: 400, use: "Its artist, the station, the day" },
    text: { units: 1.2, least: 13, lineHeight: 1.4, weight: 400, use: "Lists and readings" },
    label: { units: 0.9, least: 12, lineHeight: 1.3, weight: 500, use: "Labels, badges, scales" },
  },
  space: {
    nudge: { units: 0.5, least: 6, use: "Between two things on one line" },
    gap: { units: 1.25, least: 12, use: "Between the parts of a wall, and inside one" },
    pad: { units: 1.75, least: 16, use: "Around the wall" },
  },
} as const;

/**
 * The public website's own scale (`apps/www`). A page that sells Tinbox is read once, by
 * somebody who has not met it, on any screen: its headings and its prose are larger than the
 * app's, and grow with the window between a least and a most in px (`clamp`, the middle value a
 * share of a 1280 px window). Colours, corners, borders and the fonts stay Grid's own, so the
 * site looks like the app it shows. Only the site uses this scale; the app keeps to `type`.
 */
export const site = {
  /** The window width at which every step reaches its `most`. */
  wide: 1280,
  type: {
    hero: { least: 34, most: 56, lineHeight: 1.08, weight: 650, use: "The one claim at the top of a page" },
    heading: { least: 26, most: 38, lineHeight: 1.15, weight: 600, use: "A section's title" },
    price: { least: 30, most: 40, lineHeight: 1.1, weight: 600, use: "A price on the pricing page" },
    lead: { least: 17, most: 20, lineHeight: 1.5, weight: 400, use: "The sentence under a heading" },
    text: { least: 15, most: 16, lineHeight: 1.6, weight: 400, use: "The site's prose" },
  },
  space: {
    section: { least: 56, most: 112, use: "Between the sections of a page" },
  },
  /** The widest a part of a page gets, in px. */
  width: {
    page: 1160,
    text: 680,
  },
} as const;

/** Corner radii in px. Square-ish: never pills. */
export const radius = {
  badge: 4,
  control: 5,
  panel: 6,
} as const;

/** Spacing scale in px. Use these steps only. */
export const space = [0, 4, 8, 12, 16, 24, 32] as const;

/** Density in px. */
export const size = {
  control: 34,
  controlSm: 26,
  navItem: 32,
  row: 36,
  badge: 20,
  panelHeader: 44,
  /** The frame around every screen: the sidebar's width and the top bar's height. */
  sidebar: 236,
  topBar: 56,
  /** The widest a form that stands alone (sign in, an invitation) gets. */
  form: 360,
  menu: 220,
} as const;

/** Hairline border width in px. Grid uses borders, never shadows. */
export const hairline = 1;

/** Focus ring: a 2 px link-coloured outline, offset 1 px. */
export const focusRing = { width: 2, offset: 1, color: "link" } as const satisfies {
  width: number;
  offset: number;
  color: ColorName;
};
