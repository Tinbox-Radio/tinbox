import type { Box, Device, Driver, NewDevice, SnmpVersion } from "../api/system.ts";
import type { Asked } from "./box-words.ts";
import { counted, listed } from "./words.ts";

/**
 * What the settings say about a station's studio devices as things to set up: the form a
 * person fills in, what shows to be wrong with it before it is sent, what a change sends, and
 * what is asked before the reading ends. The API is the judge of an address and of a
 * community, and words its refusals for people; how a device fares is told with the Devices
 * screen's words (`system-words.ts`).
 *
 * A community is what a device asks before it answers. It is typed, sent, and never comes
 * back: a form to change a device starts without one, and an empty one keeps what is stored.
 */

/** The longest name and community the API takes, the port SNMP listens on, and the paces a box can ask at. */
export const DEVICE_NAME_MAX = 80;
export const COMMUNITY_MAX = 255;
export const SNMP_PORT = 161;
export const PACE_S = { least: 5, most: 300, usual: 30 } as const;

/** What a person typed about a device. Numbers are text until they are checked. */
export interface TypedDevice {
  name: string;
  /** The id of a driver; empty while none is picked. */
  driver: string;
  host: string;
  port: string;
  snmpVersion: SnmpVersion;
  community: string;
  pollEveryS: string;
}

/** The form for a new device: nothing but what nearly every device has. */
export const blankDevice = (): TypedDevice => ({
  name: "",
  driver: "",
  host: "",
  port: String(SNMP_PORT),
  snmpVersion: "v2c",
  community: "",
  pollEveryS: String(PACE_S.usual),
});

/** The form to change a device: as it stands, without its community, which Tinbox never gives out. */
export const typedOf = (device: Device): TypedDevice => ({
  name: device.name,
  driver: device.driver,
  host: device.host,
  port: String(device.port),
  snmpVersion: device.snmpVersion,
  community: "",
  pollEveryS: String(device.pollEveryS),
});

export type DeviceField = "name" | "driver" | "host" | "port" | "community" | "pollEveryS";
export type DeviceProblems = Partial<Record<DeviceField, string>>;

/** A whole number written in digits, or null: "161", never "1e2" or "16.0". */
const whole = (text: string): number | null => (/^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null);

/**
 * What shows to be wrong with a form before anything is sent; no entry for a field that will
 * do. `of` is the device the form changes (it has a community stored, and may keep a model
 * Tinbox no longer reads); without it the form is for a new device.
 */
export function deviceProblems(typed: TypedDevice, drivers: readonly Driver[], of?: Device): DeviceProblems {
  const problems: DeviceProblems = {};
  const name = typed.name.trim();
  if (name === "") problems.name = "Give the device a name.";
  else if (name.length > DEVICE_NAME_MAX) problems.name = `A name is ${DEVICE_NAME_MAX} characters at most.`;
  const known = drivers.some((driver) => driver.id === typed.driver);
  if (!known && typed.driver !== of?.driver) problems.driver = "Pick the model of the device.";
  // The API knows which addresses a device can have; a name instead of one shows at a glance.
  if (!/^[0-9a-f:.]+$/i.test(typed.host.trim())) problems.host = "Give the device's IP address, such as 192.168.1.101.";
  const port = whole(typed.port);
  if (port === null || port < 1 || port > 65_535) problems.port = "A port is a number from 1 to 65535.";
  if (typed.community === "" && of === undefined) problems.community = "Give the community the device answers to.";
  else if (typed.community.length > COMMUNITY_MAX) {
    problems.community = `A community is ${COMMUNITY_MAX} characters at most.`;
  }
  const pace = whole(typed.pollEveryS);
  if (pace === null || pace < PACE_S.least || pace > PACE_S.most) {
    problems.pollEveryS = `From ${PACE_S.least} to ${PACE_S.most} seconds.`;
  }
  return problems;
}

export const hasProblems = (problems: DeviceProblems): boolean => Object.keys(problems).length > 0;

/** What a form that has no problems sends for a new device. The community goes as it was typed, to the letter. */
export function newDeviceOf(typed: TypedDevice): NewDevice {
  return {
    name: typed.name.trim(),
    driver: typed.driver,
    host: typed.host.trim(),
    port: whole(typed.port) ?? SNMP_PORT,
    snmpVersion: typed.snmpVersion,
    community: typed.community,
    pollEveryS: whole(typed.pollEveryS) ?? PACE_S.usual,
  };
}

/** What a form changes of its device: only what differs, and a community only when one was typed. Null: nothing. */
export function deviceChange(device: Device, typed: TypedDevice): Partial<NewDevice> | null {
  const wanted = newDeviceOf(typed);
  const change: Partial<NewDevice> = {};
  if (wanted.name !== device.name) change.name = wanted.name;
  if (wanted.driver !== device.driver) change.driver = wanted.driver;
  if (wanted.host !== device.host) change.host = wanted.host;
  if (wanted.port !== device.port) change.port = wanted.port;
  if (wanted.snmpVersion !== device.snmpVersion) change.snmpVersion = wanted.snmpVersion;
  if (wanted.pollEveryS !== device.pollEveryS) change.pollEveryS = wanted.pollEveryS;
  if (typed.community !== "") change.community = typed.community;
  return Object.keys(change).length === 0 ? null : change;
}

/** Does this change make the box start over with the device? Then what was read of it is forgotten. */
export const startsOver = (change: Partial<NewDevice>): boolean =>
  change.host !== undefined || change.port !== undefined || change.driver !== undefined;

/** Where the box finds a device: its address, with the port when it is not SNMP's own. */
export function addressWords(device: Pick<Device, "host" | "port">): string {
  if (device.port === SNMP_PORT) return device.host;
  return device.host.includes(":") ? `[${device.host}]:${device.port}` : `${device.host}:${device.port}`;
}

/** How often: "every 30 seconds", "every minute", "every 5 minutes". */
export function paceWords(seconds: number): string {
  if (seconds % 60 !== 0) return `every ${counted(seconds, "second", "seconds")}`;
  const minutes = seconds / 60;
  return minutes === 1 ? "every minute" : `every ${minutes} minutes`;
}

/** How the box asks a device: "every 30 seconds, over SNMP v2c". */
export const askedWords = (device: Pick<Device, "pollEveryS" | "snmpVersion">): string =>
  `${paceWords(device.pollEveryS)}, over SNMP ${device.snmpVersion}`;

/** The devices in a line: "2 devices · 1 does not answer". */
export function devicesWords(devices: readonly Device[]): string {
  const silent = devices.filter((device) => device.state === "silent").length;
  const count = counted(devices.length, "device", "devices");
  return silent === 0 ? count : `${count} · ${silent} ${silent === 1 ? "does" : "do"} not answer`;
}

/** What a model's driver reads, and what of it can raise an alert, for whoever picks the model. */
export function readsWords(driver: Driver): string {
  const labels = driver.readings.map((reading) => reading.label);
  const watched = driver.readings.filter((reading) => reading.watched).map((reading) => reading.label);
  const reads = `The box reads its ${listed(labels)}.`;
  if (watched.length === 0) return `${reads} An alert is raised when the device stops answering.`;
  const from =
    watched.length === labels.length ? (labels.length === 1 ? "it" : "each of them") : `its ${listed(watched)}`;
  return `${reads} An alert is raised when the device stops answering, and by ${from}.`;
}

/** What is said of a device nothing is known of, by what the station has to read it with. */
export function unreadWords(device: Pick<Device, "state" | "toldAt">, boxes: readonly Box[]): string | null {
  if (device.state === "silent")
    return "It does not answer the box. Check its address, its community and that SNMP is switched on at the device.";
  if (device.state !== "unknown") return null;
  const reader = readerOf(boxes);
  if (reader === undefined) return "No box is on air at this station, so nothing asks this device.";
  return device.toldAt === null
    ? `${reader.name} has not asked it yet. It does once it has fetched what to read.`
    : `${reader.name} has not told about it lately.`;
}

/** The box that reads a station's devices: the one on air, once a machine has enrolled as it. */
export const readerOf = (boxes: readonly Box[]): Box | undefined =>
  boxes.find((box) => box.role === "on_air" && box.state === "enrolled");

/** What a person is asked before the box stops reading a device. */
export const stopWords = (device: Pick<Device, "name">): Asked => ({
  question: `Stop reading ${device.name}?`,
  said: "The box no longer asks it, and it leaves the Devices screen. Alerts that are open about it end. To read it again, add it again, with its community.",
  yes: "Stop reading",
  doing: "Stopping…",
});
