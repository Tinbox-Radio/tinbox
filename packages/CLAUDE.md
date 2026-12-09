# packages/

Shared TypeScript libraries, consumed from source by apps and (via JSON Schema) by the Rust box.

## ui: Grid design system

- `src/tokens.ts` is the single source of truth: colours (light + dark side by side), type scale,
  radii, spacing, density. `bun run gen` writes `generated/tokens.css`, `generated/tailwind-theme.css`
  and `generated/tokens.json`. Never edit `generated/`.
- `src/styles/*.css` may only use `var(--tb-*)`; `tokens.test.ts` fails on raw colours, shadows or an
  unknown variable. Every text/background pair in `contrastPairs` must reach 4.5:1 in both modes.
- Components are thin React wrappers that set `tb-*` classes and `data-*` variants. Accessible
  behaviour (menus, dialogs, toggles) comes from Radix primitives. Add a component to
  `preview/main.tsx` and a render test in `src/components.test.tsx` when you add it.
- Grid rules: 13 px body, 12 px labels, 20 px max; 5 px controls, 6 px panels, 4 px badges; 36 px
  rows, 34 px controls; borders, never shadows; one primary button per screen; red only for on air.
- Apps import `@tinbox/ui/styles.css` once, plus `@tinbox/ui/tailwind.css` after `@import "tailwindcss"`.

## contract

- Zod 4 schemas in `src/`. Rules that keep typify (Rust) happy: strict objects, unions discriminated
  on a literal `kind`, every exported type registered with `.meta({ id })`, no free-form unions.
- `bun run gen` writes `schema/box-v1.json`. Every top-level message has a golden fixture in
  `fixtures/` that both `bun test` and `cargo test -p tinbox-contract` round-trip.
- Incompatible change? Add `box-v2.ts` and `/box/v2`; keep v1 until every box has moved.

## scheduler

Pure functions only: no I/O, no `Date.now()`, no `Math.random()` (lint enforces). Same input and seed,
same day. Property tests (fast-check) as the rules arrive.
