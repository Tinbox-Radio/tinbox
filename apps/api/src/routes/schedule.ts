import type { Tx } from "@tinbox/db";
import { Hono, type Context } from "hono";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, invalid, jsonBody, notFound, queryParams } from "../http.ts";
import {
  idParam,
  requireAtStation,
  requireMember,
  requireStation,
  requireUser,
  type StationContext,
  type StationEnv,
} from "../principal.ts";
import { EntryPatch, GenerateBody, RegenerateBody, ScheduleQuery } from "../schemas-programming.ts";
import { changeEntry, generateSchedule, readHour, readSchedule, regenerateHour } from "../services/schedule.ts";

const started = () => conflict("hour_started", "This hour is on air or over, so its schedule stays as it is.");

/** Runs a change to the schedule in one transaction, for someone who may programme the station. */
function change<T>(
  deps: AppDeps,
  c: Context<StationEnv>,
  work: (tx: Tx, orgId: string, station: StationContext, userId: string) => Promise<T>,
): Promise<T> {
  const principal = c.get("principal");
  const station = c.get("station");
  requireAtStation(principal, "programming.edit", station.id);
  return deps.db.withOrg(principal.orgId, (tx) => work(tx, principal.orgId, station, principal.userId));
}

/**
 * `/api/orgs/:orgId/stations/:stationId/schedule`: what the station plays, hour by hour. Anyone
 * who may see the station may read it; `programming.edit` generates and changes it. An hour that
 * has started is never changed here: what is on air belongs to the box.
 */
export const scheduleRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", queryParams(ScheduleQuery), async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      const { from, days } = c.req.valid("query");
      return c.json(await deps.db.withOrg(orgId, (tx) => readSchedule(tx, orgId, stationId, from, days)));
    })
    .post("/generate", jsonBody(GenerateBody), async (c) => {
      const body = c.req.valid("json");
      const result = await change(deps, c, async (tx, orgId, station, userId) => {
        const done = await generateSchedule(tx, orgId, station, body, deps.now());
        await writeAudit(tx, {
          orgId,
          stationId: station.id,
          actor: { kind: "user", id: userId },
          action: "schedule.generate",
          entityType: "schedule",
          entityId: station.id,
          after: { ...body, ...done },
        });
        return done;
      });
      return c.json(result);
    })
    .get("/hours/:hourId", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      const hourId = idParam(c, "hourId", "scheduleHour");
      const found = await deps.db.withOrg(orgId, (tx) => readHour(tx, orgId, stationId, hourId));
      if (!found) throw notFound();
      return c.json(found);
    })
    .post("/hours/:hourId/regenerate", jsonBody(RegenerateBody), async (c) => {
      const hourId = idParam(c, "hourId", "scheduleHour");
      const body = c.req.valid("json");
      const found = await change(deps, c, async (tx, orgId, station, userId) => {
        const outcome = await regenerateHour(tx, orgId, station, hourId, body.allowMissingAudio, deps.now());
        if (outcome !== "done") return outcome;
        await writeAudit(tx, {
          orgId,
          stationId: station.id,
          actor: { kind: "user", id: userId },
          action: "schedule_hour.regenerate",
          entityType: "schedule_hour",
          entityId: hourId,
        });
        return readHour(tx, orgId, station.id, hourId);
      });
      if (found === "started") throw started();
      if (found === "not_found" || found === null) throw notFound();
      return c.json(found);
    })
    .patch("/entries/:entryId", jsonBody(EntryPatch), async (c) => {
      const entryId = idParam(c, "entryId", "scheduleEntry");
      const body = c.req.valid("json");
      const found = await change(deps, c, async (tx, orgId, station, userId) => {
        const done = await changeEntry(tx, orgId, station.id, entryId, body, deps.now());
        if (done.outcome !== "done") return done.outcome;
        await writeAudit(tx, {
          orgId,
          stationId: station.id,
          actor: { kind: "user", id: userId },
          action: "schedule_entry.update",
          entityType: "schedule_entry",
          entityId: entryId,
          before: done.before,
          after: done.after,
        });
        return readHour(tx, orgId, station.id, done.hourId);
      });
      if (found === "started") throw started();
      if (found === "not_found" || found === null) throw notFound();
      if (found === "not_an_item") {
        throw invalid([{ path: "", message: "Only an item's place can be changed or locked." }]);
      }
      if (found === "item_unavailable") {
        throw invalid([{ path: "itemId", message: "This item is not in the library or has no known length." }]);
      }
      return c.json(found);
    });
