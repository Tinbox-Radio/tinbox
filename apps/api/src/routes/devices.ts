import { isUniqueViolation } from "@tinbox/db";
import { isJudged } from "@tinbox/monitoring";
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
import { DeviceChangeBody, NewDeviceBody } from "../schemas-devices.ts";
import {
  createDevice,
  listDevices,
  MOST_DEVICES,
  updateDevice,
  type DeviceChange,
  type DeviceView,
} from "../services/devices.ts";

function done(change: DeviceChange): DeviceView {
  if (change.outcome === "not_found") throw notFound();
  if (change.outcome === "too_many") {
    throw conflict("too_many", `A station has at most ${MOST_DEVICES} devices that are read.`);
  }
  if (change.outcome === "no_driver") {
    throw conflict("no_driver", "Tinbox has no driver of this name. Pick one from the list of drivers.");
  }
  return change.view;
}

/** A name another of the station's devices has becomes its answer; anything else is thrown on. */
async function named<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("name_taken", "Another device of this station has this name.");
    throw error;
  }
}

/**
 * `/api/orgs/:orgId/stations/:stationId/devices`: the devices at the station that its box reads
 * (an encoder, a processor, a transmitter, a UPS). Anyone who may see the station sees them and
 * what they last reported; adding, changing and archiving need `monitoring.manage`. A device's
 * community is taken in and never given out.
 */
export const devicesRoutes = (deps: AppDeps) => {
  const deviceDeps = { secrets: deps.bulletins.secrets, drivers: deps.drivers };

  return (
    new Hono<StationEnv>()
      .use(requireUser(deps.auth))
      .use(requireMember(deps.db))
      .use(requireStation(deps.db))

      .get("/", async (c) => {
        const { orgId } = c.get("principal");
        const station = c.get("station");
        const devices = await deps.db.withOrg(orgId, (tx) =>
          listDevices(tx, orgId, station.id, deps.drivers, deps.now()),
        );
        return c.json({ devices });
      })

      /** The models Tinbox can read, for whoever adds a device. */
      .get("/drivers", (c) =>
        c.json({
          drivers: [...deps.drivers.values()].map((driver) => ({
            id: driver.id,
            name: driver.name,
            kind: driver.kind,
            setup: driver.setup,
            readings: driver.readings.map((reading) => ({
              metric: reading.metric,
              label: reading.label,
              unit: reading.unit,
              /** Whether a value of it can raise an alert, or is only shown. */
              watched: isJudged(reading),
            })),
          })),
        }),
      )

      .post("/", jsonBody(NewDeviceBody), async (c) => {
        const principal = c.get("principal");
        const station = c.get("station");
        requireAtStation(principal, "monitoring.manage", station.id);
        const body = c.req.valid("json");
        const made = await named(() =>
          deps.db.withOrg(principal.orgId, (tx) =>
            createDevice(tx, principal.orgId, station.id, principal, body, deviceDeps, deps.now()),
          ),
        );
        return c.json(done(made), 201);
      })

      .patch("/:deviceId", jsonBody(DeviceChangeBody), async (c) => {
        const principal = c.get("principal");
        const station = c.get("station");
        requireAtStation(principal, "monitoring.manage", station.id);
        const deviceId = idParam(c, "deviceId", "device");
        const body = c.req.valid("json");
        const change = await named(() =>
          deps.db.withOrg(principal.orgId, (tx) =>
            updateDevice(tx, principal.orgId, station.id, principal, deviceId, body, deviceDeps, deps.now()),
          ),
        );
        return c.json(done(change));
      })
  );
};
