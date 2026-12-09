import { BOX_ROLES } from "@tinbox/db/schema";
import { z } from "zod";

const BoxName = z.string().trim().min(1).max(80);

export const NewBoxBody = z.strictObject({
  name: BoxName,
  /** Left out: on air when the station has no box on air yet, otherwise standing by. */
  role: z.enum(BOX_ROLES).optional(),
});

export const BoxChangeBody = z
  .strictObject({
    name: BoxName.optional(),
    role: z.enum(BOX_ROLES).optional(),
  })
  .refine((change) => change.name !== undefined || change.role !== undefined, {
    message: "Give a name or a role to change.",
  });
