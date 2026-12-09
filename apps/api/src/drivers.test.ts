import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DevicePlan } from "@tinbox/contract";
import { scratchFolder } from "@tinbox/media/testing";
import { isJudged, judge, planOf } from "@tinbox/monitoring";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DriverError, DRIVERS_FOLDER, loadDrivers, readDriver, type Drivers } from "./drivers.ts";

const GOOD = `
id: example-tx
name: Example TX 300
kind: transmitter
readings:
  - metric: forward_power_w
    label: forward power
    oid: 1.3.6.1.4.1.99999.1.1.0
    unit: W
    scale: 0.1
    warning: { below: 250 }
`;

/** What goes wrong reading a driver, in its own words. */
const refusal = (text: string, fileId: string): string => {
  try {
    readDriver(text, fileId);
  } catch (error) {
    if (error instanceof DriverError) return error.message;
    throw error;
  }
  return "";
};

describe("the drivers Tinbox ships", () => {
  let drivers: Drivers;

  beforeAll(async () => {
    drivers = await loadDrivers();
  });

  test("every YAML file in drivers/ is a driver, under its file's name", async () => {
    const files = (await readdir(DRIVERS_FOLDER)).filter((name) => name.endsWith(".yaml"));
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect([...drivers.keys()]).toEqual(files.map((name) => name.slice(0, -".yaml".length)).toSorted());
    for (const [id, driver] of drivers) expect(driver.id).toBe(id);
  });

  test("each makes a plan a box can be sent, whatever the device's settings", () => {
    for (const driver of drivers.values()) {
      const plan = planOf(
        { id: "dev_1", host: "192.168.1.101", port: 161, snmpVersion: "v1", community: "example", everyS: 30 },
        driver,
      );
      expect(DevicePlan.parse(plan)).toEqual(plan);
    }
  });

  test("the standard UPS driver calls battery power a warning and an empty battery an error", () => {
    const ups = drivers.get("ups-rfc1628");
    if (!ups) throw new Error("no UPS driver");
    expect(ups.kind).toBe("ups");
    const reading = (metric: string) => {
      const found = ups.readings.find((one) => one.metric === metric);
      if (!found) throw new Error(`no reading ${metric}`);
      return found;
    };
    // upsOutputSource: 3 is normal, 5 is battery, 2 is none.
    expect(judge(reading("output_source"), 3)).toEqual({ level: "ok", state: "mains" });
    expect(judge(reading("output_source"), 5)).toEqual({ level: "warning", state: "battery" });
    expect(judge(reading("output_source"), 2).level).toBe("error");
    // upsBatteryStatus: 2 is normal, 3 is low, 4 is depleted.
    expect(judge(reading("battery_status"), 2).level).toBe("ok");
    expect(judge(reading("battery_status"), 3).level).toBe("error");
    expect(judge(reading("battery_status"), 4).level).toBe("error");
    expect(judge(reading("battery_remaining_min"), 14).level).toBe("warning");
    expect(judge(reading("battery_remaining_min"), 4).level).toBe("error");
    expect(judge(reading("alarms"), 1).level).toBe("warning");
    // Shown, never an alert: how full the battery is says less than how long it lasts.
    expect(isJudged(reading("battery_charge_pct"))).toBe(false);
    expect(isJudged(reading("on_battery_s"))).toBe(false);
  });

  test("the driver for any device reads only what every SNMP agent has, and judges nothing", () => {
    const any = drivers.get("snmp-generic");
    expect(any?.readings.map((reading) => reading.oid)).toEqual(["1.3.6.1.2.1.1.3.0"]);
    expect(any?.readings.some(isJudged)).toBe(false);
  });
});

describe("a driver file that cannot be used", () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;

  beforeAll(async () => {
    folder = await scratchFolder();
  });

  afterAll(async () => {
    await folder.dispose();
  });

  test("a good one reads", () => {
    expect(readDriver(GOOD, "example-tx")).toMatchObject({ id: "example-tx", kind: "transmitter", setup: "" });
  });

  test("is refused by its name when it is not YAML", () => {
    expect(refusal("id: [example", "example-tx")).toBe("Driver example-tx is not YAML.");
  });

  test("is refused with every problem and where it is", () => {
    const message = refusal(GOOD.replace("kind: transmitter", "kind: toaster").replace("scale: 0.1", "scale: 0"), "x1");
    const [first, ...problems] = message.split("\n");
    expect(first).toBe("Driver x1 cannot be used:");
    expect(problems.map((line) => line.trim().split(":")[0] ?? "").toSorted()).toEqual(["kind", "readings.0.scale"]);
  });

  test("is refused when it is called something else than its file", () => {
    expect(refusal(GOOD, "example-tx-2")).toContain('the file is called "example-tx-2", the driver says "example-tx"');
  });

  test("stops the whole folder from loading: half a set of drivers is not started with", async () => {
    await writeFile(join(folder.path, "example-tx.yaml"), GOOD);
    // Other files are not drivers and are left alone.
    await writeFile(join(folder.path, "README.md"), "# not a driver");
    expect([...(await loadDrivers(folder.path)).keys()]).toEqual(["example-tx"]);
    await writeFile(join(folder.path, "broken.yaml"), "id: broken\nname: Broken\n");
    expect(loadDrivers(folder.path)).rejects.toThrow("Driver broken cannot be used");
  });
});
