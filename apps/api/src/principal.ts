import { isId, type Db, type Tx } from "@tinbox/db";
import { member, station, stationRole, type StationRole } from "@tinbox/db/schema";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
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

/** The station a route under `/stations/:stationId` is about. */
export interface StationContext {
  id: string;
  /** IANA time zone of its broadcast day. */
  timezone: string;
}

export interface StationEnv {
  Variables: { user: SessionUser; principal: Principal; station: StationContext };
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

/**
 * For routes under `/orgs/:orgId/stations/:stationId`: the station must exist in the caller's
 * organisation and the caller must be allowed to see it. Anything else is "not found".
 */
export const requireStation = (db: Db) =>
  createMiddleware<StationEnv>(async (c, next) => {
    const principal = c.get("principal");
    const stationId = c.req.param("stationId");
    if (!stationId || !isId("station", stationId)) throw notFound();
    requireAtStation(principal, "station.view", stationId);
    const [found] = await db.withOrg(principal.orgId, (tx) =>
      tx
        .select({ id: station.id, timezone: station.timezone })
        .from(station)
        .where(and(eq(station.orgId, principal.orgId), eq(station.id, stationId))),
    );
    if (!found) throw notFound();
    c.set("station", found);
    await next();
  });

/** A path parameter that must be an id of this kind; anything else is "not found". */
export function idParam(c: Context, name: string, kind: Parameters<typeof isId>[0]): string {
  const value = c.req.param(name);
  if (!value || !isId(kind, value)) throw notFound();
  return value;
}
