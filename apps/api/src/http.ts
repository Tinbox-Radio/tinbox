import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import type { z } from "zod";

/** Every error body has this shape. `code` is for programs, `message` for people. */
export interface ErrorBody {
  error: { code: string; message: string; issues?: { path: string; message: string }[] };
}

const errorResponse = (status: 400 | 401 | 403 | 404 | 409, body: ErrorBody): HTTPException =>
  new HTTPException(status, {
    res: new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  });

/**
 * "Not found" is also the answer for something that exists in another organisation or that the
 * caller may not see, so the API never confirms what exists elsewhere.
 */
export const notFound = (): HTTPException =>
  errorResponse(404, { error: { code: "not_found", message: "Not found." } });

export const unauthenticated = (): HTTPException =>
  errorResponse(401, { error: { code: "unauthenticated", message: "Sign in first." } });

export const forbidden = (): HTTPException =>
  errorResponse(403, { error: { code: "forbidden", message: "Your role does not allow this." } });

export const conflict = (code: string, message: string): HTTPException =>
  errorResponse(409, { error: { code, message } });

/** The request is well formed and still cannot be taken: `code` says why, for programs. */
export const refused = (code: string, message: string): HTTPException =>
  errorResponse(400, { error: { code, message } });

export const invalid = (issues: { path: string; message: string }[]): HTTPException =>
  errorResponse(400, { error: { code: "invalid_request", message: "The request is not valid.", issues } });

const issuesOf = (error: z.ZodError): { path: string; message: string }[] =>
  error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));

const JSON_TYPE = /^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i;

/**
 * Validates a JSON body against a Zod schema; the handler reads it with `c.req.valid("json")`.
 * The body must be sent as JSON: Hono would read any other content type as an empty object.
 */
export const jsonBody = <T extends z.ZodType>(schema: T) =>
  validator("json", (value: unknown, c): z.output<T> => {
    if (!JSON_TYPE.test(c.req.header("content-type") ?? "")) {
      throw invalid([{ path: "", message: "Send the body as application/json." }]);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw invalid(issuesOf(parsed.error));
    return parsed.data;
  });

/** Validates the query string; the handler reads it with `c.req.valid("query")`. */
export const queryParams = <T extends z.ZodType>(schema: T) =>
  validator("query", (value: unknown): z.output<T> => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw invalid(issuesOf(parsed.error));
    return parsed.data;
  });
