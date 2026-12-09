import { isId } from "@tinbox/db";
import { z } from "zod";

/** Request bodies of a station's playout settings. */

export const PlayoutSettingsBody = z.strictObject({
  /** The loudness every item is brought to, in LUFS. */
  loudnessLufs: z.number().min(-40).max(-5),
  /** No item's true peak ends above this after its gain, in dBTP. */
  peakCeilingDbtp: z.number().min(-20).max(0),
  /** The category the emergency list is drawn from; null for every song of the library. */
  emergencyCategoryId: z
    .string()
    .refine((value) => isId("category", value), "Not an id of the right kind.")
    .nullable(),
});
