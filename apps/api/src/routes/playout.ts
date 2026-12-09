import { addDays, isDay, wallTime } from "@tinbox/scheduler";
import { Hono } from "hono";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { invalid, jsonBody, notFound } from "../http.ts";
import { requireAtStation, requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { PlayoutSettingsBody } from "../schemas-playout.ts";
import {
  PLAYOUT_DAYS,
  publishDays,
  readSettings,
  saveSettings,
  stationStock,
  storedDay,
  type PublishedDay,
} from "../services/playout.ts";

/** A day in the overview: how its log stands, without the log itself. */
const dayJson = (day: PublishedDay) => ({
  date: day.date,
  version: day.version,
  builtAt: day.builtAt,
  entries: day.log.entries.length,
  files: day.files.length,
  problems: day.problems,
});

/**
 * `/api/orgs/:orgId/stations/:stationId/playout`: what the station's boxes are given to play.
 * Anyone who may see the station may read it; the settings are programming (`programming.edit`).
 *
 * Reading makes the day logs again from the schedule as it stands, so what is shown here is what
 * a box gets when it asks next.
 */
export const playoutRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const stock = await deps.db.withOrg(orgId, (tx) => stationStock(tx, orgId, station, deps.now()));
      return c.json({
        settings: stock.settings,
        days: stock.days.map(dayJson),
        emergency: { clips: stock.emergency.clips.length, itemIds: stock.emergency.clips.map((clip) => clip.itemId) },
        editions: stock.editions.editions.map((edition) => ({
          feedId: edition.feedId,
          editionId: edition.editionId,
          receivedAt: edition.receivedAt,
        })),
        files: {
          count: stock.files.length,
          bytes: stock.files.reduce((sum, file) => sum + file.sizeBytes, 0),
        },
      });
    })
    .get("/settings", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => readSettings(tx, orgId, stationId)));
    })
    .put("/settings", jsonBody(PlayoutSettingsBody), async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "programming.edit", station.id);
      const body = c.req.valid("json");
      const done = await deps.db.withOrg(principal.orgId, async (tx) => {
        const change = await saveSettings(tx, principal.orgId, station.id, body, deps.now());
        if (change.outcome !== "done") return change;
        await writeAudit(tx, {
          orgId: principal.orgId,
          stationId: station.id,
          actor: { kind: "user", id: principal.userId },
          action: "station_playout.update",
          entityType: "station_playout",
          entityId: station.id,
          before: change.before,
          after: change.after,
        });
        return change;
      });
      if (done.outcome === "unknown_category") {
        throw invalid([{ path: "emergencyCategoryId", message: "This category is not in the library." }]);
      }
      return c.json(done.after);
    })
    .get("/days/:day", async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const day = c.req.param("day");
      if (!isDay(day)) throw notFound();
      const now = deps.now();
      const today = wallTime(now.getTime(), station.timezone).day;
      // The days a box holds, and yesterday, are made again; any other day is as it was last made.
      const live = day >= addDays(today, -1) && day < addDays(today, PLAYOUT_DAYS);
      const found = await deps.db.withOrg(orgId, async (tx) => {
        if (!live) return storedDay(tx, orgId, station.id, day);
        const [made] = await publishDays(tx, orgId, station, day, 1, now);
        return made ?? null;
      });
      if (!found) throw notFound();
      return c.json(found);
    });
