import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { conflict, jsonBody, notFound } from "../http.ts";
import {
  idParam,
  requireAtStation,
  requireMember,
  requireStation,
  requireUser,
  type StationContext,
  type StationEnv,
} from "../principal.ts";
import { BoxChangeBody, NewBoxBody } from "../schemas-boxes.ts";
import {
  askUpdate,
  createBox,
  listBoxes,
  newCode,
  revokeBox,
  updateBox,
  type BoxChange,
  type Systems,
} from "../services/boxes.ts";
import { newestRelease } from "../services/systems.ts";

/** Not found and revoked become their answers; what is left is the value. */
function done<T>(change: BoxChange<T>): T {
  if (change.outcome === "not_found") throw notFound();
  if (change.outcome === "revoked") {
    throw conflict("box_revoked", "This box's access was taken away. Make a new box instead.");
  }
  return change.value;
}

/** What the station's boxes are offered: the systems released for boxes belong to no organisation. */
const systemsAt = async (deps: AppDeps, station: StationContext): Promise<Systems> => ({
  newest: await deps.db.withSystem("systems", (tx) => newestRelease(tx)),
  timeZone: station.timezone,
});

/**
 * `/api/orgs/:orgId/stations/:stationId/boxes`: the station's playout boxes, for people. Anyone
 * who may see the station sees its boxes and how they stand; making one, giving it a code,
 * changing it, having it take a new system now (`POST /:boxId/system`) and taking its access
 * away need `boxes.manage`.
 *
 * A code is in the answer that made it and nowhere after: only its hash is kept.
 */
export const boxesRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/", async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const systems = await systemsAt(deps, station);
      const boxes = await deps.db.withOrg(orgId, (tx) => listBoxes(tx, orgId, station.id, systems, deps.now()));
      return c.json({ boxes });
    })

    .post("/", jsonBody(NewBoxBody), async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "boxes.manage", station.id);
      const body = c.req.valid("json");
      const systems = await systemsAt(deps, station);
      const made = await deps.db.withOrg(principal.orgId, (tx) =>
        createBox(tx, principal.orgId, station.id, principal, body, systems, deps.now()),
      );
      return c.json(made, 201);
    })

    .patch("/:boxId", jsonBody(BoxChangeBody), async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "boxes.manage", station.id);
      const boxId = idParam(c, "boxId", "box");
      const body = c.req.valid("json");
      const systems = await systemsAt(deps, station);
      const change = await deps.db.withOrg(principal.orgId, (tx) =>
        updateBox(tx, principal.orgId, station.id, principal, boxId, body, systems, deps.now()),
      );
      return c.json(done(change));
    })

    .post("/:boxId/code", async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "boxes.manage", station.id);
      const boxId = idParam(c, "boxId", "box");
      const systems = await systemsAt(deps, station);
      const change = await deps.db.withOrg(principal.orgId, (tx) =>
        newCode(tx, principal.orgId, station.id, principal, boxId, systems, deps.now()),
      );
      return c.json(done(change));
    })

    // About a minute off air, at the moment a person chooses: what managing a box allows.
    .post("/:boxId/system", async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "boxes.manage", station.id);
      const boxId = idParam(c, "boxId", "box");
      const systems = await systemsAt(deps, station);
      const change = await deps.db.withOrg(principal.orgId, (tx) =>
        askUpdate(tx, principal.orgId, station.id, principal, boxId, systems, deps.now()),
      );
      if (change.outcome === "nothing_new") {
        throw conflict("no_new_system", "There is no new system for this box.");
      }
      return c.json(done(change));
    })

    .delete("/:boxId", async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireAtStation(principal, "boxes.manage", station.id);
      const boxId = idParam(c, "boxId", "box");
      const systems = await systemsAt(deps, station);
      const revoked = await deps.db.withOrg(principal.orgId, (tx) =>
        revokeBox(tx, principal.orgId, station.id, principal, boxId, systems, deps.now()),
      );
      if (revoked === null) throw notFound();
      return c.json(revoked);
    });
