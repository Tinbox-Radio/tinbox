import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Challenge, Manifest, OutboxAck, TokenReply } from "@tinbox/contract";
import { z } from "zod";
import { addressProblem } from "./schemas-devices.ts";
import { MOST_DEVICES } from "./services/devices.ts";
import { createTestApp, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";
import { sendDueNotices, watchOnce } from "./watch.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const AGENT = "2027.1.0";
/** What the UPS asks before it answers. It must show nowhere but in the box's manifest. */
const COMMUNITY = "quay-Read_7731";
const NEW_COMMUNITY = "quay-Read_9902";

const Reading = z.strictObject({
  metric: z.string(),
  label: z.string(),
  unit: z.string(),
  value: z.number().nullable(),
  text: z.string().nullable(),
  level: z.enum(["ok", "unknown", "warning", "error"]),
  at: z.string().nullable(),
});
/** Strict: a key that is not listed here, such as a community, fails the test. */
const Device = z.strictObject({
  id: z.string(),
  name: z.string(),
  driver: z.string(),
  model: z.string().nullable(),
  kind: z.string(),
  host: z.string(),
  port: z.number(),
  snmpVersion: z.enum(["v1", "v2c"]),
  pollEveryS: z.number(),
  archived: z.boolean(),
  state: z.enum(["answers", "silent", "unknown"]),
  toldAt: z.string().nullable(),
  readings: z.array(Reading),
  createdAt: z.string(),
});
const Devices = z.object({ devices: z.array(Device) });
const DriverList = z.object({
  drivers: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      kind: z.string(),
      setup: z.string(),
      readings: z.array(
        z.strictObject({ metric: z.string(), label: z.string(), unit: z.string(), watched: z.boolean() }),
      ),
    }),
  ),
});
const Overview = z.object({
  level: z.string(),
  alerts: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      severity: z.string(),
      state: z.string(),
      subject: z.object({ kind: z.string(), id: z.string(), name: z.string() }),
      title: z.string(),
      text: z.string(),
      since: z.string().nullable(),
    }),
  ),
});
const Failure = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
const Audit = z.object({
  entries: z.array(z.object({ action: z.string(), entityId: z.string() })),
});

/** A UPS that is well, as the box reads it with the standard UPS driver. */
const WELL: Readonly<Record<string, number>> = {
  answers: 1,
  output_source: 3,
  battery_status: 2,
  on_battery_s: 0,
  battery_remaining_min: 42,
  battery_charge_pct: 100,
  battery_temperature_c: 24,
  output_load_pct: 35,
  alarms: 0,
};

/** The mail both people of the station get. */
const toBoth = (subject: string): string[] => [`admin@quay.test: ${subject}`, `owner@quay.test: ${subject}`];

const ok = <T extends z.ZodType>(schema: T, reply: Reply, status = 200): z.output<T> => {
  if (reply.status !== status) throw new Error(`answered ${reply.status}: ${JSON.stringify(reply.body)}`);
  return schema.parse(reply.body);
};

/** What an admin sends to add the UPS in the rack, or something like it. */
const aUps = (change: Record<string, unknown> = {}) => ({
  name: "UPS",
  driver: "ups-rfc1628",
  host: "192.168.1.104",
  community: COMMUNITY,
  ...change,
});

describe("an address a device can have", () => {
  test("is an IP address on the station's network, of either family", () => {
    for (const host of [
      "192.168.1.101",
      "10.0.0.7",
      "172.16.4.20",
      "169.254.10.3",
      "fd00::17",
      "fe80::1ff:fe23:4567",
    ]) {
      expect([host, addressProblem(host)]).toEqual([host, null]);
    }
  });

  test("is not a name, nowhere, everywhere or the box itself", () => {
    expect(addressProblem("ups.studio.example")).toBe("Give the device's IP address, such as 192.168.1.101.");
    expect(addressProblem("192.168.1")).toBe("Give the device's IP address, such as 192.168.1.101.");
    expect(addressProblem("127.0.0.1")).toBe("This address is the box itself.");
    expect(addressProblem("::1")).toBe("This address is the box itself.");
    expect(addressProblem("0:0:0:0:0:0:0:1")).toBe("This address is the box itself.");
    for (const host of ["0.0.0.0", "224.0.0.1", "255.255.255.255", "::", "ff02::1"]) {
      expect([host, addressProblem(host)]).toEqual([host, "This is not an address a device can have."]);
    }
    expect(addressProblem("::ffff:192.168.1.101")).toBe("Give this address in its short form, such as 192.168.1.101.");
  });
});

describe("a station's devices", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let main: string;
  let spare: string;
  let admin: Person;
  let programmer: Person;
  let viewer: Person;
  let elsewhere: Person;
  /** On air at the main station. */
  let mast: BoxHandle;
  /** Standing by at the main station. */
  let bench: BoxHandle;
  /** The UPS in the rack: the device most of this file is about. */
  let ups: string;
  /** Anything that speaks SNMP: here the studio link. */
  let link: string;

  interface BoxHandle {
    id: string;
    key: ReturnType<typeof newBoxKey>;
    outbox: string;
    seq: number;
  }

  const at = (station: string, person: Person) => ({
    get: (path: string) =>
      api.call("GET", `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie }),
    send: (method: string, path: string, body?: unknown) =>
      api.call(method, `/api/orgs/${org.orgId}/stations/${station}${path}`, { cookie: person.cookie, body }),
  });
  const deviceOf = async (id: string, station = main) => {
    const found = ok(Devices, await at(station, viewer).get("/devices")).devices.find((device) => device.id === id);
    if (!found) throw new Error(`no device ${id}`);
    return found;
  };
  const readingOf = async (id: string, metric: string) => {
    const found = (await deviceOf(id)).readings.find((reading) => reading.metric === metric);
    if (!found) throw new Error(`no reading ${metric}`);
    return found;
  };

  const signIn = async (box: BoxHandle): Promise<string> => {
    const asked = await api.box("POST", "/challenge", { body: { boxId: box.id } });
    const { nonce } = Challenge.parse(await asked.json());
    const reply = await api.box("POST", "/token", {
      body: { boxId: box.id, nonce, signature: box.key.sign(box.id, nonce), agentVersion: AGENT },
    });
    expect(reply.status).toBe(200);
    return TokenReply.parse(await reply.json()).token;
  };
  const enrolled = async (name: string, role: "on_air" | "standby", outbox: string): Promise<BoxHandle> => {
    const made = ok(
      z.object({ box: z.object({ id: z.string() }), code: z.string() }),
      await at(main, admin).send("POST", "/boxes", { name, role }),
      201,
    );
    const key = newBoxKey();
    const reply = await api.box("POST", "/enrol", {
      body: { code: made.code, publicKey: key.publicKey, agentVersion: AGENT },
    });
    expect(reply.status).toBe(200);
    return { id: made.box.id, key, outbox, seq: 0 };
  };
  const manifest = async (box: BoxHandle, ifNoneMatch?: string) => {
    const reply = await api.box("GET", "/manifest", {
      token: await signIn(box),
      headers: ifNoneMatch === undefined ? undefined : { "if-none-match": ifNoneMatch },
    });
    const etag = reply.headers.get("etag") ?? "";
    if (reply.status === 304) return { status: 304, etag, devices: [] };
    expect(reply.status).toBe(200);
    return { status: 200, etag, devices: Manifest.parse(await reply.json()).devices };
  };

  /** What a box sends: readings by `source` (itself, or a device's id), measured `agoMs` before now. */
  const tells = async (
    box: BoxHandle,
    source: string,
    values: Readonly<Record<string, number>>,
    agoMs = 0,
  ): Promise<void> => {
    const measuredAt = new Date(api.now().getTime() - agoMs).toISOString();
    const entries = Object.entries(values).map(([metric, value]) => {
      box.seq += 1;
      return { kind: "reading", seq: box.seq, at: measuredAt, source, metric, value };
    });
    const reply = await api.box("POST", "/outbox", {
      token: await signIn(box),
      body: { boxId: box.id, outboxId: box.outbox, sentAt: api.now().toISOString(), entries },
    });
    expect(reply.status).toBe(200);
    expect(OutboxAck.parse(await reply.json())).toEqual({ highestSeq: box.seq });
  };
  /** Time passes, and both boxes are heard from: this file is about the devices, not about them. */
  const later = async (ms: number): Promise<void> => {
    api.advance(ms);
    await tells(mast, "box", { load_1m: 0.3 });
    await tells(bench, "box", { load_1m: 0.1 });
  };
  /** Every row of how things stand that a source has, as `metric=value`. */
  const held = async (source: string): Promise<string[]> =>
    (await api.t.admin("select metric, value from reading_now where source = $1 order by metric", [source])).map(
      (row) => `${String(row["metric"])}=${String(row["value"])}`,
    );

  const watch = () => watchOnce(api.watch, { feeds: "never" });
  const overview = async () => ok(Overview, await at(main, viewer).get("/monitoring"));
  const lines = async (): Promise<string[]> =>
    (await overview()).alerts
      .map((alert) => `${alert.code} ${alert.severity} ${alert.state}: ${alert.title}`)
      .toSorted();
  const mailed = (from: number): string[] =>
    api.mails
      .slice(from)
      .map((mail) => `${mail.to}: ${mail.subject}`)
      .toSorted();

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("quay");
    const station = async (name: string, slug: string): Promise<string> =>
      ok(
        z.object({ id: z.string() }),
        await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
          cookie: org.owner.cookie,
          body: { name, slug, timezone: "Europe/Brussels" },
        }),
        201,
      ).id;
    main = await station("Radio Quay", "main");
    spare = await station("Radio Spare", "spare");
    admin = await api.newMember(org, "admin@quay.test", [
      { stationId: main, role: "admin" },
      { stationId: spare, role: "admin" },
    ]);
    programmer = await api.newMember(org, "programmer@quay.test", [{ stationId: main, role: "programmer" }]);
    viewer = await api.newMember(org, "viewer@quay.test", [{ stationId: main, role: "viewer" }]);
    elsewhere = (await api.newOrg("mole")).owner;
    mast = await enrolled("Mast", "on_air", "5f1c0a9e37b24d68");
    bench = await enrolled("Bench", "standby", "c0ffee0000000000");
  });

  afterAll(async () => {
    await api.dispose();
  });

  describe("adding and changing", () => {
    test("the models Tinbox can read are listed, with what each reports and what of it is watched", async () => {
      const { drivers } = ok(DriverList, await at(main, viewer).get("/devices/drivers"));
      expect(drivers.map((driver) => driver.id)).toContain("snmp-generic");
      const model = drivers.find((driver) => driver.id === "ups-rfc1628");
      expect(model).toMatchObject({ name: "UPS (standard UPS-MIB)", kind: "ups" });
      expect(model?.setup).toContain("read community");
      expect(model?.readings).toContainEqual({
        metric: "battery_remaining_min",
        label: "time the battery still lasts",
        unit: "min",
        watched: true,
      });
      expect(model?.readings).toContainEqual({
        metric: "battery_charge_pct",
        label: "battery charge",
        unit: "%",
        watched: false,
      });
    });

    test("a station starts without devices", async () => {
      expect(ok(Devices, await at(main, viewer).get("/devices"))).toEqual({ devices: [] });
    });

    test("an admin adds one, and gets it back with everything but its community", async () => {
      const reply = await at(main, admin).send("POST", "/devices", aUps());
      const made = ok(Device, reply, 201);
      expect(made).toMatchObject({
        name: "UPS",
        driver: "ups-rfc1628",
        model: "UPS (standard UPS-MIB)",
        kind: "ups",
        host: "192.168.1.104",
        port: 161,
        snmpVersion: "v2c",
        pollEveryS: 30,
        archived: false,
        // The box has said nothing about it yet.
        state: "unknown",
        toldAt: null,
        createdAt: api.now().toISOString(),
      });
      expect(made.id).toMatch(/^dev_[0-9a-z]{26}$/);
      expect(made.readings.map((reading) => reading.metric)).toEqual([
        "output_source",
        "battery_status",
        "on_battery_s",
        "battery_remaining_min",
        "battery_charge_pct",
        "battery_temperature_c",
        "output_load_pct",
        "alarms",
      ]);
      expect(made.readings.every((reading) => reading.value === null && reading.level === "unknown")).toBe(true);
      expect(JSON.stringify(reply.body)).not.toContain(COMMUNITY);
      ups = made.id;
      expect(ok(Devices, await at(main, viewer).get("/devices")).devices).toEqual([made]);
    });

    test("anyone at the station sees its devices; only who manages its monitoring changes them", async () => {
      expect((await at(main, programmer).get("/devices")).status).toBe(200);
      expect((await at(main, programmer).get("/devices/drivers")).status).toBe(200);
      for (const person of [programmer, viewer]) {
        expect((await at(main, person).send("POST", "/devices", aUps({ name: "Mine" }))).status).toBe(403);
        expect((await at(main, person).send("PATCH", `/devices/${ups}`, { name: "Mine" })).status).toBe(403);
      }
      // No role at the other station, another organisation, nobody at all.
      expect((await at(spare, viewer).get("/devices")).status).toBe(404);
      expect((await at(main, elsewhere).get("/devices")).status).toBe(404);
      expect((await at(main, elsewhere).send("PATCH", `/devices/${ups}`, { name: "Theirs" })).status).toBe(404);
      expect((await api.call("GET", `/api/orgs/${org.orgId}/stations/${main}/devices`)).status).toBe(401);
      expect((await deviceOf(ups)).name).toBe("UPS");
    });

    test("an address that no device can have is refused, in words", async () => {
      for (const host of ["ups.studio.example", "127.0.0.1", "0.0.0.0", "224.0.0.1", "::1", "ff02::1"]) {
        const reply = await at(main, admin).send("POST", "/devices", aUps({ name: `At ${host}`, host }));
        expect([host, reply.status]).toEqual([host, 400]);
      }
      const reply = await at(main, admin).send("PATCH", `/devices/${ups}`, { host: "ups.studio.example" });
      expect(reply.status).toBe(400);
      expect(JSON.stringify(reply.body)).toContain("Give the device's IP address");
    });

    test("a community is kept exactly as typed, so what cannot be seen in it is refused", async () => {
      for (const community of ["", " public", "public ", "pub\tlic", "publié", "x".repeat(256)]) {
        const reply = await at(main, admin).send("POST", "/devices", aUps({ name: "Typed", community }));
        expect([community, reply.status]).toEqual([community, 400]);
      }
      // A space inside is a sign like any other.
      const spaced = await at(spare, admin).send("POST", "/devices", aUps({ name: "Typed", community: "read only" }));
      expect(spaced.status).toBe(201);
      const made = ok(Device, spaced, 201);
      expect((await at(spare, admin).send("PATCH", `/devices/${made.id}`, { archived: true })).status).toBe(200);
    });

    test("what else is typed wrong is refused: a port, a pace, a version, a key Tinbox does not know", async () => {
      for (const change of [
        { port: 0 },
        { port: 65_536 },
        { pollEveryS: 4 },
        // Slower than every five minutes, what the cloud holds would be old before the next look.
        { pollEveryS: 301 },
        { snmpVersion: "v3" },
        { name: "  " },
        { driver: "UPS RFC1628" },
        { colour: "grey" },
      ]) {
        const reply = await at(main, admin).send("POST", "/devices", aUps({ name: "Wrong", ...change }));
        expect([JSON.stringify(change), reply.status]).toEqual([JSON.stringify(change), 400]);
      }
      expect((await at(main, admin).send("PATCH", `/devices/${ups}`, {})).status).toBe(400);
    });

    test("a model Tinbox has no driver for cannot be added or changed to", async () => {
      const added = await at(main, admin).send("POST", "/devices", aUps({ name: "Toaster", driver: "toaster-9000" }));
      expect(ok(Failure, added, 409).error.code).toBe("no_driver");
      const changed = await at(main, admin).send("PATCH", `/devices/${ups}`, { driver: "toaster-9000" });
      expect(ok(Failure, changed, 409).error.code).toBe("no_driver");
    });

    test("two devices of a station cannot share a name, however it is written", async () => {
      const again = await at(main, admin).send("POST", "/devices", aUps({ name: " ups ", host: "192.168.1.105" }));
      expect(ok(Failure, again, 409).error.code).toBe("name_taken");
      // Another station is another rack.
      const there = ok(Device, await at(spare, admin).send("POST", "/devices", aUps()), 201);
      expect((await at(spare, admin).send("PATCH", `/devices/${there.id}`, { archived: true })).status).toBe(200);
    });

    test("a change keeps what it does not name", async () => {
      api.advance(MINUTE);
      const changed = ok(
        Device,
        await at(main, admin).send("PATCH", `/devices/${ups}`, { name: "UPS rack", pollEveryS: 20, snmpVersion: "v1" }),
      );
      expect(changed).toMatchObject({
        id: ups,
        name: "UPS rack",
        pollEveryS: 20,
        snmpVersion: "v1",
        host: "192.168.1.104",
        port: 161,
        driver: "ups-rfc1628",
        archived: false,
      });
      expect(await deviceOf(ups)).toEqual(changed);
    });

    test("a device of another station, or one that never was, is not found", async () => {
      expect((await at(spare, admin).send("PATCH", `/devices/${ups}`, { name: "Moved" })).status).toBe(404);
      const never = await at(main, admin).send("PATCH", "/devices/dev_00000000000000000000000000", { name: "None" });
      expect(never.status).toBe(404);
      expect((await at(main, admin).send("PATCH", "/devices/not-an-id", { name: "None" })).status).toBe(404);
    });

    test("a second device reads with another driver", async () => {
      const made = ok(
        Device,
        await at(main, admin).send("POST", "/devices", {
          name: "Studio link",
          driver: "snmp-generic",
          host: "fd00::17",
          port: 1161,
          snmpVersion: "v2c",
          community: "link-Read",
          // The slowest pace there is.
          pollEveryS: 300,
        }),
        201,
      );
      expect(made).toMatchObject({ model: "Any SNMP device", kind: "other", host: "fd00::17", port: 1161 });
      expect(made.readings.map((reading) => reading.metric)).toEqual(["uptime_s"]);
      link = made.id;
      expect(ok(Devices, await at(main, viewer).get("/devices")).devices.map((device) => device.id)).toEqual([
        ups,
        link,
      ]);
    });

    test(`a station reads at most ${MOST_DEVICES} devices; an archived one makes room`, async () => {
      const made: string[] = [];
      for (let n = 0; n < MOST_DEVICES; n++) {
        const reply = await at(spare, admin).send(
          "POST",
          "/devices",
          aUps({ name: `Rack ${n + 1}`, host: `10.0.0.${n + 1}` }),
        );
        made.push(ok(Device, reply, 201).id);
      }
      const over = await at(spare, admin).send("POST", "/devices", aUps({ name: "One more", host: "10.0.1.1" }));
      expect(ok(Failure, over, 409).error.code).toBe("too_many");
      const [first, second] = made;
      expect((await at(spare, admin).send("PATCH", `/devices/${first}`, { archived: true })).status).toBe(200);
      expect(
        (await at(spare, admin).send("POST", "/devices", aUps({ name: "One more", host: "10.0.1.1" }))).status,
      ).toBe(201);
      // And one that would come back when the rack is full again stays where it is.
      const back = await at(spare, admin).send("PATCH", `/devices/${first}`, { archived: false });
      expect(ok(Failure, back, 409).error.code).toBe("too_many");
      // Its name is free for another while it is archived.
      expect((await at(spare, admin).send("PATCH", `/devices/${second}`, { name: "Rack 1" })).status).toBe(200);
    });
  });

  describe("what the box is told to read", () => {
    test("the box on air gets each device's address, its community and the driver's numbers", async () => {
      const { devices } = await manifest(mast);
      expect(devices.map((plan) => plan.deviceId).toSorted()).toEqual([ups, link].toSorted());
      const plan = devices.find((one) => one.deviceId === ups);
      expect(plan).toMatchObject({
        host: "192.168.1.104",
        port: 161,
        snmp: { version: "v1", community: COMMUNITY },
        everyS: 20,
      });
      expect(plan?.readings.length).toBe(8);
      expect(plan?.readings).toContainEqual({
        metric: "battery_remaining_min",
        oid: "1.3.6.1.2.1.33.1.2.3.0",
        scale: 1,
        offset: 0,
        step: 1,
      });
      expect(devices.find((one) => one.deviceId === link)).toEqual({
        deviceId: link,
        host: "fd00::17",
        port: 1161,
        snmp: { version: "v2c", community: "link-Read" },
        everyS: 300,
        readings: [{ metric: "uptime_s", oid: "1.3.6.1.2.1.1.3.0", scale: 0.01, offset: 0, step: 1_000_000_000 }],
      });
    });

    test("a standby box reads no devices: they are read once", async () => {
      expect((await manifest(bench)).devices).toEqual([]);
    });

    test("the manifest changes when a device does, and only then", async () => {
      const before = await manifest(mast);
      expect((await manifest(mast, before.etag)).status).toBe(304);
      expect((await at(main, admin).send("PATCH", `/devices/${ups}`, { name: "UPS in the rack" })).status).toBe(200);
      // Its name is not the box's business.
      expect((await manifest(mast, before.etag)).status).toBe(304);
      expect(
        (await at(main, admin).send("PATCH", `/devices/${ups}`, { name: "UPS rack", pollEveryS: 30 })).status,
      ).toBe(200);
      const after = await manifest(mast, before.etag);
      expect(after.status).toBe(200);
      expect(after.etag).not.toBe(before.etag);
      expect(after.devices.find((plan) => plan.deviceId === ups)?.everyS).toBe(30);
    });

    test("a new community reaches the box, and is shown to nobody else", async () => {
      const reply = await at(main, admin).send("PATCH", `/devices/${ups}`, {
        community: NEW_COMMUNITY,
        snmpVersion: "v2c",
      });
      ok(Device, reply);
      expect(JSON.stringify(reply.body)).not.toContain(NEW_COMMUNITY);
      const { devices } = await manifest(mast);
      expect(devices.find((plan) => plan.deviceId === ups)?.snmp).toEqual({ version: "v2c", community: NEW_COMMUNITY });
    });

    test("no community is in the database in the clear, or in the audit trail at all", async () => {
      const kept = await api.t.admin("select community_sealed from device where id = $1", [ups]);
      expect(String(kept[0]?.["community_sealed"])).not.toContain(NEW_COMMUNITY);
      for (const secret of [COMMUNITY, NEW_COMMUNITY, "link-Read"]) {
        const found = await api.t.admin(
          `select count(*)::int as n from audit_log
           where coalesce(before::text, '') like $1 or coalesce(after::text, '') like $1`,
          [`%${secret}%`],
        );
        expect([secret, found[0]?.["n"]]).toEqual([secret, 0]);
      }
      // That it changed is on record.
      const changed = await api.t.admin(
        `select count(*)::int as n from audit_log
         where entity_id = $1 and action = 'device.update' and after->>'communityChanged' = 'true'`,
        [ups],
      );
      expect(changed[0]?.["n"]).toBe(1);
    });

    test("every change is in the audit trail, under the device", async () => {
      const audit = ok(
        Audit,
        await api.call("GET", `/api/orgs/${org.orgId}/audit?limit=200`, { cookie: org.owner.cookie }),
      );
      const about = audit.entries.filter((entry) => entry.entityId === ups).map((entry) => entry.action);
      expect(about.toSorted()).toEqual([
        "device.create",
        "device.update",
        "device.update",
        "device.update",
        "device.update",
      ]);
      expect(new Set(audit.entries.map((entry) => entry.action)).has("device.archive")).toBe(true);
    });
  });

  describe("what the box tells about a device", () => {
    test("shows per reading, with what the driver makes of it", async () => {
      await later(MINUTE);
      await tells(mast, ups, WELL, 2 * SECOND);
      const told = new Date(api.now().getTime() - 2 * SECOND).toISOString();
      const device = await deviceOf(ups);
      expect(device).toMatchObject({ state: "answers", toldAt: told });
      expect(device.readings).toEqual([
        { metric: "output_source", label: "power source", unit: "", value: 3, text: "mains", level: "ok", at: told },
        { metric: "battery_status", label: "battery", unit: "", value: 2, text: "normal", level: "ok", at: told },
        { metric: "on_battery_s", label: "time on battery", unit: "s", value: 0, text: "0 s", level: "ok", at: told },
        {
          metric: "battery_remaining_min",
          label: "time the battery still lasts",
          unit: "min",
          value: 42,
          text: "42 min",
          level: "ok",
          at: told,
        },
        {
          metric: "battery_charge_pct",
          label: "battery charge",
          unit: "%",
          value: 100,
          text: "100 %",
          level: "ok",
          at: told,
        },
        {
          metric: "battery_temperature_c",
          label: "battery temperature",
          unit: "°C",
          value: 24,
          text: "24 °C",
          level: "ok",
          at: told,
        },
        {
          metric: "output_load_pct",
          label: "load on the output",
          unit: "%",
          value: 35,
          text: "35 %",
          level: "ok",
          at: told,
        },
        {
          metric: "alarms",
          label: "number of alarms the UPS shows",
          unit: "",
          value: 0,
          text: "0",
          level: "ok",
          at: told,
        },
      ]);
      // The other device has not been told about.
      expect(await deviceOf(link)).toMatchObject({ state: "unknown", toldAt: null });
    });

    test("only what moved is told again, and the rest stands", async () => {
      await later(MINUTE);
      await tells(mast, ups, { output_load_pct: 61, answers: 1 });
      expect(await readingOf(ups, "output_load_pct")).toMatchObject({ value: 61, at: api.now().toISOString() });
      expect(await readingOf(ups, "battery_remaining_min")).toMatchObject({ value: 42 });
    });

    test("a reading measured before the one held changes nothing", async () => {
      await tells(mast, ups, { output_load_pct: 99 }, 30 * SECOND);
      expect(await readingOf(ups, "output_load_pct")).toMatchObject({ value: 61, level: "ok" });
    });

    test("a name the driver does not have, or the box's own for another thing, is no part of how it stands", async () => {
      const before = await held(ups);
      await tells(mast, ups, { fan_rpm: 1200, disk_free_bytes: 5 });
      expect(await held(ups)).toEqual(before);
      // Nor is a device's name for something a reading of the box.
      await tells(mast, "box", { output_source: 5 });
      expect((await held("box")).filter((row) => row.startsWith("output_source"))).toEqual([]);
    });

    test("what a standby box says of a device counts for nothing", async () => {
      const before = await held(ups);
      await tells(bench, ups, { output_source: 5, answers: 0 });
      expect(await held(ups)).toEqual(before);
      expect(await deviceOf(ups)).toMatchObject({ state: "answers" });
    });

    test("a box tells only about its own station's devices", async () => {
      const there = ok(Devices, await at(spare, admin).get("/devices")).devices[0];
      if (!there) throw new Error("the spare station has no device");
      await tells(mast, there.id, { answers: 1, output_source: 5 });
      await tells(mast, "dev_00000000000000000000000000", { answers: 1 });
      expect(await held(there.id)).toEqual([]);
      expect(await held("dev_00000000000000000000000000")).toEqual([]);
    });

    test("a value the driver has no meaning for is shown as it came, and judged by nobody", async () => {
      await later(MINUTE);
      await tells(mast, ups, { answers: 1, output_source: 9 });
      expect(await readingOf(ups, "output_source")).toMatchObject({ value: 9, text: "9", level: "unknown" });
      expect(await watch()).toMatchObject({ opened: 0 });
      await tells(mast, ups, { output_source: 3 }, -1);
    });
  });

  describe("what the watch makes of it", () => {
    test("devices that are well, or not told about, raise nothing", async () => {
      await later(MINUTE);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
    });

    test("a UPS that runs on its battery is a warning that says so, and the station's people are told", async () => {
      const before = api.mails.length;
      await later(MINUTE);
      await tells(mast, ups, { answers: 1, output_source: 5, on_battery_s: 20 });
      expect(await watch()).toMatchObject({ opened: 1, notices: 2 });
      const state = await overview();
      expect(state).toMatchObject({
        level: "warning",
        alerts: [
          {
            code: "device_reading",
            severity: "warning",
            state: "open",
            subject: { kind: "device", id: ups, name: "UPS rack" },
            title: 'UPS "UPS rack": power source is battery',
            since: null,
          },
        ],
      });
      expect(state.alerts[0]?.text).toStartWith("The device reports this about itself");
      expect(await sendDueNotices(api.watch)).toEqual({ sent: 2, waiting: 0, failed: 0 });
      expect(mailed(before)).toEqual(toBoth('[Radio Quay] Warning: UPS "UPS rack": power source is battery'));
    });

    test("each reading is an alert of its own: a battery that runs low is a second one", async () => {
      const before = api.mails.length;
      await later(MINUTE);
      await tells(mast, ups, { answers: 1, on_battery_s: 80, battery_remaining_min: 12 });
      expect(await watch()).toMatchObject({ opened: 1, worse: 0 });
      expect(await lines()).toEqual([
        'device_reading warning open: UPS "UPS rack": power source is battery',
        'device_reading warning open: UPS "UPS rack": time the battery still lasts is 12 min',
      ]);
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        toBoth('[Radio Quay] Warning: UPS "UPS rack": time the battery still lasts is 12 min'),
      );
    });

    test("and it alone gets worse when the battery is nearly empty", async () => {
      const before = api.mails.length;
      await later(MINUTE);
      await tells(mast, ups, { answers: 1, on_battery_s: 140, battery_remaining_min: 4 });
      expect(await watch()).toMatchObject({ opened: 0, worse: 1 });
      expect((await overview()).level).toBe("error");
      expect(await lines()).toEqual([
        'device_reading error open: UPS "UPS rack": time the battery still lasts is 4 min',
        'device_reading warning open: UPS "UPS rack": power source is battery',
      ]);
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        toBoth('[Radio Quay] Error: UPS "UPS rack": time the battery still lasts is 4 min'),
      );
    });

    test("it stays those two while the numbers move, and nobody is told twice", async () => {
      const before = api.mails.length;
      await later(MINUTE);
      await tells(mast, ups, { answers: 1, on_battery_s: 200, battery_remaining_min: 3 });
      expect(await watch()).toMatchObject({ opened: 0, worse: 0, resolved: 0, notices: 0 });
      expect(await lines()).toEqual([
        'device_reading error open: UPS "UPS rack": time the battery still lasts is 3 min',
        'device_reading warning open: UPS "UPS rack": power source is battery',
      ]);
      expect(api.mails.length).toBe(before);
    });

    test("mains again is believed after five minutes of it", async () => {
      const before = api.mails.length;
      await later(MINUTE);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ resolved: 0 });
      expect((await overview()).alerts.map((alert) => alert.state)).toEqual(["recovering", "recovering"]);
      await later(4 * MINUTE + 59 * SECOND);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ resolved: 0 });
      await later(SECOND);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ resolved: 2, notices: 4 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        [
          ...toBoth('[Radio Quay] Over: UPS "UPS rack": power source is right again'),
          ...toBoth('[Radio Quay] Over: UPS "UPS rack": time the battery still lasts is right again'),
        ].toSorted(),
      );
    });

    test("a device that stops answering is one warning, and what it said before says nothing of now", async () => {
      await later(MINUTE);
      await tells(mast, ups, { ...WELL, output_load_pct: 97 });
      expect(await watch()).toMatchObject({ opened: 1 });
      await sendDueNotices(api.watch);
      const before = api.mails.length;

      await later(MINUTE);
      // Three looks in a row without an answer: the box says so, and sends no values.
      await tells(mast, ups, { answers: 0 });
      expect(await watch()).toMatchObject({ opened: 1, resolved: 0 });
      expect(await lines()).toEqual([
        // Not over and not worse: nobody knows.
        'device_reading error open: UPS "UPS rack": load on the output is 97 %',
        'device_silent warning open: UPS "UPS rack" does not answer the box',
      ]);
      const silent = (await overview()).alerts.find((alert) => alert.code === "device_silent");
      expect(silent?.text).toContain("This does not say the device stopped working");
      const device = await deviceOf(ups);
      expect(device).toMatchObject({ state: "silent", toldAt: api.now().toISOString() });
      expect(device.readings.every((reading) => reading.value === null && reading.level === "unknown")).toBe(true);
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(toBoth('[Radio Quay] Warning: UPS "UPS rack" does not answer the box'));
    });

    test("it stays silent, without a word more, for as long as the box says so", async () => {
      const before = api.mails.length;
      for (let minute = 0; minute < 20; minute += 5) {
        // oxlint-disable-next-line no-await-in-loop
        await later(5 * MINUTE);
        // oxlint-disable-next-line no-await-in-loop
        await tells(mast, ups, { answers: 0 });
        // oxlint-disable-next-line no-await-in-loop
        expect(await watch()).toMatchObject({ opened: 0, worse: 0, resolved: 0, notices: 0 });
      }
      expect(api.mails.length).toBe(before);
    });

    test("answering again with everything right ends both after five minutes", async () => {
      const before = api.mails.length;
      await later(MINUTE);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ resolved: 0 });
      expect(await deviceOf(ups)).toMatchObject({ state: "answers" });
      await later(5 * MINUTE);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ resolved: 2 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      await sendDueNotices(api.watch);
      expect(mailed(before)).toEqual(
        [
          ...toBoth('[Radio Quay] Over: UPS "UPS rack" answers the box again'),
          ...toBoth('[Radio Quay] Over: UPS "UPS rack": load on the output is right again'),
        ].toSorted(),
      );
    });

    test("when the box stops telling about a device, nothing is known of it: no alert comes or goes", async () => {
      await later(MINUTE);
      await tells(mast, ups, { ...WELL, alarms: 2 });
      const told = api.now().toISOString();
      expect(await watch()).toMatchObject({ opened: 1 });
      await sendDueNotices(api.watch);
      const before = api.mails.length;
      // A quarter of an hour in which the box is heard from, and says nothing of the UPS.
      await later(15 * MINUTE);
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      expect(await deviceOf(ups)).toMatchObject({ state: "answers" });
      await later(SECOND);
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0, notices: 0 });
      const device = await deviceOf(ups);
      // When it was last told about stays, to say how long ago that is.
      expect(device).toMatchObject({ state: "unknown", toldAt: told });
      expect(device.readings.every((reading) => reading.value === null)).toBe(true);
      expect(await lines()).toEqual([
        'device_reading warning open: UPS "UPS rack": number of alarms the UPS shows is 2',
      ]);
      expect(api.mails.length).toBe(before);
    });

    test("a device at another address is another device: what was read is forgotten, its alert stays until it is read", async () => {
      await later(MINUTE);
      await tells(mast, ups, { ...WELL, alarms: 2 });
      expect(await deviceOf(ups)).toMatchObject({ state: "answers" });
      const moved = ok(Device, await at(main, admin).send("PATCH", `/devices/${ups}`, { host: "192.168.1.114" }));
      expect(moved).toMatchObject({ host: "192.168.1.114", state: "unknown", toldAt: null });
      expect(await held(ups)).toEqual([]);
      expect(await watch()).toMatchObject({ opened: 0, resolved: 0 });
      // The device there has no alarms.
      await later(MINUTE);
      await tells(mast, ups, WELL);
      await watch();
      await later(5 * MINUTE);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ resolved: 1 });
      await sendDueNotices(api.watch);
    });

    test("an archived device takes its alerts with it, nobody is told, and the box stops reading it", async () => {
      await later(MINUTE);
      await tells(mast, ups, { ...WELL, battery_status: 3 });
      expect(await watch()).toMatchObject({ opened: 1 });
      expect(await lines()).toEqual(['device_reading error open: UPS "UPS rack": battery is low']);
      await sendDueNotices(api.watch);
      const before = api.mails.length;

      const archived = ok(Device, await at(main, admin).send("PATCH", `/devices/${ups}`, { archived: true }));
      expect(archived).toMatchObject({ archived: true, state: "unknown", toldAt: null });
      expect(await watch()).toMatchObject({ resolved: 1, notices: 0 });
      expect(await overview()).toMatchObject({ level: "ok", alerts: [] });
      expect(api.mails.length).toBe(before);
      expect(ok(Devices, await at(main, viewer).get("/devices")).devices.map((device) => device.id)).toEqual([link]);
      expect((await manifest(mast)).devices.map((plan) => plan.deviceId)).toEqual([link]);
      // A box that has not fetched its manifest yet still tells about it: that counts for nothing.
      await tells(mast, ups, { answers: 1, battery_status: 3 });
      expect(await held(ups)).toEqual([]);
      expect(await watch()).toMatchObject({ opened: 0 });
    });

    test("back from the archive it is read again, and starts with nothing known", async () => {
      const back = ok(Device, await at(main, admin).send("PATCH", `/devices/${ups}`, { archived: false }));
      expect(back).toMatchObject({ archived: false, state: "unknown", toldAt: null });
      expect((await manifest(mast)).devices.map((plan) => plan.deviceId).toSorted()).toEqual([ups, link].toSorted());
      await later(MINUTE);
      await tells(mast, ups, WELL);
      expect(await watch()).toMatchObject({ opened: 0 });
      expect(await deviceOf(ups)).toMatchObject({ state: "answers" });
    });

    test("when another box goes on air, it is the one that reads the devices and is believed", async () => {
      expect((await at(main, admin).send("PATCH", `/boxes/${bench.id}`, { role: "on_air" })).status).toBe(200);
      expect((await manifest(mast)).devices).toEqual([]);
      expect((await manifest(bench)).devices.length).toBe(2);
      await later(MINUTE);
      await tells(mast, ups, { answers: 0 });
      expect(await deviceOf(ups)).toMatchObject({ state: "answers" });
      await tells(bench, ups, { ...WELL, output_source: 4 });
      expect(await readingOf(ups, "output_source")).toMatchObject({ value: 4, text: "bypass", level: "warning" });
      expect(await watch()).toMatchObject({ opened: 1 });
      expect(await lines()).toEqual(['device_reading warning open: UPS "UPS rack": power source is bypass']);
      await sendDueNotices(api.watch);
    });
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
