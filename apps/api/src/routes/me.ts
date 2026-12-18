import { authUser, LANGUAGES, member, org } from "@tinbox/db/schema";
import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../deps.ts";
import { jsonBody } from "../http.ts";
import { requireUser, type UserEnv } from "../principal.ts";

const LanguageBody = z.object({ language: z.enum(LANGUAGES) }).strict();

/**
 * Who am I, and which organisations am I a member of? And the language I chose for Tinbox
 * (null: none yet, so the web app follows the browser), which only I can change.
 */
export const meRoutes = (deps: AppDeps) =>
  new Hono<UserEnv>()
    .use(requireUser(deps.auth))
    .get("/", async (c) => {
      const user = c.get("user");
      // Across organisations by nature: this is where the caller picks one.
      const { orgs, language } = await deps.db.withSystem("sign-in", async (tx) => ({
        orgs: await tx
          .select({ id: org.id, name: org.name, slug: org.slug, role: member.role })
          .from(member)
          .innerJoin(org, eq(org.id, member.orgId))
          .where(eq(member.userId, user.id))
          .orderBy(asc(org.name)),
        language:
          (await tx.select({ language: authUser.language }).from(authUser).where(eq(authUser.id, user.id)))[0]
            ?.language ?? null,
      }));
      return c.json({ user: { id: user.id, email: user.email, name: user.name }, language, orgs });
    })
    .put("/language", jsonBody(LanguageBody), async (c) => {
      const user = c.get("user");
      const { language } = c.req.valid("json");
      await deps.db.withSystem("sign-in", (tx) =>
        tx.update(authUser).set({ language }).where(eq(authUser.id, user.id)),
      );
      return c.json({ language });
    });
