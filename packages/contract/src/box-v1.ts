import { z } from "zod";
import { BoxId, LocalDate, Seq, Sha256, Timestamp } from "./primitives.ts";

/** Down: what the box should hold. Fetching the same manifest twice changes nothing. */
export const DayLogRef = z
  .strictObject({
    date: LocalDate,
    version: z.int().min(1),
  })
  .meta({ id: "DayLogRef" });

export const FileRef = z
  .strictObject({
    sha256: Sha256,
    sizeBytes: z.int().min(0),
  })
  .meta({ id: "FileRef" });

export const Manifest = z
  .strictObject({
    manifestVersion: z.int().min(1),
    generatedAt: Timestamp,
    playerVersion: z.string().min(1),
    days: z.array(DayLogRef),
    files: z.array(FileRef),
  })
  .meta({
    id: "Manifest",
    description: "Desired state for one box: next 7 days, every file they need, player version.",
  });

/** Up: outbox entries, sent in batches and acknowledged by highest sequence. */
export const AsRunEntry = z
  .strictObject({
    kind: z.literal("as_run"),
    seq: Seq,
    at: Timestamp,
    itemId: z.string().min(1),
    sha256: Sha256,
    playedMs: z.int().min(0),
  })
  .meta({ id: "AsRunEntry" });

export const ReadingEntry = z
  .strictObject({
    kind: z.literal("reading"),
    seq: Seq,
    at: Timestamp,
    source: z.string().min(1),
    metric: z.string().min(1),
    value: z.number(),
  })
  .meta({ id: "ReadingEntry" });

export const AlarmEntry = z
  .strictObject({
    kind: z.literal("alarm"),
    seq: Seq,
    at: Timestamp,
    source: z.string().min(1),
    severity: z.enum(["warning", "error"]),
    message: z.string().min(1),
  })
  .meta({ id: "AlarmEntry" });

export const OutboxEntry = z
  .discriminatedUnion("kind", [AsRunEntry, ReadingEntry, AlarmEntry])
  .meta({ id: "OutboxEntry" });

export const OutboxBatch = z
  .strictObject({
    boxId: BoxId,
    entries: z.array(OutboxEntry).min(1).max(1000),
  })
  .meta({ id: "OutboxBatch" });

export const OutboxAck = z
  .strictObject({
    highestSeq: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .meta({ id: "OutboxAck", description: "Highest sequence the cloud holds; the box deletes up to here." });

export type Manifest = z.infer<typeof Manifest>;
export type OutboxEntry = z.infer<typeof OutboxEntry>;
export type OutboxBatch = z.infer<typeof OutboxBatch>;
export type OutboxAck = z.infer<typeof OutboxAck>;

/** The top-level messages of /box/v1. Each has a golden fixture in fixtures/. */
export const boxV1Messages = { Manifest, OutboxBatch, OutboxAck } as const;
