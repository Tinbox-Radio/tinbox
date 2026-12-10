import { bigint, foreignKey, index, jsonb, pgEnum, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { orgIdColumn, tenantPolicies } from "../tenancy.ts";
import { org, station } from "./org.ts";

export const auditActorKind = pgEnum("audit_actor_kind", ["user", "box", "system"]);

/**
 * The audit trail: who changed what, when, with the values before and after. Append-only: the
 * migration takes UPDATE and DELETE away from both roles.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: orgIdColumn().references(() => org.id),
    stationId: text("station_id"),
    at: timestamp("at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    actorKind: auditActorKind("actor_kind").notNull(),
    /** A user id, a box id, or the name of the job for `system`. */
    actorId: text("actor_id").notNull(),
    /** `<entity>.<verb>`, such as `station.update`. */
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
  },
  (t) => [
    foreignKey({
      name: "audit_log_station_fk",
      columns: [t.orgId, t.stationId],
      foreignColumns: [station.orgId, station.id],
    }),
    index("audit_log_org_at_idx").on(t.orgId, t.at),
    index("audit_log_entity_idx").on(t.orgId, t.entityType, t.entityId),
    // The trail is read newest first, a page at a time, within one organisation.
    index("audit_log_org_id_idx").on(t.orgId, t.id),
    ...tenantPolicies(),
  ],
);
