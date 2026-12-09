/**
 * This app's reading of the API, against the API itself: every schema here is parsed from a real
 * answer, so a change on either side that the other does not follow fails in this file.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestApp, TEST_PASSWORD, type TestApp } from "@tinbox/api/testing";
import { isApiError, isSignedOut, type ApiError } from "./client.ts";
import { acceptInvitation, readInvitation } from "./invitations.ts";
import { acknowledgeAlert, readAlert, readAlertHistory, readMonitoring } from "./monitoring.ts";
import { readOrg } from "./orgs.ts";
import { boxComesBack, boxFallsSilent, look, mailGoesOut, makeScene, type Scene } from "../testing/scene.ts";
import { askForPasswordReset, choosePassword, PASSWORD_MIN, readMe, RESET_PATH, signIn, signOut } from "./session.ts";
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

  test("nothing became a 500", () => {
    expect(app.errors).toEqual([]);
  });
});
