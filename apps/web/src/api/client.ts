import { z } from "zod";
import type { Lang } from "../lib/language.ts";

/** One thing wrong with one field of what was sent. */
export interface Issue {
  path: string;
  message: string;
}

/**
 * A call that did not give what was asked for, in a form a screen can show: `message` is for
 * people, `code` for the program. `status` is the HTTP status, or 0 when no answer came at all.
 */
export class ApiError extends Error {
  override readonly name = "ApiError";
  readonly status: number;
  readonly code: string;
  readonly issues: readonly Issue[];

  constructor(status: number, code: string, message: string, issues: readonly Issue[] = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

export const isApiError = (error: unknown): error is ApiError => error instanceof ApiError;

/** Nobody is signed in, or the session has ended. */
export const isSignedOut = (error: unknown): boolean => isApiError(error) && error.status === 401;

/** The API's own errors: `{ error: { code, message, issues? } }`. */
const Problem = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});

/** What the sign-in paths (Better Auth) answer when they refuse. */
const SignInProblem = z.object({ code: z.string(), message: z.string().optional() });

const WORDS_BY_STATUS: Readonly<Record<number, string>> = {
  401: "Sign in first.",
  403: "Your role does not allow this.",
  404: "This does not exist, or you may not see it.",
  413: "This is too large to send.",
  429: "That was tried too often. Wait a minute and try again.",
};

function wordsFor(status: number): string {
  return (
    WORDS_BY_STATUS[status] ??
    (status >= 500 ? "Something went wrong on our side. Try again in a moment." : "Tinbox could not do this.")
  );
}

function readJson(text: string): { ok: true; value: unknown } | { ok: false } {
  if (text === "") return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function refusal(status: number, text: string): ApiError {
  const body = readJson(text);
  if (body.ok) {
    const ours = Problem.safeParse(body.value);
    if (ours.success) {
      const { code, message, issues } = ours.data.error;
      return new ApiError(status, code, message, issues ?? []);
    }
    const theirs = SignInProblem.safeParse(body.value);
    // Their message is written for developers; ours says what to do.
    if (theirs.success) return new ApiError(status, theirs.data.code, wordsFor(status));
  }
  return new ApiError(status, "unexpected", wordsFor(status));
}

let spoken: Lang = "en";

/** The language the API answers in from now on: its own messages, an alert's words. */
export function speak(lang: Lang): void {
  spoken = lang;
}

const accepted = (): string => (spoken === "nl" ? "nl-BE, nl;q=0.9, en;q=0.5" : "en");

/** How a request leaves: `fetch` in the browser, the API itself in a test. */
export type Fetcher = (path: string, init: RequestInit) => Promise<Response>;

export interface CallOptions {
  /** Gives the call up, as when the screen that asked has gone. */
  signal?: AbortSignal | undefined;
}

export type Method = "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * The one way this app talks to the API. Every answer is checked against a schema before
 * anything is done with it, and everything that can go wrong arrives as an `ApiError`.
 */
export interface Api {
  get<S extends z.ZodType>(path: string, reply: S, options?: CallOptions): Promise<z.output<S>>;
  send<S extends z.ZodType>(
    method: Method,
    path: string,
    body: unknown,
    reply: S,
    options?: CallOptions,
  ): Promise<z.output<S>>;
  /**
   * Sends a file as it is, with its name beside it (`x-file-name`): the one kind of call whose
   * body is not JSON. The answer is JSON like every other.
   */
  sendFile<S extends z.ZodType>(
    method: Method,
    path: string,
    file: Blob,
    name: string,
    reply: S,
    options?: CallOptions,
  ): Promise<z.output<S>>;
  /**
   * Sends a file as it is to an address the API gave for it (an upload straight to the bucket),
   * with one PUT and nothing of the session: no cookie goes with it. Nothing is read of the
   * answer but that it took the file.
   */
  sendAway(address: string, file: Blob, options?: CallOptions): Promise<void>;
}

/**
 * `fetcher` reaches the API; `away` reaches an address elsewhere that the API gave, the
 * browser's own `fetch` unless a test says otherwise.
 */
export function createApi(fetcher: Fetcher, away: Fetcher = (address, init) => fetch(address, init)): Api {
  async function call<S extends z.ZodType>(
    path: string,
    init: RequestInit,
    reply: S,
    options: CallOptions | undefined,
  ): Promise<z.output<S>> {
    let response: Response;
    let text: string;
    try {
      response = await fetcher(path, {
        ...init,
        credentials: "same-origin",
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      text = await response.text();
    } catch (error) {
      // A call that was given up is not a failure: whoever gave it up knows.
      if (options?.signal?.aborted === true) throw error;
      throw new ApiError(0, "unreachable", "Tinbox cannot be reached. Check the connection and try again.");
    }
    if (!response.ok) throw refusal(response.status, text);
    const body = readJson(text);
    const parsed = body.ok ? reply.safeParse(body.value) : null;
    if (parsed === null || !parsed.success) {
      // The API is newer or older than this page: only a fresh page can know it again.
      throw new ApiError(
        response.status,
        "unreadable_reply",
        "Tinbox answered in a way this page does not understand. Reload the page.",
      );
    }
    return parsed.data;
  }

  return {
    get: (path, reply, options) =>
      call(
        path,
        { method: "GET", headers: { accept: "application/json", "accept-language": accepted() } },
        reply,
        options,
      ),
    send: (method, path, body, reply, options) =>
      call(
        path,
        {
          method,
          headers: {
            accept: "application/json",
            "accept-language": accepted(),
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        },
        reply,
        options,
      ),
    sendFile: (method, path, file, name, reply, options) =>
      call(
        path,
        {
          method,
          headers: {
            accept: "application/json",
            "accept-language": accepted(),
            "content-type": "application/octet-stream",
            // A header carries plain letters only; a name with others goes as the API reads it back.
            "x-file-name": encodeURIComponent(name),
          },
          body: file,
        },
        reply,
        options,
      ),
    async sendAway(address, file, options) {
      let response: Response;
      try {
        response = await away(address, {
          method: "PUT",
          headers: { "content-type": "application/octet-stream" },
          body: file,
          credentials: "omit",
          ...(options?.signal ? { signal: options.signal } : {}),
        });
        await response.body?.cancel();
      } catch (error) {
        if (options?.signal?.aborted === true) throw error;
        throw new ApiError(0, "unreachable", "The file could not be sent. Check the connection and try again.");
      }
      if (!response.ok) {
        throw new ApiError(response.status, "not_sent", "The file did not arrive whole. Send it again.");
      }
    },
  };
}

/** The API as the browser reaches it: the same origin as the page, with its cookies. */
export const browserApi = (): Api => createApi((path, init) => fetch(path, init));

/** For a call whose answer is not read. */
export const Anything = z.unknown();
