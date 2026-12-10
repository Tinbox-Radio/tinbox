import { wallTime } from "@tinbox/scheduler";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../deps.ts";
import { queryParams } from "../http.ts";
import { requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { Day } from "../schemas-programming.ts";
import { playLog } from "../services/play-log.ts";

const LogQuery = z.strictObject({ day: Day.optional() });

/**
 * `/api/orgs/:orgId/stations/:stationId/log`: what went on air at the station, a day at a time
 * (`day`, a date on the station's clock; today without one). Anyone who may see the station may
 * read it. It names what played, never whose spot it was.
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
    });
