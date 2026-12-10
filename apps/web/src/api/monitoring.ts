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
  /** Why it is over: it came right again, or what it was about is no longer watched. */
  resolution: z.enum(["recovered", "gone"]).nullable(),
  /** Somebody said "I have seen it". Their name is null once their account is gone. */
  acknowledgedAt: z.iso.datetime().nullable(),
  acknowledgedBy: z.object({ userId: z.string(), name: z.string().nullable() }).nullable(),
});
export type Alert = z.infer<typeof Alert>;

/** A page of a station's alerts, the newest first. `more`: older ones are left. */
export const AlertPage = z.object({ alerts: z.array(Alert), more: z.boolean() });
export type AlertPage = z.infer<typeof AlertPage>;

/** One mail about an alert: to whom, about what, and whether it went out. */
export const Notice = z.object({
  /** It opened, a warning became an error, or it is over. */
  event: z.enum(["opened", "worse", "resolved"]),
  userId: z.string(),
  name: z.string().nullable(),
  createdAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
  /** Given up: it could not be sent. */
  failedAt: z.iso.datetime().nullable(),
});
export type Notice = z.infer<typeof Notice>;

export const AlertWithNotices = Alert.extend({ notices: z.array(Notice) });
export type AlertWithNotices = z.infer<typeof AlertWithNotices>;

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

const alertsOf = (orgId: string, stationId: string): string =>
  `/api/orgs/${orgId}/stations/${stationId}/monitoring/alerts`;

/** How many alerts a page of the history holds. */
export const ALERTS_PER_PAGE = 50;

/** The station's alerts that are over, the newest first; `before` is the last id of the page before. */
export function readAlertHistory(
  api: Api,
  orgId: string,
  stationId: string,
  before?: string,
  options?: CallOptions,
): Promise<AlertPage> {
  const query = new URLSearchParams({ state: "resolved", limit: String(ALERTS_PER_PAGE) });
  if (before !== undefined) query.set("before", before);
  return api.get(`${alertsOf(orgId, stationId)}?${query.toString()}`, AlertPage, options);
}

/** One alert, with who was told about it. */
export const readAlert = (
  api: Api,
  orgId: string,
  stationId: string,
  alertId: string,
  options?: CallOptions,
): Promise<AlertWithNotices> =>
  api.get(`${alertsOf(orgId, stationId)}/${encodeURIComponent(alertId)}`, AlertWithNotices, options);

/** "I have seen it." The alert stays open until it is over; the first to say so is kept. */
export const acknowledgeAlert = (api: Api, orgId: string, stationId: string, alertId: string): Promise<Alert> =>
  api.send("POST", `${alertsOf(orgId, stationId)}/${encodeURIComponent(alertId)}/acknowledge`, undefined, Alert);

/** Someone who can see the station. */
export const Person = z.object({ userId: z.string(), name: z.string() });
export type Person = z.infer<typeof Person>;

/** Someone who hears of the station's alerts, with the mildest one they hear of. */
export const Recipient = Person.extend({ minSeverity: Severity });
export type Recipient = z.infer<typeof Recipient>;

export const Recipients = z.object({
  /** The people chosen for the station. Empty: nobody is chosen, and `told` are who is told instead. */
  recipients: z.array(Recipient),
  /** Who is told as things stand: the chosen ones, or the organisation's owners and the station's admins. */
  told: z.array(Recipient),
  /** Everyone who can be chosen: who can see the station. */
  candidates: z.array(Person),
});
export type Recipients = z.infer<typeof Recipients>;

const recipientsOf = (orgId: string, stationId: string): string =>
  `/api/orgs/${orgId}/stations/${stationId}/monitoring/recipients`;

/** Who hears of a station's alerts, and who could. */
export const readRecipients = (
  api: Api,
  orgId: string,
  stationId: string,
  options?: CallOptions,
): Promise<Recipients> => api.get(recipientsOf(orgId, stationId), Recipients, options);

/** Says who hears of a station's alerts from now on: the whole list. An empty one leaves it to the owners and admins. */
export const writeRecipients = (
  api: Api,
  orgId: string,
  stationId: string,
  recipients: readonly { userId: string; minSeverity: Severity }[],
): Promise<Recipients> => api.send("PUT", recipientsOf(orgId, stationId), { recipients }, Recipients);
