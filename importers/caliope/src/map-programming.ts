import { tidyLabel } from "./map.ts";
import type { CaliopeCategory, CaliopeClock, CaliopeCommand, CaliopeProgramming, CaliopeTemplate } from "./model.ts";

/**
 * Caliope's clocks, templates and week in Tinbox's shape, still with Caliope's ids. Pure: load.ts
 * turns the ids into Tinbox rows.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * Caliope's command types, as its `command_type` table numbers them (schema 1.2.5).
 *
 * - A news track plays a file that someone replaces through the day. Its variants say what goes
 *   with it when the file is missing: the item before, the item after, or both. Tinbox keeps
 *   those items on the feed as its intro and outro, which play only when the bulletin does.
 * - A fixed break is not something that plays: it says that what follows starts at that minute,
 *   cutting what is on air. A floating break does the same but lets the item on air end.
 * - "Start edition player" hands over to the ad player for the block its value names.
 */
const NEWS = 5;
const NEWS_WITHOUT_PREVIOUS = 6;
const NEWS_WITHOUT_NEXT = 7;
const NEWS_WITHOUT_BOTH = 8;
const FIXED_BREAK = 11;
const FLOATING_BREAK = 12;
const AD_PLAYER = 30;

export type MappedStart = { kind: "follow" } | { kind: "fixed" | "soft"; offsetMs: number };

/** A clock element whose references are Caliope ids. */
export type MappedElement = { start: MappedStart } & (
  | { kind: "category"; categoryIds: number[] }
  | { kind: "item"; itemId: number }
  /** The feed made from this Caliope command. */
  | { kind: "bulletin"; commandId: number }
  /** The break type made from this ad block. */
  | { kind: "break"; block: number }
);

export interface MappedFeed {
  commandId: number;
  name: string;
  kind: "news" | "weather";
  expectedMs: number;
  sourcePath: string | null;
  introItemId: number | null;
  outroItemId: number | null;
}

export interface MappedBreakType {
  block: number;
  name: string;
  expectedMs: number;
}

export interface MappedClock {
  id: number;
  name: string;
  elements: MappedElement[];
}

export interface MappedTemplate {
  id: number;
  name: string;
  /** The clock of each hour, 0 to 23. */
  hours: (number | null)[];
}

export type ProgrammingNoteCode =
  | "command_skipped"
  | "clock_line_empty"
  | "break_without_follower"
  | "feed_wrapped_differently"
  | "template_minute_ignored"
  | "several_licenses";

export interface MappedProgramming {
  feeds: MappedFeed[];
  breakTypes: MappedBreakType[];
  clocks: MappedClock[];
  templates: MappedTemplate[];
  /** Monday first: the template of each weekday. */
  week: (number | null)[];
  notes: { code: ProgrammingNoteCode; example: string }[];
}

const clampMs = (ms: number): number => Math.min(Math.max(0, Math.round(ms)), HOUR_MS);

const isNews = (type: number): boolean => type >= NEWS && type <= NEWS_WITHOUT_BOTH;

/** A weather report is a feed of its own kind; everything else a news track plays is news. */
const feedKindOf = (name: string): MappedFeed["kind"] =>
  /we[ea]r|weather|m[eé]t[eé]o|wetter/i.test(name) ? "weather" : "news";

/**
 * The categories a slot draws from. A slot on a category that has sub-categories draws from
 * those only.
 *
 * Checked on Radio Beach's play log (9 Dec 2026): its clocks have six slots on the decade
 * categories 1, 2 and 7, each with one sub-category. None of the 11,083 items that sit directly
 * in those three decades played after 1 June 2026 (but for one that is also in another
 * category), while 255 of 282, 1,007 of 1,023 and 245 of 256 items of the sub-categories did.
 */
export function slotCategories(categoryId: number, categories: readonly CaliopeCategory[]): number[] {
  const children = categories.filter((category) => category.parentId === categoryId).map((category) => category.id);
  return children.length > 0 ? children : [categoryId];
}

interface ClockResult {
  elements: MappedElement[];
  /** What each news command is wrapped in, in this clock. */
  wraps: Map<number, { introItemId: number | null; outroItemId: number | null }>;
  notes: MappedProgramming["notes"];
}

function mapClock(
  clock: CaliopeClock,
  commands: ReadonlyMap<number, CaliopeCommand>,
  categories: readonly CaliopeCategory[],
): ClockResult {
  const elements: MappedElement[] = [];
  const wraps: ClockResult["wraps"] = new Map();
  const notes: MappedProgramming["notes"] = [];
  const where = `clock ${clock.id} "${clock.name}"`;
  let pending: MappedStart | null = null;
  /** Index of a line that a news track took as its outro and that is not an element itself. */
  let taken = -1;

  const add = (
    element:
      | { kind: "category"; categoryIds: number[] }
      | { kind: "item"; itemId: number }
      | { kind: "bulletin"; commandId: number }
      | { kind: "break"; block: number },
    start?: MappedStart,
  ) => {
    elements.push({ ...element, start: start ?? pending ?? { kind: "follow" } });
    pending = null;
  };

  for (const [index, line] of clock.items.entries()) {
    if (index === taken) continue;
    if (line.itemId !== null) {
      add({ kind: "item", itemId: line.itemId });
    } else if (line.categoryId !== null) {
      add({ kind: "category", categoryIds: slotCategories(line.categoryId, categories) });
    } else if (line.commandId !== null) {
      const command = commands.get(line.commandId);
      if (!command) {
        notes.push({ code: "command_skipped", example: `${where}: command ${line.commandId} does not exist` });
      } else if (command.type === FIXED_BREAK || command.type === FLOATING_BREAK) {
        pending = {
          kind: command.type === FIXED_BREAK ? "fixed" : "soft",
          offsetMs: Math.min(Math.max(0, command.value), 59) * MINUTE_MS,
        };
      } else if (command.type === AD_PLAYER) {
        add({ kind: "break", block: command.value });
      } else if (isNews(command.type)) {
        // The items that go with the bulletin leave the clock and join the feed.
        const before = elements.at(-1);
        const after = clock.items[index + 1];
        const takesBefore = command.type === NEWS_WITHOUT_PREVIOUS || command.type === NEWS_WITHOUT_BOTH;
        const takesAfter = command.type === NEWS_WITHOUT_NEXT || command.type === NEWS_WITHOUT_BOTH;
        let introItemId: number | null = null;
        let outroItemId: number | null = null;
        let start: MappedStart | undefined;
        if (takesBefore && before?.kind === "item" && pending === null) {
          introItemId = before.itemId;
          start = before.start;
          elements.pop();
        }
        if (takesAfter && after && after.itemId !== null) {
          outroItemId = after.itemId;
          taken = index + 1;
        }
        wraps.set(command.id, { introItemId, outroItemId });
        add({ kind: "bulletin", commandId: command.id }, start);
      } else {
        notes.push({
          code: "command_skipped",
          example: `${where}: "${command.name}" (${command.typeName || `type ${command.type}`})`,
        });
      }
    } else {
      notes.push({ code: "clock_line_empty", example: `${where}, line ${index + 1}` });
    }
  }
  if (pending !== null) notes.push({ code: "break_without_follower", example: where });
  return { elements, wraps, notes };
}

function mapTemplate(template: CaliopeTemplate, notes: MappedProgramming["notes"]): MappedTemplate {
  const hours: (number | null)[] = Array.from({ length: 24 }, () => null);
  for (const slot of template.slots) {
    if (slot.minute !== 0 || slot.hour < 0 || slot.hour > 23) {
      notes.push({
        code: "template_minute_ignored",
        example: `template ${template.id} "${template.name}" at ${slot.hour}:${String(slot.minute).padStart(2, "0")}`,
      });
      continue;
    }
    hours[slot.hour] = slot.clockId;
  }
  return { id: template.id, name: tidyLabel(template.name) || `Template ${template.id}`, hours };
}

export interface MapOptions {
  /** A name for the break type of an ad block; blocks without one are named after their command. */
  breakNames?: ReadonlyMap<number, string>;
}

export function mapProgramming(
  programming: CaliopeProgramming,
  categories: readonly CaliopeCategory[],
  options: MapOptions = {},
): MappedProgramming {
  const commands = new Map(programming.commands.map((command) => [command.id, command]));
  const notes: MappedProgramming["notes"] = [];
  const feeds = new Map<number, MappedFeed>();
  const breakTypes = new Map<number, MappedBreakType>();

  const clocks = programming.clocks.map((clock): MappedClock => {
    const mapped = mapClock(clock, commands, categories);
    notes.push(...mapped.notes);
    for (const element of mapped.elements) {
      if (element.kind === "bulletin") {
        const command = commands.get(element.commandId);
        const wrap = mapped.wraps.get(element.commandId);
        if (!command || !wrap) continue;
        const known = feeds.get(command.id);
        if (!known) {
          const name = tidyLabel(command.name) || `News ${command.id}`;
          feeds.set(command.id, {
            commandId: command.id,
            name,
            kind: feedKindOf(name),
            expectedMs: clampMs(command.avgLengthMs),
            sourcePath: command.newsFile,
            ...wrap,
          });
        } else if (known.introItemId !== wrap.introItemId || known.outroItemId !== wrap.outroItemId) {
          notes.push({
            code: "feed_wrapped_differently",
            example: `"${known.name}" in clock ${clock.id} "${clock.name}"`,
          });
        }
      } else if (element.kind === "break" && !breakTypes.has(element.block)) {
        const command = programming.commands.find((entry) => entry.type === AD_PLAYER && entry.value === element.block);
        breakTypes.set(element.block, {
          block: element.block,
          name: options.breakNames?.get(element.block) ?? (tidyLabel(command?.name ?? "") || `Block ${element.block}`),
          expectedMs: clampMs(command?.avgLengthMs ?? 0),
        });
      }
    }
    return { id: clock.id, name: tidyLabel(clock.name) || `Clock ${clock.id}`, elements: mapped.elements };
  });

  const templates = programming.templates.map((template) => mapTemplate(template, notes));

  // One Caliope database can hold several licences, each with a week. The first is the station's.
  const licenses = [...new Set(programming.week.map((day) => day.licenseId))].toSorted((a, b) => a - b);
  const [license] = licenses;
  if (licenses.length > 1) notes.push({ code: "several_licenses", example: `used licence ${license}` });
  const week: (number | null)[] = Array.from({ length: 7 }, () => null);
  for (const day of programming.week) {
    if (day.licenseId === license && day.weekday >= 1 && day.weekday <= 7) week[day.weekday - 1] = day.templateId;
  }

  return {
    feeds: [...feeds.values()],
    breakTypes: [...breakTypes.values()],
    clocks,
    templates,
    week,
    notes,
  };
}
