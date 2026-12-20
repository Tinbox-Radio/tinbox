import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { contrastRatio } from "./contrast.ts";
import { colors, contrastPairs, site, type, wall, type ColorName, type Mode } from "./tokens.ts";

const modes: Mode[] = ["light", "dark"];
const stylesDir = join(import.meta.dir, "styles");
const handWrittenCss = readdirSync(stylesDir)
  .filter((f) => f.endsWith(".css"))
  .map((f) => ({ file: f, css: readFileSync(join(stylesDir, f), "utf8") }));
const generatedCss = readFileSync(join(import.meta.dir, "..", "generated", "tokens.css"), "utf8");

describe("Grid tokens", () => {
  test("every colour is #RRGGBB in both modes", () => {
    for (const [name, c] of Object.entries(colors)) {
      for (const mode of modes) expect(c[mode], `${name}.${mode}`).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  for (const mode of modes) {
    test.each(contrastPairs.map(([fg, bg]) => [fg, bg] as [ColorName, ColorName]))(
      `${mode}: %s on %s meets 4.5:1`,
      (fg, bg) => {
        const ratio = contrastRatio(colors[fg][mode], colors[bg][mode]);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      },
    );
  }

  test("red is reserved for on air: no other token uses the on-air colour", () => {
    const onAir = new Set<string>([colors.onAir.light, colors.onAir.dark]);
    for (const [name, c] of Object.entries(colors)) {
      if (name === "onAir") continue;
      expect(onAir.has(c.light) || onAir.has(c.dark), name).toBe(false);
    }
  });

  test("nothing in the type scale is larger than 20 px", () => {
    for (const t of Object.values(type)) expect(t.size).toBeLessThanOrEqual(20);
  });
});

describe("the wall's scale", () => {
  const steps = Object.entries(wall.type);

  test("runs from the clock down to the labels, and no step is smaller than a label of the other screens", () => {
    expect(steps.map(([name]) => name)).toEqual(["clock", "count", "title", "lead", "text", "label"]);
    const sizes = steps.map(([, step]) => step.units);
    expect(sizes).toEqual(sizes.toSorted((one, other) => other - one));
    const leasts = steps.map(([, step]) => step.least);
    expect(leasts).toEqual(leasts.toSorted((one, other) => other - one));
    for (const [name, step] of steps) expect(step.least, name).toBeGreaterThanOrEqual(type.label.size);
  });

  test("on a full HD screen a label is larger than body text is elsewhere, and the clock reads from across a room", () => {
    // One unit is a hundredth of the screen's width: 19.2 px of 1920.
    const unit = 1920 / 100;
    expect(wall.type.label.units * unit).toBeGreaterThan(type.body.size);
    expect(wall.type.clock.units * unit).toBeGreaterThanOrEqual(100);
  });

  test("its spaces grow in the same way, the smallest first", () => {
    const spaces = Object.values(wall.space);
    expect(spaces.map((step) => step.units)).toEqual(spaces.map((step) => step.units).toSorted((a, b) => a - b));
    for (const step of spaces) expect(step.least).toBeGreaterThan(0);
  });

  test("every step is a CSS variable sized by the screen, with its least in px", () => {
    expect(generatedCss).toContain(`--tb-wall-unit: min(1vw, ${Number(wall.shape.toFixed(4))}vh);`);
    for (const [name, step] of steps) {
      expect(generatedCss).toContain(
        `--tb-wall-${name}-size: max(${step.least}px, calc(${step.units} * var(--tb-wall-unit)));`,
      );
    }
    for (const [name, step] of Object.entries(wall.space)) {
      expect(generatedCss).toContain(
        `--tb-wall-${name}: max(${step.least}px, calc(${step.units} * var(--tb-wall-unit)));`,
      );
    }
  });
});

describe("the website's scale", () => {
  const steps = Object.entries(site.type);

  test("runs from the claim at the top down to the prose, which is still larger than the app's body text", () => {
    expect(steps.map(([name]) => name)).toEqual(["hero", "heading", "price", "lead", "text"]);
    for (const [name, step] of steps) {
      expect(step.least, name).toBeLessThan(step.most);
      expect(step.least, name).toBeGreaterThan(type.body.size);
    }
    const heading = site.type.heading;
    expect(site.type.hero.least).toBeGreaterThan(heading.least);
    expect(heading.least).toBeGreaterThan(site.type.lead.most);
    expect(site.type.lead.least).toBeGreaterThan(site.type.text.least);
  });

  test("every step grows with the window between its least and its most", () => {
    for (const [name, step] of steps) {
      const share = Number(((step.most / site.wide) * 100).toFixed(4));
      expect(generatedCss).toContain(`--tb-site-${name}-size: clamp(${step.least}px, ${share}vw, ${step.most}px);`);
    }
    expect(generatedCss).toContain(`--tb-site-width-page: ${site.width.page}px;`);
  });
});

describe("hand-written CSS only uses tokens", () => {
  const definedVars = new Set([...generatedCss.matchAll(/(--tb-[a-z0-9-]+):/g)].map((m) => m[1]));

  for (const { file, css } of handWrittenCss) {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");

    test(`${file}: no raw colours`, () => {
      expect(code.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
    });

    test(`${file}: no shadows (Grid uses borders)`, () => {
      expect(code.match(/(box|text)-shadow/g) ?? []).toEqual([]);
    });

    test(`${file}: every var(--tb-*) exists`, () => {
      const used = [...code.matchAll(/var\((--tb-[a-z0-9-]+)\)/g)].map((m) => m[1]);
      expect(used.filter((v) => !definedVars.has(v))).toEqual([]);
    });
  }
});
