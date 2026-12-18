import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { jsonBody, notFound, queryParams, refused } from "../http.ts";
import {
  idParam,
  requireAtStation,
  requireMember,
  requireStation,
  requireUser,
  type StationEnv,
} from "../principal.ts";
import { AlertsQuery, RecipientsBody } from "../schemas-monitoring.ts";
import {
  acknowledgeAlert,
  findAlert,
  listAlerts,
  monitoringOverview,
  readRecipients,
  writeRecipients,
} from "../services/monitoring.ts";
import { langOf } from "../language.ts";

/**
 * `/api/orgs/:orgId/stations/:stationId/monitoring`: what is wrong at the station, and who hears
 * about it. Anyone who may see the station sees its alerts. Saying "I have seen it" needs
 * `alerts.acknowledge`; who is told is set with `monitoring.manage`.
 *
 * Nothing here looks at a box or a feed: the watch does (`../watch.ts`), and these routes read
 * what it wrote.
 */
export const monitoringRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      return c.json(
        await deps.db.withOrg(orgId, (tx) =>
          monitoringOverview(tx, orgId, station, deps.now(), langOf(c.req.header("accept-language"))),
        ),
      );
    })

    .get("/alerts", queryParams(AlertsQuery), async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const query = c.req.valid("query");
      return c.json(
        await deps.db.withOrg(orgId, (tx) =>
          listAlerts(tx, orgId, station, query, deps.now(), langOf(c.req.header("accept-language"))),
        ),
      );
    })

    .get("/alerts/:alertId", async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const alertId = idParam(c, "alertId", "alert");
      const found = await deps.db.withOrg(orgId, (tx) =>
        findAlert(tx, orgId, station, alertId, deps.now(), langOf(c.req.header("accept-language"))),
      );
      if (found === null) throw notFound();
      return c.json(found);
    })

    .post("/alerts/:alertId/acknowledge", async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "alerts.acknowledge", station.id);
      const alertId = idParam(c, "alertId", "alert");
      const seen = await deps.db.withOrg(principal.orgId, (tx) =>
        acknowledgeAlert(
          tx,
          principal.orgId,
          station,
          principal,
          alertId,
          deps.now(),
          langOf(c.req.header("accept-language")),
        ),
      );
      if (seen === null) throw notFound();
      return c.json(seen);
    })

    .get("/recipients", async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "monitoring.manage", station.id);
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => readRecipients(tx, principal.orgId, station.id)));
    })

    .put("/recipients", jsonBody(RecipientsBody), async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "monitoring.manage", station.id);
      const { recipients } = c.req.valid("json");
      const change = await deps.db.withOrg(principal.orgId, (tx) =>
        writeRecipients(tx, principal.orgId, station.id, principal, recipients),
      );
      if (change.outcome === "not_at_station") {
        throw refused("not_at_station", "Only someone who can see this station can hear about its alerts.");
      }
      return c.json(change.value);
    });
