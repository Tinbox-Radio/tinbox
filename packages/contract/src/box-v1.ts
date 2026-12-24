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

export const SystemVersion = z
  .string()
  .regex(/^[0-9a-z][0-9a-z.~_-]{0,63}$/)
  .meta({
    id: "SystemVersion",
    description:
      "The version of the system the box started, as its disk names itself (IMAGE_VERSION in its os-release).",
  });

export const EnrolRequest = z
  .strictObject({
    code: z.string().min(8).max(40),
    publicKey: PublicKey,
    agentVersion: AgentVersion,
  })
  .meta({
    id: "EnrolRequest",
    description:
      "POST /box/v1/enrol. The code as a person typed it at the box: only its letters count, in either case, and whatever else was typed among them is passed over. A code works once.",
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
    systemVersion: SystemVersion.optional(),
  })
  .meta({
    id: "TokenRequest",
    description:
      "POST /box/v1/token. A box that runs from a Tinbox disk also says which system it started; a box that does not leaves systemVersion out.",
  });

export const TokenReply = z
  .strictObject({
    token: z.string().min(1).max(1024),
    expiresAt: Timestamp,
  })
  .meta({
    id: "TokenReply",
    description: "The token for every other request. Sign in again a few minutes before it expires, or after a 401.",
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

/** The reading every device has: 1 when it answered the box's last look, 0 when it has not for three looks in a row. */
export const ANSWERS_METRIC = "answers";

export const Oid = z
  .string()
  .max(640)
  .regex(/^[0-2](\.(0|[1-9][0-9]{0,9})){1,127}$/)
  .meta({
    id: "Oid",
    description: "An SNMP object id in numbers, with its instance: 1.3.6.1.2.1.1.3.0.",
  });

export const DeviceReading = z
  .strictObject({
    metric: Metric,
    oid: Oid,
    scale: z.number(),
    offset: z.number(),
    step: z.number().min(0),
  })
  .meta({
    id: "DeviceReading",
    description:
      "One number to read from a device: the value at oid, times scale, plus offset, is the reading of metric. It is sent when it moved by step or more since it was last sent (0: at every change) and every few minutes while it has not.",
  });

export const SnmpAccess = z
  .strictObject({
    version: z.enum(["v1", "v2c"]),
    community: z.string().min(1).max(255),
  })
  .meta({
    id: "SnmpAccess",
    description:
      "How the box asks a device: the SNMP version and the community to read with. A secret: never logged or printed.",
  });

export const DevicePlan = z
  .strictObject({
    deviceId: ReadingSource,
    host: z.string().min(2).max(45),
    port: z.int().min(1).max(65_535),
    snmp: SnmpAccess,
    everyS: z.int().min(5).max(3600),
    readings: z.array(DeviceReading).min(1).max(100),
  })
  .meta({
    id: "DevicePlan",
    description:
      "A device at the station that the box reads over SNMP every everyS seconds, at an IP address (host) on the box's own network. Each number becomes a reading with deviceId as its source. The box also sends the reading 'answers' of every device: 1 when it answered, 0 after three looks in a row without an answer.",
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

export const SystemOffer = z
  .strictObject({
    version: SystemVersion,
    file: FileRef,
    installAt: Timestamp.nullable(),
  })
  .meta({
    id: "SystemOffer",
    description:
      "A new system for the box: a signed RAUC bundle at GET /box/v1/files/{sha256}. The box may fetch it at once. It installs it and starts again from it at installAt or as soon after as it can; null means not yet, and a later manifest says when.",
  });

export const Manifest = z
  .strictObject({
    stationId: z.string().min(1),
    playerVersion: z.string().min(1).nullable(),
    days: z.array(DayLogRef).max(31),
    editions: z.array(FeedEdition).max(1000),
    filler: z.array(Clip).max(1000),
    files: z.array(FileRef).max(200_000),
    devices: z.array(DevicePlan).max(50),
    system: SystemOffer.nullable(),
  })
  .meta({
    id: "Manifest",
    description:
      "GET /box/v1/manifest: everything one box should hold and do. days are the coming days with the version of each log; editions is the newest bulletin of every feed; filler is the emergency list; files is every file all of that needs, each once. devices are the devices at the station this box reads; empty for a box that reads none. playerVersion is the software the box should run, null to stay as it is. system is a new system for a box that runs from a Tinbox disk, null when there is none for it. The reply's ETag changes when the manifest does; sent back as If-None-Match it gets a 304.",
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
    "How a clip left the air: it reached its segue point, it was cut (by a fixed start, by the engine being told to stop, or the emergency list by the log coming back), or its file broke.",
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

export const OnAirEntry = z
  .strictObject({
    kind: z.literal("on_air"),
    seq: Seq,
    at: Timestamp,
    entryId: z.string().min(1).max(100).nullable(),
    part: AirPart,
    itemId: z.string().min(1),
    editionId: z.string().min(1).nullable(),
  })
  .meta({
    id: "OnAirEntry",
    description:
      "One clip that goes on air, reported when it starts. at is its first frame, which may lie a moment ahead: the box prepares sound a little before it is heard. The newest of these is what the box plays, until an as_run entry with the same at says that it ended. The other fields are those of the as_run entry that follows.",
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
    "usb_sound_cards",
    "audio_files_missing",
    "audio_files_wanted",
    "audio_days_fit",
    "system_step",
    "system_bytes_here",
    "system_bytes",
  ])
  .meta({
    id: "BoxMetric",
    description:
      "What a box measures about itself (source 'box'). disk_* is the file system its audio is on; memory_available_bytes is what programs can still get without swapping; temperature_c is the hottest of its sensors; load_1m is the load average over a minute; uptime_s counts since the machine started; usb_sound_cards is how many sound cards on USB its kernel has, and a box plays out of no other kind. audio_files_wanted is how many files the box is to hold for what it plays (the days its disk has room for, the bulletins and the emergency list) and audio_files_missing how many of them it is still to fetch: a day plays only once all its files are here, so a new box is silent until the first day is whole. audio_days_fit is how many of the days its manifest lists have room on its disk, whole and counted from the first: a box with a small disk keeps the nearest days and lets the others come when it is their turn, 0 says not even one fits and only the emergency list plays. system_step says where the box is with a new system (SystemStep: 0 nothing under way, 1 fetching its bundle, 2 the bundle is here and waits for its moment, 3 being put on, after which the box starts again, 4 started from it and on trial, 5 kept after its trial, 6 given up: it did not work or would not go on, and the box is back on the system it had); system_bytes_here is how much of the bundle is on the box and system_bytes how big it is, while it is fetched or waits.",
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
  .discriminatedUnion("kind", [AsRunEntry, OnAirEntry, ReadingEntry, AlarmEntry])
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

export const LiveAsk = z
  .strictObject({
    send: z.boolean(),
  })
  .meta({
    id: "LiveAsk",
    description:
      "GET /box/v1/live, and the answer to each part of POST /box/v1/live: whether someone listens to the box now, so that it should send what it plays. A part is the box's output as MP3, as it comes from the encoder, in the request's body (audio/mpeg); parts are sent in order and a part that is lost is not sent again. A part says when its first byte came from the encoder, which is when that sound played, in the header x-tinbox-played-at (RFC 3339 UTC, by the box's clock); a part without it is taken to have played as it came in.",
  });

/**
 * Reaching a box from afar. A box sits behind the station's router, so nobody can call it: it
 * keeps a WireGuard tunnel open to Tinbox's gate instead, and the people who look after boxes
 * reach its SSH through the gate, with a key the cloud lists. The box made the tunnel's key
 * itself and sends only its public half; the private half never leaves the box.
 */
export const TunnelKey = z
  .string()
  .regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
  .meta({
    id: "TunnelKey",
    description: "A WireGuard public key: 32 bytes in standard base64, as `wg pubkey` prints it.",
  });

export const TunnelAddress = z
  .string()
  .max(39)
  .regex(/^f[cd][0-9a-f]{2}(:[0-9a-f]{0,4}){2,7}$/)
  .meta({
    id: "TunnelAddress",
    description: "An IPv6 address of the tunnel's own (a unique local address, fc00::/7), in lowercase.",
  });

export const GateEndpoint = z
  .string()
  .max(21)
  .regex(
    /^(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}:[1-9][0-9]{0,4}$/,
  )
  .meta({ id: "GateEndpoint", description: "Where the gate takes WireGuard: an IPv4 address and a UDP port." });

export const SshKey = z
  .string()
  .max(1600)
  .regex(
    /^(ssh-ed25519|sk-ssh-ed25519@openssh\.com|ecdsa-sha2-nistp(256|384|521)|sk-ecdsa-sha2-nistp256@openssh\.com|ssh-rsa) [A-Za-z0-9+/]{16,1400}={0,2}( [A-Za-z0-9@._+-]{1,100})?$/,
  )
  .meta({
    id: "SshKey",
    description:
      "A public key that may log in to the box's SSH, as one line of an authorized_keys file: its type, its base64 and a name of letters, digits and @._+- at most, without options.",
  });

export const AccessRequest = z.strictObject({ tunnelKey: TunnelKey }).meta({
  id: "AccessRequest",
  description:
    "POST /box/v1/access: the public key of the box's tunnel. A box asks every few minutes and whenever its key is new; the answer is how the box is to be reached now.",
});

export const Tunnel = z
  .strictObject({
    address: TunnelAddress,
    gate: z.strictObject({
      publicKey: TunnelKey,
      endpoint: GateEndpoint,
      address: TunnelAddress,
    }),
  })
  .meta({
    id: "Tunnel",
    description:
      "The box's tunnel: its own address in it, and the gate at its other end. Only the gate's address is reached through it; the box keeps the tunnel open itself, from behind any router.",
  });

export const AccessReply = z
  .strictObject({
    tunnel: Tunnel.nullable(),
    sshKeys: z.array(SshKey).max(50),
  })
  .meta({
    id: "AccessReply",
    description:
      "How the box is reached from afar. tunnel is null when the cloud has no gate (yet), or its gate has not told its key: the box then closes the tunnel it had. sshKeys may log in to the box's SSH, which listens only on the tunnel's address; with none, or without a tunnel, SSH does not run.",
  });

/** The header of a live part that says when its sound played (see `LiveAsk`); the agent's `PLAYED_AT_HEADER`. */
export const LIVE_PLAYED_AT_HEADER = "x-tinbox-played-at";

export type EnrolRequest = z.infer<typeof EnrolRequest>;
export type EnrolReply = z.infer<typeof EnrolReply>;
export type ChallengeRequest = z.infer<typeof ChallengeRequest>;
export type Challenge = z.infer<typeof Challenge>;
export type TokenRequest = z.infer<typeof TokenRequest>;
export type TokenReply = z.infer<typeof TokenReply>;
export type DayLogRef = z.infer<typeof DayLogRef>;
export type FileRef = z.infer<typeof FileRef>;
export type Manifest = z.infer<typeof Manifest>;
export type SystemOffer = z.infer<typeof SystemOffer>;
export type DeviceReading = z.infer<typeof DeviceReading>;
export type DevicePlan = z.infer<typeof DevicePlan>;
export type AirPart = z.infer<typeof AirPart>;
export type AirEnding = z.infer<typeof AirEnding>;
export type AsRunEntry = z.infer<typeof AsRunEntry>;
export type OnAirEntry = z.infer<typeof OnAirEntry>;
export type BoxMetric = z.infer<typeof BoxMetric>;
export type ReadingEntry = z.infer<typeof ReadingEntry>;
export type OutboxEntry = z.infer<typeof OutboxEntry>;
export type OutboxId = z.infer<typeof OutboxId>;
export type OutboxBatch = z.infer<typeof OutboxBatch>;
export type OutboxAck = z.infer<typeof OutboxAck>;
export type LiveAsk = z.infer<typeof LiveAsk>;
export type AccessRequest = z.infer<typeof AccessRequest>;
export type AccessReply = z.infer<typeof AccessReply>;
export type Tunnel = z.infer<typeof Tunnel>;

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
  LiveAsk,
  AccessRequest,
  AccessReply,
} as const;
