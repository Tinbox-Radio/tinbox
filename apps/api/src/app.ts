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
import { GATE_API_PREFIX, gateRoutes } from "./routes/gate.ts";
import { invitationRoutes } from "./routes/invitations.ts";
import { libraryRoutes } from "./routes/library.ts";
import { logRoutes } from "./routes/log.ts";
import { meRoutes } from "./routes/me.ts";
import { liveRoutes } from "./routes/live.ts";
import { onAirRoutes } from "./routes/on-air.ts";
import { monitoringRoutes } from "./routes/monitoring.ts";
import { devicesRoutes } from "./routes/devices.ts";
import { streamsRoutes } from "./routes/streams.ts";
import { orgRoutes } from "./routes/orgs.ts";
import { playoutRoutes } from "./routes/playout.ts";
import { programmingRoutes } from "./routes/programming.ts";
import { scheduleRoutes } from "./routes/schedule.ts";
import { SITE_API_PREFIX, siteRoutes } from "./routes/site.ts";
import { stationAdsRoutes } from "./routes/station-ads.ts";
import { langOf } from "./language.ts";
import { inDutch, saidInDutch } from "./messages-nl.ts";

/**
 * What a browser may load and do on a page of Tinbox: only what comes from Tinbox's own
 * address. The web app is built with its scripts, styles and fonts as files of its own, so
 * nothing written into a page (a title, a name) can run as a script. Styles set from the app's
 * own code are allowed: the menus and dialogs place themselves that way. A page may also send
 * to the bucket that takes uploads directly (`uploads`), where there is one.
 */
export function contentSecurityPolicy(uploads?: string) {
  return {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", "blob:"],
    // A station's public stream plays from wherever the station has it, when its box cannot be listened to.
    mediaSrc: ["'self'", "blob:", "https:"],
    // The build writes its smallest font files into the style sheet itself (`data:`).
    fontSrc: ["'self'", "data:"],
    connectSrc: uploads === undefined ? ["'self'"] : ["'self'", uploads],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
  };
}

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
 * - `/gate/v1/...`: what the gate calls, the machine boxes keep a tunnel to (services/access.ts)
 * - `/site/v1/...`: what the public website sends (`apps/www`): its waitlist form
 * - every other address: the web app's files and its page, where `deps.pages` hands them out
 */
export function createApp(deps: AppDeps) {
  const app = new Hono()
    .use(secureHeaders({ contentSecurityPolicy: contentSecurityPolicy(deps.uploads?.origin), xFrameOptions: "DENY" }))
    // A form posted from another site is refused. JSON from another site never gets this far:
    // the browser asks first (CORS), and this API allows no other origin.
    .use("/api/*", csrf({ origin: new URL(deps.publicUrl).origin }))
    .get("/health", (c) => c.json(deps.revision === undefined ? { ok: true } : { ok: true, revision: deps.revision }))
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
    .route("/api/orgs/:orgId/stations/:stationId/live", liveRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/log", logRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId/audit", auditRoutes(deps))
    .route("/api/orgs/:orgId/stations/:stationId", programmingRoutes(deps))
    .route("/api/orgs/:orgId", orgRoutes(deps))
    .route(BOX_API_PREFIX, boxRoutes(deps))
    .route(GATE_API_PREFIX, gateRoutes(deps))
    .route(SITE_API_PREFIX, siteRoutes(deps));

  // Everything that is not the API's own is the web app's, where the API hands that out: one
  // of its files, or its page for an address that is a screen (the app's router reads it).
  app.notFound(async (c) => {
    const page = deps.pages === undefined ? null : await deps.pages(c.req.raw);
    const message = langOf(c.req.header("accept-language")) === "nl" ? inDutch("Not found.") : "Not found.";
    return page ?? c.json({ error: { code: "not_found", message } } satisfies ErrorBody, 404);
  });

  app.onError(async (error, c) => {
    if (error instanceof HTTPException) {
      const answer = error.getResponse();
      return langOf(c.req.header("accept-language")) === "nl" ? await saidInDutch(answer) : answer;
    }
    // Never the error's own text: a failed query's message lists its parameters.
    deps.onError(error);
    return c.json(
      {
        error: {
          code: "internal",
          message:
            langOf(c.req.header("accept-language")) === "nl"
              ? inDutch("Something went wrong on our side.")
              : "Something went wrong on our side.",
        },
      } satisfies ErrorBody,
      500,
    );
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
