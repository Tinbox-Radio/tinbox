import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { conflict, notFound } from "../http.ts";
import { requireMember, requireStation, requireUser, type StationEnv } from "../principal.ts";
import { listenLive, liveBoxOf, liveOf } from "../services/live.ts";

const waitAWhile = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * `/api/orgs/:orgId/stations/:stationId/live`: listening to the station as its box on air plays
 * it, for anyone who may see the station. `GET /` says whose sound it would be and whether it
 * comes now; `GET /sound` is that sound, as one MP3 stream for as long as the box sends it (ten
 * minutes at most: the player asks again).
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

    .get("/sound", async (c) => {
      const { orgId } = c.get("principal");
      const onAir = await liveBoxOf(deps.db, orgId, c.get("station").id, deps.now());
      if (onAir === null) throw notFound();
      const sound = await listenLive({ db: deps.db, now: deps.now, wait: deps.wait ?? waitAWhile }, orgId, onAir.id);
      if (sound === null) throw conflict("box_silent", "The box on air sends no sound.");
      return new Response(sound, {
        headers: {
          "content-type": "audio/mpeg",
          "cache-control": "no-store",
          // Nothing between here and the listener should hold the sound back to gather more.
          "x-accel-buffering": "no",
        },
      });
    });
