import { BOX_API_PREFIX } from "@tinbox/contract";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { AUTH_BASE_PATH } from "./auth.ts";
import type { AppDeps } from "./deps.ts";
import type { ErrorBody } from "./http.ts";
import { adsRoutes } from "./routes/ads.ts";
import { auditRoutes } from "./routes/audit.ts";
import { boxRoutes } from "./routes/box.ts";
import { boxesRoutes } from "./routes/boxes.ts";
import { bulletinRoutes } from "./routes/bulletins.ts";
import { invitationRoutes } from "./routes/invitations.ts";
import { libraryRoutes } from "./routes/library.ts";
import { logRoutes } from "./routes/log.ts";
import { meRoutes } from "./routes/me.ts";
import { onAirRoutes } from "./routes/on-air.ts";
import { monitoringRoutes } from "./routes/monitoring.ts";
import { devicesRoutes } from "./routes/devices.ts";
import { streamsRoutes } from "./routes/streams.ts";
import { orgRoutes } from "./routes/orgs.ts";
import { playoutRoutes } from "./routes/playout.ts";
import { programmingRoutes } from "./routes/programming.ts";
import { scheduleRoutes } from "./routes/schedule.ts";
import { stationAdsRoutes } from "./routes/station-ads.ts";

/**
 * The API as a plain Hono app with no I/O at import time, so tests call app.request() directly.
 * server.ts is the only file that listens.
 *
 * - `/api/auth/*`: sign-in, sign-out, sessions, password reset (Better Auth)
 * - `/api/invitations/:token`: the invitation link
 * - `/api/me`: the caller and their organisations
 * - `/api/orgs/:orgId/...`: everything that belongs to one organisation; `.../library` is its library,
 *   `.../ads` its advertisers and campaigns, `.../stations/:stationId/...` a station's programming,
 *   schedule, breaks, bulletins, playout, boxes, alerts, what it plays now, what it played and
 *   who changed what
 * - `/box/v1/...`: what the playout boxes themselves call (packages/contract)
 */
export function createApp(deps: AppDeps) {
  const app = new Hono()
    .use(secureHeaders())
    // A form posted from another site is refused. JSON from another site never gets this far:
    // the browser asks first (CORS), and this API allows no other origin.
    .use("/api/*", csrf({ origin: new URL(deps.publicUrl).origin }))
    .get("/health", (c) => c.json({ ok: true }))
    .on(["GET", "POST"], `${AUTH_BASE_PATH}/*`, (c) => deps.auth.handler(c.req.raw))
    .route("/api/invitations", invitationRoutes(deps))
    .route("/api/me", meRoutes(deps))
    .route("/api/orgs/:orgId/library", libraryRoutes(deps))
    .route("/api/orgs/:orgId/ads", adsRoutes(deps))
    // The more specific path first: each sub-app answers every path under its own, and its
    // checks should run once.
    .route("/api/orgs/:orgId/stations/:stationId/schedule", scheduleRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/ads", stationAdsRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/bulletins", bulletinRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/playout", playoutRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/boxes", boxesRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/monitoring", monitoringRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/streams", streamsRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/devices", devicesRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/on-air", onAirRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/log", logRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/audit", auditRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId", programmingRoutes(deps))
    .route("/api/orgs/:orgId", orgRoutes(deps))
    .route(BOX_API_PREFIX, boxRoutes(deps));

  app.notFound((c) => c.json({ error: { code: "not_found", message: "Not found." } } satisfies ErrorBody, 404));

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    // Never the error's own text: a failed query's message lists its parameters.
    deps.onError(error);
    return c.json(
      { error: { code: "internal", message: "Something went wrong on our side." } } satisfies ErrorBody,
      500,
    );
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
