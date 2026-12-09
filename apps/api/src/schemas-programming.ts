import { isId, nameKey, type IdKind } from "@tinbox/db";
import { BREAK_POSITIONS, FEED_KINDS } from "@tinbox/db/schema";
import { isDay } from "@tinbox/scheduler";
import { z } from "zod";

/** Request bodies of a station's programming: clocks, day templates, rules and the schedule. */

const idOf = (kind: IdKind) => z.string().refine((value) => isId(kind, value), "Not an id of the right kind.");

const ProgrammingName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => nameKey(value) !== "", "Needs at least one letter or digit.");

const HOUR_MS = 3_600_000;
/** A place in the hour. */
const OffsetMs = z
  .number()
  .int()
  .min(0)
  .max(HOUR_MS - 1);
/** How long something usually takes; no bulletin or break fills more than the hour. */
const ExpectedMs = z.number().int().min(0).max(HOUR_MS);

export const Start = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("follow") }),
  z.strictObject({ kind: z.literal("fixed"), offsetMs: OffsetMs }),
  z.strictObject({ kind: z.literal("soft"), offsetMs: OffsetMs }),
]);

const start = Start.default({ kind: "follow" });

export const ClockElement = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("category"),
    categoryIds: z
      .array(idOf("category"))
      .min(1)
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length, "Name each category once."),
    start,
  }),
  z.strictObject({ kind: z.literal("item"), itemId: idOf("item"), start }),
  z.strictObject({ kind: z.literal("bulletin"), feedId: idOf("feed"), start }),
  z.strictObject({ kind: z.literal("break"), breakTypeId: idOf("breakType"), start }),
]);

/** A whole clock: saving one replaces its elements. */
export const ClockBody = z
  .strictObject({
    name: ProgrammingName,
    elements: z.array(ClockElement).max(200),
    archived: z.boolean().default(false),
  })
  .superRefine((body, ctx) => {
    // Fixed and soft starts take over from what is listed before them, so they must come in
    // the order of their times.
    let latest = -1;
    for (const [index, element] of body.elements.entries()) {
      if (element.start.kind === "follow") continue;
      if (element.start.offsetMs <= latest) {
        ctx.addIssue({
          code: "custom",
          path: ["elements", index, "start", "offsetMs"],
          message: "Must be later than the fixed or soft start before it.",
        });
      }
      latest = Math.max(latest, element.start.offsetMs);
    }
  });

export const FeedKind = z.enum(FEED_KINDS);

export const NewFeed = z.strictObject({
  name: ProgrammingName,
  kind: FeedKind,
  expectedMs: ExpectedMs,
  introItemId: idOf("item").nullable().default(null),
  outroItemId: idOf("item").nullable().default(null),
});

export const FeedPatch = z.strictObject({
  name: ProgrammingName.optional(),
  kind: FeedKind.optional(),
  expectedMs: ExpectedMs.optional(),
  introItemId: idOf("item").nullable().optional(),
  outroItemId: idOf("item").nullable().optional(),
  archived: z.boolean().optional(),
});

const Limit = z.number().int().min(1);

/**
 * The places in a break that a campaign may ask for by name. A break type lists the ones it sells;
 * every spot still gets a place in the break, named or not.
 */
const Positions = z
  .array(z.enum(BREAK_POSITIONS))
  .max(BREAK_POSITIONS.length)
  .transform((list) => BREAK_POSITIONS.filter((position) => list.includes(position)));

export const NewBreakType = z.strictObject({
  name: ProgrammingName,
  expectedMs: ExpectedMs,
  maxSpots: Limit.max(100).nullable().default(null),
  maxMs: Limit.max(HOUR_MS).nullable().default(null),
  openItemId: idOf("item").nullable().default(null),
  closeItemId: idOf("item").nullable().default(null),
  positions: Positions.default([...BREAK_POSITIONS]),
});

export const BreakTypePatch = z.strictObject({
  name: ProgrammingName.optional(),
  expectedMs: ExpectedMs.optional(),
  maxSpots: Limit.max(100).nullable().optional(),
  maxMs: Limit.max(HOUR_MS).nullable().optional(),
  openItemId: idOf("item").nullable().optional(),
  closeItemId: idOf("item").nullable().optional(),
  positions: Positions.optional(),
  archived: z.boolean().optional(),
});

/** A day template: the clock of each hour from 00:00 to 23:00, or null for an hour without one. */
export const DayTemplateBody = z.strictObject({
  name: ProgrammingName,
  hours: z.array(idOf("clock").nullable()).length(24),
});

/** The normal week: the day template of Monday to Sunday, or null for a day without one. */
export const WeekBody = z.strictObject({ days: z.array(idOf("dayTemplate").nullable()).length(7) });

export const Day = z.string().refine(isDay, "Not a date, written as YYYY-MM-DD.");
export const SpecialDayBody = z.strictObject({ templateId: idOf("dayTemplate") });

export const RulesBody = z.strictObject({
  /** Minutes; 0 switches the rule off. At most a week. */
  artistSeparationMin: z.number().int().min(0).max(10_080),
  titleSeparationMin: z.number().int().min(0).max(10_080),
  rotationSpreadPct: z.number().int().min(0).max(50),
  enforceDayParts: z.boolean(),
});

export const ScheduleQuery = z.strictObject({
  from: Day,
  days: z.coerce.number().int().min(1).max(14).default(1),
});

export const GenerateBody = z.strictObject({
  from: Day,
  days: z.number().int().min(1).max(14).default(1),
  /** Also generate hours that have a schedule already, keeping their locked entries. */
  replace: z.boolean().default(false),
  /** Plan items whose audio is not stored yet. Such hours cannot go to a box. */
  allowMissingAudio: z.boolean().default(false),
});

export const RegenerateBody = z.strictObject({ allowMissingAudio: z.boolean().default(false) });

export const EntryPatch = z
  .strictObject({
    /** Another item in this place. The entry is locked with it. */
    itemId: idOf("item").optional(),
    locked: z.boolean().optional(),
  })
  .refine((body) => body.itemId !== undefined || body.locked !== undefined, "Nothing to change.");
