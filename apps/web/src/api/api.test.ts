/**
 * This app's reading of the API, against the API itself: every schema here is parsed from a real
 * answer, so a change on either side that the other does not follow fails in this file.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestApp, TEST_PASSWORD, type TestApp } from "@tinbox/api/testing";
import { isApiError, isSignedOut, type ApiError } from "./client.ts";
import { acceptInvitation, readInvitation } from "./invitations.ts";
import { acknowledgeAlert, readAlert, readAlertHistory, readMonitoring } from "./monitoring.ts";
import { readOnAir } from "./on-air.ts";
import { readOrg } from "./orgs.ts";
import { kindWords, progressOf, remainingWords, stateWords } from "../lib/on-air-words.ts";
import { alertsAbout, clockWords, formatWords, freeWords, loudnessWords } from "../lib/system-words.ts";
import {
  addProgramme,
  addStudio,
  boxComesBack,
  boxFallsSilent,
  boxPlaysTo,
  boxTells,
  look,
  mailGoesOut,
  makeScene,
  streamIsHeard,
  studioRunsFor,
  type Scene,
} from "../testing/scene.ts";
import { askForPasswordReset, choosePassword, PASSWORD_MIN, readMe, RESET_PATH, signIn, signOut } from "./session.ts";
import { readBoxes, readDevices, readStreams } from "./system.ts";
import { browser } from "../testing/browser.ts";

const failure = async (run: Promise<unknown>): Promise<ApiError> => {
  const error: unknown = await run.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (!isApiError(error)) throw new Error(`expected an ApiError, got ${String(error)}`);
  return error;
};

describe("the web app and the API", () => {
  let app: TestApp;
  let scene: Scene;

  beforeAll(async () => {
    app = await createTestApp();
    scene = await makeScene(app);
  });
  afterAll(async () => {
    await app.dispose();
  });

  test("nobody signed in: asking who I am is refused as signed out", async () => {
    const error = await failure(readMe(browser(app).api));
    expect(error.status).toBe(401);
    expect(error.code).toBe("unauthenticated");
    expect(isSignedOut(error)).toBe(true);
  });

  test("signing in, reading who I am, and signing out", async () => {
    const tab = browser(app);
    await signIn(tab.api, { email: scene.owner.email, password: TEST_PASSWORD });
    expect(tab.cookies()).not.toBeNull();

    const me = await readMe(tab.api);
    expect(me.user).toEqual({ id: scene.owner.userId, email: scene.owner.email, name: "owner" });
    expect(me.orgs).toEqual([{ id: scene.orgId, name: "Radio horizon", slug: "horizon", role: "owner" }]);

    await signOut(tab.api);
    expect(isSignedOut(await failure(readMe(tab.api)))).toBe(true);
  });

  test("a wrong password and an unknown address are refused alike, with a code the sign-in screen knows", async () => {
    const tab = browser(app);
    const wrong = await failure(signIn(tab.api, { email: scene.owner.email, password: "not the password" }));
    const nobody = await failure(signIn(tab.api, { email: "nobody@horizon.test", password: TEST_PASSWORD }));
    for (const error of [wrong, nobody]) {
      expect(error.status).toBe(401);
      expect(error.code).toBe("INVALID_EMAIL_OR_PASSWORD");
    }
    expect(tab.cookies()).toBeNull();
  });

  test("an organisation: its stations and what I may do there, as an owner and as a viewer", async () => {
    const asOwner = await readOrg(browser(app, scene.owner).api, scene.orgId);
    expect(asOwner.org).toEqual({ id: scene.orgId, name: "Radio horizon", slug: "horizon" });
    expect(asOwner.role).toBe("owner");
    expect(asOwner.permissions).toContain("org.manage");
    expect(asOwner.stations.map((station) => station.slug)).toEqual(["dune", "polder"]);
    expect(asOwner.stations[0]).toMatchObject({
      id: scene.stations[0]?.id,
      name: "Radio Dune",
      timezone: "Europe/Brussels",
      archived: false,
    });
    expect(asOwner.stations[0]?.permissions).toContain("alerts.acknowledge");

    const asViewer = await readOrg(browser(app, scene.viewer).api, scene.orgId);
    expect(asViewer.role).toBe("member");
    expect(asViewer.permissions).not.toContain("org.manage");
    expect(asViewer.stations.map((station) => station.slug)).toEqual(["dune"]);
    expect(asViewer.stations[0]?.permissions).toEqual(["station.view"]);
  });

  test("somebody else's organisation does not exist", async () => {
    const other = await app.newOrg("elsewhere");
    const error = await failure(readOrg(browser(app, other.owner).api, scene.orgId));
    expect(error.status).toBe(404);
    expect(error.code).toBe("not_found");
  });

  test("a station's light: unknown before anyone looked, ok after a look, an error when its box falls silent", async () => {
    const tab = browser(app, scene.viewer);
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");

    const before = await readMonitoring(tab.api, scene.orgId, dune.id);
    expect(before.level).toBe("unknown");
    expect(before.watch).toEqual({ at: null, late: true });
    expect(before.alerts).toEqual([]);

    await look(app);
    const fine = await readMonitoring(tab.api, scene.orgId, dune.id);
    expect(fine.level).toBe("ok");
    expect(fine.watch).toEqual({ at: app.now().toISOString(), late: false });
    expect(fine.now).toBe(app.now().toISOString());

    await boxFallsSilent(app);
    const silent = await readMonitoring(tab.api, scene.orgId, dune.id);
    expect(silent.level).toBe("error");
    expect(silent.alerts).toHaveLength(1);
    expect(silent.alerts[0]).toMatchObject({
      code: "box_silent",
      severity: "error",
      state: "open",
      subject: { kind: "box", id: scene.boxId, name: "Studio rack" },
      openedAt: app.now().toISOString(),
      resolvedAt: null,
      acknowledgedAt: null,
    });
    expect(silent.alerts[0]?.title).toContain("Studio rack");
    expect(silent.alerts[0]?.text).not.toBe("");

    // The viewer has no role at the other station: to them it does not exist.
    expect((await failure(readMonitoring(tab.api, scene.orgId, polder.id))).status).toBe(404);
    const asOwner = await readMonitoring(browser(app, scene.owner).api, scene.orgId, polder.id);
    expect(asOwner.level).toBe("ok");
  });

  test("an alert: seen by who may say so, then over and in the history, with who was told", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    const viewer = browser(app, scene.viewer).api;
    const owner = browser(app, scene.owner).api;
    const [open] = (await readMonitoring(viewer, scene.orgId, dune.id)).alerts;
    if (!open) throw new Error("the box of the scene is silent");
    expect(open.acknowledgedBy).toBeNull();
    expect(open.resolution).toBeNull();

    // A viewer may look, not say they are on it.
    expect((await failure(acknowledgeAlert(viewer, scene.orgId, dune.id, open.id))).status).toBe(403);
    const seenAt = app.now().toISOString();
    const byOwner = { userId: scene.owner.userId, name: "owner" };
    const seen = await acknowledgeAlert(owner, scene.orgId, dune.id, open.id);
    expect(seen).toMatchObject({ id: open.id, state: "open", acknowledgedAt: seenAt, acknowledgedBy: byOwner });
    expect(await readAlertHistory(viewer, scene.orgId, dune.id)).toEqual({ alerts: [], more: false });

    // Who was told: the owner, by a mail that has gone out.
    const waiting = await readAlert(viewer, scene.orgId, dune.id, open.id);
    expect(waiting.notices).toHaveLength(1);
    expect(waiting.notices[0]).toMatchObject({ event: "opened", ...byOwner, sentAt: null, failedAt: null });
    await mailGoesOut(app);
    const told = await readAlert(viewer, scene.orgId, dune.id, open.id);
    expect(told.notices[0]).toMatchObject({ event: "opened", sentAt: app.now().toISOString() });
    expect(told).toMatchObject({ id: open.id, acknowledgedBy: byOwner });

    await boxComesBack(app, scene);
    expect(await readMonitoring(viewer, scene.orgId, dune.id)).toMatchObject({ level: "ok", alerts: [] });
    const history = await readAlertHistory(viewer, scene.orgId, dune.id);
    expect(history.more).toBe(false);
    expect(history.alerts).toHaveLength(1);
    expect(history.alerts[0]).toMatchObject({
      id: open.id,
      state: "resolved",
      resolution: "recovered",
      resolvedAt: app.now().toISOString(),
      acknowledgedBy: byOwner,
    });
    const over = await readAlert(viewer, scene.orgId, dune.id, open.id);
    expect(over.notices.map((notice) => notice.event)).toEqual(["opened", "resolved"]);

    // No such alert, an alert of another station, and something that is no id at all.
    const [, polder] = scene.stations;
    if (!polder) throw new Error("the scene has two stations");
    expect((await failure(readAlert(owner, scene.orgId, polder.id, open.id))).status).toBe(404);
    expect((await failure(readAlert(viewer, scene.orgId, dune.id, "alr_00000000000000000000000000"))).status).toBe(404);
    expect((await failure(readAlert(viewer, scene.orgId, dune.id, "../../me"))).status).toBe(404);
  });

  test("what a station runs on: its boxes, streams and studio devices, before and after they are heard of", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const viewer = browser(app, scene.viewer).api;
    const owner = browser(app, scene.owner).api;

    // A station that has nothing yet.
    expect(await readBoxes(owner, scene.orgId, polder.id)).toEqual([]);
    expect(await readStreams(owner, scene.orgId, polder.id)).toEqual([]);
    expect(await readDevices(owner, scene.orgId, polder.id)).toEqual([]);
    expect((await failure(readBoxes(viewer, scene.orgId, polder.id))).status).toBe(404);

    // A box that signed in and has told nothing about itself; a stream and a device nobody has heard of.
    const studio = await addStudio(app, scene);
    const quiet = await readBoxes(viewer, scene.orgId, dune.id);
    expect(quiet).toHaveLength(1);
    expect(quiet[0]).toMatchObject({
      id: scene.boxId,
      name: "Studio rack",
      role: "on_air",
      state: "enrolled",
      agentVersion: "2027.1.0",
      health: null,
      clock: null,
    });
    expect(await readStreams(viewer, scene.orgId, dune.id)).toEqual([
      {
        id: studio.streamId,
        name: "Radio Dune 128",
        url: "https://stream.radiodune.test/live.mp3",
        state: "unknown",
        checkedAt: null,
        trouble: null,
        badSince: null,
        levelDbfs: null,
        format: null,
        hearsSilence: null,
      },
    ]);
    const [unread] = await readDevices(viewer, scene.orgId, dune.id);
    expect(unread).toMatchObject({
      id: studio.deviceId,
      name: "UPS in the rack",
      model: "UPS (standard UPS-MIB)",
      host: "192.168.1.104",
      state: "unknown",
      toldAt: null,
    });
    expect(unread?.readings.map((reading) => reading.metric)).toEqual([
      "output_source",
      "battery_status",
      "on_battery_s",
      "battery_remaining_min",
      "battery_charge_pct",
      "battery_temperature_c",
      "output_load_pct",
      "alarms",
    ]);
    for (const reading of unread?.readings ?? []) {
      expect(reading).toMatchObject({ text: null, level: "unknown", at: null });
    }

    // The box reports, and Tinbox listens to the stream.
    await boxTells(app, scene, studio);
    await streamIsHeard(app, scene, studio);
    await look(app);
    const now = app.now().toISOString();
    const [box] = await readBoxes(viewer, scene.orgId, dune.id);
    expect(box).toMatchObject({ lastSeenAt: now, clock: { offsetMs: 300, checkedAt: now } });
    expect(box?.health).toMatchObject({ at: now, temperatureC: 47.5, load1m: 0.42 });
    expect(freeWords(box?.health?.diskFreeBytes ?? null, box?.health?.diskTotalBytes ?? null)).toBe(
      "182 GB free of 256 GB",
    );
    expect(freeWords(box?.health?.memoryAvailableBytes ?? null, box?.health?.memoryTotalBytes ?? null)).toBe(
      "5.2 GB free of 8.0 GB",
    );
    // Since when it runs is told to the minute.
    expect(box?.health?.upSince).toMatch(/:00\.000Z$/);
    expect(clockWords(box?.clock?.offsetMs ?? 0)).toBe("0.3 s ahead");

    const [stream] = await readStreams(viewer, scene.orgId, dune.id);
    expect(stream).toMatchObject({ state: "ok", checkedAt: now, trouble: null, badSince: null, hearsSilence: true });
    expect(loudnessWords(stream?.levelDbfs ?? 0)).toBe("−12.2 dBFS");
    expect(formatWords(stream?.format ?? null)).toBe("MP3, 98 kbps, 44.1 kHz, stereo");

    const [ups] = await readDevices(viewer, scene.orgId, dune.id);
    expect(ups).toMatchObject({ state: "answers", toldAt: now });
    expect(ups?.readings.map((reading) => [reading.label, reading.text, reading.level])).toEqual([
      ["power source", "mains", "ok"],
      ["battery", "normal", "ok"],
      ["time on battery", "0 s", "ok"],
      ["time the battery still lasts", "48 min", "ok"],
      ["battery charge", "100 %", "ok"],
      ["battery temperature", "27 °C", "ok"],
      ["load on the output", "34 %", "ok"],
      ["number of alarms the UPS shows", "0", "ok"],
    ]);
    expect((await readMonitoring(viewer, scene.orgId, dune.id)).alerts).toEqual([]);

    // The power goes: the UPS says so, and the alerts are about the UPS.
    await boxTells(app, scene, studio, "battery");
    await look(app);
    const dark = await readMonitoring(viewer, scene.orgId, dune.id);
    expect(dark.level).toBe("warning");
    expect(alertsAbout(dark.alerts, "device", studio.deviceId).map((alert) => [alert.code, alert.title])).toEqual([
      ["device_reading", 'UPS "UPS in the rack": power source is battery'],
      ["device_reading", 'UPS "UPS in the rack": number of alarms the UPS shows is 1'],
    ]);
    expect(alertsAbout(dark.alerts, "box", scene.boxId)).toEqual([]);
    const [onBattery] = await readDevices(viewer, scene.orgId, dune.id);
    expect(onBattery?.readings.map((reading) => [reading.metric, reading.text, reading.level]).slice(0, 2)).toEqual([
      ["output_source", "battery", "warning"],
      ["battery_status", "normal", "ok"],
    ]);

    // The power is back and stays so for longer than a reading must stay right: the alerts are over.
    await studioRunsFor(app, scene, studio, 7 * 60_000);
    expect(await readMonitoring(viewer, scene.orgId, dune.id)).toMatchObject({ level: "ok", alerts: [] });
  });

  test("an invitation: what it is for, accepting it makes an account and signs it in", async () => {
    const invited = await app.call("POST", `/api/orgs/${scene.orgId}/invitations`, {
      cookie: scene.owner.cookie,
      body: { email: "new@horizon.test", role: "member", stationRoles: [] },
    });
    expect(invited.status).toBe(201);
    const token = app.invitationToken("new@horizon.test");

    const tab = browser(app);
    expect(await readInvitation(tab.api, token)).toEqual({
      orgName: "Radio horizon",
      email: "new@horizon.test",
      accountExists: false,
    });

    const short = await failure(
      acceptInvitation(tab.api, token, { name: "Noor", password: "x".repeat(PASSWORD_MIN - 1) }),
    );
    expect(short.status).toBe(400);
    expect(short.issues.map((issue) => issue.path)).toEqual(["password"]);

    expect(await acceptInvitation(tab.api, token, { name: "Noor", password: "x".repeat(PASSWORD_MIN) })).toEqual({
      orgId: scene.orgId,
    });
    const me = await readMe(tab.api);
    expect(me.user.name).toBe("Noor");
    expect(me.orgs.map((org) => org.slug)).toEqual(["horizon"]);

    // Used once: after that the link is like any link that never was.
    expect((await failure(readInvitation(tab.api, token))).status).toBe(404);
    expect((await failure(readInvitation(tab.api, "no-such-invitation"))).status).toBe(404);
  });

  test("an invitation to someone with an account is accepted by signing in to it", async () => {
    const other = await app.newOrg("second");
    const invited = await app.call("POST", `/api/orgs/${other.orgId}/invitations`, {
      cookie: other.owner.cookie,
      body: { email: scene.viewer.email, role: "member", stationRoles: [] },
    });
    expect(invited.status).toBe(201);
    const token = app.invitationToken(scene.viewer.email);

    const stranger = browser(app);
    expect((await readInvitation(stranger.api, token)).accountExists).toBe(true);
    expect(isSignedOut(await failure(acceptInvitation(stranger.api, token)))).toBe(true);

    const tab = browser(app, scene.viewer);
    expect(await acceptInvitation(tab.api, token)).toEqual({ orgId: other.orgId });
    expect((await readMe(tab.api)).orgs.map((org) => org.slug)).toEqual(["horizon", "second"]);
  });

  test("a forgotten password: the mail's link leads to the screen that chooses a new one", async () => {
    const tab = browser(app);
    const mailsBefore = app.mails.length;
    await askForPasswordReset(tab.api, "nobody@horizon.test");
    expect(app.mails).toHaveLength(mailsBefore);

    await askForPasswordReset(tab.api, scene.viewer.email);
    const mail = app.mails.at(-1);
    expect(mail?.to).toBe(scene.viewer.email);
    const link = /https?:\/\/\S+/.exec(mail?.text ?? "")?.[0];
    if (link === undefined) throw new Error("the mail has no link");

    // The link is the API's; it sends the browser on to this app's own screen with the token.
    const url = new URL(link);
    const followed = await app.app.request(`${url.pathname}${url.search}`);
    expect(followed.status).toBe(302);
    const landing = new URL(followed.headers.get("location") ?? "", url);
    expect(landing.pathname).toBe(RESET_PATH);
    const token = landing.searchParams.get("token");
    if (token === null) throw new Error("the link carries no token");

    const short = await failure(choosePassword(tab.api, { token, password: "x".repeat(PASSWORD_MIN - 1) }));
    expect(short.status).toBe(400);
    expect(short.code).toBe("PASSWORD_TOO_SHORT");

    const chosen = "a new and longer password";
    await choosePassword(tab.api, { token, password: chosen });
    expect((await failure(choosePassword(tab.api, { token, password: chosen }))).code).toBe("INVALID_TOKEN");
    expect(isSignedOut(await failure(signIn(tab.api, { email: scene.viewer.email, password: TEST_PASSWORD })))).toBe(
      true,
    );
    await signIn(tab.api, { email: scene.viewer.email, password: chosen });
    expect((await readMe(tab.api)).user.email).toBe(scene.viewer.email);
  });

  // The last to look at a station: the clock moves on to the next hour here.
  test("what a station plays now: nothing without a plan or a box, then an hour as its box tells it", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const second = 1000;
    const minute = 60 * second;

    // A station with no box and no schedule.
    const bare = await readOnAir(owner, scene.orgId, polder.id);
    expect(bare).toMatchObject({ box: null, current: null, next: [] });
    expect(bare.hour).toMatchObject({ scheduled: false, rows: [] });

    const programme = await addProgramme(app, scene);
    const at = (intoHourMs: number): string => new Date(programme.hourStartsAt + intoHourMs).toISOString();
    await boxPlaysTo(app, scene, programme, 23 * minute + 7 * second);
    const seen = await readOnAir(owner, scene.orgId, dune.id);
    const now = Date.parse(seen.now);
    expect(seen.now).toBe(at(23 * minute + 7 * second));
    expect(seen.box).toEqual({ id: scene.boxId, name: "Studio rack", lastSeenAt: seen.now, heard: true });
    expect(seen.hour).toMatchObject({ startsAt: at(0), endsAt: at(60 * minute), scheduled: true });

    // The fifth song is on air, two minutes and forty-one seconds in.
    expect(seen.current).toEqual({
      kind: "item",
      part: "clip",
      content: "song",
      title: "Harbour Wall",
      artists: ["The Tidelines"],
      category: "Gold",
      of: null,
      startedAt: at(20 * minute + 26 * second),
      endsAt: at(24 * minute + 40 * second),
      cut: false,
      introMs: 12 * second,
    });
    if (seen.current === null) throw new Error("nothing is on air");
    expect(kindWords(seen.current)).toBe("Music · Gold");
    const progress = progressOf(seen.current, now);
    expect(progress).toMatchObject({ elapsedMs: 161 * second, totalMs: 254 * second, leftMs: 93 * second });
    expect(remainingWords(progress.leftMs ?? 0)).toBe("−1:33");

    // What comes next leaves out the song without audio, and the song that stands in reserve
    // before the ident: nobody but the box knows whether it will play. The ident keeps its time.
    expect(seen.next.map((row) => [row.title, row.expectedAt, row.start])).toEqual([
      ["Glass Kites", at(24 * minute + 40 * second), "follow"],
      ["Station ident", at(30 * minute), "fixed"],
      ["Second Wind", at(30 * minute + 5 * second), "follow"],
    ]);

    const rows = seen.hour.rows;
    const rowAt = (index: number) => {
      const row = rows[index];
      if (row === undefined) throw new Error(`the hour has no row ${index}`);
      return row;
    };
    expect(rows).toHaveLength(21);
    expect(rows.slice(0, 9).map((row) => [row.title, row.content, stateWords(row, true).word])).toEqual([
      ["Time signal", "jingle", "Played"],
      ["News", "news", "Played"],
      ["After the news", "spot", "Played"],
      ["Low Tide", "song", "Played"],
      ["Dance Hall Sunday", "song", "Played"],
      ["Northbound", "song", "Played"],
      ["Salt and Neon", "song", "Played"],
      ["Harbour Wall", "song", "LIVE"],
      ["Paper Boats", "song", "No audio"],
    ]);
    // The news and the break say how long they were on air, all their clips together.
    expect(rows[1]).toMatchObject({ startedAt: at(5 * second), playedMs: 2 * minute + 57 * second });
    expect(rows[2]).toMatchObject({ startedAt: at(3 * minute + 2 * second), playedMs: 48 * second });
    expect(rows[10]).toMatchObject({ title: "Ferris Wheel Summer", reserve: true, expectedAt: null });
    expect(stateWords(rowAt(10), true).word).toBe("Reserve");
    expect(rows[11]).toMatchObject({ title: "Station ident", state: "queued", start: "fixed" });
    expect(stateWords(rowAt(7), false).word).toBe("Last heard");

    // The next song takes over; the one without audio was passed over.
    await boxPlaysTo(app, scene, programme, 24 * minute + 45 * second);
    const after = await readOnAir(owner, scene.orgId, dune.id);
    expect(after.current).toMatchObject({ title: "Glass Kites", startedAt: at(24 * minute + 40 * second) });
    expect(after.hour.rows[7]).toMatchObject({ title: "Harbour Wall", state: "played", playedMs: 254 * second });
    expect(after.hour.rows[8]).toMatchObject({ title: "Paper Boats", state: "skipped", problem: "no_audio" });

    // A minute and a second without a word from the box: what it said last still shows.
    app.advance(61 * second);
    const quiet = await readOnAir(owner, scene.orgId, dune.id);
    expect(quiet.box).toMatchObject({ heard: false, lastSeenAt: after.now });
    expect(quiet.current).toMatchObject({ title: "Glass Kites" });
  });

  test("nothing became a 500", () => {
    expect(app.errors).toEqual([]);
  });
});
