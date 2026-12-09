import type { SourceBreak, SourceSpot } from "./fill.ts";

/**
 * Reads the daily file of Caliope's OnAir Spots (the former Presto CommercialPlanner): one text
 * file per day, `YYYYMMDD.asc`, in Windows-1252 with fixed columns.
 *
 *     202612090703 pingel 01            PINGLE BEFORE
 *     202612090703 CP00000310           fietsen de molen                         De Molen
 *     202612090703 pingel 02            PINGLE AFTER
 *
 * Columns: 1-12 date and time of the break, 14-33 the file to play, 35-74 the title, 76-100 the
 * advertiser. The lines of a break share its time, and a blank line ends a break. The tune before
 * and after a break is a line without an advertiser; a station's own break type brings its own
 * jingles, so those lines are not spots. A break is named by its minute, written as two digits.
 */

export type OnAirSpotsProblem =
  /** A line that is not in the layout. `line` counts from 1. */
  | { kind: "bad_line"; line: number; text: string }
  /** A line for another date than the file is for. */
  | { kind: "other_day"; line: number; day: string };

export interface OnAirSpotsDay {
  /** The date of the file's first line, as YYYY-MM-DD; null for a file without lines. */
  day: string | null;
  /** The breaks that have at least one spot, in the order of the file. */
  breaks: SourceBreak[];
  problems: OnAirSpotsProblem[];
}

const TIME = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2}) /;

/** Where the columns start, counted from 0, and the longest line worth quoting in a problem. */
const FILE_AT = 13;
const TITLE_AT = 34;
const ADVERTISER_AT = 75;
const LINE_END = 100;
const QUOTED = 120;

interface OpenBreak {
  time: string;
  hour: number;
  minute: number;
  spots: SourceSpot[];
}

export function parseOnAirSpots(bytes: Uint8Array): OnAirSpotsDay {
  const text = new TextDecoder("windows-1252").decode(bytes);
  const out: OnAirSpotsDay = { day: null, breaks: [], problems: [] };
  /** The break whose lines are being read. */
  const reading: { open: OpenBreak | null } = { open: null };
  const close = (): void => {
    const entry = reading.open;
    reading.open = null;
    if (!entry || entry.spots.length === 0) return;
    const { hour, minute, spots } = entry;
    out.breaks.push({ hour, minute, key: String(minute).padStart(2, "0"), spots });
  };
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (line.trim() === "") {
      close();
      continue;
    }
    const [, year, month, date, hour = "", minute = ""] = TIME.exec(line) ?? [];
    const file = line.slice(FILE_AT, TITLE_AT - 1).trim();
    if (year === undefined || Number(hour) > 23 || Number(minute) > 59 || file === "") {
      out.problems.push({ kind: "bad_line", line: index + 1, text: line.slice(0, QUOTED) });
      continue;
    }
    const day = `${year}-${month}-${date}`;
    out.day ??= day;
    if (day !== out.day) {
      out.problems.push({ kind: "other_day", line: index + 1, day });
      continue;
    }
    const time = hour + minute;
    if (reading.open?.time !== time) {
      close();
      reading.open = { time, hour: Number(hour), minute: Number(minute), spots: [] };
    }
    // The tune around a break is a line that stops before the advertiser column.
    if (line.length <= ADVERTISER_AT) continue;
    reading.open.spots.push({
      code: file,
      title: line.slice(TITLE_AT, ADVERTISER_AT - 1).trim(),
      advertiser: line.slice(ADVERTISER_AT, LINE_END).trim(),
    });
  }
  close();
  return out;
}
