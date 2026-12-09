import { isId } from "@tinbox/db";
import { ALERT_SEVERITIES } from "@tinbox/db/schema";
import { z } from "zod";

/** Queries and bodies of a station's monitoring: its alerts, and who hears about them. */

export const AlertsQuery = z.object({
  /** `open`: what is wrong now. `resolved`: what is over. Left out: both. */
  state: z.enum(["open", "resolved", "all"]).default("all"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** The last alert of the page before: only alerts that opened before it are listed. */
  before: z
    .string()
    .refine((value) => isId("alert", value), "Not an alert id.")
    .optional(),
});

/**
 * The whole list of who hears about the station's alerts. An empty list goes back to the
 * defaults: the organisation's owners and the station's admins, about everything.
 */
export const RecipientsBody = z.strictObject({
  recipients: z
    .array(
      z.strictObject({
        userId: z.string().refine((value) => isId("user", value), "Not a user id."),
        /** The mildest alert this person wants to hear about. */
        minSeverity: z.enum(ALERT_SEVERITIES),
      }),
    )
    .max(100),
});
