import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * The audit trail as the API tells it: who changed what and when, the newest first. A
 * station's trail is what was changed there; the organisation's is everything, also what its
 * stations share.
 */

export const TrailEntry = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  /** The station it was changed at; null for what the organisation's stations share. */
  stationId: z.string().nullable(),
  /** A person, a box, or Tinbox itself. A kind this page does not know yet is still somebody. */
  actorKind: z.string(),
  actorId: z.string(),
  /** What the person or the box is called; null for Tinbox itself and for who is not known any more. */
  actorName: z.string().nullable(),
  /** `<what>.<verb>`, such as `clock.update`. */
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  /** What the thing was called when it changed, as far as the entry or its id still says. */
  entityName: z.string().nullable(),
  /** The thing as it was recorded before and after: whatever the change wrote down. */
  before: z.unknown(),
  after: z.unknown(),
});
export type TrailEntry = z.infer<typeof TrailEntry>;

export const Trail = z.object({
  entries: z.array(TrailEntry),
  /** What the ids in the entries name, as it is called now; an id that is missing names something that is gone. */
  names: z.record(z.string(), z.string()),
  /** What to ask `before` to read on; null on the last page. */
  next: z.string().nullable(),
});
export type Trail = z.infer<typeof Trail>;

/** What the trail is kept to. */
export interface TrailAsk {
  /** Only these kinds of thing. */
  entityType?: readonly string[] | undefined;
  entityId?: string | undefined;
  actorId?: string | undefined;
  /** Only entries older than this one. */
  before?: string | undefined;
  limit?: number | undefined;
}

/** A station's trail, or with no station the organisation's (its owners' to read). */
export function readTrail(
  api: Api,
  orgId: string,
  stationId: string | null,
  asked: TrailAsk,
  options?: CallOptions,
): Promise<Trail> {
  const query = new URLSearchParams();
  if (asked.entityType !== undefined && asked.entityType.length > 0)
    query.set("entityType", asked.entityType.join(","));
  if (asked.entityId !== undefined) query.set("entityId", asked.entityId);
  if (asked.actorId !== undefined) query.set("actorId", asked.actorId);
  if (asked.before !== undefined) query.set("before", asked.before);
  if (asked.limit !== undefined) query.set("limit", String(asked.limit));
  const at = stationId === null ? `/api/orgs/${orgId}` : `/api/orgs/${orgId}/stations/${stationId}`;
  const said = query.toString();
  return api.get(`${at}/audit${said === "" ? "" : `?${said}`}`, Trail, options);
}
