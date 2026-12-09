import { isForeignKeyViolation, isUniqueViolation, newId, type Tx } from "@tinbox/db";
import { auditLog, authUser, invitation, member, org, station, stationRole } from "@tinbox/db/schema";
import { and, asc, desc, eq, gt, isNull, lt } from "drizzle-orm";
import { Hono } from "hono";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, invalid, jsonBody, notFound, queryParams } from "../http.ts";
import { canAtStation, permissionsAtStation, permissionsInOrg } from "../permissions.ts";
import { requireAtStation, requireInOrg, requireMember, requireUser, type OrgEnv } from "../principal.ts";
import { AuditQuery, MemberUpdate, NewInvitation, NewStation, StationPatch } from "../schemas.ts";
import { createInvitation, sendInvitationMail } from "../services/invitations.ts";

const stationJson = (row: typeof station.$inferSelect) => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  timezone: row.timezone,
  archived: row.archivedAt !== null,
});

/** Throws if the change would leave the organisation without an owner. Locks the owner rows first. */
async function keepAnOwner(tx: Tx, orgId: string, losingUserId: string): Promise<void> {
  const owners = await tx
    .select({ userId: member.userId })
    .from(member)
    .where(and(eq(member.orgId, orgId), eq(member.role, "owner")))
    .for("update");
  if (owners.every((owner) => owner.userId === losingUserId)) {
    throw conflict("last_owner", "An organisation keeps at least one owner.");
  }
}

/** Everything under `/api/orgs/:orgId`. The caller is a member; each handler checks what they may do. */
export const orgRoutes = (deps: AppDeps) =>
  new Hono<OrgEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))

    .get("/", async (c) => {
      const principal = c.get("principal");
      const found = await deps.db.withOrg(principal.orgId, async (tx) => {
        const [row] = await tx.select().from(org).where(eq(org.id, principal.orgId));
        const stations = await tx
          .select()
          .from(station)
          .where(eq(station.orgId, principal.orgId))
          .orderBy(asc(station.name));
        return row ? { row, stations } : null;
      });
      if (!found) throw notFound();
      return c.json({
        org: { id: found.row.id, name: found.row.name, slug: found.row.slug },
        role: principal.orgRole,
        // What the caller may do with what the organisation shares, such as the library.
        permissions: permissionsInOrg(principal),
        stations: found.stations
          .filter((row) => canAtStation(principal, "station.view", row.id))
          .map((row) => ({
            ...stationJson(row),
            roles: [...(principal.stationRoles.get(row.id) ?? [])],
            permissions: permissionsAtStation(principal, row.id),
          })),
      });
    })

    .post("/stations", jsonBody(NewStation), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const body = c.req.valid("json");
      const id = newId("station");
      try {
        const created = await deps.db.withOrg(principal.orgId, async (tx) => {
          const [row] = await tx
            .insert(station)
            .values({
              id,
              orgId: principal.orgId,
              name: body.name,
              slug: body.slug,
              timezone: body.timezone,
              createdAt: deps.now(),
            })
            .returning();
          if (!row) throw new Error("insert returned no row");
          await writeAudit(tx, {
            orgId: principal.orgId,
            stationId: id,
            actor: { kind: "user", id: principal.userId },
            action: "station.create",
            entityType: "station",
            entityId: id,
            after: stationJson(row),
          });
          return row;
        });
        return c.json(stationJson(created), 201);
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("slug_taken", "A station with this slug exists already.");
        throw error;
      }
    })

    .patch("/stations/:stationId", jsonBody(StationPatch), async (c) => {
      const principal = c.get("principal");
      const stationId = c.req.param("stationId");
      const body = c.req.valid("json");
      requireAtStation(principal, "station.manage", stationId);
      if (body.archived !== undefined) requireInOrg(principal, "org.manage");

      const updated = await deps.db.withOrg(principal.orgId, async (tx) => {
        const [before] = await tx.select().from(station).where(eq(station.id, stationId)).for("update");
        if (!before) return null;
        const archivedAt =
          body.archived === undefined ? before.archivedAt : body.archived ? (before.archivedAt ?? deps.now()) : null;
        const [after] = await tx
          .update(station)
          .set({ name: body.name ?? before.name, timezone: body.timezone ?? before.timezone, archivedAt })
          .where(eq(station.id, stationId))
          .returning();
        if (!after) return null;
        await writeAudit(tx, {
          orgId: principal.orgId,
          stationId,
          actor: { kind: "user", id: principal.userId },
          action: "station.update",
          entityType: "station",
          entityId: stationId,
          before: stationJson(before),
          after: stationJson(after),
        });
        return after;
      });
      if (!updated) throw notFound();
      return c.json(stationJson(updated));
    })

    .get("/members", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const { members, roles } = await deps.db.withOrg(principal.orgId, async (tx) => ({
        members: await tx
          .select({ userId: member.userId, role: member.role, name: authUser.name, email: authUser.email })
          .from(member)
          .innerJoin(authUser, eq(authUser.id, member.userId))
          .where(eq(member.orgId, principal.orgId))
          .orderBy(asc(authUser.name)),
        roles: await tx.select().from(stationRole).where(eq(stationRole.orgId, principal.orgId)),
      }));
      return c.json({
        members: members.map((m) => ({
          ...m,
          stationRoles: roles
            .filter((r) => r.userId === m.userId)
            .map((r) => ({ stationId: r.stationId, role: r.role })),
        })),
      });
    })

    .put("/members/:userId", jsonBody(MemberUpdate), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const userId = c.req.param("userId");
      const body = c.req.valid("json");
      try {
        const done = await deps.db.withOrg(principal.orgId, async (tx) => {
          const [before] = await tx
            .select()
            .from(member)
            .where(and(eq(member.orgId, principal.orgId), eq(member.userId, userId)));
          if (!before) return false;
          if (before.role === "owner" && body.role !== "owner") await keepAnOwner(tx, principal.orgId, userId);
          const rolesBefore = await tx
            .select({ stationId: stationRole.stationId, role: stationRole.role })
            .from(stationRole)
            .where(and(eq(stationRole.orgId, principal.orgId), eq(stationRole.userId, userId)));
          await tx
            .update(member)
            .set({ role: body.role })
            .where(and(eq(member.orgId, principal.orgId), eq(member.userId, userId)));
          await tx
            .delete(stationRole)
            .where(and(eq(stationRole.orgId, principal.orgId), eq(stationRole.userId, userId)));
          if (body.stationRoles.length > 0) {
            await tx
              .insert(stationRole)
              .values(
                body.stationRoles.map((grant) => ({
                  orgId: principal.orgId,
                  stationId: grant.stationId,
                  userId,
                  role: grant.role,
                })),
              )
              .onConflictDoNothing();
          }
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "member.update",
            entityType: "member",
            entityId: userId,
            before: { role: before.role, stationRoles: rolesBefore },
            after: { role: body.role, stationRoles: body.stationRoles },
          });
          return true;
        });
        if (!done) throw notFound();
      } catch (error) {
        if (isForeignKeyViolation(error)) throw invalid([{ path: "stationRoles", message: "Unknown station." }]);
        throw error;
      }
      return c.json({ userId, role: body.role, stationRoles: body.stationRoles });
    })

    .delete("/members/:userId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const userId = c.req.param("userId");
      const removed = await deps.db.withOrg(principal.orgId, async (tx) => {
        const [before] = await tx
          .select()
          .from(member)
          .where(and(eq(member.orgId, principal.orgId), eq(member.userId, userId)));
        if (!before) return false;
        if (before.role === "owner") await keepAnOwner(tx, principal.orgId, userId);
        await tx.delete(member).where(and(eq(member.orgId, principal.orgId), eq(member.userId, userId)));
        await writeAudit(tx, {
          orgId: principal.orgId,
          actor: { kind: "user", id: principal.userId },
          action: "member.remove",
          entityType: "member",
          entityId: userId,
          before: { role: before.role },
        });
        return true;
      });
      if (!removed) throw notFound();
      return c.body(null, 204);
    })

    .get("/invitations", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const now = deps.now();
      const open = await deps.db.withOrg(principal.orgId, (tx) =>
        tx
          .select({
            id: invitation.id,
            email: invitation.email,
            role: invitation.orgRole,
            stationRoles: invitation.stationRoles,
            createdAt: invitation.createdAt,
            expiresAt: invitation.expiresAt,
          })
          .from(invitation)
          .where(
            and(
              eq(invitation.orgId, principal.orgId),
              isNull(invitation.acceptedAt),
              isNull(invitation.revokedAt),
              gt(invitation.expiresAt, now),
            ),
          )
          .orderBy(desc(invitation.createdAt)),
      );
      return c.json({ invitations: open });
    })

    .post("/invitations", jsonBody(NewInvitation), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const body = c.req.valid("json");
      const now = deps.now();
      const created = await deps.db.withOrg(principal.orgId, async (tx) => {
        const [existing] = await tx
          .select({ userId: member.userId })
          .from(member)
          .innerJoin(authUser, eq(authUser.id, member.userId))
          .where(and(eq(member.orgId, principal.orgId), eq(authUser.email, body.email)));
        if (existing) throw conflict("already_member", "This person is a member already.");
        const [orgRow] = await tx.select({ name: org.name }).from(org).where(eq(org.id, principal.orgId));
        if (!orgRow) throw notFound();
        const invited = await createInvitation(tx, {
          orgId: principal.orgId,
          email: body.email,
          orgRole: body.role,
          stationRoles: body.stationRoles,
          invitedBy: principal.userId,
          now,
        });
        await writeAudit(tx, {
          orgId: principal.orgId,
          actor: { kind: "user", id: principal.userId },
          action: "invitation.create",
          entityType: "invitation",
          entityId: invited.id,
          after: { email: body.email, role: body.role, stationRoles: body.stationRoles },
        });
        return { ...invited, orgName: orgRow.name };
      });
      await sendInvitationMail(deps.mailer, {
        to: body.email,
        orgName: created.orgName,
        token: created.token,
        publicUrl: deps.publicUrl,
      });
      return c.json({ id: created.id, email: body.email, expiresAt: created.expiresAt }, 201);
    })

    .delete("/invitations/:invitationId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const invitationId = c.req.param("invitationId");
      const now = deps.now();
      const revoked = await deps.db.withOrg(principal.orgId, async (tx) => {
        const rows = await tx
          .update(invitation)
          .set({ revokedAt: now })
          .where(and(eq(invitation.id, invitationId), isNull(invitation.acceptedAt), isNull(invitation.revokedAt)))
          .returning({ id: invitation.id, email: invitation.email });
        const [row] = rows;
        if (!row) return false;
        await writeAudit(tx, {
          orgId: principal.orgId,
          actor: { kind: "user", id: principal.userId },
          action: "invitation.revoke",
          entityType: "invitation",
          entityId: row.id,
          before: { email: row.email },
        });
        return true;
      });
      if (!revoked) throw notFound();
      return c.body(null, 204);
    })

    .get("/audit", queryParams(AuditQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "org.manage");
      const query = c.req.valid("query");
      const rows = await deps.db.withOrg(principal.orgId, (tx) =>
        tx
          .select()
          .from(auditLog)
          .where(
            and(
              eq(auditLog.orgId, principal.orgId),
              query.before === undefined ? undefined : lt(auditLog.id, query.before),
            ),
          )
          .orderBy(desc(auditLog.id))
          .limit(query.limit),
      );
      return c.json({
        entries: rows.map((row) => ({ ...row, id: row.id.toString() })),
        // Pass as `before` to read on; null when this was the last page.
        next: rows.length === query.limit ? (rows.at(-1)?.id.toString() ?? null) : null,
      });
    });
