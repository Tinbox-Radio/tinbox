import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitlist } from "@tinbox/db/schema";
import { asc } from "drizzle-orm";
import { WAITLIST_PER_MINUTE } from "./routes/site.ts";
import { createTestApp, TEST_PUBLIC_URL, TEST_SITE_URL, type TestApp } from "./testing.ts";

let api: TestApp;

beforeAll(async () => {
  api = await createTestApp();
});

afterAll(async () => {
  await api.dispose();
});

/** The website's waitlist form, posted as a browser posts it. */
const ask = (fields: Record<string, string>, origin: string = TEST_SITE_URL) =>
  api.app.request("/site/v1/waitlist", {
    method: "POST",
    headers: { origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

const onTheList = () =>
  api.t.db.withSystem("waitlist", (tx) => tx.select().from(waitlist).orderBy(asc(waitlist.email)));

describe("the waitlist form of the website", () => {
  test("an address goes on the list once, and the page that thanks them says so in their language", async () => {
    const first = await ask({ email: "  Anna@Station.example ", station: "Radio Duin", country: "be", language: "nl" });
    expect(first.status).toBe(303);
    expect(first.headers.get("location")).toBe(`${TEST_SITE_URL}/nl/waitlist/thanks/`);

    api.advance(60_000);
    // Asked again in French, without a station: the station stays, the language follows.
    const again = await ask({ email: "anna@station.example", station: "", country: "", language: "fr" });
    expect(again.headers.get("location")).toBe(`${TEST_SITE_URL}/fr/waitlist/thanks/`);

    const rows = await onTheList();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.email).toBe("anna@station.example");
    expect(row?.station).toBe("Radio Duin");
    expect(row?.country).toBe("BE");
    expect(row?.language).toBe("fr");
    expect(row?.askedAt.getTime()).toBe((row?.joinedAt.getTime() ?? 0) + 60_000);
  });

  test("what is not an address is sent back to be checked, and nothing is kept", async () => {
    const reply = await ask({ email: "not an address", language: "es" });
    expect(reply.status).toBe(303);
    expect(reply.headers.get("location")).toBe(`${TEST_SITE_URL}/es/waitlist/check/`);
    const odd = await ask({ email: "b@station.example", country: "Belgium", language: "en" });
    expect(odd.headers.get("location")).toBe(`${TEST_SITE_URL}/en/waitlist/check/`);
    expect((await onTheList()).map((row) => row.email)).toEqual(["anna@station.example"]);
  });

  test("a program that fills the field nobody sees is thanked and kept off", async () => {
    const reply = await ask({ email: "bot@spam.example", website: "https://spam.example", language: "en" });
    expect(reply.headers.get("location")).toBe(`${TEST_SITE_URL}/en/waitlist/thanks/`);
    expect((await onTheList()).map((row) => row.email)).toEqual(["anna@station.example"]);
  });

  test("a language that is not one goes to the English pages", async () => {
    const reply = await ask({ email: "x", language: "../../evil" });
    expect(reply.headers.get("location")).toBe(`${TEST_SITE_URL}/en/waitlist/check/`);
  });

  test("only the website may send it, and only as a form", async () => {
    expect((await ask({ email: "c@station.example", language: "en" }, TEST_PUBLIC_URL)).status).toBe(403);
    expect((await ask({ email: "c@station.example", language: "en" }, "https://elsewhere.example")).status).toBe(403);
    const json = await api.app.request("/site/v1/waitlist", {
      method: "POST",
      headers: { origin: TEST_SITE_URL, "content-type": "application/json" },
      body: JSON.stringify({ email: "c@station.example", language: "en" }),
    });
    expect(json.status).toBe(400);
    expect((await onTheList()).map((row) => row.email)).toEqual(["anna@station.example"]);
  });

  test("more asks in a minute than a person makes are told to come back later", async () => {
    api.advance(61_000);
    const answers: (string | null)[] = [];
    for (let n = 0; n <= WAITLIST_PER_MINUTE; n += 1) {
      answers.push((await ask({ email: `p${n}@station.example`, language: "en" })).headers.get("location"));
    }
    expect(answers.slice(0, -1).every((at) => at === `${TEST_SITE_URL}/en/waitlist/thanks/`)).toBe(true);
    expect(answers.at(-1)).toBe(`${TEST_SITE_URL}/en/waitlist/later/`);
    api.advance(61_000);
    expect((await ask({ email: "late@station.example", language: "en" })).headers.get("location")).toBe(
      `${TEST_SITE_URL}/en/waitlist/thanks/`,
    );
  });
});

describe("an API without a website", () => {
  test("takes no waitlist form", async () => {
    const bare = await createTestApp({ siteUrl: null });
    try {
      const reply = await bare.app.request("/site/v1/waitlist", {
        method: "POST",
        headers: { origin: TEST_SITE_URL, "content-type": "application/x-www-form-urlencoded" },
        body: "email=a%40b.example&language=en",
      });
      expect(reply.status).toBe(404);
    } finally {
      await bare.dispose();
    }
  });
});
