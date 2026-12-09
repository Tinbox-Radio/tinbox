import { isId, type Db, type Tx } from "@tinbox/db";
import { member, stationRole, type StationRole } from "@tinbox/db/schema";
import { and, eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import type { Auth } from "./auth.ts";
import { forbidden, notFound, unauthenticated } from "./http.ts";
import { canAtStation, canInOrg, type OrgPermission, type Principal, type StationPermission } from "./permissions.ts";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export interface UserEnv {
  Variables: { user: SessionUser };
}

export interface OrgEnv {
  Variables: { user: SessionUser; principal: Principal };
}

/** Reads the session cookie; answers 401 without one. */
export const requireUser = (auth: Auth) =>
  createMiddleware<UserEnv>(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) throw unauthenticated();
    c.set("user", { id: session.user.id, email: session.user.email, name: session.user.name });
    await next();
  });

export async function loadPrincipal(tx: Tx, userId: string, orgId: string): Promise<Principal | null> {
  const [membership] = await tx
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.orgId, orgId), eq(member.userId, userId)));
  if (!membership) return null;
  const roles = await tx
    .select({ stationId: stationRole.stationId, role: stationRole.role })
    .from(stationRole)
    .where(and(eq(stationRole.orgId, orgId), eq(stationRole.userId, userId)));
  const stationRoles = new Map<string, Set<StationRole>>();
  for (const row of roles) {
    const held = stationRoles.get(row.stationId) ?? new Set<StationRole>();
    held.add(row.role);
    stationRoles.set(row.stationId, held);
  }
  return { userId, orgId, orgRole: membership.role, stationRoles };
}

/**
 * For routes under `/orgs/:orgId`: the caller must be a member of that organisation. Anyone else,
 * and any id that is not an organisation, gets "not found".
 */
export const requireMember = (db: Db) =>
  createMiddleware<OrgEnv>(async (c, next) => {
    const orgId = c.req.param("orgId");
    if (!orgId || !isId("org", orgId)) throw notFound();
    const user = c.get("user");
    const principal = await db.withOrg(orgId, (tx) => loadPrincipal(tx, user.id, orgId));
    if (!principal) throw notFound();
    c.set("principal", principal);
    await next();
  });

/** Throws 403 unless the principal holds the permission for the organisation. */
export function requireInOrg(principal: Principal, permission: OrgPermission): void {
  if (!canInOrg(principal, permission)) throw forbidden();
}

/**
 * Throws unless the principal holds the permission at the station. A member with no role at the
 * station is told "not found": to them it is someone else's station.
 */
export function requireAtStation(principal: Principal, permission: StationPermission, stationId: string): void {
  if (canAtStation(principal, permission, stationId)) return;
  throw canAtStation(principal, "station.view", stationId) ? forbidden() : notFound();
}
