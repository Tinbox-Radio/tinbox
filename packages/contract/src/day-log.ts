import { z } from "zod";
import { LocalDate, Sha256, Timestamp } from "./primitives.ts";

/**
 * The day log: what the box plays on one broadcast day, in order. The cloud has made every
 * choice that needs the library or the calendar; the engine only keeps time. An entry starts
 * when the one before it reaches its segue point (`follow`), or at an instant (`fixed`, `soft`).
 */

const Milliseconds = z.int().min(0);

export const Clip = z
  .strictObject({
    itemId: z.string().min(1),
    sha256: Sha256,
    cueInMs: Milliseconds,
    segueMs: Milliseconds,
    cueOutMs: Milliseconds,
    gainDb: z.number().min(-60).max(30),
    flipRight: z.boolean(),
  })
  .meta({
    id: "Clip",
    description:
      "One file as it is played: from cueInMs to cueOutMs of the decoded audio, with the next entry starting at segueMs (cueInMs <= segueMs <= cueOutMs). gainDb brings it to the station's loudness. flipRight turns the right channel over for a file whose channels are out of phase.",
  });

export const StartFollow = z
  .strictObject({ kind: z.literal("follow") })
  .meta({ id: "StartFollow", description: "Starts when the entry before it reaches its segue point." });

export const StartFixed = z.strictObject({ kind: z.literal("fixed"), at: Timestamp }).meta({
  id: "StartFixed",
  description:
    "Starts at this instant, on the sample. What is on air is cut; entries before it that have not started are skipped.",
});

export const StartSoft = z.strictObject({ kind: z.literal("soft"), at: Timestamp }).meta({
  id: "StartSoft",
  description:
    "Starts when the entry on air at this instant ends; entries before it that have not started by then are skipped. Starts earlier when everything before it has played.",
});

export const LogStart = z.discriminatedUnion("kind", [StartFollow, StartFixed, StartSoft]).meta({ id: "LogStart" });

export const FallbackSkip = z
  .strictObject({ kind: z.literal("skip") })
  .meta({ id: "FallbackSkip", description: "Without a good bulletin the slot plays nothing." });

export const FallbackStale = z.strictObject({ kind: z.literal("stale") }).meta({
  id: "FallbackStale",
  description: "Without a good bulletin the newest one there is plays, however old.",
});

export const FallbackClip = z
  .strictObject({ kind: z.literal("clip"), clip: Clip })
  .meta({ id: "FallbackClip", description: "Without a good bulletin this plays instead." });

export const BulletinFallback = z
  .discriminatedUnion("kind", [FallbackSkip, FallbackStale, FallbackClip])
  .meta({ id: "BulletinFallback" });

const EntryId = z.string().min(1).max(100);

export const ClipEntry = z
  .strictObject({
    kind: z.literal("clip"),
    id: EntryId,
    start: LogStart,
    reserve: z.boolean(),
    clip: Clip,
  })
  .meta({
    id: "ClipEntry",
    description:
      "A song, jingle or spot. reserve marks an entry planned past the next fixed start: it plays only when the hour runs short, and is not missed when it does not.",
  });

export const BulletinEntry = z
  .strictObject({
    kind: z.literal("bulletin"),
    id: EntryId,
    start: LogStart,
    reserve: z.boolean(),
    feedId: z.string().min(1),
    expectedMs: Milliseconds,
    freshFrom: Timestamp.nullable(),
    fallback: BulletinFallback,
    intro: Clip.nullable(),
    outro: Clip.nullable(),
  })
  .meta({
    id: "BulletinEntry",
    description:
      "The newest edition of a feed, chosen by the box when the slot comes up. An edition is good when the cloud received it at or after freshFrom (null: any edition is good). The intro and outro play around a bulletin only, not around the fallback. expectedMs is how long the slot usually takes, for a box that starts in the middle of a day.",
  });

export const LogEntry = z.discriminatedUnion("kind", [ClipEntry, BulletinEntry]).meta({ id: "LogEntry" });

export const DayLog = z
  .strictObject({
    stationId: z.string().min(1),
    date: LocalDate,
    version: z.int().min(1),
    startsAt: Timestamp,
    endsAt: Timestamp,
    entries: z.array(LogEntry).max(20_000),
  })
  .meta({
    id: "DayLog",
    description:
      "One broadcast day of a station, from startsAt up to endsAt. A higher version replaces a lower one whole; entries keep their ids across versions where they stand for the same planned play.",
  });

export const FeedEdition = z
  .strictObject({
    feedId: z.string().min(1),
    editionId: z.string().min(1),
    receivedAt: Timestamp,
    clip: Clip,
  })
  .meta({
    id: "FeedEdition",
    description: "The newest bulletin of a feed, with the moment the cloud received it.",
  });

export type Clip = z.infer<typeof Clip>;
export type LogStart = z.infer<typeof LogStart>;
export type BulletinFallback = z.infer<typeof BulletinFallback>;
export type ClipEntry = z.infer<typeof ClipEntry>;
export type BulletinEntry = z.infer<typeof BulletinEntry>;
export type LogEntry = z.infer<typeof LogEntry>;
export type DayLog = z.infer<typeof DayLog>;
export type FeedEdition = z.infer<typeof FeedEdition>;

/** What the engine is given to play. Each has a golden fixture in fixtures/. */
export const dayLogMessages = { DayLog, FeedEdition } as const;
