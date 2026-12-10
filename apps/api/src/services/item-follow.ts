import type { Tx } from "@tinbox/db";
import { adPlacement, breakType, feed, scheduleEntry, scheduleHour, station } from "@tinbox/db/schema";
import { and, asc, eq, gt, or } from "drizzle-orm";
import { campaignsUsing, replanCampaigns } from "./ads.ts";
import { loadProgramme, lockSchedule } from "./programme.ts";
import { syncBreaks, syncBreaksFrom, syncFeedEntries, syncItemEntries } from "./schedule.ts";

/**
 * An item belongs to the organisation and plays at its stations. When it plays differently than
 * it did (another file, other cue points, put away or brought back), what the stations planned
 * with it is brought in line here, in the transaction of the change:
 *
 * - the campaigns that play it as a spot are planned again wherever they play: a spot that got
 *   its length is planned at last, one that is put away gives its plays to the campaign's others;
 * - the hours to come that have it as an entry take its length as it is now;
 * - the breaks that hold it, and the breaks of a type it opens or closes, take theirs;
 * - so do the bulletins of a feed it opens or closes.
 *
 * Hours that have started stay as they are. An item nothing plans costs five small questions.
 */
export async function followItem(tx: Tx, orgId: string, itemId: string, now: Date): Promise<void> {
  const placedAt = () =>
    tx
      .select({ stationId: adPlacement.stationId, hourStartsAt: adPlacement.hourStartsAt })
      .from(adPlacement)
      .where(and(eq(adPlacement.orgId, orgId), eq(adPlacement.itemId, itemId), gt(adPlacement.hourStartsAt, now)));

  const [entered] = await tx
    .select({ id: scheduleEntry.id })
    .from(scheduleEntry)
    .innerJoin(
      scheduleHour,
      and(eq(scheduleHour.orgId, scheduleEntry.orgId), eq(scheduleHour.id, scheduleEntry.hourId)),
    )
    .where(
      and(
        eq(scheduleEntry.orgId, orgId),
        eq(scheduleEntry.kind, "item"),
        eq(scheduleEntry.itemId, itemId),
        gt(scheduleHour.startsAt, now),
      ),
    )
    .limit(1);
  const tunes = await tx
    .selectDistinct({ stationId: breakType.stationId })
    .from(breakType)
    .where(and(eq(breakType.orgId, orgId), or(eq(breakType.openItemId, itemId), eq(breakType.closeItemId, itemId))));
  const bulletins = await tx
    .select({ id: feed.id, stationId: feed.stationId })
    .from(feed)
    .where(and(eq(feed.orgId, orgId), or(eq(feed.introItemId, itemId), eq(feed.outroItemId, itemId))));
  const campaignIds = await campaignsUsing(tx, orgId, { itemId }, now);
  const before = await placedAt();
  if (
    entered === undefined &&
    tunes.length === 0 &&
    bulletins.length === 0 &&
    campaignIds.length === 0 &&
    before.length === 0
  ) {
    return;
  }

  // One change at a time to what a station plans. Every station of the organisation is locked,
  // always in the same order, so two changes never wait for each other.
  const stations = await tx
    .select({ id: station.id })
    .from(station)
    .where(eq(station.orgId, orgId))
    .orderBy(asc(station.id));
  for (const { id } of stations) {
    // oxlint-disable-next-line no-await-in-loop
    await lockSchedule(tx, id);
  }

  await replanCampaigns(tx, orgId, campaignIds, now);
  await syncItemEntries(tx, orgId, itemId, now);

  // Planning brought the hours it changed in line. A break that kept its spots has another
  // length all the same when one of them does, and so has every break of a type whose tune does.
  const hours = new Map<string, Set<number>>();
  for (const row of await placedAt()) {
    const list = hours.get(row.stationId) ?? new Set<number>();
    list.add(row.hourStartsAt.getTime());
    hours.set(row.stationId, list);
  }
  const withTune = new Set(tunes.map((row) => row.stationId));
  for (const { id } of stations) {
    const feeds = bulletins.filter((row) => row.stationId === id);
    if (!withTune.has(id) && !hours.has(id) && feeds.length === 0) continue;
    // One station after the other: the transaction's connection takes one query at a time.
    // oxlint-disable-next-line no-await-in-loop
    const programme = await loadProgramme(tx, orgId, id);
    if (withTune.has(id)) {
      // oxlint-disable-next-line no-await-in-loop
      await syncBreaksFrom(tx, orgId, id, programme, now);
    } else if (hours.has(id)) {
      // oxlint-disable-next-line no-await-in-loop
      await syncBreaks(tx, orgId, id, hours.get(id) ?? [], programme, now);
    }
    for (const row of feeds) {
      // oxlint-disable-next-line no-await-in-loop
      await syncFeedEntries(tx, orgId, id, row.id, programme, now);
    }
  }
}
