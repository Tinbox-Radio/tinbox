import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { jsonBody } from "../http.ts";
import { AcceptInvitation } from "../schemas.ts";
import { acceptInvitation, lookUpInvitation } from "../services/invitations.ts";

/** The invitation link's own endpoints. No session needed: the token is the key. */
export const invitationRoutes = (deps: AppDeps) =>
  new Hono()
    .get("/:token", async (c) => c.json(await lookUpInvitation(deps, c.req.param("token"))))
    .post("/:token/accept", jsonBody(AcceptInvitation), async (c) => {
      const body = c.req.valid("json");
      const session = await deps.auth.api.getSession({ headers: c.req.raw.headers });
      const sessionUser = session ? { id: session.user.id, email: session.user.email, name: session.user.name } : null;
      const accepted = await acceptInvitation(deps, c.req.param("token"), {
        sessionUser,
        name: body.name,
        password: body.password,
      });
      // A new account comes with its session: pass Better Auth's cookies on.
      for (const cookie of accepted.sessionHeaders?.getSetCookie() ?? []) {
        c.header("set-cookie", cookie, { append: true });
      }
      return c.json({ orgId: accepted.orgId });
    });
