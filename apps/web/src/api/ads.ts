import { z } from "zod";
import { Anything, type Api, type CallOptions } from "./client.ts";
import { NotPlayable } from "./library.ts";

/**
 * A station's ad breaks as the API tells them: every break of a day in the order they play,
 * with the spots that stand in it, and the names of what they point at. Who may not see the
 * clients gets the spots without them: `campaigns`, `advertisers` and `sectors` are empty then.
 */

const When = z.iso.datetime();

/** A spot in a break. */
export const PlacedSpot = z.object({
  id: z.string(),
  hourStartsAt: When,
  breakTypeId: z.string(),
  ordinal: z.number(),
  /** Its place in the break, from 0. */
  position: z.number(),
  itemId: z.string(),
  /** `planner`: a campaign's play. `manual`: a person put it there. `source`: another planner's file. */
  origin: z.enum(["planner", "manual", "source"]),
  campaignId: z.string().nullable(),
  ruleId: z.string().nullable(),
  sourceId: z.string().nullable(),
  /** It stays where it is when the ads are planned again. */
  locked: z.boolean(),
  /** The wishes the play gave up to get a place. A name this page does not know is still one. */
  dropped: z.array(z.string()),
  /** For a play a person moved to another hour: the hour it was planned in. */
  standsFor: When.nullable(),
  /** Its time on air; null when not known. */
  durationMs: z.number().nullable(),
});
export type PlacedSpot = z.infer<typeof PlacedSpot>;

export const AdBreak = z.object({
  hourStartsAt: When,
  /** The station's date the hour belongs to, and its number on the station's clock (0 to 23). */
  day: z.iso.date(),
  hour: z.number(),
  breakTypeId: z.string(),
  /** From 0: which break of its type in the hour. */
  ordinal: z.number(),
  /** The ad source that fills it; null when Tinbox plans it from campaigns. */
  sourceId: z.string().nullable(),
  /** The source's file for the day has not arrived: the length is what the type usually takes. */
  waiting: z.boolean(),
  /** The hour is on air or over: the break stays as it is. */
  started: z.boolean(),
  /** The hour has a schedule. Without one, the break is where the hour's clock puts it. */
  scheduled: z.boolean(),
  /** When the schedule has it go on air; null without a schedule, and for a break that does not play. */
  plannedAt: When.nullable(),
  /** Its time on air with the break type's tunes; 0 for a break without spots, which does not play. */
  lengthMs: z.number(),
  /** The most spots, and the most time of spots, its type allows; null for no limit. */
  maxSpots: z.number().nullable(),
  maxMs: z.number().nullable(),
  spots: z.array(PlacedSpot),
});
export type AdBreak = z.infer<typeof AdBreak>;

const Tune = z.object({ title: z.string(), lengthMs: z.number() });
const Named = z.record(z.string(), z.object({ name: z.string() }));

export const Breaks = z.object({
  breaks: z.array(AdBreak),
  breakTypes: z.record(
    z.string(),
    z.object({
      name: z.string(),
      /** The tunes that open and close a break of this type. */
      opensWith: Tune.nullable(),
      closesWith: Tune.nullable(),
      archived: z.boolean(),
    }),
  ),
  sources: Named,
  /** Every item the breaks name. `advertiserId` is null for who may not see the clients. */
  items: z.record(
    z.string(),
    z.object({ title: z.string(), code: z.string().nullable(), advertiserId: z.string().nullable() }),
  ),
  /** The spots that cannot go on air as they are, with why: a box is not given them. */
  problems: z.record(z.string(), NotPlayable),
  campaigns: z.record(z.string(), z.object({ name: z.string(), advertiserId: z.string() })),
  advertisers: z.record(z.string(), z.object({ name: z.string(), sectorId: z.string().nullable() })),
  sectors: Named,
});
export type Breaks = z.infer<typeof Breaks>;

/** The ad breaks of the station from one of its days on, in the order they play: 31 days at most. */
export const readBreaksFrom = (
  api: Api,
  orgId: string,
  stationId: string,
  from: string,
  days: number,
  options?: CallOptions,
): Promise<Breaks> =>
  api.get(
    `/api/orgs/${orgId}/stations/${stationId}/ads/breaks?${new URLSearchParams({ from, days: String(days) }).toString()}`,
    Breaks,
    options,
  );

/** The ad breaks of one of the station's days. */
export const readBreaks = (
  api: Api,
  orgId: string,
  stationId: string,
  day: string,
  options?: CallOptions,
): Promise<Breaks> => readBreaksFrom(api, orgId, stationId, day, 1, options);

// ---------- Spots a person places in a break: for who plans the station's ads ----------

/** A spot as it is put in a break by hand. Without a place it goes last. */
export interface NewPlacement {
  hourStartsAt: string;
  breakTypeId: string;
  ordinal: number;
  itemId: string;
  /** The campaign it plays for; null for a play that is nobody's campaign. */
  campaignId: string | null;
  /** Its place in the break, from 0: what stands there and after it moves one place on. */
  position?: number;
}

/** A change to a spot in a break: another break, another place, or held where it is. A spot that is moved is locked. */
export interface PlacementChange {
  hourStartsAt?: string;
  breakTypeId?: string;
  ordinal?: number;
  position?: number;
  locked?: boolean;
}

const stationAdsOf = (orgId: string, stationId: string): string =>
  `/api/orgs/${encodeURIComponent(orgId)}/stations/${encodeURIComponent(stationId)}/ads`;

/** Puts a spot or a promo of the library in a break that has not started. It is locked there. */
export const placeSpot = (api: Api, orgId: string, stationId: string, body: NewPlacement): Promise<PlacedSpot> =>
  api.send("POST", `${stationAdsOf(orgId, stationId)}/placements`, body, PlacedSpot);

const Changed = z.object({ placement: PlacedSpot.nullable() });

/**
 * Moves a spot, or locks and unlocks it. Answers the spot as it stands after; null when the
 * planner took an unlocked play away to place it elsewhere.
 */
export const changePlacement = async (
  api: Api,
  orgId: string,
  stationId: string,
  placementId: string,
  change: PlacementChange,
): Promise<PlacedSpot | null> => {
  const path = `${stationAdsOf(orgId, stationId)}/placements/${encodeURIComponent(placementId)}`;
  return (await api.send("PATCH", path, change, Changed)).placement;
};

/** Takes out a spot a person put in. A campaign's own play is refused: it is changed in the campaign. */
export const takeOutPlacement = async (
  api: Api,
  orgId: string,
  stationId: string,
  placementId: string,
): Promise<void> => {
  const path = `${stationAdsOf(orgId, stationId)}/placements/${encodeURIComponent(placementId)}`;
  await api.send("DELETE", path, undefined, Anything);
};

// ---------- Who the station sells to: the organisation's, for who may see clients ----------

const Day = z.iso.date();

export const Sector = z.object({ id: z.string(), name: z.string() });
export type Sector = z.infer<typeof Sector>;

/** A client. What is known of how to reach them comes with it; only who may see clients gets any of this. */
export const Advertiser = z.object({
  id: z.string(),
  name: z.string(),
  sectorId: z.string().nullable(),
  reference: z.string().nullable(),
  contactName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  vatNumber: z.string().nullable(),
  accountManager: z.string().nullable(),
  notes: z.string().nullable(),
  archived: z.boolean(),
});
export type Advertiser = z.infer<typeof Advertiser>;

/** A library item that is a client's spot. */
export const Spot = z.object({
  itemId: z.string(),
  advertiserId: z.string(),
  voice: z.string().nullable(),
  title: z.string(),
  code: z.string().nullable(),
  /** Its time on air; null while neither cue points nor audio say, or when its file cannot play. */
  durationMs: z.number().nullable(),
  hasAudio: z.boolean(),
  archived: z.boolean(),
});
export type Spot = z.infer<typeof Spot>;

/** What a campaign asks of one station. */
export const CampaignRule = z.object({
  id: z.string(),
  stationId: z.string(),
  /** Plays on Monday to Sunday. With `every_hour` the hours say how many, and these are not used. */
  playsPerDay: z.array(z.number()).length(7),
  /** The hours of the week it may play in: 168 characters of 0 and 1, Monday 00:00 first. */
  hours: z.string().length(168),
  /** The break types it may play in; null for any. */
  breakTypeIds: z.array(z.string()).nullable(),
  /** A place this page does not know yet is still a place. */
  position: z.string(),
  spread: z.string(),
  weeks: z.union([
    z.object({ kind: z.enum(["all", "even", "odd"]) }),
    z.object({ kind: z.literal("cycle"), length: z.number(), week: z.number() }),
  ]),
});
export type CampaignRule = z.infer<typeof CampaignRule>;

export const Campaign = z.object({
  id: z.string(),
  advertiserId: z.string(),
  name: z.string(),
  reference: z.string().nullable(),
  /** First and last day on air. */
  startsOn: Day,
  endsOn: Day,
  /** Follows from the dates and today at the organisation; only a cancellation is recorded. */
  status: z.enum(["planned", "running", "finished", "cancelled"]),
  cancelledAt: When.nullable(),
  /** Which spots may not share a break with this campaign's. */
  separation: z.object({ advertiser: z.boolean(), sector: z.boolean(), voice: z.boolean() }),
  notes: z.string().nullable(),
  spots: z.array(z.object({ itemId: z.string(), share: z.number(), startsOn: Day.nullable(), endsOn: Day.nullable() })),
  rules: z.array(CampaignRule),
});
export type Campaign = z.infer<typeof Campaign>;

/** Everything the organisation has booked and for whom: small enough to read whole. */
export interface AdsBook {
  campaigns: Campaign[];
  advertisers: Advertiser[];
  sectors: Sector[];
  spots: Spot[];
}

/**
 * The organisation's campaigns with the clients, sectors and spots they name, archived clients
 * included: a campaign that is over still says whose it was. Needs the right to see clients.
 */
export async function readAdsBook(api: Api, orgId: string, options?: CallOptions): Promise<AdsBook> {
  const ads = `/api/orgs/${orgId}/ads`;
  const [campaigns, advertisers, sectors, spots] = await Promise.all([
    api.get(`${ads}/campaigns`, z.array(Campaign), options),
    api.get(`${ads}/advertisers?archived=true`, z.array(Advertiser), options),
    api.get(`${ads}/sectors`, z.array(Sector), options),
    api.get(`${ads}/spots`, z.array(Spot), options),
  ]);
  return { campaigns, advertisers, sectors, spots };
}

// ---------- Changing who the station sells to: for who may edit the ads ----------

/** A client as it is sent: whole. What is not known of them is null. */
export interface AdvertiserBody {
  name: string;
  sectorId: string | null;
  reference: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  vatNumber: string | null;
  accountManager: string | null;
  notes: string | null;
}

/** A change to a client: what it leaves out stays. `archived` puts them away or brings them back. */
export type AdvertiserChange = Partial<AdvertiserBody> & { archived?: boolean };

const adsOf = (orgId: string): string => `/api/orgs/${encodeURIComponent(orgId)}/ads`;

export const makeAdvertiser = (api: Api, orgId: string, body: AdvertiserBody): Promise<Advertiser> =>
  api.send("POST", `${adsOf(orgId)}/advertisers`, body, Advertiser);

export const changeAdvertiser = (
  api: Api,
  orgId: string,
  advertiserId: string,
  change: AdvertiserChange,
): Promise<Advertiser> =>
  api.send("PATCH", `${adsOf(orgId)}/advertisers/${encodeURIComponent(advertiserId)}`, change, Advertiser);

/** A new sector: what the organisation calls a line of business, to keep its clients apart in a break. */
export const makeSector = (api: Api, orgId: string, name: string): Promise<Sector> =>
  api.send("POST", `${adsOf(orgId)}/sectors`, { name }, Sector);

/** Whose spot an item of the library is and who speaks it, as it is sent. */
export interface SpotBody {
  advertiserId: string;
  voice: string | null;
}

/**
 * Makes an item of the library a client's spot, or says anew whose it is and who speaks it.
 * Only a spot or a promo can be one, and a spot that a campaign names stays its client's.
 */
export const saveSpot = (api: Api, orgId: string, itemId: string, body: SpotBody): Promise<Spot> =>
  api.send("PUT", `${adsOf(orgId)}/spots/${encodeURIComponent(itemId)}`, body, Spot);

/** The item is nobody's spot any more; it stays in the library. Refused while a campaign names it. */
export const dropSpot = async (api: Api, orgId: string, itemId: string): Promise<void> => {
  await api.send("DELETE", `${adsOf(orgId)}/spots/${encodeURIComponent(itemId)}`, undefined, Anything);
};

// ---------- Booking and changing campaigns: for who may edit the ads and plan the stations' ----------

/**
 * A campaign as it is sent: whole. Saving replaces its spots and its rules with the ones sent;
 * a rule sent with its id stays that rule.
 */
export interface CampaignBody {
  advertiserId: string;
  name: string;
  reference: string | null;
  startsOn: string;
  endsOn: string;
  /** A cancelled campaign plays nothing from now on; what aired stays in the reports. */
  cancelled: boolean;
  separation: { advertiser: boolean; sector: boolean; voice: boolean };
  notes: string | null;
  spots: { itemId: string; share: number; startsOn: string | null; endsOn: string | null }[];
  rules: (Omit<CampaignRule, "id"> & { id?: string })[];
}

/** What planning did for a campaign at one of the stations it has a rule at. */
export const StationPlanning = z.object({
  stationId: z.string(),
  /** Its plays that stand in the station's breaks, from today on. */
  planned: z.number(),
  /** Plays that got no place, day by day: at most the first 200 lines. A reason this page does not know is still one. */
  unplaced: z.array(z.object({ day: Day, reason: z.string(), count: z.number() })),
  unplacedPlays: z.number(),
});
export type StationPlanning = z.infer<typeof StationPlanning>;

/** A campaign as a save answers: with what planning did at each of its stations. */
export const SavedCampaign = Campaign.extend({ planning: z.array(StationPlanning) });
export type SavedCampaign = z.infer<typeof SavedCampaign>;

export const bookCampaign = (api: Api, orgId: string, body: CampaignBody): Promise<SavedCampaign> =>
  api.send("POST", `${adsOf(orgId)}/campaigns`, body, SavedCampaign);

export const saveCampaign = (api: Api, orgId: string, campaignId: string, body: CampaignBody): Promise<SavedCampaign> =>
  api.send("PUT", `${adsOf(orgId)}/campaigns/${encodeURIComponent(campaignId)}`, body, SavedCampaign);

/** Removes a campaign that never aired. One whose spots have been on air is refused: it is cancelled. */
export const removeCampaign = async (api: Api, orgId: string, campaignId: string): Promise<void> => {
  await api.send("DELETE", `${adsOf(orgId)}/campaigns/${encodeURIComponent(campaignId)}`, undefined, Anything);
};
