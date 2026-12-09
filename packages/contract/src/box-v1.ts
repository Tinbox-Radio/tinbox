import { z } from "zod";
import { Clip, FeedEdition } from "./day-log.ts";
import { BoxId, LocalDate, PublicKey, Seq, Sha256, Signature, Timestamp } from "./primitives.ts";

/**
 * Becoming a box. A person makes the box in the web app and gets a code; the box, which made
 * its own Ed25519 key on first start, sends the code once with its public key.
 */
export const AgentVersion = z
  .string()
  .min(1)
  .max(64)
  .meta({ id: "AgentVersion", description: "The version of the software on the box, as it names itself." });

export const EnrolRequest = z
  .strictObject({
    code: z.string().min(8).max(40),
    publicKey: PublicKey,
    agentVersion: AgentVersion,
  })
  .meta({
    id: "EnrolRequest",
    description:
      "POST /box/v1/enrol. The code as a person reads it in the web app; letter case, spaces and dashes do not matter. A code works once.",
  });

export const EnrolReply = z
  .strictObject({
    boxId: BoxId,
    stationId: z.string().min(1),
    name: z.string().min(1),
  })
  .meta({ id: "EnrolReply", description: "Who the box is from now on." });

/**
 * Signing in. The box asks for a challenge, signs it with its key and gets a token that is good
 * for under an hour. Every other request carries the token: `Authorization: Bearer <token>`.
 */
export const Nonce = z
  .string()
  .min(16)
  .max(512)
  .meta({ id: "Nonce", description: "A challenge's text. The box sends it back as it came." });

export const ChallengeRequest = z
  .strictObject({ boxId: BoxId })
  .meta({ id: "ChallengeRequest", description: "POST /box/v1/challenge." });

export const Challenge = z
  .strictObject({
    nonce: Nonce,
    expiresAt: Timestamp,
  })
  .meta({
    id: "Challenge",
    description:
      "What to sign: the UTF-8 bytes of the three lines 'tinbox box sign-in v1', the box id and the nonce, joined by a line feed, with none at the end.",
  });

export const TokenRequest = z
  .strictObject({
    boxId: BoxId,
    nonce: Nonce,
    signature: Signature,
    agentVersion: AgentVersion,
  })
  .meta({ id: "TokenRequest", description: "POST /box/v1/token." });

export const TokenReply = z
  .strictObject({
    token: z.string().min(1).max(1024),
    expiresAt: Timestamp,
  })
  .meta({
    id: "TokenReply",
    description: "The token for every other request. Sign in again a few minutes before it expires, or after a 401.",
  });

/** Down: what the box should hold. Fetching the same manifest twice changes nothing. */
export const DayLogRef = z
  .strictObject({
    date: LocalDate,
    version: z.int().min(1),
  })
  .meta({ id: "DayLogRef", description: "A day whose log is at GET /box/v1/days/{date}." });

export const FileRef = z
  .strictObject({
    sha256: Sha256,
    sizeBytes: z.int().min(0),
  })
  .meta({ id: "FileRef", description: "A file at GET /box/v1/files/{sha256}; a Range request resumes a download." });

export const Manifest = z
  .strictObject({
    stationId: z.string().min(1),
    playerVersion: z.string().min(1).nullable(),
    days: z.array(DayLogRef).max(31),
    editions: z.array(FeedEdition).max(1000),
    filler: z.array(Clip).max(1000),
    files: z.array(FileRef).max(200_000),
  })
  .meta({
    id: "Manifest",
    description:
      "GET /box/v1/manifest: everything one box should hold. days are the coming days with the version of each log; editions is the newest bulletin of every feed; filler is the emergency list; files is every file all of that needs, each once. playerVersion is the software the box should run, null to stay as it is. The reply's ETag changes when the manifest does; sent back as If-None-Match it gets a 304.",
  });

/** Up: outbox entries, sent in batches and acknowledged by highest sequence. */
export const AirPart = z.enum(["clip", "intro", "bulletin", "stale_bulletin", "outro", "fallback", "filler"]).meta({
  id: "AirPart",
  description:
    "Which part of a log entry went on air: the clip of a clip entry; a bulletin slot's intro, its bulletin (good, or stale and played because the slot says so), its outro or its fallback clip; filler is a clip of the emergency list.",
});

export const AirEnding = z.enum(["complete", "trimmed", "failed"]).meta({
  id: "AirEnding",
  description:
    "How a clip left the air: it reached its segue point, it was cut (by a fixed start, or the emergency list by the log coming back), or its file broke.",
});

export const AsRunEntry = z
  .strictObject({
    kind: z.literal("as_run"),
    seq: Seq,
    at: Timestamp,
    entryId: z.string().min(1).max(100).nullable(),
    part: AirPart,
    itemId: z.string().min(1),
    editionId: z.string().min(1).nullable(),
    playedMs: z.int().min(0),
    ending: AirEnding,
  })
  .meta({
    id: "AsRunEntry",
    description:
      "One clip that went on air, reported when it ended. at is its first frame; playedMs runs to where the next one took over. entryId is the day log's entry, null for the emergency list. itemId is the clip's itemId; editionId names the bulletin when it was one.",
  });

/** The `source` of what a box says about itself. */
export const BOX_SOURCE = "box";

export const ReadingSource = z.string().min(1).max(64).meta({
  id: "ReadingSource",
  description: "What a reading is about: 'box' for the box itself, else the id of a device at its station.",
});

export const Metric = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/)
  .meta({
    id: "Metric",
    description: "What was measured, with its unit at the end: disk_free_bytes, temperature_c, forward_power_w.",
  });

export const BoxMetric = z
  .enum([
    "disk_free_bytes",
    "disk_total_bytes",
    "memory_available_bytes",
    "memory_total_bytes",
    "temperature_c",
    "load_1m",
    "uptime_s",
  ])
  .meta({
    id: "BoxMetric",
    description:
      "What a box measures about itself (source 'box'). disk_* is the file system its audio is on; memory_available_bytes is what programs can still get without swapping; temperature_c is the hottest of its sensors; load_1m is the load average over a minute; uptime_s counts since the machine started.",
  });

export const ReadingEntry = z
  .strictObject({
    kind: z.literal("reading"),
    seq: Seq,
    at: Timestamp,
    source: ReadingSource,
    metric: Metric,
    value: z.number(),
  })
  .meta({
    id: "ReadingEntry",
    description:
      "One measurement, at the instant it was taken. A box sends a reading when the value has changed enough to matter and every few minutes while it has not, so the newest reading of a metric is how things stand.",
  });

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

export const OutboxId = z
  .string()
  .regex(/^[0-9a-f]{16,32}$/)
  .meta({
    id: "OutboxId",
    description:
      "Names one outbox of a box: drawn at random when the box makes its outbox new (a first start, a new disk, a store that broke). Sequence numbers count within it, so a box that starts counting again never writes over what it reported before.",
  });

export const OutboxBatch = z
  .strictObject({
    boxId: BoxId,
    outboxId: OutboxId,
    sentAt: Timestamp,
    entries: z.array(OutboxEntry).min(1).max(1000),
  })
  .meta({
    id: "OutboxBatch",
    description:
      "POST /box/v1/outbox: entries of one outbox, sent in the order of their sequence numbers. Sending an entry again changes nothing. sentAt is the box's clock as the request leaves, by which the cloud sees how far that clock is off.",
  });

export const OutboxAck = z
  .strictObject({
    highestSeq: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .meta({
    id: "OutboxAck",
    description: "The highest sequence the cloud holds of the batch's outbox; the box deletes up to here.",
  });

export type EnrolRequest = z.infer<typeof EnrolRequest>;
export type EnrolReply = z.infer<typeof EnrolReply>;
export type ChallengeRequest = z.infer<typeof ChallengeRequest>;
export type Challenge = z.infer<typeof Challenge>;
export type TokenRequest = z.infer<typeof TokenRequest>;
export type TokenReply = z.infer<typeof TokenReply>;
export type DayLogRef = z.infer<typeof DayLogRef>;
export type FileRef = z.infer<typeof FileRef>;
export type Manifest = z.infer<typeof Manifest>;
export type AsRunEntry = z.infer<typeof AsRunEntry>;
export type BoxMetric = z.infer<typeof BoxMetric>;
export type ReadingEntry = z.infer<typeof ReadingEntry>;
export type OutboxEntry = z.infer<typeof OutboxEntry>;
export type OutboxId = z.infer<typeof OutboxId>;
export type OutboxBatch = z.infer<typeof OutboxBatch>;
export type OutboxAck = z.infer<typeof OutboxAck>;

/** The bytes a box signs to sign in (see `Challenge`). */
export const signInMessage = (boxId: string, nonce: string): Uint8Array =>
  new TextEncoder().encode(`tinbox box sign-in v1\n${boxId}\n${nonce}`);

/** The top-level messages of /box/v1. Each has a golden fixture in fixtures/. */
export const boxV1Messages = {
  EnrolRequest,
  EnrolReply,
  ChallengeRequest,
  Challenge,
  TokenRequest,
  TokenReply,
  Manifest,
  OutboxBatch,
  OutboxAck,
} as const;
