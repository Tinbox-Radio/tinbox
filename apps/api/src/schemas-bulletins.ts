import { z } from "zod";
import { Day } from "./schemas-programming.ts";

/** Queries of a station's bulletins: how its feeds stand, and what arrived. */

/** The days to list airings for: today (the station's) when left out, a week at most. */
export const BulletinStatusQuery = z.object({
  from: Day.optional(),
  days: z.coerce.number().int().min(1).max(7).default(1),
});

export const EditionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
