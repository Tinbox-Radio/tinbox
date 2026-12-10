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
import { EntryAdd, EntryPatch, GenerateBody, RegenerateBody, ScheduleQuery } from "../schemas-programming.ts";
import {
  addEntry,
  changeEntry,
  generateSchedule,
  MAX_HOUR_ENTRIES,
  readHour,
  readSchedule,
  regenerateHour,
  removeEntry,
} from "../services/schedule.ts";

const started = () => conflict("hour_started", "This hour is on air or over, so its schedule stays as it is.");
const noSuchItem = () =>
  invalid([{ path: "itemId", message: "This item is not in the library or has no known length." }]);
const noSuchPlace = () => invalid([{ path: "after", message: "That is no other entry of this hour." }]);
const fixedStart = () =>
  conflict(
    "fixed_start",
    "This entry starts at a time the clock sets, so it stays where it is. Another item can be put in its place.",
  );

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
 * who may see the station may read it; `programming.edit` generates and changes it: an hour made
 * again, another item in an entry, an item added to an hour, moved in it or taken out. An hour
 * that has started is never changed here: what is on air belongs to the box.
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
    .post("/hours/:hourId/entries", jsonBody(EntryAdd), async (c) => {
      const hourId = idParam(c, "hourId", "scheduleHour");
      const body = c.req.valid("json");
      const found = await change(deps, c, async (tx, orgId, station, userId) => {
        const done = await addEntry(tx, orgId, station.id, hourId, body, deps.now());
        if (done.outcome !== "done") return done.outcome;
        await writeAudit(tx, {
          orgId,
          stationId: station.id,
          actor: { kind: "user", id: userId },
          action: "schedule_entry.create",
          entityType: "schedule_entry",
          entityId: done.after.id,
          after: done.after,
        });
        return readHour(tx, orgId, station.id, done.hourId);
      });
      if (found === "started") throw started();
      if (found === "not_found" || found === null) throw notFound();
      if (found === "item_unavailable") throw noSuchItem();
      if (found === "no_such_place") throw noSuchPlace();
      if (found === "hour_full") {
        throw conflict("hour_full", `This hour holds ${MAX_HOUR_ENTRIES} entries, and that is the most an hour takes.`);
      }
      return c.json(found, 201);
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
      if (found === "item_unavailable") throw noSuchItem();
      if (found === "no_such_place") throw noSuchPlace();
      if (found === "fixed_start") throw fixedStart();
      return c.json(found);
    })
    .delete("/entries/:entryId", async (c) => {
      const entryId = idParam(c, "entryId", "scheduleEntry");
      const found = await change(deps, c, async (tx, orgId, station, userId) => {
        const done = await removeEntry(tx, orgId, station.id, entryId, deps.now());
        if (done.outcome !== "done") return done.outcome;
        await writeAudit(tx, {
          orgId,
          stationId: station.id,
          actor: { kind: "user", id: userId },
          action: "schedule_entry.delete",
          entityType: "schedule_entry",
          entityId: entryId,
          before: done.before,
        });
        return readHour(tx, orgId, station.id, done.hourId);
      });
      if (found === "started") throw started();
      if (found === "not_found" || found === null) throw notFound();
      if (found === "not_an_item") {
        throw conflict(
          "not_an_item",
          "Only an item can be taken out of an hour. A bulletin and a break are filled by their own pages.",
        );
      }
      if (found === "fixed_start") throw fixedStart();
      return c.json(found);
    });
