import { inOrder, nameKey, newId, type Db, type Tx } from "@tinbox/db";
import {
  advertiser,
  auditLog,
  breakType,
  campaign,
  campaignRule,
  campaignRuleBreakType,
  campaignSpot,
  item,
  sector,
  spot,
  station,
} from "@tinbox/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { inImport, Links, Notes, readInChunks, tally, type NoteOf, type Tally } from "./links.ts";
import { mapSpots, type MappedCampaign, type MappedRule, type MappedSpots, type SpotsNoteCode } from "./spots-map.ts";
import type { SpotsExport } from "./spots-model.ts";

/**
 * Writes OnAir Spots' clients, commercials and campaigns into Tinbox, in one transaction: sectors,
 * advertisers, spots and campaigns into the organisation, the campaigns' rules into one station.
 * The library and the station's clocks are imported first: a commercial is a library item, found
 * by its code, and a rule plays in the break types the clocks' ad blocks became.
 *
 * Running it again changes only what changed in Spots. Until the station has switched, Spots is
 * the master for a client's name, number and sector, for whose spot a commercial is, for a
 * campaign's name, days, cancellation, spots and rules at this station, and for what a break of
 * its ad blocks' break types may hold. Left alone: everything
 * else about a client, a spot's voice, a campaign's separation and notes, rules a person added,
 * and the placements, which planning makes.
 */

/** The `source` of the import links: Spots' ids are its own, not Caliope OnAir's. */
export const SPOTS_SOURCE = "onair-spots";

export type SpotsNote = NoteOf<
  | SpotsNoteCode
  /** A commercial whose code no library item has: its audio left the library. */
  | "spot_not_in_library"
  /** Several library items have the code; the import takes one that can still play. */
  | "code_on_several_items"
  /** The library item with the code is a song or a jingle: not made a spot. */
  | "item_not_a_spot"
  /** An ad block of Spots that is no break type of the station: the rule plays in its other blocks, or not at all. */
  | "block_without_break_type"
  /** The tune Spots plays before or after every block has no library item: the breaks get no such jingle. */
  | "tune_not_in_library"
>;

/** What planning made of the days the import changed. */
export interface SpotsPlanning {
  /** Spots standing in the station's breaks over those days. */
  placed: number;
  /** Plays that found no place. */
  unplacedPlays: number;
}

export interface SpotsReport {
  /** True when nothing was written: the report says what would happen. */
  dryRun: boolean;
  sectors: Tally;
  /** `archived`: imported earlier, and Spots no longer has the client. */
  advertisers: Tally & { archived: number };
  /** `missing`: commercials that are not in the library. */
  spots: Tally & { missing: number };
  /** `cancelled`: imported earlier, and Spots no longer has the campaign. */
  campaigns: Tally & { cancelled: number };
  /** Break types that took other limits (most spots, longest) from Spots' ad blocks. */
  breakLimits: number;
  /** Break types without jingles that got the tunes Spots plays before and after every block. */
  breakJingles: number;
  /** The days whose ads the import changed, and what planning made of them; null when none did. */
  planning: ({ from: string; to: string } & Partial<SpotsPlanning>) | null;
  notes: SpotsNote[];
}

export interface SpotsOptions {
  now: Date;
  /** Do everything, report, then roll back. */
  dryRun?: boolean;
  /**
   * Break types for Spots' ad blocks by name, for a station whose clocks did not come from
   * Caliope: the block's minute to the name of one of the station's break types.
   */
  breakTypeNames?: ReadonlyMap<number, string>;
  /**
   * Plans the station's ads over the days the import changed, inside the import's transaction.
   * Without it the placements are stale until something else plans those days.
   */
  replan?: (tx: Tx, range: SpotsReplan) => Promise<SpotsPlanning>;
}

export interface SpotsReplan {
  /** The first and last day whose ads changed. */
  from: string;
  to: string;
  /** Break types got jingles: every scheduled hour to come has breaks of another length. */
  jingles: boolean;
}

type Notebook = Notes<SpotsNote["code"]>;

interface Context {
  tx: Tx;
  orgId: string;
  stationId: string;
  now: Date;
  links: Links;
  notes: Notebook;
  report: SpotsReport;
  /** Days before this one are over: a change to them changes no plan. */
  floor: string;
  /** The first and last day whose ads changed. */
  changed: { from: string; to: string } | null;
  /** A break type got jingles. */
  jingles: boolean;
}

const count = (target: Tally, found: unknown, same: boolean): void => {
  if (!found) target.created++;
  else if (same) target.unchanged++;
  else target.updated++;
};

/** Widens the days to plan again by the days of a campaign that changed. */
function touch(c: Context, startsOn: string, endsOn: string): void {
  if (endsOn < c.floor) return;
  const from = startsOn < c.floor ? c.floor : startsOn;
  c.changed = {
    from: c.changed && c.changed.from < from ? c.changed.from : from,
    to: c.changed && c.changed.to > endsOn ? c.changed.to : endsOn,
  };
}

/** A named row an import can take over: by its link first, then by its name. */
function finder<Row extends { id: string; nameKey: string }>(existing: readonly Row[]) {
  const byId = new Map(existing.map((row) => [row.id, row]));
  const byKey = new Map(existing.map((row) => [row.nameKey, row]));
  const claimed = new Set<string>();
  return (linkedId: string | undefined, key: string): Row | undefined => {
    const linked = byId.get(linkedId ?? "");
    const sameName = byKey.get(key);
    const found = linked ?? (sameName && !claimed.has(sameName.id) ? sameName : undefined);
    if (found) claimed.add(found.id);
    return found;
  };
}

async function importSectors(c: Context, mapped: MappedSpots): Promise<Map<number, string>> {
  const existing = await c.tx.select().from(sector).where(eq(sector.orgId, c.orgId));
  const find = finder(existing);
  const idOf = new Map<number, string>();
  const writes: (() => Promise<unknown>)[] = [];
  for (const source of mapped.sectors) {
    const key = nameKey(source.name);
    const found = find(c.links.get("sector", source.ref)?.entityId, key);
    const id = found?.id ?? newId("sector");
    idOf.set(source.ref, id);
    c.links.set("sector", source.ref, id);
    const same = found?.name === source.name;
    count(c.report.sectors, found, same);
    if (same) continue;
    writes.push(() =>
      found
        ? c.tx.update(sector).set({ name: source.name, nameKey: key }).where(eq(sector.id, id))
        : c.tx.insert(sector).values({ id, orgId: c.orgId, name: source.name, nameKey: key, createdAt: c.now }),
    );
  }
  await inOrder(writes);
  return idOf;
}

async function importAdvertisers(
  c: Context,
  mapped: MappedSpots,
  sectorOf: ReadonlyMap<number, string>,
): Promise<Map<number, string>> {
  const existing = await c.tx.select().from(advertiser).where(eq(advertiser.orgId, c.orgId));
  const find = finder(existing);
  const idOf = new Map<number, string>();
  const writes: (() => Promise<unknown>)[] = [];
  /** Clients whose sector changed: their campaigns' breaks may hold a competitor now. */
  const moved = new Set<number>();
  for (const source of mapped.advertisers) {
    const key = nameKey(source.name);
    const found = find(c.links.get("advertiser", source.ref)?.entityId, key);
    const id = found?.id ?? newId("advertiser");
    idOf.set(source.ref, id);
    c.links.set("advertiser", source.ref, id);
    const values = {
      name: source.name,
      nameKey: key,
      reference: source.reference,
      sectorId: source.sectorRef === null ? null : (sectorOf.get(source.sectorRef) ?? null),
    };
    const same =
      found !== undefined &&
      found.name === values.name &&
      found.reference === values.reference &&
      found.sectorId === values.sectorId &&
      found.archivedAt === null;
    count(c.report.advertisers, found, same);
    if (same) continue;
    if (found && found.sectorId !== values.sectorId) moved.add(source.ref);
    writes.push(() =>
      found
        ? c.tx
            .update(advertiser)
            .set({ ...values, archivedAt: null, updatedAt: c.now })
            .where(eq(advertiser.id, id))
        : c.tx.insert(advertiser).values({ ...values, id, orgId: c.orgId, createdAt: c.now, updatedAt: c.now }),
    );
  }
  for (const source of mapped.campaigns) {
    if (moved.has(source.advertiserRef) && !source.cancelled) touch(c, source.startsOn, source.endsOn);
  }

  const kept = new Set(idOf.values());
  const linked = c.links.entities("advertiser");
  const gone = existing.filter((row) => row.archivedAt === null && !kept.has(row.id) && linked.has(row.id));
  if (gone.length > 0) {
    c.report.advertisers.archived = gone.length;
    writes.push(() =>
      c.tx
        .update(advertiser)
        .set({ archivedAt: c.now, updatedAt: c.now })
        .where(
          and(
            eq(advertiser.orgId, c.orgId),
            inArray(
              advertiser.id,
              gone.map((row) => row.id),
            ),
          ),
        ),
    );
  }
  await inOrder(writes);
  return idOf;
}

/** A code as the daily file and the library both write it. */
const codeKey = (code: string): string => code.trim().toUpperCase();

/**
 * Makes the library items that Spots' commercials are the clients' spots. Returns the item of
 * each commercial that has one.
 */
async function importSpotRows(
  c: Context,
  mapped: MappedSpots,
  advertiserOf: ReadonlyMap<number, string>,
): Promise<Map<number, string>> {
  const codes = [...new Set(mapped.spots.map((source) => codeKey(source.code)))].filter((code) => code !== "");
  const found = await readInChunks(codes, (part) =>
    c.tx
      .select({
        id: item.id,
        code: item.code,
        kind: item.kind,
        archivedAt: item.archivedAt,
        mediaFileId: item.mediaFileId,
      })
      .from(item)
      .where(and(eq(item.orgId, c.orgId), inArray(sql`upper(btrim(${item.code}))`, part)))
      .orderBy(item.id),
  );
  // Of several items with one code: one that is not archived, then one with audio, then the oldest.
  const rank = (row: (typeof found)[number]): number =>
    (row.archivedAt === null ? 0 : 2) + (row.mediaFileId === null ? 1 : 0);
  const byCode = new Map<string, (typeof found)[number]>();
  const several = new Set<string>();
  for (const row of found) {
    const key = codeKey(row.code ?? "");
    const known = byCode.get(key);
    if (known) several.add(key);
    if (!known || rank(row) < rank(known)) byCode.set(key, row);
  }
  for (const code of several) c.notes.add("code_on_several_items", code);

  const itemIds = [...byCode.values()].map((row) => row.id);
  const owners = await readInChunks(itemIds, (part) =>
    c.tx
      .select({ itemId: spot.itemId, advertiserId: spot.advertiserId })
      .from(spot)
      .where(and(eq(spot.orgId, c.orgId), inArray(spot.itemId, part))),
  );
  const existing = new Map(owners.map((row) => [row.itemId, row.advertiserId]));

  const itemOf = new Map<number, string>();
  const writes: (() => Promise<unknown>)[] = [];
  /** Clients who got or lost a spot: separation in their campaigns' breaks may change. */
  const moved = new Set<number>();
  for (const source of mapped.spots) {
    const row = byCode.get(codeKey(source.code));
    const advertiserId = advertiserOf.get(source.advertiserRef);
    if (!row || advertiserId === undefined) {
      c.report.spots.missing++;
      c.notes.add("spot_not_in_library", `${source.code} "${source.title}"`);
      continue;
    }
    if (row.kind !== "spot" && row.kind !== "promo") {
      c.notes.add("item_not_a_spot", `${source.code} "${source.title}"`);
      continue;
    }
    itemOf.set(source.ref, row.id);
    const owner = existing.get(row.id);
    count(c.report.spots, owner, owner === advertiserId);
    if (owner === advertiserId) continue;
    if (owner !== undefined) moved.add(source.advertiserRef);
    writes.push(() =>
      owner === undefined
        ? c.tx.insert(spot).values({ orgId: c.orgId, itemId: row.id, advertiserId, createdAt: c.now })
        : c.tx
            .update(spot)
            .set({ advertiserId })
            .where(and(eq(spot.orgId, c.orgId), eq(spot.itemId, row.id))),
    );
  }
  for (const source of mapped.campaigns) {
    if (moved.has(source.advertiserRef) && !source.cancelled) touch(c, source.startsOn, source.endsOn);
  }
  await inOrder(writes);
  return itemOf;
}

/** The larger of two limits, where none (null) is the largest. */
const widest = (a: number | null, b: number | null): number | null =>
  a === null || b === null ? null : Math.max(a, b);

/** The library item of each of Spots' tunes that has one: of several with the code, one that is live. */
async function tuneItems(c: Context, tunes: readonly string[]): Promise<Map<string, string>> {
  const itemOf = new Map<string, string>();
  const codes = [...new Set(tunes.map(codeKey))];
  if (codes.length === 0) return itemOf;
  const found = await c.tx
    .select({ id: item.id, code: item.code })
    .from(item)
    .where(and(eq(item.orgId, c.orgId), inArray(sql`upper(btrim(${item.code}))`, codes)))
    .orderBy(sql`${item.archivedAt} is not null`, item.id);
  for (const row of found) {
    const key = codeKey(row.code ?? "");
    if (!itemOf.has(key)) itemOf.set(key, row.id);
  }
  return itemOf;
}

/**
 * The station's break type for each of Spots' ad blocks, by the block's minute. A break type takes
 * the limits of its blocks: the most spots and the longest a block may be. One without jingles
 * takes the tunes Spots plays before and after every block; jingles it has are Tinbox's own.
 */
async function breakTypesOfBlocks(
  c: Context,
  source: SpotsExport,
  mapped: MappedSpots,
  names: ReadonlyMap<number, string>,
): Promise<Map<number, string>> {
  const types = await c.tx
    .select({
      id: breakType.id,
      nameKey: breakType.nameKey,
      maxSpots: breakType.maxSpots,
      maxMs: breakType.maxMs,
      openItemId: breakType.openItemId,
      closeItemId: breakType.closeItemId,
    })
    .from(breakType)
    .where(and(eq(breakType.orgId, c.orgId), eq(breakType.stationId, c.stationId), isNull(breakType.archivedAt)));
  const live = new Set(types.map((type) => type.id));
  const byName = new Map(types.map((type) => [type.nameKey, type.id]));
  // The clocks' ad blocks became break types when Caliope's clocks were imported.
  const fromClocks = await Links.load(c.tx, c.orgId, c.now);
  const typeOf = new Map<number, string>();
  const blocks = new Set(mapped.campaigns.flatMap((entry) => entry.rules.flatMap((rule) => rule.blocks)));
  for (const minute of [...blocks].toSorted((a, b) => a - b)) {
    const named = names.get(minute);
    const id = named === undefined ? fromClocks.get("break_type", minute)?.entityId : byName.get(nameKey(named));
    if (id !== undefined && live.has(id)) typeOf.set(minute, id);
    else c.notes.add("block_without_break_type", `the block at :${String(minute).padStart(2, "0")}`);
  }

  const limits = new Map<string, { maxSpots: number | null; maxMs: number | null }>();
  for (const block of source.blocks) {
    const id = typeOf.get(block.minute);
    if (id === undefined) continue;
    const known = limits.get(id);
    limits.set(id, {
      maxSpots: known ? widest(known.maxSpots, block.maxSpots) : block.maxSpots,
      maxMs: known ? widest(known.maxMs, block.maxMs) : block.maxMs,
    });
  }
  const { before, after } = source.tunes;
  const mappedTypes = new Set(typeOf.values());
  const tuneOf =
    mappedTypes.size > 0
      ? await tuneItems(
          c,
          [before, after].flatMap((tune) => tune ?? []),
        )
      : new Map();
  const jingleOf = (tune: string | null): string | null => {
    if (tune === null || mappedTypes.size === 0) return null;
    const found = tuneOf.get(codeKey(tune));
    if (found === undefined) c.notes.add("tune_not_in_library", tune);
    return found ?? null;
  };
  const open = jingleOf(before);
  const close = jingleOf(after);

  const writes: (() => Promise<unknown>)[] = [];
  let limited = false;
  for (const type of types) {
    if (!mappedTypes.has(type.id)) continue;
    const limit = limits.get(type.id);
    const newLimit = limit && (limit.maxSpots !== type.maxSpots || limit.maxMs !== type.maxMs) ? limit : null;
    const jingles = {
      ...(type.openItemId === null && open !== null ? { openItemId: open } : {}),
      ...(type.closeItemId === null && close !== null ? { closeItemId: close } : {}),
    };
    const newJingles = Object.keys(jingles).length > 0;
    if (!newLimit && !newJingles) continue;
    if (newLimit) c.report.breakLimits++;
    if (newJingles) c.report.breakJingles++;
    limited ||= newLimit !== null;
    c.jingles ||= newJingles;
    writes.push(() =>
      c.tx
        .update(breakType)
        .set({ ...newLimit, ...jingles, updatedAt: c.now })
        .where(eq(breakType.id, type.id)),
    );
  }
  if (limited || c.jingles) {
    // What a break may hold decides what fits, and a jingle makes it longer: every day to come
    // is planned again.
    const last = mapped.campaigns
      .filter((entry) => !entry.cancelled)
      .map((entry) => entry.endsOn)
      .toSorted()
      .at(-1);
    touch(c, c.floor, last !== undefined && last > c.floor ? last : c.floor);
  }
  await inOrder(writes);
  return typeOf;
}

interface RuleRow {
  id: string;
  campaignId: string;
  playsPerDay: number[];
  hours: string;
  position: MappedRule["position"];
  spread: "even" | "random" | "every_hour";
  weeks: "all" | "even" | "odd" | "cycle";
  breakTypeIds: string[];
}

const sameList = (a: readonly (string | number)[], b: readonly (string | number)[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** What makes two campaigns the same booking when no link says so. */
const identity = (advertiserId: string, name: string, startsOn: string, endsOn: string): string =>
  [advertiserId, nameKey(name), startsOn, endsOn].join("|");

async function importCampaigns(
  c: Context,
  mapped: MappedSpots,
  advertiserOf: ReadonlyMap<number, string>,
  itemOf: ReadonlyMap<number, string>,
  typeOf: ReadonlyMap<number, string>,
): Promise<void> {
  const existing = await c.tx.select().from(campaign).where(eq(campaign.orgId, c.orgId));
  const byId = new Map(existing.map((row) => [row.id, row]));
  const linkedBefore = c.links.entities("campaign");
  // A campaign the station already entered itself is taken over: same client, name and days.
  const unlinked = new Map<string, (typeof existing)[number]>();
  for (const row of existing) {
    if (!linkedBefore.has(row.id)) unlinked.set(identity(row.advertiserId, row.name, row.startsOn, row.endsOn), row);
  }

  const spotRows = await c.tx.select().from(campaignSpot).where(eq(campaignSpot.orgId, c.orgId));
  const spotsOf = new Map<string, (typeof spotRows)[number][]>();
  for (const row of spotRows) spotsOf.set(row.campaignId, [...(spotsOf.get(row.campaignId) ?? []), row]);

  const ruleRows = await c.tx
    .select()
    .from(campaignRule)
    .where(and(eq(campaignRule.orgId, c.orgId), eq(campaignRule.stationId, c.stationId)));
  const ruleTypes = await c.tx
    .select({ ruleId: campaignRuleBreakType.ruleId, breakTypeId: campaignRuleBreakType.breakTypeId })
    .from(campaignRuleBreakType)
    .where(and(eq(campaignRuleBreakType.orgId, c.orgId), eq(campaignRuleBreakType.stationId, c.stationId)));
  const typesOfRule = new Map<string, string[]>();
  for (const row of ruleTypes) typesOfRule.set(row.ruleId, [...(typesOfRule.get(row.ruleId) ?? []), row.breakTypeId]);
  const rules = new Map<string, RuleRow>(
    ruleRows.map((row) => [
      row.id,
      {
        id: row.id,
        campaignId: row.campaignId,
        playsPerDay: row.playsPerDay,
        hours: row.hours,
        position: row.position,
        spread: row.spread,
        weeks: row.weeks,
        breakTypeIds: (typesOfRule.get(row.id) ?? []).toSorted(),
      },
    ]),
  );
  const linkedRules = c.links.entities("campaign_rule");

  const writes: (() => Promise<unknown>)[] = [];
  const kept = new Set<string>();
  const keptRules = new Set<string>();

  const writeRules = (source: MappedCampaign, campaignId: string): boolean => {
    let changed = false;
    for (const rule of source.rules) {
      const breakTypeIds = [...new Set(rule.blocks.flatMap((minute) => typeOf.get(minute) ?? []))].toSorted();
      // None of its blocks is a break type here: without them the rule would play in every break.
      if (breakTypeIds.length === 0) continue;
      const linked = rules.get(c.links.get("campaign_rule", rule.ref)?.entityId ?? "");
      const found = linked?.campaignId === campaignId ? linked : undefined;
      const id = found?.id ?? newId("campaignRule");
      c.links.set("campaign_rule", rule.ref, id);
      keptRules.add(id);
      const values = {
        playsPerDay: rule.playsPerDay,
        hours: rule.hours,
        position: rule.position,
        spread: rule.spread,
        weeks: rule.weeks,
        cycleLength: null,
        cycleWeek: null,
      };
      const sameValues =
        found !== undefined &&
        sameList(found.playsPerDay, values.playsPerDay) &&
        found.hours === values.hours &&
        found.position === values.position &&
        found.spread === values.spread &&
        found.weeks === values.weeks;
      const sameTypes = found !== undefined && sameList(found.breakTypeIds, breakTypeIds);
      if (sameValues && sameTypes) continue;
      changed = true;
      if (!found) {
        writes.push(() =>
          c.tx
            .insert(campaignRule)
            .values({ ...values, id, orgId: c.orgId, campaignId, stationId: c.stationId, createdAt: c.now }),
        );
      } else if (!sameValues) {
        writes.push(() => c.tx.update(campaignRule).set(values).where(eq(campaignRule.id, id)));
      }
      if (!sameTypes) {
        if (found) {
          writes.push(() =>
            c.tx
              .delete(campaignRuleBreakType)
              .where(and(eq(campaignRuleBreakType.orgId, c.orgId), eq(campaignRuleBreakType.ruleId, id))),
          );
        }
        writes.push(() =>
          c.tx
            .insert(campaignRuleBreakType)
            .values(
              breakTypeIds.map((breakTypeId) => ({ orgId: c.orgId, stationId: c.stationId, ruleId: id, breakTypeId })),
            ),
        );
      }
    }
    return changed;
  };

  for (const source of mapped.campaigns) {
    const advertiserId = advertiserOf.get(source.advertiserRef);
    if (advertiserId === undefined) continue;
    const linked = byId.get(c.links.get("campaign", source.ref)?.entityId ?? "");
    const key = identity(advertiserId, source.name, source.startsOn, source.endsOn);
    const found = linked ?? unlinked.get(key);
    if (!linked && found) unlinked.delete(key);
    const id = found?.id ?? newId("campaign");
    kept.add(id);
    c.links.set("campaign", source.ref, id);

    const cancelledAt = source.cancelled ? (found?.cancelledAt ?? c.now) : null;
    const values = { advertiserId, name: source.name, startsOn: source.startsOn, endsOn: source.endsOn, cancelledAt };
    const sameValues =
      found !== undefined &&
      found.advertiserId === advertiserId &&
      found.name === source.name &&
      found.startsOn === source.startsOn &&
      found.endsOn === source.endsOn &&
      (found.cancelledAt === null) === (cancelledAt === null);
    if (!found) {
      writes.push(() =>
        c.tx.insert(campaign).values({
          ...values,
          id,
          orgId: c.orgId,
          separateVoice: source.voiceSeparation,
          createdAt: c.now,
          updatedAt: c.now,
        }),
      );
    } else if (!sameValues) {
      writes.push(() =>
        c.tx
          .update(campaign)
          .set({ ...values, updatedAt: c.now })
          .where(eq(campaign.id, id)),
      );
    }

    const wanted = source.spots
      .flatMap((entry) => {
        const itemId = itemOf.get(entry.commercialRef);
        return itemId === undefined
          ? []
          : [{ itemId, share: entry.share, startsOn: entry.startsOn, endsOn: entry.endsOn }];
      })
      .toSorted((a, b) => (a.itemId < b.itemId ? -1 : 1));
    const has = (spotsOf.get(id) ?? []).toSorted((a, b) => (a.itemId < b.itemId ? -1 : 1));
    const sameSpots =
      wanted.length === has.length &&
      wanted.every((entry, index) => {
        const other = has[index];
        return (
          other !== undefined &&
          other.itemId === entry.itemId &&
          other.share === entry.share &&
          other.startsOn === entry.startsOn &&
          other.endsOn === entry.endsOn
        );
      });
    if (!sameSpots) {
      if (has.length > 0) {
        writes.push(() =>
          c.tx.delete(campaignSpot).where(and(eq(campaignSpot.orgId, c.orgId), eq(campaignSpot.campaignId, id))),
        );
      }
      if (wanted.length > 0) {
        writes.push(() =>
          c.tx.insert(campaignSpot).values(wanted.map((entry) => ({ ...entry, orgId: c.orgId, campaignId: id }))),
        );
      }
    }

    const rulesChanged = writeRules(source, id);
    const same = sameValues && sameSpots && !rulesChanged;
    count(c.report.campaigns, found, same);
    if (same) continue;
    // What plays changed, unless the campaign was and stays cancelled.
    if (cancelledAt === null || (found !== undefined && found.cancelledAt === null)) {
      touch(c, source.startsOn, source.endsOn);
      if (found) touch(c, found.startsOn, found.endsOn);
    }
  }

  // Rules of this import that Spots no longer has, at campaigns it still has.
  const goneRules = [...rules.values()].filter(
    (row) => linkedRules.has(row.id) && !keptRules.has(row.id) && kept.has(row.campaignId),
  );
  if (goneRules.length > 0) {
    writes.push(() =>
      c.tx.delete(campaignRule).where(
        and(
          eq(campaignRule.orgId, c.orgId),
          inArray(
            campaignRule.id,
            goneRules.map((row) => row.id),
          ),
        ),
      ),
    );
    for (const row of goneRules) {
      const owner = byId.get(row.campaignId);
      if (owner && owner.cancelledAt === null) touch(c, owner.startsOn, owner.endsOn);
    }
  }

  // Campaigns of this import that Spots no longer has stop playing; what aired stays.
  const gone = existing.filter((row) => row.cancelledAt === null && !kept.has(row.id) && linkedBefore.has(row.id));
  if (gone.length > 0) {
    c.report.campaigns.cancelled = gone.length;
    writes.push(() =>
      c.tx
        .update(campaign)
        .set({ cancelledAt: c.now, updatedAt: c.now })
        .where(
          and(
            eq(campaign.orgId, c.orgId),
            inArray(
              campaign.id,
              gone.map((row) => row.id),
            ),
          ),
        ),
    );
    for (const row of gone) touch(c, row.startsOn, row.endsOn);
  }
  await inOrder(writes);
}

export async function importSpots(
  db: Db,
  orgId: string,
  stationId: string,
  source: SpotsExport,
  options: SpotsOptions,
): Promise<SpotsReport> {
  const dryRun = options.dryRun ?? false;
  return inImport(db, orgId, dryRun, async (tx) => {
    const [found] = await tx
      .select({ id: station.id })
      .from(station)
      .where(and(eq(station.orgId, orgId), eq(station.id, stationId)));
    if (!found) throw new Error(`The organisation has no station ${stationId}.`);

    const links = await Links.load(tx, orgId, options.now, SPOTS_SOURCE);
    // One Spots database plans one station: its rules are linked by Spots' ids alone.
    const linkedRules = [...links.entities("campaign_rule")];
    if (linkedRules.length > 0) {
      const elsewhere = await tx
        .select({ stationId: campaignRule.stationId })
        .from(campaignRule)
        .where(and(eq(campaignRule.orgId, orgId), inArray(campaignRule.id, linkedRules)));
      const other = elsewhere.find((row) => row.stationId !== stationId);
      if (other) throw new Error(`This OnAir Spots database was imported into station ${other.stationId} before.`);
    }

    const report: SpotsReport = {
      dryRun,
      sectors: tally(),
      advertisers: { ...tally(), archived: 0 },
      spots: { ...tally(), missing: 0 },
      campaigns: { ...tally(), cancelled: 0 },
      breakLimits: 0,
      breakJingles: 0,
      planning: null,
      notes: [],
    };
    const notes: Notebook = new Notes();
    const mapped = mapSpots(source);
    for (const note of mapped.notes) notes.add(note.code, note.example);
    // Two days back covers every time zone's "today".
    const floor = new Date(options.now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
    const c: Context = {
      tx,
      orgId,
      stationId,
      now: options.now,
      links,
      notes,
      report,
      floor,
      changed: null,
      jingles: false,
    };

    const sectorOf = await importSectors(c, mapped);
    const advertiserOf = await importAdvertisers(c, mapped, sectorOf);
    const itemOf = await importSpotRows(c, mapped, advertiserOf);
    const typeOf = await breakTypesOfBlocks(c, source, mapped, options.breakTypeNames ?? new Map());
    await importCampaigns(c, mapped, advertiserOf, itemOf, typeOf);
    await links.save(tx);

    if (c.changed) {
      const planned = options.replan ? await options.replan(tx, { ...c.changed, jingles: c.jingles }) : {};
      report.planning = { ...c.changed, ...planned };
    }
    report.notes = notes.list();
    await tx.insert(auditLog).values({
      orgId,
      stationId,
      at: options.now,
      actorKind: "system",
      actorId: `importer:${SPOTS_SOURCE}`,
      action: "ads.import",
      entityType: "station",
      entityId: stationId,
      after: report,
    });
    return report;
  });
}

const NOTE_TEXT: Record<SpotsNote["code"], string> = {
  campaign_without_client: "campaigns are booked for no client Spots still has: left out",
  campaign_of_several_clients: "campaigns are booked for several clients: given to the first",
  campaign_not_active: "campaigns were not approved in Spots: brought in as cancelled",
  campaign_without_rule: "campaigns never planned anything: brought in without a rule",
  rule_dates_differ: "campaigns ran on other days than their own: they take the days their rules ran",
  weeks_not_imported: "rules are for a week of the month or for named weeks: left out",
  position_not_imported: "rules ask for the third or fourth place in a block: any place",
  rule_without_block: "rules play in no ad block of Spots' clock: left out",
  spread_not_known: "rules spread their plays in a way the import does not know: spread evenly",
  spot_never_ran: "commercials were replaced before they could play: left out of their campaign",
  unknown_commercial: "commercials of campaigns are no longer in Spots",
  spot_of_several_clients: "commercials play for several clients: they are the first one's spot",
  spot_not_in_library: "commercials are not in the library: their campaigns come in without them",
  code_on_several_items: "codes are on several library items: the one that can still play is the spot",
  item_not_a_spot: "commercials are a song or a jingle in the library: not made a spot",
  block_without_break_type: "ad blocks of Spots are no break type of the station: rules cannot play there",
  tune_not_in_library: "tunes Spots plays around every block are not in the library: the breaks get no such jingle",
};

const line = (label: string, t: Tally, more = ""): string =>
  `${label}: ${t.created} new, ${t.updated} changed, ${t.unchanged} as they were${more}`;

/** The report as lines a person reads on a terminal. */
export function describeSpotsReport(report: SpotsReport): string {
  const lines = [
    report.dryRun ? "Dry run: nothing was written." : "Imported.",
    line("Sectors", report.sectors),
    line(
      "Advertisers",
      report.advertisers,
      report.advertisers.archived ? `, ${report.advertisers.archived} archived` : "",
    ),
    line("Spots", report.spots, report.spots.missing ? `, ${report.spots.missing} not in the library` : ""),
    line("Campaigns", report.campaigns, report.campaigns.cancelled ? `, ${report.campaigns.cancelled} cancelled` : ""),
  ];
  if (report.breakLimits > 0) {
    lines.push(`Break types that took their limits from Spots' ad blocks: ${report.breakLimits}.`);
  }
  if (report.breakJingles > 0) {
    lines.push(`Break types that took the tunes Spots plays around every block: ${report.breakJingles}.`);
  }
  if (report.planning === null) lines.push("No day's ads changed.");
  else if (report.planning.placed === undefined) {
    lines.push(`Ads changed from ${report.planning.from} to ${report.planning.to}: plan those days.`);
  } else {
    lines.push(
      `Planned ${report.planning.from} to ${report.planning.to}: ${report.planning.placed} spots in the breaks, ` +
        `${report.planning.unplacedPlays ?? 0} plays without a place.`,
    );
  }
  for (const note of report.notes) {
    lines.push(`Note: ${note.count} ${NOTE_TEXT[note.code]} (${note.examples.join("; ")}).`);
  }
  return lines.join("\n");
}
