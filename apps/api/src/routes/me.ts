import { member, org } from "@tinbox/db/schema";
import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppDeps } from "../deps.ts";
import { requireUser, type UserEnv } from "../principal.ts";

/** Who am I, and which organisations am I a member of? */
export const meRoutes = (deps: AppDeps) =>
  new Hono<UserEnv>().use(requireUser(deps.auth)).get("/", async (c) => {
    const user = c.get("user");
    // Across organisations by nature: this is where the caller picks one.
    const orgs = await deps.db.withSystem("sign-in", (tx) =>
      tx
        .select({ id: org.id, name: org.name, slug: org.slug, role: member.role })
        .from(member)
        .innerJoin(org, eq(org.id, member.orgId))
        .where(eq(member.userId, user.id))
        .orderBy(asc(org.name)),
    );
    return c.json({ user, orgs });
  });
