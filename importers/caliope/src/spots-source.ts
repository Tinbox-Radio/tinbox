import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type {
  SpotsAccount,
  SpotsBlock,
  SpotsBranch,
  SpotsCampaign,
  SpotsCommercial,
  SpotsExport,
  SpotsRule,
  SpotsRuleCommercial,
  SpotsRuleDay,
  SpotsTunes,
} from "./spots-model.ts";

/**
 * Reads an export of OnAir Spots' database: a folder with one CSV file per table, as Windows
 * PowerShell's Export-Csv writes them from SQL Server (UTF-8 with a byte order mark, every field
 * in quotes, dates in the PC's own format). Nothing here touches Spots itself.
 */

/** The export is not what the import can read: a missing table or column, or a value of the wrong kind. */
export class SpotsExportError extends Error {}

/** A CSV file's rows by column name. Quoted fields may hold commas, quotes (doubled) and line ends. */
export function parseCsv(text: string): Record<string, string>[] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  /** True once the record has anything: a field, a comma or an opening quote. */
  let begun = false;
  const endField = (): void => {
    record.push(field);
    field = "";
  };
  const endRecord = (): void => {
    if (!begun) return;
    endField();
    records.push(record);
    record = [];
    begun = false;
  };

  const body = text.startsWith("﻿") ? text.slice(1) : text;
  for (let at = 0; at < body.length; at++) {
    const char = body[at];
    if (quoted) {
      if (char !== '"') field += char;
      else if (body[at + 1] === '"') {
        field += '"';
        at++;
      } else quoted = false;
    } else if (char === '"') {
      quoted = true;
      begun = true;
    } else if (char === ",") {
      endField();
      begun = true;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[at + 1] === "\n") at++;
      endRecord();
    } else {
      field += char;
      begun = true;
    }
  }
  if (quoted) throw new SpotsExportError("A quoted field never ends.");
  endRecord();

  const [header, ...lines] = records;
  if (!header) return [];
  return lines.map((line, index) => {
    if (line.length !== header.length) {
      throw new SpotsExportError(`Line ${index + 2} has ${line.length} fields, the header has ${header.length}.`);
    }
    return Object.fromEntries(header.map((name, column) => [name, line[column] ?? ""]));
  });
}

const DATE = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T].*)?$/;

/** A date as written in the export, before the order of day and month is known. */
interface WrittenDate {
  first: number;
  second: number;
  third: number;
  text: string;
}

function writtenDate(text: string): WrittenDate {
  const parts = DATE.exec(text.trim());
  if (!parts) throw new SpotsExportError(`Not a date: "${text}".`);
  return { first: Number(parts[1]), second: Number(parts[2]), third: Number(parts[3]), text };
}

export type DateOrder = "day_first" | "month_first" | "year_first";

/**
 * Export-Csv writes dates the way the PC is set up: 24/06/2020 on a Belgian one, 6/24/2020 on an
 * American one. The dates themselves tell which: one with a number over 12 settles it for all.
 */
export function dateOrder(dates: readonly string[]): DateOrder {
  const written = dates.map(writtenDate);
  if (written.length > 0 && written.every((date) => date.first > 31)) return "year_first";
  const dayFirst = written.find((date) => date.first > 12);
  const monthFirst = written.find((date) => date.second > 12);
  if (dayFirst && monthFirst) {
    throw new SpotsExportError(`Dates in two orders: "${dayFirst.text}" and "${monthFirst.text}".`);
  }
  if (dayFirst) return "day_first";
  if (monthFirst) return "month_first";
  if (written.every((date) => date.first === date.second)) return "day_first";
  throw new SpotsExportError("Cannot tell the day from the month in the export's dates: no date is past the 12th.");
}

const two = (value: number): string => String(value).padStart(2, "0");

/** The date as YYYY-MM-DD. */
export function dayOf(text: string, order: DateOrder): string {
  const { first, second, third } = writtenDate(text);
  const [year, month, day] =
    order === "year_first"
      ? [first, second, third]
      : order === "day_first"
        ? [third, second, first]
        : [third, first, second];
  const made = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || made.getUTCFullYear() !== year || made.getUTCMonth() !== month - 1 || made.getUTCDate() !== day) {
    throw new SpotsExportError(`Not a date: "${text}".`);
  }
  return `${year}-${two(month)}-${two(day)}`;
}

const int = z
  .string()
  .regex(/^-?\d+$/)
  .transform(Number);
/** An id that may be empty, or -1 or 0 where Spots means none. */
const optionalId = z
  .string()
  .regex(/^(-?\d+)?$/)
  .transform((value) => (value === "" || Number(value) <= 0 ? null : Number(value)));
/** 0/1, or False/True as Export-Csv writes a bit column. */
const flag = z.string().transform((value) => !["", "0", "false"].includes(value.trim().toLowerCase()));
/** A number that may have a decimal comma. */
const decimal = z
  .string()
  .regex(/^-?\d+([.,]\d+)?$/)
  .transform((value) => Number(value.replace(",", ".")));
/** The hours of a day: 24 characters, `1` may play, `0` may not, `X` lies outside the clock. */
const dayHours = z
  .string()
  .regex(/^[01Xx]{24}$/)
  .transform((value) => value.replaceAll(/[Xx]/g, "0"));

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const TABLES = {
  branche: z.object({ brancheid: int, branche: z.string() }),
  account: z.object({ accountid: int, accountnumber: z.string(), accountname: z.string(), brancheid: optionalId }),
  accountcampaign: z.object({ accountid: int, campaignid: int }),
  campaign: z.object({
    campaignid: int,
    campaignname: z.string(),
    startdate: z.string(),
    enddate: z.string(),
    branchesep: flag,
    voicesep: flag,
    campaignstatusid: int,
  }),
  rules: z.object({
    ruleid: int,
    campaignid: int,
    eventid: int,
    blockpositionid: int,
    positionid: optionalId,
    startdate: z.string(),
    enddate: z.string(),
    scheduleperid: int,
  }),
  daypartset: z.object({ ruleid: int, dayparttypeid: int, daypartid: int }),
  daypart: z.object({
    daypartid: int,
    mon: dayHours,
    tue: dayHours,
    wed: dayHours,
    thu: dayHours,
    fri: dayHours,
    sat: dayHours,
    sun: dayHours,
    monamount: int,
    tueamount: int,
    wedamount: int,
    thuamount: int,
    friamount: int,
    satamount: int,
    sunamount: int,
  }),
  campaigncommercial: z.object({
    campaigncommercialid: int,
    ruleid: int,
    commercialid: int,
    percentage: decimal,
    inactive: flag,
    inactivefrom: z.string(),
    replaceid: optionalId,
  }),
  commercial: z.object({ commercialid: int, commercialname: z.string(), commercialcode: z.string() }),
  clockblock: z.object({
    block: z.string(),
    blockpositionid: int,
    eventid: int,
    time: int,
    /** Seconds. */
    maxlength: int,
    maxpositions: int,
  }),
  /** One per playout the planner writes its daily file for; with the tunes around every block. */
  edition: z.object({ editionid: int, tunebeforefile: z.string(), tuneafterfile: z.string() }),
} as const;

export const SPOTS_TABLES: readonly string[] = Object.keys(TABLES);

/** A file's name without its folder and extension: `pingel 01.mp3` is known as `pingel 01`. */
const tuneOf = (file: string): string | null => {
  const name = (file.split(/[\\/]/).at(-1) ?? "").replace(/\.[A-Za-z0-9]{1,5}$/, "").trim();
  return name === "" ? null : name;
};

/** The tunes of the first edition: one Spots database plans one playout. */
function tunesOf(editions: readonly z.output<typeof TABLES.edition>[]): SpotsTunes {
  const [first] = editions.toSorted((a, b) => a.editionid - b.editionid);
  return { before: first ? tuneOf(first.tunebeforefile) : null, after: first ? tuneOf(first.tuneafterfile) : null };
}

function rowsOf<Row>(texts: Readonly<Record<string, string>>, name: string, schema: z.ZodType<Row>): Row[] {
  const text = texts[name];
  if (text === undefined) throw new SpotsExportError(`The export has no ${name}.csv.`);
  let lines: Record<string, string>[];
  try {
    lines = parseCsv(text);
  } catch (error) {
    throw new SpotsExportError(`${name}.csv: ${error instanceof Error ? error.message : "cannot be read"}`, {
      cause: error,
    });
  }
  return lines.map((line, index) => {
    const row = schema.safeParse(line);
    if (!row.success) {
      const [issue] = row.error.issues;
      const column = issue?.path.join(".") ?? "";
      throw new SpotsExportError(
        `${name}.csv, line ${index + 2}: column "${column}" is missing or not what it should be.`,
      );
    }
    return row.data;
  });
}

/** The export as the import's model, from the text of each table's file by table name. */
export function spotsExportOf(texts: Readonly<Record<string, string>>): SpotsExport {
  const campaigns = rowsOf(texts, "campaign", TABLES.campaign);
  const rules = rowsOf(texts, "rules", TABLES.rules);
  const ruleCommercials = rowsOf(texts, "campaigncommercial", TABLES.campaigncommercial);
  const order = dateOrder([
    ...campaigns.flatMap((row) => [row.startdate, row.enddate]),
    ...rules.flatMap((row) => [row.startdate, row.enddate]),
    ...ruleCommercials.filter((row) => row.inactive).map((row) => row.inactivefrom),
  ]);

  const accountsOf = new Map<number, number[]>();
  for (const row of rowsOf(texts, "accountcampaign", TABLES.accountcampaign)) {
    accountsOf.set(row.campaignid, [...(accountsOf.get(row.campaignid) ?? []), row.accountid]);
  }
  const dayParts = new Map(rowsOf(texts, "daypart", TABLES.daypart).map((row) => [row.daypartid, row]));
  const partsOf = new Map<number, SpotsRule["dayParts"]>();
  for (const set of rowsOf(texts, "daypartset", TABLES.daypartset)) {
    const part = dayParts.get(set.daypartid);
    if (!part) continue;
    const days: SpotsRuleDay[] = WEEKDAYS.map((day) => ({ hours: part[day], plays: part[`${day}amount`] }));
    partsOf.set(set.ruleid, [...(partsOf.get(set.ruleid) ?? []), { weeks: set.dayparttypeid, days }]);
  }

  return {
    branches: rowsOf(texts, "branche", TABLES.branche).map((row): SpotsBranch => ({
      id: row.brancheid,
      name: row.branche,
    })),
    accounts: rowsOf(texts, "account", TABLES.account).map((row): SpotsAccount => ({
      id: row.accountid,
      number: row.accountnumber.trim() === "" ? null : row.accountnumber.trim(),
      name: row.accountname,
      branchId: row.brancheid,
    })),
    commercials: rowsOf(texts, "commercial", TABLES.commercial).map((row): SpotsCommercial => ({
      id: row.commercialid,
      name: row.commercialname,
      code: row.commercialcode.trim(),
    })),
    campaigns: campaigns.map((row): SpotsCampaign => ({
      id: row.campaignid,
      name: row.campaignname,
      accountIds: (accountsOf.get(row.campaignid) ?? []).toSorted((a, b) => a - b),
      startsOn: dayOf(row.startdate, order),
      endsOn: dayOf(row.enddate, order),
      status: row.campaignstatusid,
      branchSeparation: row.branchesep,
      voiceSeparation: row.voicesep,
    })),
    rules: rules.map((row): SpotsRule => ({
      id: row.ruleid,
      campaignId: row.campaignid,
      blockPosition: row.blockpositionid,
      event: row.eventid,
      position: row.positionid,
      startsOn: dayOf(row.startdate, order),
      endsOn: dayOf(row.enddate, order),
      per: row.scheduleperid,
      dayParts: partsOf.get(row.ruleid) ?? [],
    })),
    ruleCommercials: ruleCommercials.map((row): SpotsRuleCommercial => ({
      id: row.campaigncommercialid,
      ruleId: row.ruleid,
      commercialId: row.commercialid,
      percentage: row.percentage,
      inactiveFrom: row.inactive ? dayOf(row.inactivefrom, order) : null,
      replaces: row.replaceid,
    })),
    blocks: rowsOf(texts, "clockblock", TABLES.clockblock).map((row): SpotsBlock => ({
      minute: row.time,
      name: row.block,
      blockPosition: row.blockpositionid,
      event: row.eventid,
      maxSpots: row.maxpositions > 0 ? row.maxpositions : null,
      maxMs: row.maxlength > 0 ? row.maxlength * 1000 : null,
    })),
    tunes: tunesOf(rowsOf(texts, "edition", TABLES.edition)),
  };
}

const isFolder = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
};

/** Reads the export: the folder with the CSV files, or the unpacked zip that holds it as `tables`. */
export async function readSpotsExport(folder: string): Promise<SpotsExport> {
  const inner = join(folder, "tables");
  const root = (await isFolder(inner)) ? inner : folder;
  const texts: Record<string, string> = {};
  for (const name of SPOTS_TABLES) {
    try {
      // One file after the other: there are a dozen, and a missing one should be named.
      // oxlint-disable-next-line no-await-in-loop
      texts[name] = await readFile(join(root, `${name}.csv`), "utf8");
    } catch {
      throw new SpotsExportError(`The export has no ${name}.csv in ${root}.`);
    }
  }
  return spotsExportOf(texts);
}
