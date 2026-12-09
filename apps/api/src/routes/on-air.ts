import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { onAir } from "../services/on-air.ts";

/**
 * `/api/orgs/:orgId/stations/:stationId/on-air`: what the station plays now, what is expected
 * next and how the hour went so far. Anyone who may see the station may read it.
 *
 * It is what the box on air said, set against the hour's plan: nothing here is taken to have
 * played because its time has come.
 */
export const onAirRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => onAir(tx, orgId, station, deps.now())));
    });
