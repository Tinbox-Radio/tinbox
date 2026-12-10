import { addDays, wallTime } from "@tinbox/scheduler";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../deps.ts";
import { queryParams } from "../http.ts";
import { requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { Day } from "../schemas-programming.ts";
import { QUALITY_DAYS, qualityReport } from "../services/air-quality.ts";
import { playLog } from "../services/play-log.ts";

const LogQuery = z.strictObject({ day: Day.optional() });

const QualityQuery = z.strictObject({
  /** The first day, a date on the station's clock; without one the report ends today. */
  from: Day.optional(),
  days: z.coerce.number().int().min(1).max(QUALITY_DAYS).default(7),
});

/**
 * `/api/orgs/:orgId/stations/:stationId/log`: what went on air at the station, a day at a time
 * (`day`, a date on the station's clock; today without one). Anyone who may see the station may
 * read it. It names what played, never whose spot it was.
 *
 * `.../log/quality` is how the station sounded over a number of days (`from` and `days`, a week
 * that ends today without them): where the log has nothing, the emergency list, bulletins that
 * were old or missing, starts that came late, files that broke. For the same people.
 */
export const logRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", queryParams(LogQuery), async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const now = deps.now();
      const day = c.req.valid("query").day ?? wallTime(now.getTime(), station.timezone).day;
      return c.json(await deps.db.withOrg(orgId, (tx) => playLog(tx, orgId, station, day, now)));
    })

    .get("/quality", queryParams(QualityQuery), async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const now = deps.now();
      const { from, days } = c.req.valid("query");
      const first = from ?? addDays(wallTime(now.getTime(), station.timezone).day, 1 - days);
      return c.json(await deps.db.withOrg(orgId, (tx) => qualityReport(tx, orgId, station, first, days, now)));
    });
