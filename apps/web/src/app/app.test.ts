import { describe, expect, test } from "bun:test";
import { ApiError, type Api } from "../api/client.ts";
import { FIRST_PAGE, STATION_PAGES, currentPage, pagesFor } from "./pages.ts";
import { createQueries, meQuery, wayBackAfterSignIn, worthAnotherTry } from "./queries.ts";
import { pickOrg } from "./remember.ts";

const signedOut = () => new ApiError(401, "unauthorized", "Sign in first.");

/** An API that refuses everything the way it does when nobody is signed in. */
const closedApi: Api = {
  get: () => Promise.reject(signedOut()),
  send: () => Promise.reject(signedOut()),
};

describe("what the app has read", () => {
  test("an answer that says the session has ended is told to whoever listens, once per answer", async () => {
    const queries = createQueries();
    let told = 0;
    const stop = queries.onSignedOut(() => {
      told += 1;
    });
    const ask = () =>
      queries.client.fetchQuery({ queryKey: ["org", "org_1"], queryFn: () => Promise.reject(signedOut()) });

    expect(await ask().catch((error: unknown) => error)).toBeInstanceOf(ApiError);
    expect(told).toBe(1);
    await ask().catch(() => null);
    expect(told).toBe(2);

    stop();
    await ask().catch(() => null);
    expect(told).toBe(2);
    queries.client.clear();
  });

  test("a refusal that is not about the session is nobody's news", async () => {
    const queries = createQueries();
    let told = 0;
    queries.onSignedOut(() => {
      told += 1;
    });
    const refused = new ApiError(403, "forbidden", "Your role does not allow this.");
    await queries.client
      .fetchQuery({ queryKey: ["org", "org_1"], queryFn: () => Promise.reject(refused) })
      .catch(() => null);
    expect(told).toBe(0);
    queries.client.clear();
  });

  test('"nobody" is an answer to who is signed in, not the end of a session', async () => {
    const queries = createQueries();
    let told = 0;
    queries.onSignedOut(() => {
      told += 1;
    });
    const answer = await queries.client.ensureQueryData(meQuery(closedApi)).catch((error: unknown) => error);
    expect(answer).toBeInstanceOf(ApiError);
    expect(told).toBe(0);
    queries.client.clear();
  });

  test("asking again is for no answer and for a broken API, twice at most", () => {
    expect(worthAnotherTry(0, new ApiError(0, "unreachable", "No answer."))).toBe(true);
    expect(worthAnotherTry(1, new ApiError(503, "unavailable", "Later."))).toBe(true);
    expect(worthAnotherTry(2, new ApiError(503, "unavailable", "Later."))).toBe(false);
    expect(worthAnotherTry(0, new Error("anything else"))).toBe(true);
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(worthAnotherTry(0, new ApiError(status, "refused", "No."))).toBe(false);
    }
  });
});

describe("a session that ends while a screen is open", () => {
  const alerts = { pathname: "/o/horizon/s/dune/alerts", href: "/o/horizon/s/dune/alerts?state=open" };

  test("leads back to the screen that was open", () => {
    expect(wayBackAfterSignIn(true, alerts)).toBe("/o/horizon/s/dune/alerts?state=open");
  });

  test("changes nothing on a screen anyone may see", () => {
    expect(wayBackAfterSignIn(false, { pathname: "/invite/abc", href: "/invite/abc" })).toBeNull();
  });

  test("changes nothing when the browser is going to sign in already", () => {
    // Signing out: the screen for members is still open while its last answers arrive.
    expect(wayBackAfterSignIn(true, { pathname: "/sign-in", href: "/sign-in?note=signed-out" })).toBeNull();
    // A station may be called anything.
    expect(
      wayBackAfterSignIn(true, { pathname: "/o/horizon/s/sign-in/alerts", href: "/o/horizon/s/sign-in/alerts" }),
    ).toBe("/o/horizon/s/sign-in/alerts");
  });
});

describe("the screens of a station", () => {
  test("a station opens at a screen that is offered to everyone who sees the station", () => {
    const first = STATION_PAGES.find((page) => page.to === FIRST_PAGE);
    expect(first).toBeDefined();
    expect(first?.needs).toBeUndefined();
  });

  test("only groups with a screen in them are shown, in the sidebar's order", () => {
    const groups = pagesFor([]);
    expect(groups.map((entry) => entry.group)).toEqual(["System"]);
    expect(groups.flatMap((entry) => entry.pages.map((page) => page.label))).toEqual(["Alerts"]);
    for (const page of STATION_PAGES) {
      const offered = pagesFor(page.needs === undefined ? [] : [page.needs]).flatMap((entry) => entry.pages);
      expect(offered).toContain(page);
    }
  });

  test("the open screen is told from the routes that match", () => {
    expect(currentPage(["__root__", "/o/$org", "/o/$org/s/$station", "/o/$org/s/$station/alerts"])?.id).toBe("alerts");
    expect(currentPage(["__root__", "/o/$org", "/o/$org/"])).toBeNull();
  });
});

describe("which organisation opens", () => {
  const orgs = [{ slug: "horizon" }, { slug: "delta" }];

  test("the one looked at last, when it is still theirs", () => {
    expect(pickOrg(orgs, "delta")?.slug).toBe("delta");
  });

  test("the first one otherwise, and none for somebody without any", () => {
    expect(pickOrg(orgs, "gone")?.slug).toBe("horizon");
    expect(pickOrg(orgs, null)?.slug).toBe("horizon");
    expect(pickOrg([], "horizon")).toBeNull();
  });
});
