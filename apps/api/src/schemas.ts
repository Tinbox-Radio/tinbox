import { isId } from "@tinbox/db";
import { ORG_ROLES, STATION_ROLES } from "@tinbox/db/schema";
import { z } from "zod";
import { MIN_PASSWORD_LENGTH } from "./auth.ts";

/** Request bodies of the people API. Box messages live in @tinbox/contract. */

const isTimeZone = (value: string): boolean => {
  try {
    // Throws a RangeError for a name the runtime's time zone data does not know.
    return Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
};

export const Name = z.string().trim().min(1).max(80);
export const Slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lower-case letters, digits and single hyphens.")
  .max(40);
export const TimeZone = z.string().refine(isTimeZone, "Not an IANA time zone, such as Europe/Brussels.");
export const Email = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());

export const OrgRole = z.enum(ORG_ROLES);
export const StationRole = z.enum(STATION_ROLES);
export const StationRoleGrant = z.strictObject({ stationId: z.string().min(1), role: StationRole });

export const NewStation = z.strictObject({ name: Name, slug: Slug, timezone: TimeZone });
export const StationPatch = z.strictObject({
  name: Name.optional(),
  timezone: TimeZone.optional(),
  archived: z.boolean().optional(),
});

export const MemberUpdate = z.strictObject({ role: OrgRole, stationRoles: z.array(StationRoleGrant).max(200) });
export const NewInvitation = z.strictObject({
  email: Email,
  role: OrgRole,
  stationRoles: z.array(StationRoleGrant).max(200),
});
export const AcceptInvitation = z.strictObject({
  /** Only for someone without an account yet. */
  name: Name.optional(),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(128).optional(),
});

/** The largest id an entry of the trail can have: what the database's `bigint` holds. */
const LAST_ENTRY_ID = 9_223_372_036_854_775_807n;
/** An id, a date or a job's name: what an entry names its actor and its thing by. */
const Named = z.string().regex(/^[\w.:-]{1,64}$/, "Not an id.");

/** What narrows the audit trail down. Everything given must hold. */
const trailQuery = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Return entries older than this entry id. */
  before: z.coerce.bigint().positive().max(LAST_ENTRY_ID).optional(),
  /** Only changes to this kind of thing, such as `clock`, or to one of several: `clock,feed`. */
  entityType: z
    .string()
    .regex(/^[a-z_]{1,40}(,[a-z_]{1,40}){0,11}$/, "Not a kind of thing, or several with commas between them.")
    .transform((value) => value.split(","))
    .optional(),
  /** Only changes to this one thing. */
  entityId: Named.optional(),
  /** Only what this person, box or job did. */
  actorId: Named.optional(),
  /** Only what happened at this moment or before it. */
  until: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
};

/** The trail of one station. */
export const StationAuditQuery = z.strictObject(trailQuery);
/** The trail of the organisation, or of one of its stations alone. */
export const AuditQuery = z.strictObject({
  ...trailQuery,
  stationId: z
    .string()
    .refine((value) => isId("station", value), "Not an id of the right kind.")
    .optional(),
});
