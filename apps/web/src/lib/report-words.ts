import { isDay } from "@tinbox/scheduler";
import type { Fill, FillCounts, Proof, ProofCounts } from "../api/ad-reports.ts";
import { momentWords } from "./bulletin-words.ts";
import { LOCALES, say, type Lang } from "./language.ts";
import { weekDayWords } from "./campaign-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { dayFrom } from "./schedule-words.ts";

/**
 * The reports of a station's ads in words and numbers: how full its breaks are in a week, and
 * proof of play for a month. The API counts; what is said about the counts is said here.
 */

// ---------- How full the breaks are ----------

type Held = Pick<FillCounts, "spots" | "freeSpots" | "spotMs" | "freeMs">;

/**
 * How much of what a group of breaks may hold is taken, from 0 to 1: its spots against its
 * places, and where a break of it has no limit to its places, their time against its time.
 * Null where neither is limited, since nobody can say how much is free then, and for a group
 * that may hold nothing.
 */
export function filledShare(counts: Held): number | null {
  const [held, free] = counts.freeSpots === null ? [counts.spotMs, counts.freeMs] : [counts.spots, counts.freeSpots];
  if (free === null) return null;
  const room = held + free;
  return room === 0 ? null : held / room;
}

/** Whether nothing more fits: every break of the group has its places or its time taken. */
export const isFull = (counts: Held & Pick<FillCounts, "breaks">): boolean =>
  counts.breaks > 0 && (counts.freeSpots === 0 || counts.freeMs === 0);

/** A share as a whole percentage: "37%". */
export const percentWords = (share: number): string => `${Math.round(share * 100)}%`;

export interface FillRow {
  key: string;
  name: string;
  breaks: number;
  /** How many of the breaks hold a spot. */
  used: number;
  spots: number;
  spotTime: string;
  /** Places and time still free; null without a limit. */
  free: number | null;
  freeTime: string | null;
  /** How much of it is taken, from 0 to 1, and as a percentage; null without a limit. */
  share: number | null;
  filled: string | null;
  full: boolean;
}

const fillRow = (key: string, name: string, counts: FillCounts): FillRow => {
  const share = filledShare(counts);
  return {
    key,
    name,
    breaks: counts.breaks,
    used: counts.used,
    spots: counts.spots,
    spotTime: lengthWords(counts.spotMs),
    free: counts.freeSpots,
    freeTime: counts.freeMs === null ? null : lengthWords(counts.freeMs),
    share,
    filled: share === null ? null : percentWords(share),
    full: isFull(counts),
  };
};

/** The whole period in one row. */
export const fillTotals = (report: Pick<Fill, "totals">, lang: Lang): FillRow =>
  fillRow("all", say(lang, { en: "All ad breaks", nl: "Alle reclameblokken" }), report.totals);

/** A row per break type that has a break in the period, in the API's order: by name. */
export const fillTypeRows = (report: Pick<Fill, "breakTypes">): FillRow[] =>
  report.breakTypes.map((type) => fillRow(type.breakTypeId, type.name, type));

export interface FillDayRow extends FillRow {
  day: string;
  today: boolean;
}

/** A row per day of the period: "Mon 14 Dec". */
export const fillDayRows = (report: Pick<Fill, "byDay">, today: string, lang: Lang): FillDayRow[] =>
  report.byDay.map((counts) => ({
    ...fillRow(counts.day, weekDayWords(counts.day, lang), counts),
    day: counts.day,
    today: counts.day === today,
  }));

export interface FillCell {
  spots: number;
  /** How many spots its breaks may hold together; null without a limit to the places. */
  room: number | null;
  share: number | null;
  full: boolean;
}

export interface FillHours {
  /** The break types that have a break in the period: the columns. */
  types: { id: string; name: string }[];
  /** An hour of the day with a break in the period: a cell per type, null where the hour has none of it. */
  rows: { hour: number; label: string; cells: (FillCell | null)[] }[];
}

/** The period by hour of the day and break type: where there is room to sell. */
export function fillHours(report: Pick<Fill, "breakTypes" | "hours">): FillHours {
  const types = report.breakTypes.map((type) => ({ id: type.breakTypeId, name: type.name }));
  const hours = [...new Set(report.hours.map((entry) => entry.hour))].toSorted((a, b) => a - b);
  return {
    types,
    rows: hours.map((hour) => ({
      hour,
      label: `${String(hour).padStart(2, "0")}:00`,
      cells: types.map((type) => {
        const found = report.hours.find((entry) => entry.hour === hour && entry.breakTypeId === type.id);
        return found === undefined
          ? null
          : {
              spots: found.spots,
              room: found.freeSpots === null ? null : found.spots + found.freeSpots,
              share: filledShare(found),
              full: isFull(found),
            };
      }),
    })),
  };
}

/** How many of the breaks hold a spot, under the count: "214 hold a spot", "none holds a spot". */
export const usedWords = (row: Pick<FillRow, "breaks" | "used">, lang: Lang): string =>
  row.used === 0
    ? say(lang, { en: "none holds a spot", nl: "geen enkel bevat een spot" })
    : row.used === row.breaks
      ? row.breaks === 1
        ? say(lang, { en: "it holds a spot", nl: "het bevat een spot" })
        : say(lang, { en: "all hold a spot", nl: "alle bevatten een spot" })
      : say(lang, {
          en: `${row.used} ${row.used === 1 ? "holds" : "hold"} a spot`,
          nl: `${row.used} ${row.used === 1 ? "bevat" : "bevatten"} een spot`,
        });

// ---------- A month ----------

const MONTH = /^(\d{4})-(\d{2})$/;

/** The month a day lies in: "2026-12". */
export const monthOf = (day: string): string => day.slice(0, 7);

const isMonth = (month: string): boolean => MONTH.test(month) && isDay(`${month}-01`);

/** The month an address asks for when it names a real one, else the month of today. */
export const monthAsked = (asked: string | undefined, today: string): string =>
  asked !== undefined && isMonth(asked) ? asked : monthOf(today);

/** The month in the address: this month is not written, so the plain address always opens it. */
export const monthInAddress = (month: string, today: string): string | undefined =>
  month === monthOf(today) ? undefined : month;

/** The month so many months on (or back). */
export function monthFrom(month: string, months: number): string {
  const [, year, nr] = MONTH.exec(month) ?? [];
  const count = Number(year) * 12 + (Number(nr) - 1) + months;
  const moved = `${String(Math.floor(count / 12)).padStart(4, "0")}-${String((count % 12) + 1).padStart(2, "0")}`;
  return isMonth(moved) ? moved : month;
}

/** The first and the last day of a month. */
export function monthDays(month: string): { from: string; to: string } {
  const from = `${month}-01`;
  return { from, to: dayFrom(`${monthFrom(month, 1)}-01`, -1) };
}

/** A month as a heading: "December 2026". */
export function monthHeading(month: string, lang: Lang = "en"): string {
  const format = new Intl.DateTimeFormat(LOCALES[lang], { timeZone: "UTC", month: "long", year: "numeric" });
  const said = format.format(new Date(`${month}-01T12:00:00Z`));
  // Dutch writes a month in lower case; a heading starts with a capital.
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** How a month stands to this one, in a word or two; null for any other month. */
export function monthNearWords(month: string, today: string, lang: Lang): string | null {
  const now = monthOf(today);
  return month === now
    ? say(lang, { en: "This month", nl: "Deze maand" })
    : month === monthFrom(now, -1)
      ? say(lang, { en: "Last month", nl: "Vorige maand" })
      : month === monthFrom(now, 1)
        ? say(lang, { en: "Next month", nl: "Volgende maand" })
        : null;
}

// ---------- Proof of play ----------

/**
 * How much of what was due went on air: aired against aired and missed. What is still to come
 * and what aired without a plan is left out of it. Null while nothing was due.
 */
export function airedShare(counts: Pick<ProofCounts, "aired" | "missed">): number | null {
  const due = counts.aired + counts.missed;
  return due === 0 ? null : counts.aired / due;
}

/** That share under the count: "98% of what was due", "nothing was due yet". */
export function airedWords(counts: Pick<ProofCounts, "aired" | "missed">, lang: Lang): string {
  const share = airedShare(counts);
  if (share === null) return say(lang, { en: "nothing was due yet", nl: "er moest nog niets uitgezonden worden" });
  // Never "100%" while a spot was missed, never "0%" while one aired.
  const percent = Math.round(share * 100);
  const said = percent === 100 && counts.missed > 0 ? 99 : percent === 0 && counts.aired > 0 ? 1 : percent;
  return say(lang, { en: `${said}% of what was due`, nl: `${said}% van wat moest` });
}

export interface ProofRow {
  key: string;
  /** A client, one of its campaigns, or one of the campaign's spots. */
  level: "advertiser" | "campaign" | "spot";
  name: string;
  /** A spot's code. */
  code: string | null;
  advertiserId: string | null;
  campaignId: string | null;
  counts: ProofCounts;
}

/** The report as the rows of its table: each client, under it its campaigns, under each its spots. */
export function proofRows(report: Pick<Proof, "advertisers">, lang: Lang): ProofRow[] {
  const rows: ProofRow[] = [];
  for (const client of report.advertisers) {
    const ofClient = client.advertiserId ?? "nobody";
    const { campaigns, advertiserId, name, ...counts } = client;
    rows.push({
      key: ofClient,
      level: "advertiser",
      name: name ?? say(lang, { en: "Spots of no advertiser", nl: "Spots zonder adverteerder" }),
      code: null,
      advertiserId,
      campaignId: null,
      counts,
    });
    for (const campaign of campaigns) {
      const ofCampaign = `${ofClient}/${campaign.campaignId ?? "none"}`;
      const { spots, campaignId, name: campaignName, ...campaignCounts } = campaign;
      rows.push({
        key: ofCampaign,
        level: "campaign",
        name: campaignName ?? say(lang, { en: "Outside a campaign", nl: "Buiten een campagne" }),
        code: null,
        advertiserId,
        campaignId,
        counts: campaignCounts,
      });
      for (const spot of spots) {
        const { itemId, title, code, ...spotCounts } = spot;
        rows.push({
          key: `${ofCampaign}/${itemId}`,
          level: "spot",
          name: title,
          code,
          advertiserId,
          campaignId,
          counts: spotCounts,
        });
      }
    }
  }
  return rows;
}

/**
 * How far the report can tell what aired: the box says what played, and a spot planned after
 * its newest word is still to come, not missed.
 */
export function logWords(report: Pick<Proof, "logUntil">, timeZone: string, now: Date, lang: Lang): string {
  if (report.logUntil === null) {
    return say(lang, {
      en: "The station's box has not said what it played yet, so nothing counts as aired or missed.",
      nl: "De box van de zender heeft nog niet gezegd wat hij speelde, dus niets telt als uitgezonden of gemist.",
    });
  }
  const until = momentWords(report.logUntil, timeZone, now, lang);
  return say(lang, {
    en: `What went on air is known up to ${until}. A spot planned after that is still to come.`,
    nl: `Wat op antenne ging, is gekend tot ${until}. Een spot die daarna gepland is, moet nog komen.`,
  });
}

/** What a period without a planned spot and without a play says. */
export const nothingWords = (heading: string, ofOne: boolean, lang: Lang): string =>
  ofOne
    ? say(lang, {
        en: `Nothing of this advertiser was planned or on air in ${heading}`,
        nl: `Niets van deze adverteerder was gepland of op antenne in ${heading}`,
      })
    : say(lang, {
        en: `No spot was planned or on air in ${heading}`,
        nl: `Geen spot was gepland of op antenne in ${heading}`,
      });
