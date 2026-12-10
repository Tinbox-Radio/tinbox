import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";
import { Level } from "./monitoring.ts";

/**
 * What a station runs on, as the API tells it: its boxes, the public streams Tinbox listens to
 * and the studio devices its box reads. Only what the screens show is read here.
 */

const When = z.iso.datetime();

/** What a box last measured about itself. Each number was true at most a few minutes before `at`. */
export const BoxHealth = z.object({
  at: When,
  diskFreeBytes: z.number().nullable(),
  diskTotalBytes: z.number().nullable(),
  memoryAvailableBytes: z.number().nullable(),
  memoryTotalBytes: z.number().nullable(),
  temperatureC: z.number().nullable(),
  load1m: z.number().nullable(),
  /** Since when the machine runs, to the minute. */
  upSince: When.nullable(),
});
export type BoxHealth = z.infer<typeof BoxHealth>;

export const Box = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(["on_air", "standby"]),
  /** `pending`: made, and waiting for the machine to enrol with its code. `revoked`: its access is taken away. */
  state: z.enum(["pending", "enrolled", "revoked"]),
  /** Until when the code that is out for it works; null when none is, or it ran out. The code itself is never told again. */
  codeExpiresAt: When.nullable(),
  enrolledAt: When.nullable(),
  revokedAt: When.nullable(),
  lastSeenAt: When.nullable(),
  agentVersion: z.string().nullable(),
  health: BoxHealth.nullable(),
  /** How far the box's clock is ahead of Tinbox's (behind when negative). */
  clock: z.object({ offsetMs: z.number(), checkedAt: When }).nullable(),
});
export type Box = z.infer<typeof Box>;

export const StreamFormat = z.object({
  contentType: z.string().nullable(),
  codec: z.string().nullable(),
  bitrateKbps: z.number().nullable(),
  sampleRate: z.number().nullable(),
  channels: z.number().nullable(),
});
export type StreamFormat = z.infer<typeof StreamFormat>;

export const Stream = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  /** How it stood at the last look. `unknown`: never listened to, or not lately. */
  state: z.enum(["ok", "silent", "down", "unknown"]),
  checkedAt: When.nullable(),
  /** Why it cannot be listened to, in words; null unless it is down. */
  trouble: z.string().nullable(),
  /** Since when every look found it down or silent. */
  badSince: When.nullable(),
  /** The loudest channel at the last look that measured one, in dBFS. */
  levelDbfs: z.number().nullable(),
  format: StreamFormat.nullable(),
  /** False for a stream Tinbox has no decoder for: then it only knows whether the stream is up. */
  hearsSilence: z.boolean().nullable(),
});
export type Stream = z.infer<typeof Stream>;

export const DeviceReading = z.object({
  metric: z.string(),
  /** What it is, in the driver's words. */
  label: z.string(),
  /** The value for people: "47.5 W", or what a state means ("battery"). Null when not told lately. */
  text: z.string().nullable(),
  /** What the driver makes of it. */
  level: Level,
  at: When.nullable(),
});
export type DeviceReading = z.infer<typeof DeviceReading>;

export const Device = z.object({
  id: z.string(),
  name: z.string(),
  /** The model in the driver's words; null when Tinbox no longer has this driver. */
  model: z.string().nullable(),
  host: z.string(),
  /** Does it answer the box? `unknown`: the box has not said lately. */
  state: z.enum(["answers", "silent", "unknown"]),
  /** When the box last said whether it answers, however long ago. */
  toldAt: When.nullable(),
  readings: z.array(DeviceReading),
});
export type Device = z.infer<typeof Device>;

const Boxes = z.object({ boxes: z.array(Box) });
const Streams = z.object({ streams: z.array(Stream) });
const Devices = z.object({ devices: z.array(Device) });

const stationOf = (orgId: string, stationId: string): string => `/api/orgs/${orgId}/stations/${stationId}`;

/** The station's boxes, in the order they were made. */
export const readBoxes = async (api: Api, orgId: string, stationId: string, options?: CallOptions): Promise<Box[]> =>
  (await api.get(`${stationOf(orgId, stationId)}/boxes`, Boxes, options)).boxes;

/** A box with the code that enrols a machine as it. The code is in this answer and nowhere after. */
export const BoxWithCode = z.object({ box: Box, code: z.string() });
export type BoxWithCode = z.infer<typeof BoxWithCode>;

const boxOf = (orgId: string, stationId: string, boxId: string): string =>
  `${stationOf(orgId, stationId)}/boxes/${encodeURIComponent(boxId)}`;

/** Makes a box: the station's first is on air, a later one stands by. Answers its code, once. */
export const makeBox = (api: Api, orgId: string, stationId: string, name: string): Promise<BoxWithCode> =>
  api.send("POST", `${stationOf(orgId, stationId)}/boxes`, { name }, BoxWithCode);

/** Renames a box or changes what it is for. Putting one on air makes the box on air stand by. */
export const changeBox = (
  api: Api,
  orgId: string,
  stationId: string,
  boxId: string,
  change: { name: string } | { role: Box["role"] },
): Promise<Box> => api.send("PATCH", boxOf(orgId, stationId, boxId), change, Box);

/** A new code for a box, for a machine that must enrol (again). The one before it stops working. */
export const newBoxCode = (api: Api, orgId: string, stationId: string, boxId: string): Promise<BoxWithCode> =>
  api.send("POST", `${boxOf(orgId, stationId, boxId)}/code`, undefined, BoxWithCode);

/** Takes a box's access away, for good. */
export const revokeBox = (api: Api, orgId: string, stationId: string, boxId: string): Promise<Box> =>
  api.send("DELETE", boxOf(orgId, stationId, boxId), undefined, Box);

const streamOf = (orgId: string, stationId: string, streamId: string): string =>
  `${stationOf(orgId, stationId)}/streams/${encodeURIComponent(streamId)}`;

/** Has Tinbox listen to another public stream of the station. */
export const makeStream = (
  api: Api,
  orgId: string,
  stationId: string,
  stream: { name: string; url: string },
): Promise<Stream> => api.send("POST", `${stationOf(orgId, stationId)}/streams`, stream, Stream);

/** Another name or address for a stream. Another address forgets what was heard at the old one. */
export const changeStream = (
  api: Api,
  orgId: string,
  stationId: string,
  streamId: string,
  change: { name?: string; url?: string },
): Promise<Stream> => api.send("PATCH", streamOf(orgId, stationId, streamId), change, Stream);

/** Ends the listening to a stream: it is no longer listed, and an alert about it ends. */
export const dropStream = (api: Api, orgId: string, stationId: string, streamId: string): Promise<Stream> =>
  api.send("PATCH", streamOf(orgId, stationId, streamId), { archived: true }, Stream);

/** Listens to a stream now and answers how it stands after. Not twice within ten seconds. */
export const listenToStream = (api: Api, orgId: string, stationId: string, streamId: string): Promise<Stream> =>
  api.send("POST", `${streamOf(orgId, stationId, streamId)}/check`, undefined, Stream);

/** The public streams of the station that Tinbox listens to. */
export const readStreams = async (
  api: Api,
  orgId: string,
  stationId: string,
  options?: CallOptions,
): Promise<Stream[]> => (await api.get(`${stationOf(orgId, stationId)}/streams`, Streams, options)).streams;

/** The studio devices the station's box reads. */
export const readDevices = async (
  api: Api,
  orgId: string,
  stationId: string,
  options?: CallOptions,
): Promise<Device[]> => (await api.get(`${stationOf(orgId, stationId)}/devices`, Devices, options)).devices;
