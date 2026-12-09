import { daysBetween } from "@tinbox/ads";
import { isId, isWeekMask, nameKey, type IdKind } from "@tinbox/db";
import { AD_SOURCE_FORMATS, RULE_POSITIONS, RULE_SPREADS } from "@tinbox/db/schema";
import { isDay } from "@tinbox/scheduler";
import { z } from "zod";

/** Request bodies and queries of the ads API: advertisers, campaigns, breaks and ad sources. */

const idOf = (kind: IdKind) => z.string().refine((value) => isId(kind, value), "Not an id of the right kind.");

/** A name people gave something: trimmed, and not only white space or accents. */
const Name = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => nameKey(value) !== "", "Needs at least one letter or digit.");

/** Free text that may be left out; an empty string clears it. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable();

const Day = z.string().refine(isDay, "Not a date, written as YYYY-MM-DD.");

export const SectorBody = z.strictObject({ name: Name });

const advertiserFields = {
  sectorId: idOf("sector").nullable(),
  /** The station's own number for the client. */
  reference: text(60),
  contactName: text(200),
  email: z.email().max(254).nullable(),
  phone: text(60),
  address: text(500),
  vatNumber: text(40),
  accountManager: text(200),
  notes: text(4000),
};

export const NewAdvertiser = z.strictObject({
  name: Name,
  sectorId: advertiserFields.sectorId.default(null),
  reference: advertiserFields.reference.default(null),
  contactName: advertiserFields.contactName.default(null),
  email: advertiserFields.email.default(null),
  phone: advertiserFields.phone.default(null),
  address: advertiserFields.address.default(null),
  vatNumber: advertiserFields.vatNumber.default(null),
  accountManager: advertiserFields.accountManager.default(null),
  notes: advertiserFields.notes.default(null),
});

/** Only what is sent changes. */
export const AdvertiserPatch = z.strictObject({
  name: Name.optional(),
  sectorId: advertiserFields.sectorId.optional(),
  reference: advertiserFields.reference.optional(),
  contactName: advertiserFields.contactName.optional(),
  email: advertiserFields.email.optional(),
  phone: advertiserFields.phone.optional(),
  address: advertiserFields.address.optional(),
  vatNumber: advertiserFields.vatNumber.optional(),
  accountManager: advertiserFields.accountManager.optional(),
  notes: advertiserFields.notes.optional(),
  archived: z.boolean().optional(),
});

const flag = z.enum(["true", "false"]).transform((value) => value === "true");

export const AdvertiserQuery = z.strictObject({
  /** Also those that are archived. */
  archived: flag.default(false),
});

/** Makes a library item an advertiser's spot, or changes whose it is and who speaks it. */
export const SpotBody = z.strictObject({
  advertiserId: idOf("advertiser"),
  voice: text(120).default(null),
});

export const SpotQuery = z.strictObject({ advertiserId: idOf("advertiser").optional() });

const Weeks = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("all") }),
  z.strictObject({ kind: z.literal("even") }),
  z.strictObject({ kind: z.literal("odd") }),
  z
    .strictObject({
      kind: z.literal("cycle"),
      /** Every so many weeks, counted from the week the campaign starts in. */
      length: z.number().int().min(2).max(52),
      /** Which week of those, from 1. */
      week: z.number().int().min(1).max(52),
    })
    .refine((weeks) => weeks.week <= weeks.length, "The week lies outside the cycle."),
]);

/** What a campaign asks of one station. */
const Rule = z.strictObject({
  /** The rule to change. Leave out for a new one; a rule that is not sent again is removed. */
  id: idOf("campaignRule").optional(),
  stationId: idOf("station"),
  /** Plays on Monday to Sunday. Not used with `every_hour`, where the hours say how many. */
  playsPerDay: z.array(z.number().int().min(0).max(500)).length(7).default([0, 0, 0, 0, 0, 0, 0]),
  /** The hours of the week it may play in: 168 characters of 0 and 1, Monday 00:00 first. */
  hours: z.string().refine(isWeekMask, "Must be 168 characters of 0 and 1: the hours of the week, Monday first."),
  /** The break types it may play in; null for any. */
  breakTypeIds: z.array(idOf("breakType")).min(1).max(50).nullable().default(null),
  position: z.enum(RULE_POSITIONS).default("any"),
  spread: z.enum(RULE_SPREADS).default("even"),
  weeks: Weeks.default({ kind: "all" }),
});

const CampaignSpot = z.strictObject({
  itemId: idOf("item"),
  /** Against the campaign's other spots: 2 plays twice as often as 1. */
  share: z.number().int().min(1).max(100).default(1),
  /** The days the spot runs within the campaign; null for the campaign's own first or last day. */
  startsOn: Day.nullable().default(null),
  endsOn: Day.nullable().default(null),
});

/** A campaign as a whole: saving it replaces its spots and rules with the ones sent. */
export const CampaignBody = z
  .strictObject({
    advertiserId: idOf("advertiser"),
    name: Name,
    /** The contract or order number. */
    reference: text(60).default(null),
    /** First and last day on air. */
    startsOn: Day,
    endsOn: Day,
    /** A cancelled campaign plays nothing from now on; what aired stays in the reports. */
    cancelled: z.boolean().default(false),
    /** Which spots may not share a break with this campaign's. */
    separation: z
      .strictObject({ advertiser: z.boolean(), sector: z.boolean(), voice: z.boolean() })
      .default({ advertiser: true, sector: true, voice: false }),
    notes: text(4000).default(null),
    spots: z.array(CampaignSpot).max(100).default([]),
    rules: z.array(Rule).max(100).default([]),
  })
  .superRefine((body, ctx) => {
    if (body.endsOn < body.startsOn) {
      ctx.addIssue({ code: "custom", path: ["endsOn"], message: "The last day lies before the first." });
    }
    const items = new Set<string>();
    for (const [index, spot] of body.spots.entries()) {
      if (items.has(spot.itemId)) {
        ctx.addIssue({ code: "custom", path: ["spots", index, "itemId"], message: "This spot is listed twice." });
      }
      items.add(spot.itemId);
      if ((spot.startsOn ?? body.startsOn) > (spot.endsOn ?? body.endsOn)) {
        ctx.addIssue({ code: "custom", path: ["spots", index, "endsOn"], message: "The spot ends before it starts." });
      }
    }
    const rules = new Set<string>();
    for (const [index, rule] of body.rules.entries()) {
      if (rule.id === undefined) continue;
      if (rules.has(rule.id)) {
        ctx.addIssue({ code: "custom", path: ["rules", index, "id"], message: "This rule is listed twice." });
      }
      rules.add(rule.id);
    }
  });

export const CAMPAIGN_STATUSES = ["planned", "running", "finished", "cancelled"] as const;

export const CampaignQuery = z.strictObject({
  advertiserId: idOf("advertiser").optional(),
  status: z.enum(CAMPAIGN_STATUSES).optional(),
});

/** How far ahead ads are planned: campaigns rarely run longer than a year. */
export const PLAN_AHEAD_DAYS = 400;

export const BreaksQuery = z.strictObject({
  from: Day,
  days: z.coerce.number().int().min(1).max(31).default(1),
});

export const PlanBody = z.strictObject({
  from: Day,
  days: z.number().int().min(1).max(PLAN_AHEAD_DAYS).default(1),
  /** Only say what planning would do: which plays would get no place. */
  dryRun: z.boolean().default(false),
});

const Instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

/** A break of an hour: its type and which break of that type in the hour, from 0. */
const breakFields = {
  hourStartsAt: Instant,
  breakTypeId: idOf("breakType"),
  ordinal: z.number().int().min(0).max(59),
};

/** A spot a person puts in a break. It is locked there: planning again leaves it. */
export const NewPlacement = z.strictObject({
  ...breakFields,
  itemId: idOf("item"),
  /** The campaign it plays for, if any: it then counts as one of the campaign's plays. */
  campaignId: idOf("campaign").nullable().default(null),
  /** Its place in the break, from 0; left out, it goes last. */
  position: z.number().int().min(0).max(99).optional(),
});

/** Moves a spot to another break or place, or locks and unlocks it. A moved spot is locked. */
export const PlacementPatch = z
  .strictObject({
    hourStartsAt: breakFields.hourStartsAt.optional(),
    breakTypeId: breakFields.breakTypeId.optional(),
    ordinal: breakFields.ordinal.optional(),
    position: z.number().int().min(0).max(99).optional(),
    locked: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), "Nothing to change.");

/** An ad source: another planner whose daily file fills some of the station's break types. */
export const AdSourceBody = z
  .strictObject({
    name: Name,
    format: z.enum(AD_SOURCE_FORMATS),
    /**
     * Which of the station's breaks each of the source's own break names stands for. OnAir Spots
     * names a break by the minute it is planned at, as two digits.
     */
    breaks: z
      .array(
        z.strictObject({
          key: z.string().trim().min(1).max(60),
          breakTypeId: idOf("breakType"),
          ordinal: z.number().int().min(0).max(59).default(0),
        }),
      )
      .max(60)
      .default([]),
  })
  .superRefine((body, ctx) => {
    const keys = new Set<string>();
    const targets = new Set<string>();
    for (const [index, entry] of body.breaks.entries()) {
      const target = `${entry.breakTypeId}:${entry.ordinal}`;
      if (keys.has(entry.key)) {
        ctx.addIssue({ code: "custom", path: ["breaks", index, "key"], message: "This name is listed twice." });
      }
      if (targets.has(target)) {
        ctx.addIssue({ code: "custom", path: ["breaks", index], message: "Two names stand for the same break." });
      }
      keys.add(entry.key);
      targets.add(target);
    }
  });

export const SourceDaysQuery = z.strictObject({
  from: Day,
  days: z.coerce.number().int().min(1).max(PLAN_AHEAD_DAYS).default(31),
});

export const SourceDay = Day;

/** The longest period one proof-of-play report covers: a year, leap day included. */
export const PROOF_DAYS = 366;

/** Proof of play for the days from `from` to `to`, both included. */
export const ProofQuery = z
  .strictObject({
    from: Day,
    to: Day,
    advertiserId: idOf("advertiser").optional(),
    campaignId: idOf("campaign").optional(),
    /** Also every planned spot and play, one by one. */
    lines: flag.default(false),
    /** `csv` answers with the lines as a file for a spreadsheet. */
    format: z.enum(["json", "csv"]).default("json"),
  })
  .refine((query) => query.from <= query.to, { path: ["to"], message: "Ends before it starts." })
  .refine((query) => daysBetween(query.from, query.to) < PROOF_DAYS, {
    path: ["to"],
    message: "A report covers a year at most.",
  });

export const FillQuery = z.strictObject({
  from: Day,
  days: z.coerce.number().int().min(1).max(92).default(7),
});

export const RenewalsQuery = z.strictObject({
  /** How many days ahead a campaign may end. */
  days: z.coerce.number().int().min(0).max(366).default(30),
  /** Also campaigns that ended this many days ago or less. */
  endedDays: z.coerce.number().int().min(0).max(366).default(0),
});
