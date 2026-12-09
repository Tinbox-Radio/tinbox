import type { Tx } from "@tinbox/db";
import { auditLog } from "@tinbox/db/schema";

export interface AuditEntry {
  orgId: string;
  stationId?: string | undefined;
  actor: { kind: "user" | "box" | "system"; id: string };
  /** `<entity>.<verb>`, such as `station.update`. */
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

/** Records a change in the same transaction as the change itself: both happen or neither does. */
export async function writeAudit(tx: Tx, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    orgId: entry.orgId,
    stationId: entry.stationId ?? null,
    actorKind: entry.actor.kind,
    actorId: entry.actor.id,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
  });
}
