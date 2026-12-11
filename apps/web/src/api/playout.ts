import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * How a station's boxes play: the loudness every item is brought to, the ceiling no peak goes
 * over, and where the emergency list comes from. Anyone who sees the station reads it; who holds
 * `programming.edit` there changes it, always whole.
 */
export const PlayoutSettings = z.object({
  /** The loudness every item is brought to, in LUFS. */
  loudnessLufs: z.number(),
  /** No item's true peak ends above this after its gain, in dBTP. */
  peakCeilingDbtp: z.number(),
  /** The category the emergency list is drawn from, with what lies below it; null for the whole library. */
  emergencyCategoryId: z.string().nullable(),
});
export type PlayoutSettings = z.infer<typeof PlayoutSettings>;

const settingsOf = (orgId: string, stationId: string): string =>
  `/api/orgs/${encodeURIComponent(orgId)}/stations/${encodeURIComponent(stationId)}/playout/settings`;

export const readPlayoutSettings = (
  api: Api,
  orgId: string,
  stationId: string,
  options?: CallOptions,
): Promise<PlayoutSettings> => api.get(settingsOf(orgId, stationId), PlayoutSettings, options);

/** Puts these settings in place of the station's. The API refuses a category that is not in the library. */
export const savePlayoutSettings = (
  api: Api,
  orgId: string,
  stationId: string,
  settings: PlayoutSettings,
): Promise<PlayoutSettings> => api.send("PUT", settingsOf(orgId, stationId), settings, PlayoutSettings);
