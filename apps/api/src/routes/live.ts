import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { z } from "zod";
import { notFound, queryParams } from "../http.ts";
import { requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { liveBoxOf, liveOf, livePartsAfter } from "../services/live.ts";

/** The part a listener has last: the parts after it are what it is given. */
const Asked = z.object({ after: z.coerce.number().int().nonnegative().optional() });

/**
 * `/api/orgs/:orgId/stations/:stationId/live`: listening to the station as its box on air plays
 * it, for anyone who may see the station. `GET /` says whose sound it would be and whether it
 * comes now; `GET /parts?after=` is that sound a few parts at a time (MP3, as the box sent it),
 * with the part to ask after next in `x-live-last`, when the start of the sound played as the
 * box said it in `x-live-from` (a box that says so), and when its end came in, about when it
 * played, in `x-live-at`; or 204 while nothing new came. The player
 * asks every second; each ask keeps the box sending.
 */
export const liveRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", async (c) => {
      const { orgId } = c.get("principal");
      return c.json(await liveOf(deps.db, orgId, c.get("station").id, deps.now()));
    })

    .get("/parts", queryParams(Asked), async (c) => {
      const { orgId } = c.get("principal");
      const { after } = c.req.valid("query");
      const onAir = await liveBoxOf(deps.db, orgId, c.get("station").id, deps.now());
      if (onAir === null) throw notFound();
      const { sound, last, playedFrom, playedUntil } = await livePartsAfter(
        deps.db,
        orgId,
        onAir.id,
        after ?? null,
        deps.now(),
      );
      const headers = {
        "cache-control": "no-store",
        "x-live-last": last === null ? "" : String(last),
      };
      if (sound.length === 0) return new Response(null, { status: 204, headers });
      return new Response(sound, {
        headers: {
          ...headers,
          "content-type": "audio/mpeg",
          ...(playedFrom === null ? {} : { "x-live-from": playedFrom.toISOString() }),
          ...(playedUntil === null ? {} : { "x-live-at": playedUntil.toISOString() }),
        },
      });
    });
