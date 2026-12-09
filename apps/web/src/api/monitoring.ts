import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

export const Severity = z.enum(["warning", "error"]);
export type Severity = z.infer<typeof Severity>;

/** What a health light shows. `unknown`: nothing is open, but nobody has looked lately either. */
export const Level = z.enum(["ok", "warning", "error", "unknown"]);
export type Level = z.infer<typeof Level>;

export const Alert = z.object({
  id: z.string(),
  code: z.string(),
  severity: Severity,
  /** `recovering`: it looks right again, and the alert closes when it stays so. */
  state: z.enum(["open", "recovering", "resolved"]),
  subject: z.object({ kind: z.string(), id: z.string(), name: z.string() }),
  /** What is wrong, in one line, and in a sentence or two. */
  title: z.string(),
  text: z.string(),
  openedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  acknowledgedAt: z.iso.datetime().nullable(),
});
export type Alert = z.infer<typeof Alert>;

export const Monitoring = z.object({
  /** The API's own clock when it answered. */
  now: z.iso.datetime(),
  level: Level,
  /** When the station was last looked at, and whether that is too long ago to go by. */
  watch: z.object({ at: z.iso.datetime().nullable(), late: z.boolean() }),
  /** Everything that is wrong now: errors first, then the oldest first. */
  alerts: z.array(Alert),
});
export type Monitoring = z.infer<typeof Monitoring>;

/** How a station stands. */
export const readMonitoring = (
  api: Api,
  orgId: string,
  stationId: string,
  options?: CallOptions,
): Promise<Monitoring> => api.get(`/api/orgs/${orgId}/stations/${stationId}/monitoring`, Monitoring, options);
