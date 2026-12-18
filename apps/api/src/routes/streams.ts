import { isUniqueViolation } from "@tinbox/db";
import { checkStream, type StreamDeps } from "@tinbox/monitoring/probe";
import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { conflict, jsonBody, notFound } from "../http.ts";
import {
  idParam,
  requireAtStation,
  requireMember,
  requireStation,
  requireUser,
  type StationEnv,
} from "../principal.ts";
import { NewStreamBody, StreamChangeBody } from "../schemas-streams.ts";
import {
  createStream,
  listStreams,
  MOST_STREAMS,
  readStream,
  updateStream,
  type StreamChange,
  type StreamView,
} from "../services/streams.ts";
import { langOf } from "../language.ts";

/** Nobody needs a stream listened to more often than this by hand; it is someone else's server. */
const CHECK_AGAIN_AFTER_MS = 10_000;

function done(change: StreamChange): StreamView {
  if (change.outcome === "not_found") throw notFound();
  if (change.outcome === "too_many") {
    throw conflict("too_many", `A station has at most ${MOST_STREAMS} streams that are listened to.`);
  }
  return change.view;
}

/** A name another of the station's streams has becomes its answer; anything else is thrown on. */
async function named<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("name_taken", "Another stream of this station has this name.");
    throw error;
  }
}

/**
 * `/api/orgs/:orgId/stations/:stationId/streams`: the station's public streams, which Tinbox
 * listens to from outside. Anyone who may see the station sees them and how they stand; adding,
 * changing, archiving and "listen now" need `monitoring.manage`.
 */
export const streamsRoutes = (deps: AppDeps) => {
  const streamDeps: StreamDeps = {
    db: deps.db,
    now: deps.now,
    listen: deps.listenStream,
    analyzer: deps.bulletins.analyzer,
    scratch: deps.bulletins.scratch,
  };

  return (
    new Hono<StationEnv>()
      .use(requireUser(deps.auth))
      .use(requireMember(deps.db))
      .use(requireStation(deps.db))

      .get("/", async (c) => {
        const { orgId } = c.get("principal");
        const station = c.get("station");
        const streams = await deps.db.withOrg(orgId, (tx) =>
          listStreams(tx, orgId, station.id, deps.now(), langOf(c.req.header("accept-language"))),
        );
        return c.json({ streams });
      })

      .post("/", jsonBody(NewStreamBody), async (c) => {
        const principal = c.get("principal");
        const station = c.get("station");
        requireAtStation(principal, "monitoring.manage", station.id);
        const body = c.req.valid("json");
        const made = await named(() =>
          deps.db.withOrg(principal.orgId, (tx) =>
            createStream(
              tx,
              principal.orgId,
              station.id,
              principal,
              body,
              deps.now(),
              langOf(c.req.header("accept-language")),
            ),
          ),
        );
        return c.json(done(made), 201);
      })

      .patch("/:streamId", jsonBody(StreamChangeBody), async (c) => {
        const principal = c.get("principal");
        const station = c.get("station");
        requireAtStation(principal, "monitoring.manage", station.id);
        const streamId = idParam(c, "streamId", "stream");
        const body = c.req.valid("json");
        const change = await named(() =>
          deps.db.withOrg(principal.orgId, (tx) =>
            updateStream(
              tx,
              principal.orgId,
              station.id,
              principal,
              streamId,
              body,
              deps.now(),
              langOf(c.req.header("accept-language")),
            ),
          ),
        );
        return c.json(done(change));
      })

      /** Listen now, without waiting for the stream's turn: for whoever just typed its address. */
      .post("/:streamId/check", async (c) => {
        const principal = c.get("principal");
        const station = c.get("station");
        requireAtStation(principal, "monitoring.manage", station.id);
        const { orgId } = principal;
        const streamId = idParam(c, "streamId", "stream");
        const read = () =>
          deps.db.withOrg(orgId, (tx) =>
            readStream(tx, orgId, station.id, streamId, deps.now(), langOf(c.req.header("accept-language"))),
          );
        const found = await read();
        if (!found) throw notFound();
        if (found.view.archived) throw conflict("archived", "This stream is archived, so it is not listened to.");
        if (found.checkedAt !== null && deps.now().getTime() - found.checkedAt.getTime() < CHECK_AGAIN_AFTER_MS) {
          throw conflict("too_soon", "The stream was listened to a moment ago. Try again in a few seconds.");
        }
        const result = await checkStream(streamDeps, orgId, streamId);
        if (!result) throw notFound();
        if (result.outcome === "skipped") {
          throw conflict("changed", "The stream was changed while it was listened to. Try again.");
        }
        const after = await read();
        if (!after) throw notFound();
        return c.json(after.view);
      })
  );
};
