import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { queryParams } from "../http.ts";
import { requireAtStation, requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { StationAuditQuery } from "../schemas.ts";
import { readTrail } from "../services/audit-trail.ts";

/**
 * `/api/orgs/:orgId/stations/:stationId/audit`: who changed what at the station and when, the
 * newest first, a page at a time (`limit`, `before`), for who holds `audit.view` there. It can be
 * kept to one kind of thing or several (`entityType`, with commas between them), one thing
 * (`entityId`), what one person or box did (`actorId`) and what happened up to a moment (`until`).
 *
 * Only what was changed at the station is in it. What the organisation's stations share (the
 * library, the clients and their campaigns, who is a member) is in the organisation's own trail,
 * `/api/orgs/:orgId/audit`, which is its owners'.
 */
export const auditRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", queryParams(StationAuditQuery), async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "audit.view", station.id);
      const query = c.req.valid("query");
      return c.json(
        await deps.db.withOrg(principal.orgId, (tx) =>
          readTrail(tx, principal.orgId, { ...query, stationId: station.id }),
        ),
      );
    });
