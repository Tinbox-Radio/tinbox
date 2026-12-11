import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestApp, TEST_PUBLIC_URL, type TestApp } from "@tinbox/api/testing";
import { browser } from "../testing/browser.ts";
import { makeItem, readItem, sendItemAudio } from "./library.ts";

describe("an item's audio where uploads go to the bucket directly", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ directUploads: true });
  });

  afterAll(async () => {
    await app.dispose();
  });

  test("goes to the bucket, never through the API, and the API then takes it in", async () => {
    const org = await app.newOrg("quay");
    const as = browser(app, org.owner);
    const item = await makeItem(as.api, org.orgId, {
      kind: "song",
      title: "Harbour lights",
      artists: [],
      categoryIds: [],
      attributes: {},
      year: null,
      album: null,
      code: null,
      dayPartId: null,
    });
    const content = "a recording of an hour, here a short one";
    const given = await sendItemAudio(
      as.api,
      org.orgId,
      item.id,
      new Blob([content]),
      "harbour lights één.mp3",
      "measure",
    );
    expect(given.changed).toBe(true);
    expect(given.item.audio?.bytes).toBe(content.length);
    expect((await readItem(as.api, org.orgId, item.id)).audio?.bytes).toBe(content.length);

    const audio = `/api/orgs/${org.orgId}/library/items/${item.id}/audio`;
    expect(as.calls).toEqual([
      `POST /api/orgs/${org.orgId}/library/items`,
      `POST ${audio}/upload`,
      `PUT ${app.bucket?.url ?? ""}`,
      `POST ${audio}/uploaded?cues=measure`,
      `GET /api/orgs/${org.orgId}/library/items/${item.id}`,
    ]);
    // Opened for the page's own address, so that the bucket answers the browser.
    expect(app.bucket?.opened.at(-1)?.origin).toBe(TEST_PUBLIC_URL);
  });

  test("nothing became a 500", () => {
    expect(app.errors).toEqual([]);
  });
});
