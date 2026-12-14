import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * Listening to a station live: whose sound it would be (the box on air) and whether that box
 * sends it now. The sound itself comes a few parts at a time from a plain address the player
 * asks every second (`livePartsAddress`), with the session's cookie like any other.
 */
export const Live = z.object({
  box: z.object({ id: z.string(), name: z.string(), heard: z.boolean() }).nullable(),
  /** The box sent its sound in the last few seconds: somebody listens already. */
  sending: z.boolean(),
});
export type Live = z.infer<typeof Live>;

const stationOf = (orgId: string, stationId: string) =>
  `/api/orgs/${encodeURIComponent(orgId)}/stations/${encodeURIComponent(stationId)}`;

export const readLive = (api: Api, orgId: string, stationId: string, options?: CallOptions): Promise<Live> =>
  api.get(`${stationOf(orgId, stationId)}/live`, Live, options);

/**
 * What the box on air plays, the parts after `after` (MP3; 204 while nothing new came), with the
 * part to ask after next in the `x-live-last` header. Without `after`, the newest few.
 */
export const livePartsAddress = (orgId: string, stationId: string, after: string | null): string =>
  `${stationOf(orgId, stationId)}/live/parts${after === null ? "" : `?after=${encodeURIComponent(after)}`}`;
