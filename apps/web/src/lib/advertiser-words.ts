import type { AdsBook, Advertiser, Campaign } from "../api/ads.ts";
import {
  ENDING_SOON_DAYS,
  campaignNotes,
  dateWords,
  daysFromTo,
  endsSoonWords,
  shownCampaigns,
  type BookNames,
  type CampaignState,
} from "./campaign-words.ts";
import { counted } from "./words.ts";

/**
 * What the Ads screens say about the clients: who they are, what each has booked and until
 * when, and who has nothing booked. A client is the organisation's, as its campaigns are: how a
 * client stands is told from all its campaigns, wherever they play. Only the plays of a week
 * are one station's.
 */

// ---------- How a client stands ----------

/** A client's campaigns, sorted by what they say of the client today. */
export interface Standing {
  /** What runs or is to come: what runs first (what ends soonest on top), then what is to come by its first day. */
  live: Campaign[];
  /** What is over or was cancelled, the latest first. */
  over: Campaign[];
  running: number;
  toCome: number;
  /** The last day anything booked plays; null when nothing runs or is to come. */
  bookedUntil: string | null;
  /** The first day of what is to come, when nothing runs yet; else null. */
  startsOn: string | null;
  /** The last day a campaign of theirs ran to its end; null when none did. */
  lastRan: string | null;
}

const latest = (days: readonly string[]): string | null => days.toSorted().at(-1) ?? null;

export function standingOf(campaigns: readonly Campaign[], today: string): Standing {
  const live = shownCampaigns(campaigns, "live", today);
  const over = shownCampaigns(campaigns, "over", today);
  const running = live.filter((campaign) => campaign.status === "running").length;
  return {
    live,
    over,
    running,
    toCome: live.length - running,
    bookedUntil: latest(live.map((campaign) => campaign.endsOn)),
    startsOn: running > 0 ? null : (live[0]?.startsOn ?? null),
    lastRan: latest(over.filter((campaign) => campaign.status === "finished").map((campaign) => campaign.endsOn)),
  };
}

/** A client with how it stands. */
export interface Client {
  one: Advertiser;
  standing: Standing;
}

/** The book's clients, each with its own campaigns. A campaign of a client that is gone is nobody's here. */
export function clientsOf(book: Pick<AdsBook, "advertisers" | "campaigns">, today: string): Client[] {
  const theirs = new Map<string, Campaign[]>();
  for (const campaign of book.campaigns) {
    const held = theirs.get(campaign.advertiserId);
    if (held === undefined) theirs.set(campaign.advertiserId, [campaign]);
    else held.push(campaign);
  }
  return book.advertisers.map((one) => ({ one, standing: standingOf(theirs.get(one.id) ?? [], today) }));
}

/**
 * A client's booking ends soon when something of theirs runs and nothing is booked beyond
 * `ENDING_SOON_DAYS`: the moment to ask about the next campaign.
 */
export const endsSoon = (standing: Pick<Standing, "running" | "bookedUntil">, today: string): boolean =>
  standing.running > 0 && standing.bookedUntil !== null && daysFromTo(today, standing.bookedUntil) <= ENDING_SOON_DAYS;

/** How a client stands, in the words and colours a campaign's state has. */
export function clientState(standing: Standing, today: string): CampaignState {
  if (standing.running > 0) {
    const ends = standing.bookedUntil === null ? null : endsSoonWords(standing.bookedUntil, today);
    return { word: "Running", tone: "ok", ends };
  }
  if (standing.startsOn !== null) {
    return { word: `Starts ${dateWords(standing.startsOn, today)}`, tone: "neutral", ends: null };
  }
  return { word: "Nothing booked", tone: "neutral", ends: null };
}

// ---------- The list ----------

/** Which clients a list shows: who has something booked, whose booking ends soon, who has nothing booked, or all. */
export const CLIENT_SHOWS = ["booked", "ending", "idle", "all"] as const;
export type ClientShow = (typeof CLIENT_SHOWS)[number];

export const CLIENT_SHOW_WORDS: Readonly<Record<ClientShow, string>> = {
  booked: "Booked",
  ending: "Ending soon",
  idle: "Nothing booked",
  all: "All",
};

/** What the address asks to see; anything else is the clients with something booked. */
export const clientShowAsked = (asked: string | undefined): ClientShow =>
  CLIENT_SHOWS.find((show) => show === asked) ?? "booked";

/** A client that is put away shows with all, and for as long as something of theirs is still booked. */
const inShow = (client: Client, show: ClientShow, today: string): boolean => {
  if (show === "all") return true;
  if (show === "booked") return client.standing.live.length > 0;
  if (show === "ending") return endsSoon(client.standing, today);
  return client.standing.live.length === 0 && !client.one.archived;
};

/** How many clients each choice of the list holds. */
export function clientShowCounts(clients: readonly Client[], today: string): Record<ClientShow, number> {
  const count = (show: ClientShow): number => clients.filter((client) => inShow(client, show, today)).length;
  return { booked: count("booked"), ending: count("ending"), idle: count("idle"), all: count("all") };
}

/** Where a client stands in a list: on air, to come, booked before, never booked, put away. */
const group = ({ one, standing }: Client): number =>
  standing.running > 0 ? 0 : standing.live.length > 0 ? 1 : one.archived ? 4 : standing.over.length > 0 ? 2 : 3;

/**
 * The clients of a choice, in the order a list reads well: who is on air first (whose booking
 * ends soonest on top), then who is to come by the first day, then who was booked before (the
 * latest first), who never was, and last who is put away.
 */
export function shownClients(clients: readonly Client[], show: ClientShow, today: string): Client[] {
  return clients
    .filter((client) => inShow(client, show, today))
    .toSorted((a, b) => {
      const by = group(a) - group(b);
      if (by !== 0) return by;
      const kind = group(a);
      const byDay =
        kind === 0
          ? (a.standing.bookedUntil ?? "").localeCompare(b.standing.bookedUntil ?? "")
          : kind === 1
            ? (a.standing.startsOn ?? "").localeCompare(b.standing.startsOn ?? "")
            : kind === 2
              ? (b.standing.lastRan ?? "").localeCompare(a.standing.lastRan ?? "")
              : 0;
      return byDay || a.one.name.localeCompare(b.one.name) || a.one.id.localeCompare(b.one.id);
    });
}

/** Who to ask for at a client, and how: the phone when there is one, else the address for mail. */
export function contactWords(
  client: Pick<Advertiser, "contactName" | "phone" | "email">,
): { name: string | null; reach: string | null } | null {
  const reach = client.phone ?? client.email;
  return client.contactName === null && reach === null ? null : { name: client.contactName, reach };
}

/** A client's spots in a station's breaks of a week, over all its campaigns. */
export const clientPlays = (standing: Pick<Standing, "live" | "over">, plays: ReadonlyMap<string, number>): number =>
  [...standing.live, ...standing.over].reduce((sum, campaign) => sum + (plays.get(campaign.id) ?? 0), 0);

/** How many of a client's campaigns that run or are to come have something in their way. */
export const clientToLookAt = (standing: Pick<Standing, "live">, names: BookNames): number =>
  standing.live.filter((campaign) => campaignNotes(campaign, names).length > 0).length;

/**
 * The campaign that says most of a client in one line: the first that runs or is to come, else
 * the last that ran to its end, else one that was cancelled.
 */
export const leadOf = (standing: Pick<Standing, "live" | "over">): Campaign | undefined =>
  standing.live[0] ?? standing.over.find((campaign) => campaign.status === "finished") ?? standing.over[0];

export interface ClientRow {
  id: string;
  name: string;
  sector: string | null;
  archived: boolean;
  contact: { name: string | null; reach: string | null } | null;
  /** The campaign a line names (`leadOf`); `over` when nothing of theirs runs or is to come. */
  lead: { id: string; name: string; over: boolean } | null;
  /** How many more campaigns run or are to come. */
  more: number;
  /** Its spots in this station's breaks of the week; null for a client with nothing running and none there. */
  plays: number | null;
  /** The last day it is on air, "31 Dec": the last booked day, or the last day a campaign ran when nothing is booked. */
  until: string | null;
  state: CampaignState;
  /** Campaigns that run or are to come with something in their way. */
  toLookAt: number;
}

/** The lines of the list: the clients of one choice, each with what the list says of it. */
export function clientRows(
  clients: readonly Client[],
  show: ClientShow,
  at: {
    today: string;
    names: BookNames;
    /** The spots each campaign has in this station's breaks of the week (`playCounts`). */
    plays: ReadonlyMap<string, number>;
  },
): ClientRow[] {
  return shownClients(clients, show, at.today).map(({ one, standing }) => {
    const lead = leadOf(standing);
    const plays = clientPlays(standing, at.plays);
    const until = standing.bookedUntil ?? standing.lastRan;
    return {
      id: one.id,
      name: one.name,
      sector: one.sectorId === null ? null : (at.names.sectors.get(one.sectorId) ?? null),
      archived: one.archived,
      contact: contactWords(one),
      lead: lead === undefined ? null : { id: lead.id, name: lead.name, over: standing.live.length === 0 },
      more: Math.max(0, standing.live.length - 1),
      plays: plays > 0 || standing.running > 0 ? plays : null,
      until: until === null ? null : dateWords(until, at.today),
      state: clientState(standing, at.today),
      toLookAt: clientToLookAt(standing, at.names),
    };
  });
}

export interface ClientStats {
  /** Clients that are not put away. */
  clients: number;
  /** The sectors those clients are in. */
  sectors: number;
  /** With something that runs or is to come. */
  booked: number;
  /** With something that runs today. */
  onAir: number;
  endingSoon: number;
  /** The day the first of those bookings ends; null when none ends soon. */
  firstEnds: string | null;
  /** Not put away, and nothing booked. */
  idle: number;
  /** Of those, the clients that never had a campaign. */
  neverBooked: number;
  putAway: number;
}

/** The organisation's clients in figures. */
export function clientStats(clients: readonly Client[], today: string): ClientStats {
  const kept = clients.filter((client) => !client.one.archived);
  const ending = shownClients(clients, "ending", today);
  const idle = shownClients(clients, "idle", today);
  return {
    clients: kept.length,
    sectors: new Set(kept.flatMap((client) => client.one.sectorId ?? [])).size,
    booked: clients.filter((client) => client.standing.live.length > 0).length,
    onAir: clients.filter((client) => client.standing.running > 0).length,
    endingSoon: ending.length,
    firstEnds: ending[0]?.standing.bookedUntil ?? null,
    idle: idle.length,
    neverBooked: idle.filter((client) => client.standing.over.length === 0).length,
    putAway: clients.length - kept.length,
  };
}

// ---------- One client ----------

/** A client under its name: "Bakeries · 2 running · 1 to come · 1 over · 3 spots". */
export function clientLine(sector: string | null, standing: Standing, spots: number): string {
  const campaigns = [
    ...(standing.running === 0 ? [] : [`${standing.running} running`]),
    ...(standing.toCome === 0 ? [] : [`${standing.toCome} to come`]),
    ...(standing.over.length === 0 ? [] : [`${standing.over.length} over`]),
  ];
  return [
    ...(sector === null ? [] : [sector]),
    ...(campaigns.length === 0 ? ["No campaign yet"] : campaigns),
    counted(spots, "spot", "spots"),
  ].join(" · ");
}

export interface ClientSpotRow {
  itemId: string;
  title: string;
  code: string | null;
  voice: string | null;
  lengthMs: number | null;
  /** "In 2 campaigns", counting what runs or is to come; "In no campaign" when none of those plays it. */
  used: string;
  inUse: boolean;
  /** Why it will not play as it is; null when nothing is known against it. */
  problem: string | null;
}

/**
 * A client's spots: those a campaign that runs or is to come plays first, then the others, and
 * last what is put away; each by its title.
 */
export function clientSpotRows(clientId: string, book: Pick<AdsBook, "spots">, standing: Standing): ClientSpotRow[] {
  const rank = (row: ClientSpotRow): number => (row.problem === "Put away" ? 2 : row.inUse ? 0 : 1);
  return book.spots
    .filter((spot) => spot.advertiserId === clientId)
    .map((spot) => {
      const uses = standing.live.filter((campaign) => campaign.spots.some((held) => held.itemId === spot.itemId));
      return {
        itemId: spot.itemId,
        title: spot.title,
        code: spot.code,
        voice: spot.voice,
        lengthMs: spot.durationMs,
        used: uses.length === 0 ? "In no campaign" : `In ${counted(uses.length, "campaign", "campaigns")}`,
        inUse: uses.length > 0,
        problem: spot.archived ? "Put away" : spot.hasAudio ? null : "No audio",
      };
    })
    .toSorted((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title) || a.itemId.localeCompare(b.itemId));
}
