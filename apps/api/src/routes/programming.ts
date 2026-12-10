import { isForeignKeyViolation, isUniqueViolation, type Tx } from "@tinbox/db";
import { wallTime } from "@tinbox/scheduler";
import { Hono, type Context } from "hono";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, invalid, jsonBody, notFound, queryParams } from "../http.ts";
import { canAtStation } from "../permissions.ts";
import {
  idParam,
  requireAtStation,
  requireMember,
  requireStation,
  requireUser,
  type StationContext,
  type StationEnv,
} from "../principal.ts";
import { PLAN_AHEAD_DAYS } from "../schemas-ads.ts";
import {
  BreakTypePatch,
  ClockBody,
  Day,
  DayTemplateBody,
  FeedPatch,
  NewBreakType,
  NewFeed,
  PoolQuery,
  RulesBody,
  SpecialDayBody,
  WeekBody,
} from "../schemas-programming.ts";
import {
  createBreakType,
  createClock,
  createDayTemplate,
  createFeed,
  deleteBreakType,
  deleteClock,
  deleteDayTemplate,
  deleteFeed,
  deleteSpecialDay,
  listBreakTypes,
  listFeeds,
  listSpecialDays,
  putSpecialDay,
  readClock,
  readClocks,
  readDayTemplates,
  readRules,
  readWeek,
  replaceClock,
  replaceDayTemplate,
  updateBreakType,
  updateFeed,
  writeRules,
  writeWeek,
  type FeedJson,
} from "../services/programming.ts";
import { poolView, programmeView } from "../services/programme-view.ts";
import { loadProgramme } from "../services/programme.ts";
import { replanAds, syncBreaksFrom, syncFeedEntries } from "../services/schedule.ts";

/** What a change did, for the audit trail and the reply. */
interface Done<T> {
  entityId: string;
  before?: unknown;
  after?: unknown;
  value: T;
}

/** What decides which breaks an hour has, or what a break may hold. */
const MOVES_BREAKS = new Set(["clock", "break_type", "day_template", "week", "special_day"]);

/**
 * The ads follow the programme: hours without a schedule get their breaks from the clocks, so
 * the campaigns are planned again from today on. A break type also says which jingles play
 * around a break, so the hours that have a schedule are laid out again as well.
 */
async function afterBreaksMoved(
  tx: Tx,
  orgId: string,
  station: StationContext,
  entityType: string,
  now: Date,
): Promise<void> {
  const today = wallTime(now.getTime(), station.timezone).day;
  await replanAds(tx, orgId, station, { from: today, days: PLAN_AHEAD_DAYS + 1 }, now);
  if (entityType === "break_type") {
    await syncBreaksFrom(tx, orgId, station.id, await loadProgramme(tx, orgId, station.id), now);
  }
}

/** Is a bulletin of the feed planned with another length than it was? Its usual length and its tunes say. */
const plansAnotherLength = (before: FeedJson, after: FeedJson): boolean =>
  before.expectedMs !== after.expectedMs ||
  before.introItemId !== after.introItemId ||
  before.outroItemId !== after.outroItemId;

/**
 * Runs one change to a station's programming in a transaction with its audit entry. A name that
 * is taken answers 409; a reference to something that is not there answers 400 when saving and
 * 409 when removing (something still uses it).
 */
async function change<T>(
  deps: AppDeps,
  c: Context<StationEnv>,
  action: string,
  work: (tx: Tx, orgId: string, stationId: string) => Promise<Done<T> | null>,
): Promise<T> {
  const principal = c.get("principal");
  const station = c.get("station");
  const stationId = station.id;
  requireAtStation(principal, "programming.edit", stationId);
  const [entityType = action] = action.split(".");
  try {
    const done = await deps.db.withOrg(principal.orgId, async (tx) => {
      const result = await work(tx, principal.orgId, stationId);
      if (!result) return null;
      if (MOVES_BREAKS.has(entityType)) await afterBreaksMoved(tx, principal.orgId, station, entityType, deps.now());
      await writeAudit(tx, {
        orgId: principal.orgId,
        stationId,
        actor: { kind: "user", id: principal.userId },
        action,
        entityType,
        entityId: result.entityId,
        before: result.before,
        after: result.after,
      });
      return result;
    });
    if (!done) throw notFound();
    return done.value;
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("name_taken", "This name is in use already at this station.");
    if (isForeignKeyViolation(error)) {
      if (action.endsWith(".delete")) throw conflict("in_use", "Something still uses this, so it cannot be removed.");
      throw invalid([{ path: "", message: "Names something that does not exist at this station." }]);
    }
    throw error;
  }
}

function dayParam(c: Context<StationEnv>): string {
  const parsed = Day.safeParse(c.req.param("day"));
  if (!parsed.success) throw notFound();
  return parsed.data;
}

/**
 * Everything under `/api/orgs/:orgId/stations/:stationId` that says what the station sounds like:
 * clocks, the feeds and break types they place, day templates, the week, special days and rules.
 * Anyone who may see the station may read them; `programming.edit` changes them.
 */
export const programmingRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/programme", async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => programmeView(tx, orgId, station, deps.now())));
    })

    /** What a slot for `categories` (ids, with commas) would pick from: how many items, and how long one usually is. */
    .get("/programme/pool", queryParams(PoolQuery), async (c) => {
      const { orgId } = c.get("principal");
      const { categories } = c.req.valid("query");
      return c.json(await deps.db.withOrg(orgId, (tx) => poolView(tx, orgId, categories)));
    })

    .get("/clocks", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => readClocks(tx, orgId, stationId)));
    })
    .post("/clocks", jsonBody(ClockBody), async (c) => {
      const body = c.req.valid("json");
      const made = await change(deps, c, "clock.create", async (tx, orgId, stationId) => {
        const value = await createClock(tx, orgId, stationId, body, deps.now());
        return { entityId: value.id, after: value, value };
      });
      return c.json(made, 201);
    })
    .get("/clocks/:clockId", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      const clockId = idParam(c, "clockId", "clock");
      const found = await deps.db.withOrg(orgId, (tx) => readClock(tx, orgId, stationId, clockId));
      if (!found) throw notFound();
      return c.json(found);
    })
    .put("/clocks/:clockId", jsonBody(ClockBody), async (c) => {
      const clockId = idParam(c, "clockId", "clock");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "clock.update", async (tx, orgId, stationId) => {
        const done = await replaceClock(tx, orgId, stationId, clockId, body, deps.now());
        return done && { entityId: clockId, ...done, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/clocks/:clockId", async (c) => {
      const clockId = idParam(c, "clockId", "clock");
      await change(deps, c, "clock.delete", async (tx, orgId, stationId) => {
        const before = await deleteClock(tx, orgId, stationId, clockId);
        return before && { entityId: clockId, before, value: null };
      });
      return c.body(null, 204);
    })

    .get("/feeds", async (c) => {
      const principal = c.get("principal");
      const { id: stationId } = c.get("station");
      // Where a source is read from is for those who set it up.
      const full = canAtStation(principal, "programming.edit", stationId);
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => listFeeds(tx, principal.orgId, stationId, full)));
    })
    .post("/feeds", jsonBody(NewFeed), async (c) => {
      const body = c.req.valid("json");
      const made = await change(deps, c, "feed.create", async (tx, orgId, stationId) => {
        const value = await createFeed(tx, orgId, stationId, body, deps.now(), deps.bulletins.secrets);
        return { entityId: value.id, after: value, value };
      });
      return c.json(made, 201);
    })
    .patch("/feeds/:feedId", jsonBody(FeedPatch), async (c) => {
      const feedId = idParam(c, "feedId", "feed");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "feed.update", async (tx, orgId, stationId) => {
        const done = await updateFeed(tx, orgId, stationId, feedId, body, deps.now(), deps.bulletins.secrets);
        if (done && "issues" in done) throw invalid(done.issues);
        if (done && plansAnotherLength(done.before, done.after)) {
          // The hours to come were planned with the length the feed had: they take the new one.
          await syncFeedEntries(tx, orgId, stationId, feedId, await loadProgramme(tx, orgId, stationId), deps.now());
        }
        return done && { entityId: feedId, ...done, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/feeds/:feedId", async (c) => {
      const feedId = idParam(c, "feedId", "feed");
      await change(deps, c, "feed.delete", async (tx, orgId, stationId) => {
        const before = await deleteFeed(tx, orgId, stationId, feedId);
        return before && { entityId: feedId, before, value: null };
      });
      return c.body(null, 204);
    })

    .get("/break-types", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => listBreakTypes(tx, orgId, stationId)));
    })
    .post("/break-types", jsonBody(NewBreakType), async (c) => {
      const body = c.req.valid("json");
      const made = await change(deps, c, "break_type.create", async (tx, orgId, stationId) => {
        const value = await createBreakType(tx, orgId, stationId, body, deps.now());
        return { entityId: value.id, after: value, value };
      });
      return c.json(made, 201);
    })
    .patch("/break-types/:breakTypeId", jsonBody(BreakTypePatch), async (c) => {
      const breakTypeId = idParam(c, "breakTypeId", "breakType");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "break_type.update", async (tx, orgId, stationId) => {
        const done = await updateBreakType(tx, orgId, stationId, breakTypeId, body, deps.now());
        return done && { entityId: breakTypeId, ...done, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/break-types/:breakTypeId", async (c) => {
      const breakTypeId = idParam(c, "breakTypeId", "breakType");
      await change(deps, c, "break_type.delete", async (tx, orgId, stationId) => {
        const before = await deleteBreakType(tx, orgId, stationId, breakTypeId);
        return before && { entityId: breakTypeId, before, value: null };
      });
      return c.body(null, 204);
    })

    .get("/day-templates", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => readDayTemplates(tx, orgId, stationId)));
    })
    .post("/day-templates", jsonBody(DayTemplateBody), async (c) => {
      const body = c.req.valid("json");
      const made = await change(deps, c, "day_template.create", async (tx, orgId, stationId) => {
        const value = await createDayTemplate(tx, orgId, stationId, body, deps.now());
        return { entityId: value.id, after: value, value };
      });
      return c.json(made, 201);
    })
    .put("/day-templates/:templateId", jsonBody(DayTemplateBody), async (c) => {
      const templateId = idParam(c, "templateId", "dayTemplate");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "day_template.update", async (tx, orgId, stationId) => {
        const done = await replaceDayTemplate(tx, orgId, stationId, templateId, body, deps.now());
        return done && { entityId: templateId, ...done, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/day-templates/:templateId", async (c) => {
      const templateId = idParam(c, "templateId", "dayTemplate");
      const today = wallTime(deps.now().getTime(), c.get("station").timezone).day;
      await change(deps, c, "day_template.delete", async (tx, orgId, stationId) => {
        const before = await deleteDayTemplate(tx, orgId, stationId, templateId, today);
        return before && { entityId: templateId, before, value: null };
      });
      return c.body(null, 204);
    })

    .get("/week", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => readWeek(tx, orgId, stationId)));
    })
    .put("/week", jsonBody(WeekBody), async (c) => {
      const body = c.req.valid("json");
      const saved = await change(deps, c, "week.update", async (tx, orgId, stationId) => {
        const done = await writeWeek(tx, orgId, stationId, body.days);
        return { entityId: stationId, ...done, value: done.after };
      });
      return c.json(saved);
    })

    .get("/special-days", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => listSpecialDays(tx, orgId, stationId)));
    })
    .put("/special-days/:day", jsonBody(SpecialDayBody), async (c) => {
      const day = dayParam(c);
      const body = c.req.valid("json");
      const saved = await change(deps, c, "special_day.update", async (tx, orgId, stationId) => {
        const done = await putSpecialDay(tx, orgId, stationId, day, body.templateId);
        return { entityId: day, ...done, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/special-days/:day", async (c) => {
      const day = dayParam(c);
      await change(deps, c, "special_day.delete", async (tx, orgId, stationId) => {
        const before = await deleteSpecialDay(tx, orgId, stationId, day);
        return before && { entityId: day, before, value: null };
      });
      return c.body(null, 204);
    })

    .get("/rules", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => readRules(tx, orgId, stationId)));
    })
    .put("/rules", jsonBody(RulesBody), async (c) => {
      const body = c.req.valid("json");
      const saved = await change(deps, c, "rules.update", async (tx, orgId, stationId) => {
        const done = await writeRules(tx, orgId, stationId, body, deps.now());
        return { entityId: stationId, ...done, value: done.after };
      });
      return c.json(saved);
    });
