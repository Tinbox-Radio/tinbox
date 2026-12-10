import type { DayInput, FeedPlay, PlannedEntry, PlannedHour, PlayItem, StoredAudio } from "./model.ts";

/** Builders for tests: every value is written out, nothing is random. */

/** A SHA-256 made of one name, so a test can tell files apart at a glance. */
export const shaOf = (name: string): string => {
  let hex = "";
  for (const char of name) hex += char.charCodeAt(0).toString(16).padStart(2, "0");
  return hex.padEnd(64, "0").slice(0, 64);
};

export const audio = (name: string, over: Partial<StoredAudio> = {}): StoredAudio => ({
  sha256: shaOf(name),
  bytes: 4_000_000,
  durationMs: 200_000,
  loudness: { integratedLufs: -18, rangeLu: 6, truePeakDbtp: -3 },
  faults: [],
  ...over,
});

/** A song of 200 s that plays from 0.5 s, hands over at 195 s and stops at 198 s. */
export const song = (id: string, over: Partial<PlayItem> = {}): PlayItem => ({
  id,
  archived: false,
  cueInMs: 500,
  segueMs: 195_000,
  cueOutMs: 198_000,
  audio: audio(id),
  ...over,
});

export const TARGET = { loudnessLufs: -18, peakCeilingDbtp: -1 };

type Planned = Partial<Pick<PlannedEntry, "start" | "reserve" | "offsetMs">>;

const base = (id: string, over: Planned) => ({
  id,
  start: over.start ?? { kind: "follow" as const },
  reserve: over.reserve ?? false,
  offsetMs: over.offsetMs === undefined ? (over.reserve ? null : 0) : over.offsetMs,
});

export const itemEntry = (id: string, itemId: string, over: Planned = {}): PlannedEntry => ({
  ...base(id, over),
  kind: "item",
  itemId,
});

export const bulletinEntry = (id: string, feedId: string, over: Planned = {}): PlannedEntry => ({
  ...base(id, over),
  kind: "bulletin",
  feedId,
});

export const breakEntry = (id: string, breakTypeId: string, over: Planned = {}): PlannedEntry => ({
  ...base(id, over),
  kind: "break",
  breakTypeId,
});

export const feed = (id: string, over: Partial<FeedPlay> = {}): FeedPlay => ({
  id,
  expectedMs: 180_000,
  fresh: { rule: "any" },
  fallback: "skip",
  fallbackItemId: null,
  introItemId: null,
  outroItemId: null,
  ...over,
});

/** 9 December 2026 in Brussels: a winter day, one hour ahead of UTC. */
export const DAY = "2026-12-09";
export const ZONE = "Europe/Brussels";
export const MIDNIGHT = Date.parse("2026-12-08T23:00:00Z");
export const HOUR = 3_600_000;

/** The instant an hour of the test day starts on the station's clock. */
export const at = (hour: number, ms = 0): number => MIDNIGHT + hour * HOUR + ms;
export const iso = (ms: number): string => new Date(ms).toISOString();

export const hourOf = (hour: number, entries: PlannedEntry[]): PlannedHour => ({ startsAt: at(hour), entries });

export const day = (over: Partial<DayInput> & { songs?: string[] } = {}): DayInput => {
  const { songs = [], ...rest } = over;
  return {
    stationId: "stn_test",
    date: DAY,
    timeZone: ZONE,
    hours: [],
    scheduledBefore: true,
    items: new Map(songs.map((id) => [id, song(id)])),
    feeds: new Map(),
    breakTypes: new Map(),
    spots: new Map(),
    target: TARGET,
    ...rest,
  };
};
