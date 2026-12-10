import type { AdsBook, Campaign, CampaignBody, CampaignRule, StationPlanning } from "../api/ads.ts";
import { dateWords, daysFromTo } from "./campaign-words.ts";
import type { Asked } from "./clock-form-words.ts";
import { nameKey } from "./item-form-words.ts";
import { counted } from "./words.ts";

/**
 * The words and rules of the form that books a campaign or changes one
 * (`src/routes/ads-campaign-form.tsx`): whose it is, its name, the days it runs, which spots
 * may not share a break with its own, and which of the client's spots it plays. What it asks
 * of a station, its rules, is not in this form: a save sends them back as they were.
 */

/** One of the client's spots as the form has it. */
export interface TypedCampaignSpot {
  itemId: string;
  title: string;
  /** Whether the campaign plays it. */
  plays: boolean;
  /** Against the campaign's other spots: 2 plays twice as often as 1. Text until it is checked. */
  share: string;
  /** Its own first and last day, as the browser's date field gives them; empty for the campaign's. */
  from: string;
  to: string;
}

export interface TypedCampaign {
  /** The client's id; empty while none is chosen. */
  client: string;
  name: string;
  reference: string;
  /** First and last day on air, as the browser's date field gives them: 2026-12-24, or empty. */
  from: string;
  to: string;
  apart: { advertiser: boolean; sector: boolean; voice: boolean };
  notes: string;
  spots: TypedCampaignSpot[];
}

/** The most each text takes, as the API has it. */
export const MOST = { name: 200, reference: 60, notes: 4000 } as const;

/** The largest share a spot may have. */
export const MOST_SHARE = 100;

const GONE = "A spot that is gone";

type Held = Campaign["spots"][number];

/**
 * The spots the form offers for a client: theirs that are not put away, and whatever the
 * campaign plays already, by title. A client with one spot to choose from has it chosen: a
 * campaign without a spot plays nothing.
 */
export function spotsFor(clientId: string, held: readonly Held[], book: Pick<AdsBook, "spots">): TypedCampaignSpot[] {
  const playing = new Map(held.map((spot) => [spot.itemId, spot]));
  const theirs = book.spots.filter(
    (spot) => playing.has(spot.itemId) || (spot.advertiserId === clientId && !spot.archived),
  );
  const known = new Set(theirs.map((spot) => spot.itemId));
  const rows = [
    ...theirs.map((spot) => ({ itemId: spot.itemId, title: spot.title })),
    ...held.filter((spot) => !known.has(spot.itemId)).map((spot) => ({ itemId: spot.itemId, title: GONE })),
  ].toSorted((a, b) => a.title.localeCompare(b.title) || a.itemId.localeCompare(b.itemId));
  const only = held.length === 0 && rows.length === 1;
  return rows.map((row) => {
    const has = playing.get(row.itemId);
    return {
      ...row,
      plays: has !== undefined || only,
      share: String(has?.share ?? 1),
      from: has?.startsOn ?? "",
      to: has?.endsOn ?? "",
    };
  });
}

/** The form before anything is typed, for a client when one is known. */
export function blankCampaign(clientId: string | null, book: Pick<AdsBook, "spots" | "advertisers">): TypedCampaign {
  const client = book.advertisers.find((one) => one.id === clientId && !one.archived)?.id ?? "";
  return {
    client,
    name: "",
    reference: "",
    from: "",
    to: "",
    apart: { advertiser: true, sector: true, voice: false },
    notes: "",
    spots: client === "" ? [] : spotsFor(client, [], book),
  };
}

/** The form as it opens on a campaign. */
export const typedCampaignOf = (campaign: Campaign, book: Pick<AdsBook, "spots">): TypedCampaign => ({
  client: campaign.advertiserId,
  name: campaign.name,
  reference: campaign.reference ?? "",
  from: campaign.startsOn,
  to: campaign.endsOn,
  apart: { ...campaign.separation },
  notes: campaign.notes ?? "",
  spots: spotsFor(campaign.advertiserId, campaign.spots, book),
});

/** Another client: the spots to choose from are theirs. */
export const withClient = (typed: TypedCampaign, clientId: string, book: Pick<AdsBook, "spots">): TypedCampaign => ({
  ...typed,
  client: clientId,
  spots: clientId === "" ? [] : spotsFor(clientId, [], book),
});

/** The form with one of its spots changed. */
export const withSpot = (typed: TypedCampaign, itemId: string, next: Partial<TypedCampaignSpot>): TypedCampaign => ({
  ...typed,
  spots: typed.spots.map((spot) => (spot.itemId === itemId ? { ...spot, ...next } : spot)),
});

/** The clients a campaign can be booked for: those not put away, by name. */
export const clientChoices = (book: Pick<AdsBook, "advertisers">): { id: string; name: string }[] =>
  book.advertisers
    .filter((one) => !one.archived)
    .map((one) => ({ id: one.id, name: one.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** Whether a date field holds a day. */
const isDay = (typed: string): boolean => DAY.test(typed) && !Number.isNaN(Date.parse(`${typed}T12:00:00Z`));

/** A share as it is sent: a whole number from 1 to 100; null for anything else. */
export function shareOf(typed: string): number | null {
  const text = typed.trim();
  if (!/^\d{1,3}$/u.test(text)) return null;
  const share = Number(text);
  return share >= 1 && share <= MOST_SHARE ? share : null;
}

/** What is wrong with a spot the campaign plays: with its share, or with its own days. */
export interface SpotProblem {
  share?: string;
  days?: string;
}

export interface CampaignProblems {
  client?: string;
  name?: string;
  reference?: string;
  from?: string;
  to?: string;
  notes?: string;
  /** By the spot's item. */
  spots?: Record<string, SpotProblem>;
}

/** What shows to be wrong with the form before anything is sent. */
export function campaignProblems(typed: TypedCampaign): CampaignProblems {
  const problems: CampaignProblems = {};
  if (typed.client === "") problems.client = "Choose the client the campaign is for.";
  if (nameKey(typed.name) === "") problems.name = "Give the campaign a name.";
  for (const text of ["name", "reference", "notes"] as const) {
    if (typed[text].trim().length > MOST[text]) problems[text] = `This takes ${MOST[text]} characters at most.`;
  }
  const from = isDay(typed.from);
  const to = isDay(typed.to);
  if (!from) problems.from = "Choose its first day on air.";
  if (!to) problems.to = "Choose its last day on air.";
  else if (from && typed.to < typed.from) problems.to = "The last day lies before the first.";

  // A spot runs on the campaign's days where it has none of its own: its days are judged once
  // the campaign's are in order.
  const inOrder = from && to && typed.from <= typed.to;
  const spots: Record<string, SpotProblem> = {};
  for (const spot of typed.spots) {
    if (!spot.plays) continue;
    const problem: SpotProblem = {};
    if (shareOf(spot.share) === null) problem.share = `A share is a whole number from 1 to ${MOST_SHARE}.`;
    if ((spot.from !== "" && !isDay(spot.from)) || (spot.to !== "" && !isDay(spot.to))) {
      problem.days = "Its days are dates, or left empty.";
    } else if (inOrder && (spot.from === "" ? typed.from : spot.from) > (spot.to === "" ? typed.to : spot.to)) {
      problem.days = "The spot ends before it starts.";
    }
    if (Object.keys(problem).length > 0) spots[spot.itemId] = problem;
  }
  if (Object.keys(spots).length > 0) problems.spots = spots;
  return problems;
}

/**
 * Under the days, once both are chosen: how long the campaign is on air, and that it plays
 * nothing when its last day has passed. Null while a day is missing or they are out of order.
 */
export function runSaid(typed: Pick<TypedCampaign, "from" | "to">, today: string): string | null {
  if (!isDay(typed.from) || !isDay(typed.to) || typed.to < typed.from) return null;
  const days = counted(daysFromTo(typed.from, typed.to) + 1, "day", "days");
  if (typed.to < today) return `${days}, all of them past: it plays nothing.`;
  return typed.from <= today ? `${days} on air, and it has started: it is planned from today on.` : `${days} on air.`;
}

export const hasCampaignProblems = (problems: CampaignProblems): boolean => Object.keys(problems).length > 0;

const textOf = (typed: string): string | null => {
  const text = typed.trim();
  return text === "" ? null : text;
};

/**
 * The campaign as it is sent: whole, with the rules it has. Only a form without problems says
 * one (`campaignProblems`); a share that cannot be read counts as 1.
 */
export function campaignBodyOf(typed: TypedCampaign, rules: readonly CampaignRule[], cancelled: boolean): CampaignBody {
  return {
    advertiserId: typed.client,
    name: typed.name.trim(),
    reference: textOf(typed.reference),
    startsOn: typed.from,
    endsOn: typed.to,
    cancelled,
    separation: { ...typed.apart },
    notes: textOf(typed.notes),
    spots: typed.spots
      .filter((spot) => spot.plays)
      .map((spot) => ({
        itemId: spot.itemId,
        share: shareOf(spot.share) ?? 1,
        startsOn: textOf(spot.from),
        endsOn: textOf(spot.to),
      })),
    rules: rules.map((rule) => ({ ...rule })),
  };
}

/** The campaign as it would be sent unchanged, for `cancelled` to be said anew. */
export const bodyOfCampaign = (campaign: Campaign, cancelled: boolean): CampaignBody => ({
  advertiserId: campaign.advertiserId,
  name: campaign.name,
  reference: campaign.reference,
  startsOn: campaign.startsOn,
  endsOn: campaign.endsOn,
  cancelled,
  separation: { ...campaign.separation },
  notes: campaign.notes,
  spots: campaign.spots.map((spot) => ({ ...spot })),
  rules: campaign.rules.map((rule) => ({ ...rule })),
});

/** A campaign's spots as one text, whatever their order. */
const spotsKey = (spots: readonly Held[]): string =>
  spots
    .map((spot) => [spot.itemId, spot.share, spot.startsOn ?? "", spot.endsOn ?? ""].join(" "))
    .toSorted()
    .join("|");

/** Whether the form says something else than the campaign does. The order of its spots says nothing. */
export function isCampaignChanged(was: Campaign, typed: TypedCampaign): boolean {
  const body = campaignBodyOf(typed, was.rules, was.status === "cancelled");
  return (
    body.advertiserId !== was.advertiserId ||
    body.name !== was.name ||
    body.reference !== was.reference ||
    body.startsOn !== was.startsOn ||
    body.endsOn !== was.endsOn ||
    body.notes !== was.notes ||
    body.separation.advertiser !== was.separation.advertiser ||
    body.separation.sector !== was.separation.sector ||
    body.separation.voice !== was.separation.voice ||
    spotsKey(body.spots) !== spotsKey(was.spots)
  );
}

/**
 * The part of the campaign's plays each chosen spot takes, in percent, by its item. Empty while
 * a share cannot be read.
 */
export function sharesOf(typed: Pick<TypedCampaign, "spots">): Map<string, number> {
  const playing = typed.spots.filter((spot) => spot.plays);
  const shares = playing.map((spot) => shareOf(spot.share));
  const all = shares.reduce<number>((sum, share) => sum + (share ?? 0), 0);
  if (all === 0 || shares.includes(null)) return new Map();
  return new Map(playing.map((spot, index) => [spot.itemId, Math.round(((shares[index] ?? 0) / all) * 100)]));
}

/** Under the spots: what the choice comes to. */
export function spotsSaid(typed: Pick<TypedCampaign, "client" | "spots">): string {
  if (typed.client === "") return "Choose the client first: a campaign plays their spots.";
  if (typed.spots.length === 0) {
    return "This client has no spot yet. A spot is added on their page; the campaign can be booked now and given its spot later.";
  }
  const playing = typed.spots.filter((spot) => spot.plays).length;
  if (playing === 0) return "No spot is chosen: the campaign plays nothing until it has one.";
  if (playing === 1) return "One spot takes all of the campaign's plays.";
  return `${playing} spots share the campaign's plays by their share: 2 plays twice as often as 1.`;
}

/**
 * What the API says of the spots alone, in words: one of them is not the client's any more.
 * Its own message names the item by its id.
 */
export const SPOT_NOT_THEIRS =
  "A spot chosen here is not this client's any more. Leave the form and open it again: it then offers their spots as they are now.";

/** What the button that saves says. */
export const campaignSaveWords = (isNew: boolean, saving: boolean): string =>
  isNew ? (saving ? "Booking the campaign…" : "Book the campaign") : saving ? "Saving…" : "Save";

/** Said above the buttons of the form that changes a campaign with a rule. */
export const CAMPAIGN_SAVING =
  "Saving plans the campaign again from today on, at every station it has a rule at. What aired stays as it was.";

/** Said above the button that books a campaign. */
export const CAMPAIGN_BOOKING =
  "Its page opens next. There it is told what to ask of a station: how often it plays, in which hours and in which breaks.";

// ---------- What planning said ----------

const REASONS: Readonly<Record<string, string>> = {
  no_spot: "because none of its spots runs on that day",
  no_break: "because the station has no break in the hours it asks for",
  full: "because the breaks it may play in were full",
};

/** A reason the API gives that this page has no words for yet. */
const SOME_REASON = "for a reason this page does not know";

/**
 * What planning did with the campaign, a line per station it has a rule at: how many plays stand
 * in the breaks from today on, and how many found no place and why. The API tells the plays
 * without a place day by day, and no more than the first lines of a long list: where the lines
 * do not add up to all of them, the reasons are named without a count. The stations come in the
 * order the organisation lists them, one the reader has no part in last.
 */
export function planningWords(
  planning: readonly StationPlanning[],
  stations: readonly { id: string; name: string }[],
): { said: string; short: boolean }[] {
  const place = (stationId: string): number => {
    const index = stations.findIndex((station) => station.id === stationId);
    return index === -1 ? stations.length : index;
  };
  const inOrder = planning.toSorted(
    (a, b) => place(a.stationId) - place(b.stationId) || a.stationId.localeCompare(b.stationId),
  );
  return inOrder.map((at) => {
    const name = stations.find((station) => station.id === at.stationId)?.name ?? "Another station";
    const stands =
      at.planned === 0
        ? "nothing of it stands in the breaks from today on"
        : `${counted(at.planned, "play stands", "plays stand")} in the breaks from today on`;
    if (at.unplacedPlays === 0) return { said: `${name}: ${stands}.`, short: false };
    const by = new Map<string, number>();
    for (const line of at.unplaced) {
      const why = REASONS[line.reason] ?? SOME_REASON;
      by.set(why, (by.get(why) ?? 0) + line.count);
    }
    const reasons = [...by].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const told = reasons.reduce((sum, [, count]) => sum + count, 0);
    const [most] = reasons;
    const why =
      most === undefined
        ? ""
        : reasons.length === 1
          ? `, ${most[0]}`
          : told < at.unplacedPlays
            ? `, many of them ${most[0]}`
            : `: ${reasons.map(([reason, count]) => `${count} ${reason}`).join(", ")}`;
    return {
      said: `${name}: ${stands}. ${counted(at.unplacedPlays, "play", "plays")} found no place${why}.`,
      short: true,
    };
  });
}

// ---------- Who may change it ----------

/** What it takes to plan a station's ads. Booking and changing campaigns takes `ads.edit` of the organisation too. */
export const PLAN_ADS = "ads.plan";

interface Rights {
  permissions: readonly string[];
  stations: readonly { id: string; name: string; permissions: readonly string[] }[];
}

/**
 * Why somebody who may change campaigns may not change this one; null when they may. Its rules
 * say what plays at a station, so saving it takes the right to plan the ads at every station it
 * has a rule at.
 */
export function changeRefused(campaign: Pick<Campaign, "rules">, home: Rights): string | null {
  const stationIds = [...new Set(campaign.rules.map((rule) => rule.stationId))];
  const missing = stationIds.filter(
    (id) => !home.stations.some((station) => station.id === id && station.permissions.includes(PLAN_ADS)),
  );
  if (missing.length === 0) return null;
  const names = missing.flatMap((id) => {
    const station = home.stations.find((one) => one.id === id);
    return station === undefined ? [] : [station.name];
  });
  const unnamed = missing.length - names.length;
  const where = [
    ...names,
    ...(unnamed === 0
      ? []
      : [unnamed === 1 ? "a station you have no part in" : `${unnamed} stations you have no part in`]),
  ].join(" and ");
  return `It plays at ${where}: changing it takes the right to plan the ads there too.`;
}

// ---------- Cancelling and removing ----------

/** The button that cancels a campaign, or starts a cancelled one again. */
export const cancelButton = (campaign: Pick<Campaign, "status">): string =>
  campaign.status === "cancelled" ? "Start again" : "Cancel campaign";

/** What is asked before a campaign is cancelled or started again. */
export function cancelWords(campaign: Pick<Campaign, "name" | "status" | "endsOn" | "rules">, today: string): Asked {
  if (campaign.status === "cancelled") {
    return {
      question: `Start "${campaign.name}" again?`,
      said:
        campaign.endsOn < today
          ? `Its last day was ${dateWords(campaign.endsOn, today)}, so it plays nothing more; it only stops counting as cancelled.`
          : campaign.rules.length === 0
            ? "It counts as booked again. It asks nothing of a station yet, so nothing is planned."
            : "It is planned again from today on, at every station it has a rule at.",
      yes: "Start it again",
      doing: "Starting it again…",
    };
  }
  return {
    question: `Cancel "${campaign.name}"?`,
    said: "It plays nothing from now on, at any station, and its places in the breaks to come are given up. What aired stays in the reports. It can be started again.",
    yes: "Cancel it",
    doing: "Cancelling it…",
  };
}

/**
 * A campaign whose first day is still to come has not been on air: it can be removed, also
 * when it was cancelled. One that has started is cancelled instead, and stays for the reports.
 */
export const canRemove = (campaign: Pick<Campaign, "status" | "startsOn">, today: string): boolean =>
  campaign.status === "planned" || (campaign.status === "cancelled" && campaign.startsOn > today);

/** What is asked before a campaign is removed. */
export const removeWords = (campaign: Pick<Campaign, "name">): Asked => ({
  question: `Remove "${campaign.name}"?`,
  said: "It has not started, so nothing of it aired. It is gone for good, with its rules and its places in the breaks to come.",
  yes: "Remove it",
  doing: "Removing it…",
});
