import { foreignKey, index, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { authUser } from "./auth.ts";
import { createdAt, timestamptz } from "./columns.ts";
import { org, station } from "./org.ts";

/** An owner may do everything in the organisation; a member only what their station roles allow. */
export const ORG_ROLES = ["owner", "member"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];
export const orgRole = pgEnum("org_role", ORG_ROLES);

/** What each role may do is one table in apps/api/src/permissions.ts. */
export const STATION_ROLES = ["admin", "programmer", "ad_sales", "bulletin_editor", "viewer"] as const;
export type StationRole = (typeof STATION_ROLES)[number];
export const stationRoleKind = pgEnum("station_role_kind", STATION_ROLES);

/** A user's place in an organisation. A user can be a member of several organisations. */
export const member = pgTable(
  "member",
  {
    orgId: orgIdColumn().references(() => org.id),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    role: orgRole("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index("member_user_idx").on(t.userId), ...tenantPolicies()],
);

/** A role a member holds at one station. A member can hold several, and different ones per station. */
export const stationRole = pgTable(
  "station_role",
  {
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id").notNull(),
    userId: text("user_id").notNull(),
    role: stationRoleKind("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.stationId, t.userId, t.role] }),
    foreignKey({
      name: "station_role_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }).onDelete("cascade"),
    // Removing a member removes their roles.
    foreignKey({
      name: "station_role_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [member.orgId, member.userId],
    }).onDelete("cascade"),
    index("station_role_member_idx").on(t.orgId, t.userId),
    ...tenantPolicies(),
  ],
);

export interface InvitedStationRole {
  stationId: string;
  role: StationRole;
}

/**
 * An invitation to join an organisation, sent by email. Only the hash of its token is kept.
 * It is open until it is accepted, revoked or past `expiresAt`.
 */
export const invitation = pgTable(
  "invitation",
  {
    id: text("id").primaryKey(),
    orgId: orgIdColumn().references(() => org.id),
    /** Lower-case. */
    email: text("email").notNull(),
    orgRole: orgRole("org_role").notNull(),
    stationRoles: jsonb("station_roles").$type<InvitedStationRole[]>().notNull(),
    /** Lower-case hex SHA-256 of the token in the invitation link. */
    tokenHash: text("token_hash").notNull(),
    /** A user id, or `operator` for the invitation that starts a new organisation. */
    invitedBy: text("invited_by").notNull(),
    createdAt: createdAt(),
    expiresAt: timestamptz("expires_at").notNull(),
    acceptedAt: timestamptz("accepted_at"),
    revokedAt: timestamptz("revoked_at"),
  },
  (t) => [
    uniqueIndex("invitation_token_key").on(t.tokenHash),
    index("invitation_org_email_idx").on(t.orgId, t.email),
    ...tenantPolicies(),
  ],
);
