import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { createApi, isApiError, isSignedOut, type ApiError, type Fetcher } from "./client.ts";

const Thing = z.object({ id: z.string() });

const answering =
  (status: number, body: string, seen: { path: string; init: RequestInit }[] = []): Fetcher =>
  (path, init) => {
    seen.push({ path, init });
    return Promise.resolve(new Response(body, { status }));
  };

const failure = async (run: Promise<unknown>): Promise<ApiError> => {
  const error: unknown = await run.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (!isApiError(error)) throw new Error(`expected an ApiError, got ${String(error)}`);
  return error;
};

describe("the API client", () => {
  test("a GET asks for JSON with the page's cookies and gives the answer the schema knows", async () => {
    const seen: { path: string; init: RequestInit }[] = [];
    const api = createApi(answering(200, '{"id":"org_1","more":"ignored"}', seen));
    expect(await api.get("/api/thing", Thing)).toEqual({ id: "org_1" });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path).toBe("/api/thing");
    expect(seen[0]?.init.method).toBe("GET");
    expect(seen[0]?.init.credentials).toBe("same-origin");
    expect(new Headers(seen[0]?.init.headers).get("accept")).toBe("application/json");
    expect(seen[0]?.init.body).toBeUndefined();
  });

  test("a change is sent as JSON", async () => {
    const seen: { path: string; init: RequestInit }[] = [];
    const api = createApi(answering(201, '{"id":"stn_1"}', seen));
    expect(await api.send("POST", "/api/things", { name: "Radio Dune" }, Thing)).toEqual({ id: "stn_1" });
    expect(seen[0]?.init.method).toBe("POST");
    expect(new Headers(seen[0]?.init.headers).get("content-type")).toBe("application/json");
    expect(seen[0]?.init.body).toBe('{"name":"Radio Dune"}');
  });

  test("a file sent away goes as it is, to that address alone and without the page's cookies", async () => {
    const api = createApi(answering(500, "never asked"), answering(200, '{"name":"uploads/x"}', []));
    const seen: { path: string; init: RequestInit }[] = [];
    const away = createApi(answering(500, "never asked"), answering(200, "", seen));
    const file = new Blob(["audio"]);
    expect(await api.sendAway("https://storage.example/upload?upload_id=1", file)).toBeUndefined();
    await away.sendAway("https://storage.example/upload?upload_id=1", file);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path).toBe("https://storage.example/upload?upload_id=1");
    expect(seen[0]?.init.method).toBe("PUT");
    expect(seen[0]?.init.credentials).toBe("omit");
    expect(seen[0]?.init.body).toBe(file);
    expect(new Headers(seen[0]?.init.headers).get("content-type")).toBe("application/octet-stream");
  });

  test("a file the address did not take, or that could not leave, is an ApiError with words for people", async () => {
    const refused = await failure(
      createApi(answering(500, ""), answering(410, "gone")).sendAway("https://s.example/u", new Blob(["a"])),
    );
    expect([refused.status, refused.code]).toEqual([410, "not_sent"]);
    const lost = await failure(
      createApi(answering(500, ""), () => Promise.reject(new TypeError("Failed to fetch"))).sendAway(
        "https://s.example/u",
        new Blob(["a"]),
      ),
    );
    expect([lost.status, lost.code]).toEqual([0, "unreachable"]);
    expect(lost.message).not.toContain("Failed to fetch");
  });

  test("a file is sent as it is, with its name where a header can carry it", async () => {
    const seen: { path: string; init: RequestInit }[] = [];
    const api = createApi(answering(201, '{"id":"edn_1"}', seen));
    const file = new Blob(["audio"]);
    expect(await api.sendFile("PUT", "/api/things/file", file, "nieuws 11u één.mp3", Thing)).toEqual({
      id: "edn_1",
    });
    const headers = new Headers(seen[0]?.init.headers);
    expect(seen[0]?.init.method).toBe("PUT");
    expect(seen[0]?.init.credentials).toBe("same-origin");
    expect(seen[0]?.init.body).toBe(file);
    expect(headers.get("content-type")).toBe("application/octet-stream");
    expect(headers.get("x-file-name")).toBe("nieuws%2011u%20%C3%A9%C3%A9n.mp3");
    expect(decodeURIComponent(headers.get("x-file-name") ?? "")).toBe("nieuws 11u één.mp3");
  });

  test("the API's own refusal keeps its code, its words and its issues", async () => {
    const body = JSON.stringify({
      error: {
        code: "invalid_request",
        message: "The request is not valid.",
        issues: [{ path: "name", message: "Too short." }],
      },
    });
    const error = await failure(createApi(answering(400, body)).send("POST", "/api/things", {}, Thing));
    expect(error.status).toBe(400);
    expect(error.code).toBe("invalid_request");
    expect(error.message).toBe("The request is not valid.");
    expect(error.issues).toEqual([{ path: "name", message: "Too short." }]);
    expect(isSignedOut(error)).toBe(false);
  });

  test("a refusal of the sign-in paths keeps its code and gets our words", async () => {
    const body = JSON.stringify({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
    const error = await failure(createApi(answering(401, body)).send("POST", "/api/auth/sign-in/email", {}, Thing));
    expect(error.code).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(error.message).toBe("Sign in first.");
    expect(isSignedOut(error)).toBe(true);
  });

  test.each([
    [401, "Sign in first."],
    [403, "Your role does not allow this."],
    [404, "This does not exist, or you may not see it."],
    [429, "That was tried too often. Wait a minute and try again."],
    [418, "Tinbox could not do this."],
    [502, "Something went wrong on our side. Try again in a moment."],
  ])("a refusal nobody worded (%i) still says something a person can read", async (status, words) => {
    for (const body of ["", "<html>Bad gateway</html>", '{"unexpected":true}', "null"]) {
      const error = await failure(createApi(answering(status, body)).get("/api/thing", Thing));
      expect(error.status).toBe(status);
      expect(error.code).toBe("unexpected");
      expect(error.message).toBe(words);
    }
  });

  test("an answer the page does not understand is an error, never half a value", async () => {
    for (const body of ['{"id":7}', "{}", "[]", "not json", ""]) {
      const error = await failure(createApi(answering(200, body)).get("/api/thing", Thing));
      expect(error.code).toBe("unreadable_reply");
      expect(error.status).toBe(200);
      expect(error.message).toContain("Reload the page");
    }
  });

  test("an empty answer is fine where nothing is read from it", async () => {
    expect(await createApi(answering(200, "")).send("POST", "/api/auth/sign-out", {}, z.unknown())).toBeNull();
  });

  test("no answer at all says so, without the browser's own words", async () => {
    const api = createApi(() => Promise.reject(new TypeError("Failed to fetch: ECONNREFUSED 10.0.0.7")));
    const error = await failure(api.get("/api/thing", Thing));
    expect(error.status).toBe(0);
    expect(error.code).toBe("unreachable");
    expect(error.message).not.toContain("10.0.0.7");
  });

  test("a call that was given up is not turned into a failure of the API", async () => {
    const gone = new AbortController();
    const api = createApi(
      (_path, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("gone", "AbortError")), {
            once: true,
          });
        }),
    );
    const asked = api.get("/api/thing", Thing, { signal: gone.signal });
    gone.abort();
    const error: unknown = await asked.then(
      () => null,
      (thrown: unknown) => thrown,
    );
    expect(isApiError(error)).toBe(false);
    expect(error).toBeInstanceOf(DOMException);
  });
});
