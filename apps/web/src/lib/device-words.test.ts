import { describe, expect, test } from "bun:test";
import type { Box, Device, Driver } from "../api/system.ts";
import {
  addressWords,
  askedWords,
  blankDevice,
  deviceChange,
  deviceProblems,
  devicesWords,
  hasProblems,
  newDeviceOf,
  paceWords,
  readerOf,
  readsWords,
  startsOver,
  stopWords,
  typedOf,
  unreadWords,
  type TypedDevice,
} from "./device-words.ts";

const ups: Driver = {
  id: "ups-rfc1628",
  name: "UPS (standard UPS-MIB)",
  setup: "Switch on SNMP on the UPS's network card.",
  readings: [
    { metric: "output_source", label: "power source", watched: true },
    { metric: "on_battery_s", label: "time on battery", watched: false },
    { metric: "battery_charge_pct", label: "battery charge", watched: true },
  ],
};
const any: Driver = {
  id: "snmp-generic",
  name: "Any SNMP device",
  setup: "",
  readings: [{ metric: "uptime_s", label: "time since its SNMP agent started", watched: false }],
};
const drivers = [ups, any];

const device = (over: Partial<Device> = {}): Device => ({
  id: "device_01",
  name: "UPS in the rack",
  driver: "ups-rfc1628",
  model: "UPS (standard UPS-MIB)",
  host: "192.168.1.104",
  port: 161,
  snmpVersion: "v2c",
  pollEveryS: 30,
  state: "answers",
  toldAt: "2026-12-14T09:00:00.000Z",
  readings: [],
  ...over,
});

const box = (over: Partial<Box> = {}): Box => ({
  id: "box_01",
  name: "Studio rack",
  role: "on_air",
  state: "enrolled",
  codeExpiresAt: null,
  enrolledAt: "2026-12-01T09:00:00.000Z",
  revokedAt: null,
  lastSeenAt: "2026-12-14T09:00:00.000Z",
  agentVersion: "2027.1.0",
  systemVersion: null,
  newSystem: null,
  systemUpdate: null,
  health: null,
  clock: null,
  ...over,
});

const typed = (over: Partial<TypedDevice> = {}): TypedDevice => ({
  ...blankDevice(),
  name: "Transmitter",
  driver: "snmp-generic",
  host: "192.168.1.110",
  community: "made-up",
  ...over,
});

/** What shows to be wrong with a form that is right but for this. */
const problem = (over: Partial<TypedDevice>) => deviceProblems(typed(over), drivers);

describe("the form of a studio device", () => {
  test("a new device starts with what nearly every device has, and says what is missing", () => {
    expect(blankDevice()).toEqual({
      name: "",
      driver: "",
      host: "",
      port: "161",
      snmpVersion: "v2c",
      community: "",
      pollEveryS: "30",
    });
    expect(deviceProblems(blankDevice(), drivers)).toEqual({
      name: "Give the device a name.",
      driver: "Pick the model of the device.",
      host: "Give the device's IP address, such as 192.168.1.101.",
      community: "Give the community the device answers to.",
    });
    expect(hasProblems(deviceProblems(typed(), drivers))).toBe(false);
  });

  test("what shows to be wrong is said before it is sent; which address a device can have is the API's to say", () => {
    expect(problem({ name: "x".repeat(81) }).name).toBe("A name is 80 characters at most.");
    expect(problem({ name: "x".repeat(80) }).name).toBeUndefined();
    expect(problem({ driver: "no-such-model" }).driver).toBe("Pick the model of the device.");
    // A name instead of an address shows at a glance; whether a number is a device's is not judged here.
    expect(problem({ host: "ups.studio.test" }).host).toBe("Give the device's IP address, such as 192.168.1.101.");
    expect(problem({ host: " 127.0.0.1 " }).host).toBeUndefined();
    expect(problem({ host: "fd00::1:104" }).host).toBeUndefined();
    for (const port of ["", "0", "65536", "16.1", "1e2", "-161", "http"]) {
      expect(problem({ port }).port).toBe("A port is a number from 1 to 65535.");
    }
    expect(problem({ port: " 1161 " }).port).toBeUndefined();
    expect(problem({ community: "x".repeat(256) }).community).toBe("A community is 255 characters at most.");
    // A space at either end is the API's to refuse: here it is only kept as typed.
    expect(problem({ community: " made-up " }).community).toBeUndefined();
    for (const pollEveryS of ["4", "301", "", "30.5", "soon"]) {
      expect(problem({ pollEveryS }).pollEveryS).toBe("From 5 to 300 seconds.");
    }
    expect(problem({ pollEveryS: "5" }).pollEveryS).toBeUndefined();
    expect(problem({ pollEveryS: "300" }).pollEveryS).toBeUndefined();
  });

  test("what is sent for a new device: trimmed, numbers as numbers, the community to the letter", () => {
    expect(
      newDeviceOf(typed({ name: "  Transmitter ", host: " 192.168.1.110 ", port: "1161", pollEveryS: "60" })),
    ).toEqual({
      name: "Transmitter",
      driver: "snmp-generic",
      host: "192.168.1.110",
      port: 1161,
      snmpVersion: "v2c",
      community: "made-up",
      pollEveryS: 60,
    });
    expect(newDeviceOf(typed({ community: " kept as typed " })).community).toBe(" kept as typed ");
  });

  test("a form to change a device starts without its community, and sends only what differs", () => {
    const stands = device();
    const form = typedOf(stands);
    expect(form).toEqual({
      name: "UPS in the rack",
      driver: "ups-rfc1628",
      host: "192.168.1.104",
      port: "161",
      snmpVersion: "v2c",
      community: "",
      pollEveryS: "30",
    });
    // No community typed: the one that is stored stays, and nothing is wrong with that.
    expect(deviceProblems(form, drivers, stands)).toEqual({});
    expect(deviceChange(stands, form)).toBeNull();
    expect(deviceChange(stands, { ...form, name: " UPS in the rack " })).toBeNull();
    expect(deviceChange(stands, { ...form, name: "UPS under the desk", pollEveryS: "60" })).toEqual({
      name: "UPS under the desk",
      pollEveryS: 60,
    });
    expect(deviceChange(stands, { ...form, community: "another" })).toEqual({ community: "another" });
    expect(deviceChange(stands, { ...form, host: "192.168.1.105", port: "1161", snmpVersion: "v1" })).toEqual({
      host: "192.168.1.105",
      port: 1161,
      snmpVersion: "v1",
    });
  });

  test("a device whose model Tinbox no longer reads keeps it until another is picked", () => {
    const old = device({ driver: "gone-model", model: null });
    expect(deviceProblems(typedOf(old), drivers, old)).toEqual({});
    expect(deviceProblems({ ...typedOf(old), driver: "other-gone" }, drivers, old).driver).toBe(
      "Pick the model of the device.",
    );
    expect(deviceChange(old, { ...typedOf(old), driver: "snmp-generic" })).toEqual({ driver: "snmp-generic" });
  });

  test("another address, port or model makes the box start over; a name or a pace does not", () => {
    expect(startsOver({ host: "192.168.1.105" })).toBe(true);
    expect(startsOver({ port: 1161 })).toBe(true);
    expect(startsOver({ driver: "snmp-generic" })).toBe(true);
    expect(startsOver({ name: "Another", pollEveryS: 60, community: "another", snmpVersion: "v1" })).toBe(false);
  });
});

describe("a studio device in words", () => {
  test("where it is found: the port shows only when it is not SNMP's own", () => {
    expect(addressWords({ host: "192.168.1.104", port: 161 })).toBe("192.168.1.104");
    expect(addressWords({ host: "192.168.1.104", port: 1161 })).toBe("192.168.1.104:1161");
    expect(addressWords({ host: "fd00::1:104", port: 161 })).toBe("fd00::1:104");
    expect(addressWords({ host: "fd00::1:104", port: 1161 })).toBe("[fd00::1:104]:1161");
  });

  test("how often and how it is asked", () => {
    expect(paceWords(5)).toBe("every 5 seconds");
    expect(paceWords(1)).toBe("every 1 second");
    expect(paceWords(60)).toBe("every minute");
    expect(paceWords(90)).toBe("every 90 seconds");
    expect(paceWords(300)).toBe("every 5 minutes");
    expect(askedWords({ pollEveryS: 30, snmpVersion: "v2c" })).toBe("every 30 seconds, over SNMP v2c");
  });

  test("the devices in a line", () => {
    expect(devicesWords([device()])).toBe("1 device");
    expect(devicesWords([device(), device({ id: "device_02", state: "unknown" })])).toBe("2 devices");
    expect(devicesWords([device(), device({ id: "device_02", state: "silent" })])).toBe(
      "2 devices · 1 does not answer",
    );
    expect(devicesWords([device({ state: "silent" }), device({ id: "device_02", state: "silent" })])).toBe(
      "2 devices · 2 do not answer",
    );
  });

  test("what a model's driver reads, and what of it can raise an alert", () => {
    expect(readsWords(ups)).toBe(
      "The box reads its power source, time on battery and battery charge. An alert is raised when the device stops answering, and by its power source and battery charge.",
    );
    expect(readsWords(any)).toBe(
      "The box reads its time since its SNMP agent started. An alert is raised when the device stops answering.",
    );
    const watched = (labels: string[]): Driver => ({
      ...ups,
      readings: labels.map((label) => ({ metric: label, label, watched: true })),
    });
    expect(readsWords(watched(["forward power"]))).toEndWith("stops answering, and by it.");
    expect(readsWords(watched(["forward power", "reflected power"]))).toEndWith(
      "stops answering, and by each of them.",
    );
  });

  test("a device nothing is known of says what the station has to read it with", () => {
    const rack = box();
    expect(unreadWords(device(), [rack])).toBeNull();
    expect(unreadWords(device({ state: "silent" }), [rack])).toStartWith("It does not answer the box.");
    expect(unreadWords(device({ state: "unknown", toldAt: null }), [rack])).toBe(
      "Studio rack has not asked it yet. It does once it has fetched what to read.",
    );
    expect(unreadWords(device({ state: "unknown" }), [rack])).toBe("Studio rack has not told about it lately.");
    // A box on air without a machine reads nothing, nor does one that stands by or is shut out.
    const none = "No box is on air at this station, so nothing asks this device.";
    expect(unreadWords(device({ state: "unknown" }), [])).toBe(none);
    expect(unreadWords(device({ state: "unknown" }), [box({ state: "pending" })])).toBe(none);
    expect(unreadWords(device({ state: "unknown" }), [box({ role: "standby" })])).toBe(none);
    expect(unreadWords(device({ state: "unknown" }), [box({ state: "revoked" })])).toBe(none);
    expect(readerOf([box({ role: "standby" }), box({ id: "box_02", name: "Mast" })])?.name).toBe("Mast");
  });

  test("what is asked before the reading ends", () => {
    expect(stopWords(device())).toEqual({
      question: "Stop reading UPS in the rack?",
      said: "The box no longer asks it, and it leaves the Devices screen. Alerts that are open about it end. To read it again, add it again, with its community.",
      yes: "Stop reading",
      doing: "Stopping…",
    });
  });
});
