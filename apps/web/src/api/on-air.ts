import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";
import { NotPlayable } from "./library.ts";

/**
 * What a station plays now, as the API tells it: the clip on air as its box said it, what is
 * expected next, and the hour with how each entry went.
 */

const When = z.iso.datetime();

/** What a row or the clip on air is: an entry of the plan, or something that aired without one. */
export const OnAirKind = z.enum(["item", "bulletin", "break", "emergency", "other"]);
export type OnAirKind = z.infer<typeof OnAirKind>;

/** What it sounds like: the kind of its library item, or of its feed. A break is `spot`. */
export const OnAirContent = z.enum(["song", "jingle", "spot", "promo", "news", "weather", "other"]);
export type OnAirContent = z.infer<typeof OnAirContent>;

export const OnAirRow = z.object({
  /** The schedule entry; null for what aired without being planned in the hour. */
  entryId: z.string().nullable(),
  kind: OnAirKind,
  content: OnAirContent.nullable(),
  /** The item's title, the feed's name or the break's; null when it is not known any more. */
  title: z.string().nullable(),
  artists: z.array(z.string()),
  category: z.string().nullable(),
  /** How the plan starts it; null for what was not planned. */
  start: z.enum(["follow", "fixed", "soft"]).nullable(),
  /** It plays only when the hour runs short. */
  reserve: z.boolean(),
  /** How long the plan has it. */
  lengthMs: z.number().nullable(),
  state: z.enum(["played", "on_air", "queued", "skipped", "failed"]),
  /** The bulletin's fallback played, a bulletin older than allowed played, or it was cut short. */
  note: z.enum(["fallback", "stale", "cut"]).nullable(),
  /** Why no box was given it, for an entry that has not played. */
  problem: NotPlayable.nullable(),
  plannedAt: When.nullable(),
  startedAt: When.nullable(),
  playedMs: z.number().nullable(),
  /** When a queued entry is expected; null when it is not expected to play. */
  expectedAt: When.nullable(),
});
export type OnAirRow = z.infer<typeof OnAirRow>;

export const OnAirNow = z.object({
  kind: OnAirKind,
  /** Which part of its entry: `filler` is the emergency list, `intro` a bulletin's opening tune. */
  part: z.string(),
  content: OnAirContent.nullable(),
  title: z.string().nullable(),
  artists: z.array(z.string()),
  category: z.string().nullable(),
  /** The break or the feed the clip is a part of, when it is one of several. */
  of: z.string().nullable(),
  startedAt: When,
  /** When it is expected to hand over; null when nobody knows how long it is. */
  endsAt: When.nullable(),
  /** A fixed start will end it before its own end. */
  cut: z.boolean(),
  introMs: z.number().nullable(),
  /**
   * The file the clip plays and the stretch of it that goes on air (`untilMs` null: to its end);
   * null for a clip without a file of its own, such as silence.
   */
  audio: z.object({ fileId: z.string(), fromMs: z.number(), untilMs: z.number().nullable() }).nullable(),
});
export type OnAirNow = z.infer<typeof OnAirNow>;

/** How far a box is in fetching the audio it plays: a day plays only once all its files are here. */
export const BoxAudio = z.object({ wanted: z.number(), missing: z.number(), at: When });
export type BoxAudio = z.infer<typeof BoxAudio>;

export const OnAir = z.object({
  /** The API's clock when it answered: what "remaining" is counted from, not the browser's clock. */
  now: When,
  /**
   * The box on air; `heard` while it spoke to Tinbox in the last minute. Null without a box.
   * `audio`: how far it is in fetching the files it plays, as it last said; null when it never said.
   */
  box: z
    .object({
      id: z.string(),
      name: z.string(),
      lastSeenAt: When.nullable(),
      heard: z.boolean(),
      audio: BoxAudio.nullable(),
    })
    .nullable(),
  current: OnAirNow.nullable(),
  next: z.array(OnAirRow),
  hour: z.object({ startsAt: When, endsAt: When, scheduled: z.boolean(), rows: z.array(OnAirRow) }),
});
export type OnAir = z.infer<typeof OnAir>;

export const readOnAir = (api: Api, orgId: string, stationId: string, options?: CallOptions): Promise<OnAir> =>
  api.get(`/api/orgs/${orgId}/stations/${stationId}/on-air`, OnAir, options);
