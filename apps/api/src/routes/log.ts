import { isId } from "@tinbox/db";
import { addDays, wallTime } from "@tinbox/scheduler";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../deps.ts";
import { queryParams } from "../http.ts";
import { requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { Day } from "../schemas-programming.ts";
import { QUALITY_DAYS, qualityReport } from "../services/air-quality.ts";
import { playLog } from "../services/play-log.ts";
import { searchPlays } from "../services/play-search.ts";

const LogQuery = z.strictObject({ day: Day.optional() });

const QualityQuery = z.strictObject({
  /** The first day, a date on the station's clock; without one the report ends today. */
  from: Day.optional(),
  days: z.coerce.number().int().min(1).max(QUALITY_DAYS).default(7),
});

const SearchQuery = z
  .strictObject({
    /** Words from a title, an artist's name, a code or a feed's name. */
    q: z.string().trim().min(1).max(100).optional(),
    /** The plays of this one item. */
    itemId: z
      .string()
      .refine((value) => isId("item", value), "Not an id of the right kind.")
      .optional(),
    /** Days on the station's clock, both counted in. */
    from: Day.optional(),
    to: Day.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
  })
  .refine((query) => query.q !== undefined || query.itemId !== undefined, {
    path: ["q"],
    message: "Say what to look for: words, or an item.",
  })
  .refine((query) => query.from === undefined || query.to === undefined || query.from <= query.to, {
    path: ["to"],
    message: "The last day comes before the first.",
  });

/**
 * `/api/orgs/:orgId/stations/:stationId/log`: what went on air at the station, a day at a time
 * (`day`, a date on the station's clock; today without one). Anyone who may see the station may
 * read it. It names what played, never whose spot it was.
 *
 * `.../log/quality` is how the station sounded over a number of days (`from` and `days`, a week
 * that ends today without them): where the log has nothing, the emergency list, bulletins that
 * were old or missing, starts that came late, files that broke. For the same people.
 *
 * `.../log/search` is every time something aired, the newest first: `q` (words of a title, an
 * artist, a code or a feed's name) or `itemId`, between `from` and `to` when given, a page at a
 * time (`limit`, `offset`). For the same people, and as silent on whose spot a spot is.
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
    })

    .get("/search", queryParams(SearchQuery), async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const query = c.req.valid("query");
      const search = {
        q: query.q ?? null,
        itemId: query.itemId ?? null,
        from: query.from ?? null,
        to: query.to ?? null,
        limit: query.limit,
        offset: query.offset,
      };
      return c.json(await deps.db.withOrg(orgId, (tx) => searchPlays(tx, orgId, station, search, deps.now())));
    });
