import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

/**
 * Listening to a station live: whose sound it would be (the box on air) and whether that box
 * sends it now. The sound itself is a plain address the browser's player asks for
 * (`liveSoundAddress`), with the session's cookie like any other.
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

/** What the box on air plays, as one MP3 stream for as long as it sends. */
export const liveSoundAddress = (orgId: string, stationId: string): string =>
  `${stationOf(orgId, stationId)}/live/sound`;
