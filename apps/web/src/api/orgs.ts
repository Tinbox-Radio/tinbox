import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

export const Station = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  /** IANA time zone of the station's broadcast day. */
  timezone: z.string(),
  archived: z.boolean(),
  /** What the caller may do at this station, such as `programming.edit`. */
  permissions: z.array(z.string()),
});
export type Station = z.infer<typeof Station>;

export const OrgHome = z.object({
  org: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
  role: z.enum(["owner", "member"]),
  /** What the caller may do with what the stations share, such as `library.edit`. */
  permissions: z.array(z.string()),
  /** The stations the caller may see. */
  stations: z.array(Station),
});
export type OrgHome = z.infer<typeof OrgHome>;

/** An organisation as the caller sees it: its stations and what they may do there. */
export const readOrg = (api: Api, orgId: string, options?: CallOptions): Promise<OrgHome> =>
  api.get(`/api/orgs/${orgId}`, OrgHome, options);
