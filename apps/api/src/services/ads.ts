import { daysBetween, type Unplaced } from "@tinbox/ads";
import { nameKey, newId, type Tx } from "@tinbox/db";
import {
  adPlacement,
  advertiser,
  campaign,
  campaignRule,
  campaignRuleBreakType,
  campaignSpot,
  item,
  sector,
  spot,
  station,
  type RulePosition,
  type RuleSpread,
} from "@tinbox/db/schema";
import { wallTime } from "@tinbox/scheduler";
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { z } from "zod";
import type { AdvertiserPatch, CAMPAIGN_STATUSES, CampaignBody, NewAdvertiser, SpotBody } from "../schemas-ads.ts";
import { itemLengths } from "./item-length.ts";
import { replanAds } from "./schedule.ts";

/**
 * Advertisers, their spots and their campaigns. They belong to the organisation: the stations of
 * a group share them, and a campaign says per station what it asks for.
 */

export interface Change<T> {
  before: T;
  after: T;
}

export interface SectorJson {
  id: string;
  name: string;
}

export async function listSectors(tx: Tx, orgId: string): Promise<SectorJson[]> {
  return tx
    .select({ id: sector.id, name: sector.name })
    .from(sector)
    .where(eq(sector.orgId, orgId))
    .orderBy(asc(sector.nameKey));
}

export async function createSector(tx: Tx, orgId: string, name: string, now: Date): Promise<SectorJson> {
  const id = newId("sector");
  await tx.insert(sector).values({ id, orgId, name, nameKey: nameKey(name), createdAt: now });
  return { id, name };
}

export async function renameSector(
  tx: Tx,
  orgId: string,
  sectorId: string,
  name: string,
): Promise<Change<SectorJson> | null> {
  const where = and(eq(sector.orgId, orgId), eq(sector.id, sectorId));
  const [before] = await tx.select({ id: sector.id, name: sector.name }).from(sector).where(where).for("update");
  if (!before) return null;
  await tx
    .update(sector)
    .set({ name, nameKey: nameKey(name) })
    .where(where);
  return { before, after: { id: sectorId, name } };
}

export async function deleteSector(tx: Tx, orgId: string, sectorId: string): Promise<SectorJson | null> {
  const [gone] = await tx
    .delete(sector)
    .where(and(eq(sector.orgId, orgId), eq(sector.id, sectorId)))
    .returning({ id: sector.id, name: sector.name });
  return gone ?? null;
}

/** A field of a patch: what was sent, or what stood when it was left out. */
const keep = <T>(sent: T | undefined, held: T): T => (sent === undefined ? held : sent);

type AdvertiserRow = typeof advertiser.$inferSelect;

export interface AdvertiserJson {
  id: string;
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
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

const advertiserJson = (row: AdvertiserRow): AdvertiserJson => ({
  id: row.id,
  name: row.name,
  sectorId: row.sectorId,
  reference: row.reference,
  contactName: row.contactName,
  email: row.email,
  phone: row.phone,
  address: row.address,
  vatNumber: row.vatNumber,
  accountManager: row.accountManager,
  notes: row.notes,
  archived: row.archivedAt !== null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export async function listAdvertisers(tx: Tx, orgId: string, withArchived: boolean): Promise<AdvertiserJson[]> {
  const rows = await tx
    .select()
    .from(advertiser)
    .where(and(eq(advertiser.orgId, orgId), withArchived ? undefined : isNull(advertiser.archivedAt)))
    .orderBy(asc(advertiser.nameKey));
  return rows.map(advertiserJson);
}

export async function readAdvertiser(tx: Tx, orgId: string, advertiserId: string): Promise<AdvertiserJson | null> {
  const [row] = await tx
    .select()
    .from(advertiser)
    .where(and(eq(advertiser.orgId, orgId), eq(advertiser.id, advertiserId)));
  return row ? advertiserJson(row) : null;
}

export async function createAdvertiser(
  tx: Tx,
  orgId: string,
  body: z.output<typeof NewAdvertiser>,
  now: Date,
): Promise<AdvertiserJson> {
  const [row] = await tx
    .insert(advertiser)
    .values({ id: newId("advertiser"), orgId, ...body, nameKey: nameKey(body.name), createdAt: now, updatedAt: now })
    .returning();
  if (!row) throw new Error("insert returned no row");
  return advertiserJson(row);
}

export async function updateAdvertiser(
  tx: Tx,
  orgId: string,
  advertiserId: string,
  body: z.output<typeof AdvertiserPatch>,
  now: Date,
): Promise<Change<AdvertiserJson> | null> {
  const where = and(eq(advertiser.orgId, orgId), eq(advertiser.id, advertiserId));
  const [before] = await tx.select().from(advertiser).where(where).for("update");
  if (!before) return null;
  const name = body.name ?? before.name;
  const [after] = await tx
    .update(advertiser)
    .set({
      name,
      nameKey: nameKey(name),
      sectorId: keep(body.sectorId, before.sectorId),
      reference: keep(body.reference, before.reference),
      contactName: keep(body.contactName, before.contactName),
      email: keep(body.email, before.email),
      phone: keep(body.phone, before.phone),
      address: keep(body.address, before.address),
      vatNumber: keep(body.vatNumber, before.vatNumber),
      accountManager: keep(body.accountManager, before.accountManager),
      notes: keep(body.notes, before.notes),
      archivedAt: body.archived === undefined ? before.archivedAt : body.archived ? (before.archivedAt ?? now) : null,
      updatedAt: now,
    })
    .where(where)
    .returning();
  return after ? { before: advertiserJson(before), after: advertiserJson(after) } : null;
}

export async function deleteAdvertiser(tx: Tx, orgId: string, advertiserId: string): Promise<AdvertiserJson | null> {
  const [gone] = await tx
    .delete(advertiser)
    .where(and(eq(advertiser.orgId, orgId), eq(advertiser.id, advertiserId)))
    .returning();
  return gone ? advertiserJson(gone) : null;
}

export interface SpotJson {
  itemId: string;
  advertiserId: string;
  voice: string | null;
  title: string;
  /** The code an ad planner knows the spot by. */
  code: string | null;
  /** Its time on air; null while neither cue points nor audio say, or when its file cannot play. */
  durationMs: number | null;
  hasAudio: boolean;
  archived: boolean;
}

/** The spots of the organisation, or of one advertiser, by title. */
export async function listSpots(
  tx: Tx,
  orgId: string,
  filter: { advertiserId?: string | undefined; itemId?: string | undefined },
): Promise<SpotJson[]> {
  const rows = await tx
    .select({
      itemId: spot.itemId,
      advertiserId: spot.advertiserId,
      voice: spot.voice,
      title: item.title,
      code: item.code,
      mediaFileId: item.mediaFileId,
      archivedAt: item.archivedAt,
    })
    .from(spot)
    .innerJoin(item, and(eq(item.orgId, spot.orgId), eq(item.id, spot.itemId)))
    .where(
      and(
        eq(spot.orgId, orgId),
        filter.advertiserId === undefined ? undefined : eq(spot.advertiserId, filter.advertiserId),
        filter.itemId === undefined ? undefined : eq(spot.itemId, filter.itemId),
      ),
    )
    .orderBy(asc(item.titleKey), asc(item.id));
  const lengths = await itemLengths(
    tx,
    orgId,
    rows.map((row) => row.itemId),
  );
  return rows.map((row) => ({
    itemId: row.itemId,
    advertiserId: row.advertiserId,
    voice: row.voice,
    title: row.title,
    code: row.code,
    durationMs: lengths.get(row.itemId) ?? null,
    hasAudio: row.mediaFileId !== null,
    archived: row.archivedAt !== null,
  }));
}

export type SpotChange =
  | { outcome: "done"; before: SpotJson | null; after: SpotJson }
  | { outcome: "not_found" | "not_a_spot" | "in_a_campaign" };

/**
 * Makes a library item an advertiser's spot, or changes whose it is and who speaks it. A spot
 * that a campaign plays stays its advertiser's: the campaign would play another client's spot.
 */
export async function putSpot(
  tx: Tx,
  orgId: string,
  itemId: string,
  body: z.output<typeof SpotBody>,
  now: Date,
): Promise<SpotChange> {
  const [found] = await tx
    .select({ kind: item.kind })
    .from(item)
    .where(and(eq(item.orgId, orgId), eq(item.id, itemId)))
    .for("update");
  if (!found) return { outcome: "not_found" };
  // Music and jingles are not sold; a promo is the station advertising itself.
  if (found.kind !== "spot" && found.kind !== "promo") return { outcome: "not_a_spot" };
  const [before] = await listSpots(tx, orgId, { itemId });
  if (before && before.advertiserId !== body.advertiserId) {
    const [held] = await tx
      .select({ campaignId: campaignSpot.campaignId })
      .from(campaignSpot)
      .where(and(eq(campaignSpot.orgId, orgId), eq(campaignSpot.itemId, itemId)))
      .limit(1);
    if (held) return { outcome: "in_a_campaign" };
  }
  const voiceKey = body.voice === null ? null : nameKey(body.voice);
  const voice = voiceKey === null || voiceKey === "" ? null : body.voice;
  const values = { advertiserId: body.advertiserId, voice, voiceKey: voice === null ? null : voiceKey };
  await tx
    .insert(spot)
    .values({ orgId, itemId, ...values, createdAt: now })
    .onConflictDoUpdate({ target: spot.itemId, set: values });
  const [after] = await listSpots(tx, orgId, { itemId });
  if (!after) throw new Error("the spot was not stored");
  return { outcome: "done", before: before ?? null, after };
}

export async function deleteSpot(tx: Tx, orgId: string, itemId: string): Promise<SpotJson | null> {
  const [before] = await listSpots(tx, orgId, { itemId });
  if (!before) return null;
  await tx.delete(spot).where(and(eq(spot.orgId, orgId), eq(spot.itemId, itemId)));
  return before;
}

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

type CampaignRow = typeof campaign.$inferSelect;
type RuleRow = typeof campaignRule.$inferSelect;
type Body = z.output<typeof CampaignBody>;
type WeeksJson = Body["rules"][number]["weeks"];

export interface RuleJson {
  id: string;
  stationId: string;
  playsPerDay: number[];
  hours: string;
  /** The break types it may play in; null for any. */
  breakTypeIds: string[] | null;
  position: RulePosition;
  spread: RuleSpread;
  weeks: WeeksJson;
}

export interface CampaignJson {
  id: string;
  advertiserId: string;
  name: string;
  reference: string | null;
  startsOn: string;
  endsOn: string;
  /** Follows from the dates and the day; only a cancellation is recorded. */
  status: CampaignStatus;
  cancelledAt: string | null;
  separation: { advertiser: boolean; sector: boolean; voice: boolean };
  notes: string | null;
  spots: { itemId: string; share: number; startsOn: string | null; endsOn: string | null }[];
  rules: RuleJson[];
  createdAt: string;
  updatedAt: string;
}

export function campaignStatus(
  row: { startsOn: string; endsOn: string; cancelled: boolean },
  today: string,
): CampaignStatus {
  if (row.cancelled) return "cancelled";
  if (today < row.startsOn) return "planned";
  return today > row.endsOn ? "finished" : "running";
}

/** Today's date at the organisation: on the wall of its first station, or in UTC when it has none. */
export async function orgToday(tx: Tx, orgId: string, now: Date): Promise<string> {
  const [first] = await tx
    .select({ timezone: station.timezone })
    .from(station)
    .where(eq(station.orgId, orgId))
    .orderBy(asc(station.id))
    .limit(1);
  return first ? wallTime(now.getTime(), first.timezone).day : now.toISOString().slice(0, 10);
}

const weeksJson = (row: RuleRow): WeeksJson =>
  row.weeks === "cycle"
    ? { kind: "cycle", length: row.cycleLength ?? 2, week: row.cycleWeek ?? 1 }
    : { kind: row.weeks };

async function campaignsJson(tx: Tx, orgId: string, rows: readonly CampaignRow[], today: string) {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const spots = await tx
    .select()
    .from(campaignSpot)
    .where(and(eq(campaignSpot.orgId, orgId), inArray(campaignSpot.campaignId, ids)))
    .orderBy(asc(campaignSpot.itemId));
  const rules = await tx
    .select()
    .from(campaignRule)
    .where(and(eq(campaignRule.orgId, orgId), inArray(campaignRule.campaignId, ids)))
    .orderBy(asc(campaignRule.id));
  const types =
    rules.length === 0
      ? []
      : await tx
          .select({ ruleId: campaignRuleBreakType.ruleId, breakTypeId: campaignRuleBreakType.breakTypeId })
          .from(campaignRuleBreakType)
          .where(
            and(
              eq(campaignRuleBreakType.orgId, orgId),
              inArray(
                campaignRuleBreakType.ruleId,
                rules.map((rule) => rule.id),
              ),
            ),
          )
          .orderBy(asc(campaignRuleBreakType.breakTypeId));
  const typesOf = new Map<string, string[]>();
  for (const row of types) {
    const list = typesOf.get(row.ruleId) ?? [];
    list.push(row.breakTypeId);
    typesOf.set(row.ruleId, list);
  }
  return rows.map((row): CampaignJson => ({
    id: row.id,
    advertiserId: row.advertiserId,
    name: row.name,
    reference: row.reference,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    status: campaignStatus({ ...row, cancelled: row.cancelledAt !== null }, today),
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    separation: { advertiser: row.separateAdvertiser, sector: row.separateSector, voice: row.separateVoice },
    notes: row.notes,
    spots: spots
      .filter((held) => held.campaignId === row.id)
      .map((held) => ({ itemId: held.itemId, share: held.share, startsOn: held.startsOn, endsOn: held.endsOn })),
    rules: rules
      .filter((rule) => rule.campaignId === row.id)
      .map((rule) => ({
        id: rule.id,
        stationId: rule.stationId,
        playsPerDay: rule.playsPerDay,
        hours: rule.hours,
        breakTypeIds: typesOf.get(rule.id) ?? null,
        position: rule.position,
        spread: rule.spread,
        weeks: weeksJson(rule),
      })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function listCampaigns(
  tx: Tx,
  orgId: string,
  filter: { advertiserId?: string | undefined; status?: CampaignStatus | undefined },
  now: Date,
): Promise<CampaignJson[]> {
  const rows = await tx
    .select()
    .from(campaign)
    .where(
      and(
        eq(campaign.orgId, orgId),
        filter.advertiserId === undefined ? undefined : eq(campaign.advertiserId, filter.advertiserId),
      ),
    )
    .orderBy(asc(campaign.startsOn), asc(campaign.id));
  const all = await campaignsJson(tx, orgId, rows, await orgToday(tx, orgId, now));
  return filter.status === undefined ? all : all.filter((entry) => entry.status === filter.status);
}

export async function readCampaign(tx: Tx, orgId: string, campaignId: string, now: Date): Promise<CampaignJson | null> {
  const rows = await tx
    .select()
    .from(campaign)
    .where(and(eq(campaign.orgId, orgId), eq(campaign.id, campaignId)));
  const [found] = await campaignsJson(tx, orgId, rows, await orgToday(tx, orgId, now));
  return found ?? null;
}

export type CampaignProblem =
  /** A spot of the campaign is not a spot of its advertiser. */
  | { outcome: "not_the_advertisers_spot"; itemId: string }
  /** A rule's id that is not a rule of this campaign, or that names another station than it did. */
  | { outcome: "not_a_rule_of_this_campaign"; ruleId: string };

const ruleValues = (rule: Body["rules"][number]) => ({
  playsPerDay: rule.playsPerDay,
  hours: rule.hours,
  position: rule.position,
  spread: rule.spread,
  weeks: rule.weeks.kind,
  cycleLength: rule.weeks.kind === "cycle" ? rule.weeks.length : null,
  cycleWeek: rule.weeks.kind === "cycle" ? rule.weeks.week : null,
});

/** Stores a campaign's own fields, spots and rules as the body has them. */
async function writeCampaign(
  tx: Tx,
  orgId: string,
  campaignId: string,
  body: Body,
  before: CampaignRow | null,
  now: Date,
): Promise<CampaignProblem | null> {
  if (body.spots.length > 0) {
    const owned = await tx
      .select({ itemId: spot.itemId })
      .from(spot)
      .where(
        and(
          eq(spot.orgId, orgId),
          eq(spot.advertiserId, body.advertiserId),
          inArray(
            spot.itemId,
            body.spots.map((held) => held.itemId),
          ),
        ),
      );
    const known = new Set(owned.map((row) => row.itemId));
    const stray = body.spots.find((held) => !known.has(held.itemId));
    if (stray) return { outcome: "not_the_advertisers_spot", itemId: stray.itemId };
  }
  const existing = before
    ? await tx
        .select({ id: campaignRule.id, stationId: campaignRule.stationId })
        .from(campaignRule)
        .where(and(eq(campaignRule.orgId, orgId), eq(campaignRule.campaignId, campaignId)))
    : [];
  const stationOf = new Map(existing.map((rule) => [rule.id, rule.stationId]));
  for (const rule of body.rules) {
    if (rule.id !== undefined && stationOf.get(rule.id) !== rule.stationId) {
      return { outcome: "not_a_rule_of_this_campaign", ruleId: rule.id };
    }
  }

  const values = {
    advertiserId: body.advertiserId,
    name: body.name,
    reference: body.reference,
    startsOn: body.startsOn,
    endsOn: body.endsOn,
    cancelledAt: body.cancelled ? (before?.cancelledAt ?? now) : null,
    separateAdvertiser: body.separation.advertiser,
    separateSector: body.separation.sector,
    separateVoice: body.separation.voice,
    notes: body.notes,
    updatedAt: now,
  };
  if (before) await tx.update(campaign).set(values).where(eq(campaign.id, campaignId));
  else await tx.insert(campaign).values({ id: campaignId, orgId, ...values, createdAt: now });

  await tx.delete(campaignSpot).where(and(eq(campaignSpot.orgId, orgId), eq(campaignSpot.campaignId, campaignId)));
  if (body.spots.length > 0) {
    await tx.insert(campaignSpot).values(body.spots.map((held) => ({ orgId, campaignId, ...held })));
  }

  const sent = new Set(body.rules.flatMap((rule) => (rule.id === undefined ? [] : [rule.id])));
  const dropped = existing.filter((rule) => !sent.has(rule.id)).map((rule) => rule.id);
  if (dropped.length > 0) {
    await tx.delete(campaignRule).where(and(eq(campaignRule.orgId, orgId), inArray(campaignRule.id, dropped)));
  }
  for (const rule of body.rules) {
    const ruleId = rule.id ?? newId("campaignRule");
    if (rule.id === undefined) {
      // oxlint-disable-next-line no-await-in-loop
      await tx
        .insert(campaignRule)
        .values({ id: ruleId, orgId, campaignId, stationId: rule.stationId, ...ruleValues(rule), createdAt: now });
    } else {
      // oxlint-disable-next-line no-await-in-loop
      await tx
        .update(campaignRule)
        .set(ruleValues(rule))
        .where(and(eq(campaignRule.orgId, orgId), eq(campaignRule.id, ruleId)));
      // oxlint-disable-next-line no-await-in-loop
      await tx
        .delete(campaignRuleBreakType)
        .where(and(eq(campaignRuleBreakType.orgId, orgId), eq(campaignRuleBreakType.ruleId, ruleId)));
    }
    if (rule.breakTypeIds === null) continue;
    // oxlint-disable-next-line no-await-in-loop
    await tx.insert(campaignRuleBreakType).values(
      [...new Set(rule.breakTypeIds)].map((breakTypeId) => ({
        orgId,
        stationId: rule.stationId,
        ruleId,
        breakTypeId,
      })),
    );
  }
  return null;
}

/** What planning did for a campaign at one of its stations. */
export interface StationPlanning {
  stationId: string;
  /** Plays of the campaign standing in the station's breaks, from today on. */
  planned: number;
  /** Plays that got no place, day by day. At most the first 200 lines. */
  unplaced: (Unplaced & { day: string })[];
  unplacedPlays: number;
}

const UNPLACED_LINES = 200;

/**
 * Plans the ads again at every station the campaigns touch, over the days they run. Called after
 * anything that changes what a campaign asks for or who its spots keep out of a break.
 */
export async function replanCampaigns(
  tx: Tx,
  orgId: string,
  campaignIds: readonly string[],
  now: Date,
  also: { stationIds: readonly string[]; from: string; to: string } | null = null,
): Promise<StationPlanning[]> {
  const ids = [...new Set(campaignIds)];
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({ stationId: campaignRule.stationId, startsOn: campaign.startsOn, endsOn: campaign.endsOn })
          .from(campaignRule)
          .innerJoin(campaign, and(eq(campaign.orgId, campaignRule.orgId), eq(campaign.id, campaignRule.campaignId)))
          .where(and(eq(campaignRule.orgId, orgId), inArray(campaignRule.campaignId, ids)));
  const stationIds = new Set([...rows.map((row) => row.stationId), ...(also?.stationIds ?? [])]);
  if (stationIds.size === 0) return [];
  const starts = [...rows.map((row) => row.startsOn), ...(also ? [also.from] : [])].toSorted();
  const ends = [...rows.map((row) => row.endsOn), ...(also ? [also.to] : [])].toSorted();
  const from = starts[0];
  const to = ends.at(-1);
  if (from === undefined || to === undefined) return [];

  const stations = await tx
    .select({ id: station.id, timezone: station.timezone })
    .from(station)
    .where(and(eq(station.orgId, orgId), inArray(station.id, [...stationIds])))
    .orderBy(asc(station.id));
  const planning: StationPlanning[] = [];
  for (const found of stations) {
    // One station after the other: the transaction's connection takes one query at a time.
    // oxlint-disable-next-line no-await-in-loop
    const outcome = await replanAds(tx, orgId, found, { from, days: daysBetween(from, to) + 1 }, now);
    const mine = outcome.unplaced.filter((line) => ids.includes(line.campaignId));
    const today = wallTime(now.getTime(), found.timezone).day;
    // oxlint-disable-next-line no-await-in-loop
    const [counted] = await tx
      .select({ planned: sql<number>`count(*)::int` })
      .from(adPlacement)
      .where(
        and(
          eq(adPlacement.orgId, orgId),
          eq(adPlacement.stationId, found.id),
          ids.length === 0 ? sql`false` : inArray(adPlacement.campaignId, ids),
          gte(adPlacement.day, today),
        ),
      );
    planning.push({
      stationId: found.id,
      planned: counted?.planned ?? 0,
      unplaced: mine.slice(0, UNPLACED_LINES),
      unplacedPlays: mine.reduce((sum, line) => sum + line.count, 0),
    });
  }
  return planning;
}

export type CampaignSaved =
  | { outcome: "done"; before: CampaignJson | null; after: CampaignJson; planning: StationPlanning[] }
  | { outcome: "not_found" }
  | CampaignProblem;

export async function createCampaign(tx: Tx, orgId: string, body: Body, now: Date): Promise<CampaignSaved> {
  const campaignId = newId("campaign");
  const problem = await writeCampaign(tx, orgId, campaignId, body, null, now);
  if (problem) return problem;
  const after = await readCampaign(tx, orgId, campaignId, now);
  if (!after) throw new Error("the campaign was not stored");
  return { outcome: "done", before: null, after, planning: await replanCampaigns(tx, orgId, [campaignId], now) };
}

/** Replaces a campaign with the body: its fields, its spots and its rules. */
export async function replaceCampaign(
  tx: Tx,
  orgId: string,
  campaignId: string,
  body: Body,
  now: Date,
): Promise<CampaignSaved> {
  const [row] = await tx
    .select()
    .from(campaign)
    .where(and(eq(campaign.orgId, orgId), eq(campaign.id, campaignId)))
    .for("update");
  const before = row ? await readCampaign(tx, orgId, campaignId, now) : null;
  if (!row || !before) return { outcome: "not_found" };
  const problem = await writeCampaign(tx, orgId, campaignId, body, row, now);
  if (problem) return problem;
  const after = await readCampaign(tx, orgId, campaignId, now);
  if (!after) throw new Error("the campaign was not stored");
  // Also where it ran before: a station or days it left give their breaks back.
  const planning = await replanCampaigns(tx, orgId, [campaignId], now, {
    stationIds: before.rules.map((rule) => rule.stationId),
    from: before.startsOn,
    to: before.endsOn,
  });
  return { outcome: "done", before, after, planning };
}

export type CampaignRemoved = { outcome: "done"; before: CampaignJson } | { outcome: "not_found" | "has_aired" };

/**
 * Removes a campaign that never went on air, with everything planned for it. One that has aired
 * stays for the reports: cancel it instead.
 */
export async function deleteCampaign(tx: Tx, orgId: string, campaignId: string, now: Date): Promise<CampaignRemoved> {
  const where = and(eq(campaign.orgId, orgId), eq(campaign.id, campaignId));
  const [row] = await tx.select().from(campaign).where(where).for("update");
  const before = row ? await readCampaign(tx, orgId, campaignId, now) : null;
  if (!row || !before) return { outcome: "not_found" };
  const [aired] = await tx
    .select({ id: adPlacement.id })
    .from(adPlacement)
    .where(
      and(eq(adPlacement.orgId, orgId), eq(adPlacement.campaignId, campaignId), lte(adPlacement.hourStartsAt, now)),
    )
    .limit(1);
  if (aired) return { outcome: "has_aired" };
  // Cancelled first, so that planning again takes its spots out of the breaks and the schedule.
  await tx.update(campaign).set({ cancelledAt: now }).where(where);
  await replanCampaigns(tx, orgId, [campaignId], now);
  await tx.delete(adPlacement).where(and(eq(adPlacement.orgId, orgId), eq(adPlacement.campaignId, campaignId)));
  await tx.delete(campaign).where(where);
  return { outcome: "done", before };
}

/** The campaigns whose plan depends on these advertisers or spots and that have not ended. */
export async function campaignsUsing(
  tx: Tx,
  orgId: string,
  by: { advertiserId: string } | { itemId: string },
  now: Date,
): Promise<string[]> {
  const today = await orgToday(tx, orgId, now);
  const live = and(eq(campaign.orgId, orgId), isNull(campaign.cancelledAt), gte(campaign.endsOn, today));
  if ("advertiserId" in by) {
    const rows = await tx
      .select({ id: campaign.id })
      .from(campaign)
      .where(and(live, eq(campaign.advertiserId, by.advertiserId)));
    return rows.map((row) => row.id);
  }
  const rows = await tx
    .select({ id: campaign.id })
    .from(campaign)
    .innerJoin(campaignSpot, and(eq(campaignSpot.orgId, campaign.orgId), eq(campaignSpot.campaignId, campaign.id)))
    .where(and(live, eq(campaignSpot.itemId, by.itemId)));
  return rows.map((row) => row.id);
}
