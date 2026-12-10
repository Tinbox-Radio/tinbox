import type { AdsBook, Advertiser, Breaks, Campaign, CampaignRule, Spot } from "../api/ads.ts";
import { lengthWords } from "./on-air-words.ts";
import { dayAsked, dayFrom } from "./schedule-words.ts";
import { counted } from "./words.ts";

/**
 * What the Ads screens say about campaigns: who a campaign is for, how it stands, what its rules
 * ask and where its plays landed in a week. The API books and plans; nothing here decides when
 * a spot plays. These are the words and the sums of what it told.
 */

// ---------- Days ----------

const noon = (day: string): number => Date.parse(`${day}T12:00:00Z`);

/** How many days lie from one date to another; negative when the second is the earlier. */
export const daysFromTo = (from: string, to: string): number => Math.round((noon(to) - noon(from)) / 86_400_000);

/** The Monday of the week a day lies in: a week of ads runs Monday to Sunday, as a rule's hours do. */
export function mondayOf(day: string): string {
  const weekday = (new Date(noon(day)).getUTCDay() + 6) % 7;
  return dayFrom(day, -weekday);
}

function parts(day: string): { day: string; month: string; year: string } {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  const found: Record<string, string> = {};
  for (const part of format.formatToParts(new Date(noon(day)))) found[part.type] = part.value;
  return { day: found["day"] ?? "", month: found["month"] ?? "", year: found["year"] ?? "" };
}

/** A date in a line of text: "11 Dec", with the year when it is not this one. */
export function dateWords(day: string, today: string): string {
  const at = parts(day);
  return at.year === parts(today).year ? `${at.day} ${at.month}` : `${at.day} ${at.month} ${at.year}`;
}

/** A day of a week in a line: "Mon 14 Dec". */
export function weekDayWords(day: string): string {
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const found: Record<string, string> = {};
  for (const part of format.formatToParts(new Date(noon(day)))) found[part.type] = part.value;
  return `${found["weekday"] ?? ""} ${found["day"] ?? ""} ${found["month"] ?? ""}`;
}

/** First to last day: "1 Jan – 31 Dec 2026", "14 Dec 2026 – 12 Feb 2027", "24 Dec 2026" for a single day. */
export function runsWords(from: string, to: string): string {
  const first = parts(from);
  const last = parts(to);
  const whole = (at: typeof first): string => `${at.day} ${at.month} ${at.year}`;
  if (from === to) return whole(first);
  return first.year === last.year ? `${first.day} ${first.month} – ${whole(last)}` : `${whole(first)} – ${whole(last)}`;
}

// ---------- Whose, and how it stands ----------

/** The book's clients, sectors and spots by id. */
export interface BookNames {
  advertisers: ReadonlyMap<string, Advertiser>;
  sectors: ReadonlyMap<string, string>;
  spots: ReadonlyMap<string, Spot>;
}

export const namesOf = (book: Pick<AdsBook, "advertisers" | "sectors" | "spots">): BookNames => ({
  advertisers: new Map(book.advertisers.map((one) => [one.id, one])),
  sectors: new Map(book.sectors.map((one) => [one.id, one.name])),
  spots: new Map(book.spots.map((one) => [one.itemId, one])),
});

export interface ClientWords {
  name: string;
  sector: string | null;
  /** The client is put away: its campaigns that are over still say whose they were. */
  archived: boolean;
}

export function clientWords(campaign: Pick<Campaign, "advertiserId">, names: BookNames): ClientWords {
  const client = names.advertisers.get(campaign.advertiserId);
  if (client === undefined) return { name: "A client that is gone", sector: null, archived: false };
  const sector = client.sectorId === null ? undefined : names.sectors.get(client.sectorId);
  return { name: client.name, sector: sector ?? null, archived: client.archived };
}

/** A campaign that runs and ends within so many days ends soon: time to ask the client about the next one. */
export const ENDING_SOON_DAYS = 30;

export interface CampaignState {
  word: string;
  tone: "ok" | "neutral";
  /** For a campaign that runs and ends soon: when. It is the one thing about a state that asks for somebody. */
  ends: string | null;
}

/** That a last day is near: "Ends in 17 days", "Ends tomorrow", "Ends today"; null when it lies further off. */
export function endsSoonWords(endsOn: string, today: string): string | null {
  const left = daysFromTo(today, endsOn);
  if (left > ENDING_SOON_DAYS) return null;
  return left <= 0 ? "Ends today" : left === 1 ? "Ends tomorrow" : `Ends in ${left} days`;
}

/** How a campaign stands today. The API says which of the four; this adds the dates in words. */
export function stateOf(campaign: Pick<Campaign, "status" | "startsOn" | "endsOn">, today: string): CampaignState {
  if (campaign.status === "cancelled") return { word: "Cancelled", tone: "neutral", ends: null };
  if (campaign.status === "finished") {
    return { word: `Ended ${dateWords(campaign.endsOn, today)}`, tone: "neutral", ends: null };
  }
  if (campaign.status === "planned") {
    return { word: `Starts ${dateWords(campaign.startsOn, today)}`, tone: "neutral", ends: null };
  }
  return { word: "Running", tone: "ok", ends: endsSoonWords(campaign.endsOn, today) };
}

// ---------- The list ----------

/** Which campaigns a list shows: those that run or are still to start, those that end soon, those that are over, or all. */
export const SHOWS = ["live", "ending", "over", "all"] as const;
export type Show = (typeof SHOWS)[number];

export const SHOW_WORDS: Readonly<Record<Show, string>> = {
  live: "Running and to come",
  ending: "Ending soon",
  over: "Over",
  all: "All",
};

/** What the address asks to see; anything else is the campaigns that run or are to come. */
export const showAsked = (asked: string | undefined): Show => SHOWS.find((show) => show === asked) ?? "live";

/**
 * The campaigns a station's screen lists: those that ask something of this station, and those
 * that ask nothing of any station yet, which would otherwise show nowhere.
 */
export const campaignsAt = (campaigns: readonly Campaign[], stationId: string): Campaign[] =>
  campaigns.filter(
    (campaign) => campaign.rules.length === 0 || campaign.rules.some((rule) => rule.stationId === stationId),
  );

/** A campaign that plays nothing any more: its last day has passed, or it was cancelled. */
export const isOver = (campaign: Pick<Campaign, "status">): boolean =>
  campaign.status === "finished" || campaign.status === "cancelled";

const inShow = (campaign: Campaign, show: Show, today: string): boolean => {
  if (show === "all") return true;
  const over = isOver(campaign);
  if (show === "over") return over;
  if (show === "live") return !over;
  return campaign.status === "running" && daysFromTo(today, campaign.endsOn) <= ENDING_SOON_DAYS;
};

/** How many campaigns each choice of the list holds. */
export function showCounts(campaigns: readonly Campaign[], today: string): Record<Show, number> {
  const count = (show: Show): number => campaigns.filter((campaign) => inShow(campaign, show, today)).length;
  return { live: count("live"), ending: count("ending"), over: count("over"), all: count("all") };
}

const ORDER: Readonly<Record<Campaign["status"], number>> = { running: 0, planned: 1, finished: 2, cancelled: 2 };

/**
 * The campaigns of a choice, in the order a list reads well: what runs first (what ends soonest
 * on top), then what is to come by its first day, then what is over, the latest first.
 */
export function shownCampaigns(campaigns: readonly Campaign[], show: Show, today: string): Campaign[] {
  return campaigns
    .filter((campaign) => inShow(campaign, show, today))
    .toSorted((a, b) => {
      const group = ORDER[a.status] - ORDER[b.status];
      if (group !== 0) return group;
      const byDay =
        a.status === "running"
          ? a.endsOn.localeCompare(b.endsOn)
          : a.status === "planned"
            ? a.startsOn.localeCompare(b.startsOn)
            : b.endsOn.localeCompare(a.endsOn);
      return byDay || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    });
}

// ---------- A rule ----------

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** The hours of the day a rule may play in, on each day of the week, Monday first. */
export function hoursOf(rule: Pick<CampaignRule, "hours">): number[][] {
  return WEEKDAYS.map((_, day) => {
    const hours: number[] = [];
    for (let hour = 0; hour < 24; hour++) if (rule.hours[day * 24 + hour] === "1") hours.push(hour);
    return hours;
  });
}

/**
 * How often a rule plays on each day of the week, Monday first. A rule that plays once in every
 * hour it names plays as often as it names hours; any other says so itself.
 */
export function playsOf(rule: Pick<CampaignRule, "spread" | "playsPerDay" | "hours">): number[] {
  if (rule.spread === "every_hour") return hoursOf(rule).map((hours) => hours.length);
  return WEEKDAYS.map((_, day) => rule.playsPerDay[day] ?? 0);
}

/** "4 a day", "4 on weekdays, 2 at the weekend", "18 a week": how often, in as few words as say it. */
export function oftenWords(perDay: readonly number[]): string {
  const [first = 0] = perDay;
  const week = perDay.reduce((sum, plays) => sum + plays, 0);
  if (week === 0) return "No plays";
  if (perDay.every((plays) => plays === first)) return `${first} a day`;
  const weekdays = perDay.slice(0, 5);
  const weekend = perDay.slice(5);
  const [work = 0] = weekdays;
  const [rest = 0] = weekend;
  if (weekdays.every((plays) => plays === work) && weekend.every((plays) => plays === rest)) {
    if (rest === 0) return `${work} on weekdays`;
    if (work === 0) return `${rest} at the weekend`;
    return `${work} on weekdays, ${rest} at the weekend`;
  }
  return `${week} a week`;
}

const two = (hour: number): string => String(hour).padStart(2, "0");

/** Hours in a line: "10 13 15 18"; three or more in a row are joined, "07–18". */
export function hourList(hours: readonly number[]): string {
  const said: string[] = [];
  for (let index = 0; index < hours.length;) {
    let end = index;
    while (end + 1 < hours.length && hours[end + 1] === (hours[end] ?? 0) + 1) end += 1;
    const from = hours[index] ?? 0;
    const to = hours[end] ?? from;
    if (end - index >= 2) said.push(`${two(from)}–${two(to)}`);
    else for (let at = index; at <= end; at++) said.push(two(hours[at] ?? 0));
    index = end + 1;
  }
  return said.join(" ");
}

/**
 * The hours a rule may play in, in a line. The days it plays on are compared; when they do not
 * all name the same hours, that is what it says.
 */
export function hoursWords(rule: Pick<CampaignRule, "spread" | "playsPerDay" | "hours">): string {
  const plays = playsOf(rule);
  const days = hoursOf(rule).filter((_, day) => (plays[day] ?? 0) > 0);
  const [first] = days;
  if (first === undefined || first.length === 0) return "No hours";
  if (days.some((hours) => hours.join() !== first.join())) return "Hours differ by day";
  return first.length === 24 ? "All day" : hourList(first);
}

export type BreakTypeNames = Readonly<Record<string, { name: string }>>;

/** The breaks a rule may play in: "After the news", "After the news or Mid-hour", "Any break". */
export function breaksWords(rule: Pick<CampaignRule, "breakTypeIds">, breakTypes: BreakTypeNames): string {
  if (rule.breakTypeIds === null) return "Any break";
  return rule.breakTypeIds.map((id) => breakTypes[id]?.name ?? "a break type that is gone").join(" or ");
}

/** A rule in a line of a list: "4 a day · After the news". */
export const ruleWords = (rule: CampaignRule, breakTypes: BreakTypeNames): string =>
  `${oftenWords(playsOf(rule))} · ${breaksWords(rule, breakTypes)}`;

const PLACES: Readonly<Record<string, string>> = {
  any: "Any place in the break",
  first: "First in the break",
  second: "Second in the break",
  last: "Last in the break",
};

const SPREADS: Readonly<Record<string, string>> = {
  even: "Spread evenly over its hours, in other hours each day",
  random: "In hours drawn by lot",
  every_hour: "Once in every hour it names",
};

export function weeksWords(weeks: CampaignRule["weeks"]): string {
  if (weeks.kind === "cycle") {
    return `Week ${weeks.week} of every ${weeks.length}, counted from the campaign's first week`;
  }
  if (weeks.kind === "even") return "Even weeks";
  if (weeks.kind === "odd") return "Odd weeks";
  return "Every week";
}

export interface RuleDetail {
  id: string;
  /** "Rule 1 · 4 a day · After the news". */
  heading: string;
  /**
   * Each day of the week, Monday first: how often it plays, which of the day's 24 hours it may
   * play in, and those hours in words ("10 13 15 18", "No hours").
   */
  perDay: { day: string; plays: number; hours: boolean[]; said: string }[];
  /** Plays in a week it runs in. */
  aWeek: number;
  hoursWords: string;
  breaks: string;
  place: string;
  spread: string;
  weeks: string;
}

/** A rule in full, as one campaign's page shows it. A place or spread this page does not know is still said. */
export function ruleDetail(rule: CampaignRule, nr: number, breakTypes: BreakTypeNames): RuleDetail {
  const plays = playsOf(rule);
  const hours = hoursOf(rule);
  return {
    id: rule.id,
    heading: `Rule ${nr} · ${ruleWords(rule, breakTypes)}`,
    perDay: WEEKDAYS.map((day, index) => {
      const named = hours[index] ?? [];
      return {
        day,
        plays: plays[index] ?? 0,
        hours: Array.from({ length: 24 }, (_, hour) => named.includes(hour)),
        said: named.length === 0 ? "No hours" : named.length === 24 ? "All day" : hourList(named),
      };
    }),
    aWeek: plays.reduce((sum, count) => sum + count, 0),
    hoursWords: hoursWords(rule),
    breaks: breaksWords(rule, breakTypes),
    place: PLACES[rule.position] ?? "A place in the break this page does not know yet",
    spread: SPREADS[rule.spread] ?? "In a way this page does not know yet",
    weeks: weeksWords(rule.weeks),
  };
}

/** Which spots a campaign's may not share a break with, in sentences. */
export function apartWords(campaign: Pick<Campaign, "separation">): string[] {
  const said = [
    ...(campaign.separation.advertiser ? ["No second spot of the same client in a break"] : []),
    ...(campaign.separation.sector ? ["No spot of another client in the same sector in a break"] : []),
    ...(campaign.separation.voice ? ["No spot with the same voice in a break"] : []),
  ];
  return said.length === 0 ? ["Shares a break with any spot"] : said;
}

// ---------- Its spots ----------

export interface CampaignSpotRow {
  itemId: string;
  title: string;
  code: string | null;
  lengthMs: number | null;
  /** Its part of the campaign's plays, in whole percents. */
  share: number;
  /** The days it runs when they are not the campaign's own: "from 1 Dec", "until 24 Dec", "1 Dec – 24 Dec 2026". */
  runs: string | null;
  /** Why it will not play as it is; null when nothing is known against it. */
  problem: string | null;
}

const GONE = "A spot that is gone";

/** A campaign's spots, the one that plays most first; those that play as often by their titles. */
function heldSpots(campaign: Pick<Campaign, "spots">, names: BookNames) {
  return campaign.spots
    .map((held) => {
      const spot = names.spots.get(held.itemId);
      return { held, spot, title: spot?.title ?? GONE };
    })
    .toSorted(
      (a, b) =>
        b.held.share - a.held.share || a.title.localeCompare(b.title) || a.held.itemId.localeCompare(b.held.itemId),
    );
}

/** A campaign's spots with the share of its plays each takes, the largest share first. */
export function spotRows(campaign: Pick<Campaign, "spots">, names: BookNames, today: string): CampaignSpotRow[] {
  const all = campaign.spots.reduce((sum, spot) => sum + spot.share, 0);
  return heldSpots(campaign, names).map(({ held, spot, title }) => {
    const runs =
      held.startsOn !== null && held.endsOn !== null
        ? runsWords(held.startsOn, held.endsOn)
        : held.startsOn !== null
          ? `from ${dateWords(held.startsOn, today)}`
          : held.endsOn !== null
            ? `until ${dateWords(held.endsOn, today)}`
            : null;
    return {
      itemId: held.itemId,
      title,
      code: spot?.code ?? null,
      lengthMs: spot?.durationMs ?? null,
      share: all === 0 ? 0 : Math.round((held.share / all) * 100),
      runs,
      problem: spot === undefined ? "Gone" : spot.archived ? "Put away" : spot.hasAudio ? null : "No audio",
    };
  });
}

/** A campaign's spots in a line of a list, by the one that plays most: "Winter service · 0:30 and 2 more". */
export function spotsWords(campaign: Pick<Campaign, "spots">, names: BookNames): string {
  const [first, ...more] = heldSpots(campaign, names);
  if (first === undefined) return "No spot yet";
  const length = first.spot?.durationMs ?? null;
  const said = `${first.title}${length === null ? "" : ` · ${lengthWords(length)}`}`;
  return more.length === 0 ? said : `${said} and ${more.length} more`;
}

// ---------- Its plays in a week ----------

/** How many spots each campaign has in these breaks, by its id. */
export function playCounts(view: Pick<Breaks, "breaks">): Map<string, number> {
  const counts = new Map<string, number>();
  for (const one of view.breaks) {
    for (const spot of one.spots) {
      if (spot.campaignId !== null) counts.set(spot.campaignId, (counts.get(spot.campaignId) ?? 0) + 1);
    }
  }
  return counts;
}

export interface WeekPlay {
  id: string;
  /** The station's date, and the hour as the Ads address names it ("14", "2b"). */
  day: string;
  hourKey: string;
  /** Which break of its hour, from 1, in the order they play. */
  nr: number;
  itemId: string;
  /** The hour is on air or over. */
  started: boolean;
  /** The wishes this play gave up to get its place. */
  dropped: string[];
}

export interface WeekGrid {
  /** The hours of the clock in which the campaign plays on any of these days, in order. */
  hours: number[];
  /** One per day, Monday first; `cells` has the plays of each of `hours`. */
  days: { day: string; plays: number; cells: WeekPlay[][] }[];
  plays: number;
  /** In hours that have not started. */
  toCome: number;
  /** Plays that gave up a wish of the campaign. */
  gaveUp: number;
}

/**
 * Where a campaign's plays stand in the seven days from `from`: a row per day, a column per hour
 * of the clock it plays in. The breaks come from the API in the order they play.
 */
export function weekGrid(view: Pick<Breaks, "breaks">, campaignId: string, from: string): WeekGrid {
  const byDay = new Map<string, WeekPlay[]>();
  const hourOf = new Map<string, number>();
  const hours = new Set<number>();
  /** Per day, the instant each hour of the clock was first seen at: a second instant is the hour the clocks go back. */
  const firstAt = new Map<string, string>();
  let hourStartsAt = "";
  let nr = 0;
  for (const one of view.breaks) {
    nr = one.hourStartsAt === hourStartsAt ? nr + 1 : 1;
    hourStartsAt = one.hourStartsAt;
    const seen = `${one.day}:${one.hour}`;
    if (!firstAt.has(seen)) firstAt.set(seen, one.hourStartsAt);
    const hourKey = firstAt.get(seen) === one.hourStartsAt ? String(one.hour) : `${one.hour}b`;
    for (const spot of one.spots) {
      if (spot.campaignId !== campaignId) continue;
      const list = byDay.get(one.day) ?? [];
      list.push({
        id: spot.id,
        day: one.day,
        hourKey,
        nr,
        itemId: spot.itemId,
        started: one.started,
        dropped: spot.dropped,
      });
      byDay.set(one.day, list);
      hourOf.set(spot.id, one.hour);
      hours.add(one.hour);
    }
  }
  const columns = [...hours].toSorted((a, b) => a - b);
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = dayFrom(from, index);
    const plays = byDay.get(day) ?? [];
    return {
      day,
      plays: plays.length,
      cells: columns.map((hour) => plays.filter((play) => hourOf.get(play.id) === hour)),
    };
  });
  const all = days.flatMap((day) => day.cells.flat());
  return {
    hours: columns,
    days,
    plays: all.length,
    toCome: all.filter((play) => !play.started).length,
    gaveUp: all.filter((play) => play.dropped.length > 0).length,
  };
}

/** The week's plays under its heading: "28 plays · 12 still to come", "No plays in this week". */
export function weekWords(grid: Pick<WeekGrid, "plays" | "toCome" | "gaveUp">): string {
  if (grid.plays === 0) return "No plays in this week";
  const said = [counted(grid.plays, "play", "plays")];
  if (grid.toCome > 0 && grid.toCome < grid.plays) said.push(`${grid.toCome} still to come`);
  if (grid.gaveUp > 0) said.push(`${grid.gaveUp} gave up a wish to get a place`);
  return said.join(" · ");
}

/** A campaign under its name: "Bike shops · 14 Dec 2026 – 12 Feb 2027 · 1 spot · 1 rule here". */
export function campaignLine(campaign: Campaign, client: ClientWords, rulesHere: number): string {
  return [
    ...(client.sector === null ? [] : [client.sector]),
    runsWords(campaign.startsOn, campaign.endsOn),
    counted(campaign.spots.length, "spot", "spots"),
    `${counted(rulesHere, "rule", "rules")} at this station`,
  ].join(" · ");
}

// ---------- What to look at, and the list as a whole ----------

export interface CampaignNote {
  /** In a line of the list. */
  badge: string;
  /** On the campaign's own page. */
  said: string;
}

/**
 * What stands in the way of a campaign that runs or is still to come: nothing to play, nowhere
 * to play it, a spot that cannot go on air. Nothing is said of a campaign that is over.
 */
export function campaignNotes(
  campaign: Pick<Campaign, "status" | "spots" | "rules">,
  names: BookNames,
): CampaignNote[] {
  if (isOver(campaign)) return [];
  const notes: CampaignNote[] = [];
  if (campaign.spots.length === 0) notes.push({ badge: "No spot", said: "It has no spot yet, so it plays nothing." });
  if (campaign.rules.length === 0) {
    notes.push({ badge: "No rule", said: "It asks nothing of any station yet, so it plays nothing." });
  }
  for (const held of campaign.spots) {
    const spot = names.spots.get(held.itemId);
    if (spot === undefined) {
      notes.push({ badge: "Spot gone", said: "One of its spots is no longer a spot of this client." });
    } else if (spot.archived) {
      notes.push({ badge: "Spot put away", said: `${spot.title} is put away, so it plays nowhere.` });
    } else if (!spot.hasAudio) {
      notes.push({
        badge: "No audio",
        said: `${spot.title} has no audio yet: its plays are planned, and a break plays on without it until the audio is there.`,
      });
    }
  }
  return notes;
}

/** The rules a campaign has at one station, in the order it holds them. */
export const rulesAt = (campaign: Pick<Campaign, "rules">, stationId: string): CampaignRule[] =>
  campaign.rules.filter((rule) => rule.stationId === stationId);

/** The stations a reader has a part in, by their names. */
export type StationNames = readonly { id: string; name: string }[];

/**
 * Where else a campaign asks for plays: "Also plays at Radio Polder", or "Plays at Radio Polder"
 * when it asks nothing of this station; null when it asks nothing of any other. A station the
 * reader has no part in is counted, not named.
 */
export function elsewhereWords(
  campaign: Pick<Campaign, "rules">,
  stationId: string,
  stations: StationNames,
): string | null {
  const others = [...new Set(campaign.rules.map((rule) => rule.stationId))].filter((id) => id !== stationId);
  if (others.length === 0) return null;
  const named = others.flatMap((id) => stations.find((station) => station.id === id)?.name ?? []);
  const unnamed = others.length - named.length;
  const all = [
    ...named,
    ...(unnamed === 0 ? [] : [counted(unnamed, "station you do not see", "stations you do not see")]),
  ];
  const last = all.pop() ?? "";
  const here = campaign.rules.some((rule) => rule.stationId === stationId);
  return `${here ? "Also plays" : "Plays"} at ${all.length === 0 ? last : `${all.join(", ")} and ${last}`}`;
}

export interface CampaignRow {
  id: string;
  name: string;
  client: ClientWords;
  /** "Winter service · 0:30". */
  spots: string;
  /** What it asks of this station, rule by rule: "11 a day · After the news" and "08–18". */
  rules: { id: string; asks: string; hours: string }[];
  /** Where else it plays (`elsewhereWords`); null when nowhere else, or when the stations were not given. */
  elsewhere: string | null;
  /** Its spots in the breaks of the week; null for a campaign that does not run and has none there. */
  plays: number | null;
  /** "14 Dec 2026 – 12 Feb 2027". */
  runs: string;
  state: CampaignState;
  notes: CampaignNote[];
}

/** The lines of the list: a station's campaigns of one choice, each with what the list says of it. */
export function campaignRows(
  campaigns: readonly Campaign[],
  show: Show,
  at: {
    stationId: string;
    today: string;
    names: BookNames;
    breakTypes: BreakTypeNames;
    /** The spots each campaign has in the week's breaks (`playCounts`). */
    plays: ReadonlyMap<string, number>;
    /** The reader's stations, for a list that also holds campaigns of other stations. */
    stations?: StationNames;
  },
): CampaignRow[] {
  return shownCampaigns(campaigns, show, at.today).map((campaign) => {
    const plays = at.plays.get(campaign.id) ?? 0;
    return {
      id: campaign.id,
      name: campaign.name,
      client: clientWords(campaign, at.names),
      spots: spotsWords(campaign, at.names),
      rules: rulesAt(campaign, at.stationId).map((rule) => ({
        id: rule.id,
        asks: ruleWords(rule, at.breakTypes),
        hours: hoursWords(rule),
      })),
      elsewhere: at.stations === undefined ? null : elsewhereWords(campaign, at.stationId, at.stations),
      plays: plays > 0 || campaign.status === "running" ? plays : null,
      runs: runsWords(campaign.startsOn, campaign.endsOn),
      state: stateOf(campaign, at.today),
      notes: campaignNotes(campaign, at.names),
    };
  });
}

export interface BookStats {
  running: number;
  /** Booked, and still to start. */
  toCome: number;
  /** Running, and over within `ENDING_SOON_DAYS`. */
  endingSoon: number;
  /** The day the first of those ends; null when none ends soon. */
  firstEnds: string | null;
  /** Spots of these campaigns in the breaks of the week. */
  plays: number;
  /** Campaigns that run or are to come and have something in their way. */
  toLookAt: number;
}

/** A station's campaigns in figures. */
export function bookStats(
  campaigns: readonly Campaign[],
  names: BookNames,
  plays: ReadonlyMap<string, number>,
  today: string,
): BookStats {
  const ending = shownCampaigns(campaigns, "ending", today);
  return {
    running: campaigns.filter((campaign) => campaign.status === "running").length,
    toCome: campaigns.filter((campaign) => campaign.status === "planned").length,
    endingSoon: ending.length,
    firstEnds: ending[0]?.endsOn ?? null,
    plays: campaigns.reduce((sum, campaign) => sum + (plays.get(campaign.id) ?? 0), 0),
    toLookAt: campaigns.filter((campaign) => campaignNotes(campaign, names).length > 0).length,
  };
}

// ---------- The week in the address ----------

/** The week an address asks for, as its Monday; the week of today when it names no real date. */
export const weekAsked = (asked: string | undefined, today: string): string => mondayOf(dayAsked(asked, today));

/** The week in the address: this week is not written, so the plain address always opens it. */
export const weekInAddress = (monday: string, today: string): string | undefined =>
  monday === mondayOf(today) ? undefined : monday;

/** A week as a heading: "Week of 14 Dec". */
export const weekHeading = (monday: string, today: string): string => `Week of ${dateWords(monday, today)}`;

/** How a week stands to this one, in a word or two; null for any other week. */
export function weekNearWords(monday: string, today: string): string | null {
  const weeks = daysFromTo(mondayOf(today), monday) / 7;
  return weeks === 0 ? "This week" : weeks === 1 ? "Next week" : weeks === -1 ? "Last week" : null;
}
