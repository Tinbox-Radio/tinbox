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
  /** How many sound cards on USB it has; null when the box does not tell. */
  usbSoundCards: z.number().nullable(),
  /** How many files it is to hold for what it plays, and how many of them it is still to fetch. */
  audioFilesWanted: z.number().nullable(),
  audioFilesMissing: z.number().nullable(),
  /** How many whole days its disk has room for, today first; null when the box does not tell. */
  audioDaysFit: z.number().nullable(),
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
  systemVersion: z.string().nullable(),
  /**
   * The system the box is offered and when it takes it (about a minute off air); null when there
   * is none for it. `asked`: a person had it take it now.
   */
  newSystem: z.object({ version: z.string(), installAt: When, asked: z.boolean() }).nullable(),
  /**
   * Where the box is with a new system, as it last said; null when nothing is under way. `version`
   * is the system it is about; `bytesHere` of `bytes` is how much of its bundle the box has.
   */
  systemUpdate: z
    .object({
      step: z.enum(["fetching", "waiting", "installing", "on_trial", "kept", "given_up"]),
      version: z.string().nullable(),
      bytesHere: z.number().nullable(),
      bytes: z.number().nullable(),
      at: When,
    })
    .nullable(),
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

export const SnmpVersion = z.enum(["v1", "v2c"]);
export type SnmpVersion = z.infer<typeof SnmpVersion>;

/** A studio device as people see it. Its community is taken in and never given out. */
export const Device = z.object({
  id: z.string(),
  name: z.string(),
  /** The driver the box reads it with: the id of a `Driver`. */
  driver: z.string(),
  /** The model in the driver's words; null when Tinbox no longer has this driver. */
  model: z.string().nullable(),
  host: z.string(),
  port: z.number(),
  snmpVersion: SnmpVersion,
  /** How often the box asks it, in seconds. */
  pollEveryS: z.number(),
  /** Does it answer the box? `unknown`: the box has not said lately. */
  state: z.enum(["answers", "silent", "unknown"]),
  /** When the box last said whether it answers, however long ago. */
  toldAt: When.nullable(),
  readings: z.array(DeviceReading),
});
export type Device = z.infer<typeof Device>;

/** A model of device Tinbox can read: what must be switched on at the device, and what is read. */
export const Driver = z.object({
  id: z.string(),
  /** The model, as people know it. */
  name: z.string(),
  /** What to do at the device before it can be read; empty when there is nothing to say. */
  setup: z.string(),
  readings: z.array(
    z.object({
      metric: z.string(),
      /** What it is, as it reads inside a sentence. */
      label: z.string(),
      /** Whether a value of it can raise an alert, or is only shown. */
      watched: z.boolean(),
    }),
  ),
});
export type Driver = z.infer<typeof Driver>;

const Boxes = z.object({ boxes: z.array(Box) });
const Streams = z.object({ streams: z.array(Stream) });
const Devices = z.object({ devices: z.array(Device) });
const Drivers = z.object({ drivers: z.array(Driver) });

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

/** Has a box take its new system now: it installs it and starts again from it (about a minute off air). */
export const updateBoxSystem = (api: Api, orgId: string, stationId: string, boxId: string): Promise<Box> =>
  api.send("POST", `${boxOf(orgId, stationId, boxId)}/system`, undefined, Box);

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

/** The models of studio device Tinbox can read, for whoever adds one. */
export const readDrivers = async (
  api: Api,
  orgId: string,
  stationId: string,
  options?: CallOptions,
): Promise<Driver[]> => (await api.get(`${stationOf(orgId, stationId)}/devices/drivers`, Drivers, options)).drivers;

/** What a person says of a studio device. The community is what the device asks before it answers. */
export interface NewDevice {
  name: string;
  driver: string;
  host: string;
  port: number;
  snmpVersion: SnmpVersion;
  community: string;
  pollEveryS: number;
}

const deviceOf = (orgId: string, stationId: string, deviceId: string): string =>
  `${stationOf(orgId, stationId)}/devices/${encodeURIComponent(deviceId)}`;

/** A new studio device for the station's box on air to read. Nothing is known of it until the box has asked it. */
export const makeDevice = (api: Api, orgId: string, stationId: string, device: NewDevice): Promise<Device> =>
  api.send("POST", `${stationOf(orgId, stationId)}/devices`, device, Device);

/** Changes a studio device. Another address, port or model forgets what was read; a community is only ever sent. */
export const changeDevice = (
  api: Api,
  orgId: string,
  stationId: string,
  deviceId: string,
  change: Partial<NewDevice>,
): Promise<Device> => api.send("PATCH", deviceOf(orgId, stationId, deviceId), change, Device);

/** Ends the reading of a studio device: it is no longer listed, and the alerts about it end. */
export const dropDevice = (api: Api, orgId: string, stationId: string, deviceId: string): Promise<Device> =>
  api.send("PATCH", deviceOf(orgId, stationId, deviceId), { archived: true }, Device);
