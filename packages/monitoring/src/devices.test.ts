import { describe as group, expect, test } from "bun:test";
import { ANSWERS_METRIC, DevicePlan } from "@tinbox/contract";
import { DEFAULT_WATCH_LIMITS, settleFor } from "./checks.ts";
import {
  DEFAULT_DEVICE_LIMITS,
  DEVICE_CODES,
  deviceFindings,
  Driver,
  isJudged,
  judge,
  parseDriver,
  planOf,
  type WatchedDevice,
} from "./devices.ts";
import type { BoxReading } from "./health.ts";
import { AlertDetail, type Finding, type OpenAlert, type Problem } from "./model.ts";
import { reconcile } from "./reconcile.ts";
import { describe, shown } from "./words.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 9, 2, 12, 0);

/** A transmitter as a driver file says it, read from YAML. */
const FILE = {
  id: "example-tx",
  name: "Example TX 300",
  kind: "transmitter",
  setup: "Switch on SNMP on the transmitter's network page.",
  readings: [
    {
      metric: "forward_power_w",
      label: "forward power",
      oid: "1.3.6.1.4.1.99999.1.1.0",
      unit: "W",
      scale: 0.1,
      step: 5,
      decimals: 1,
      warning: { below: 250 },
      error: { below: 100 },
    },
    {
      metric: "reflected_power_w",
      label: "reflected power",
      oid: "1.3.6.1.4.1.99999.1.2.0",
      unit: "W",
      scale: 0.1,
      warning: { above: 10 },
      error: { above: 25 },
    },
    {
      metric: "audio_input",
      label: "audio input",
      oid: "1.3.6.1.4.1.99999.2.1.0",
      states: {
        "1": { label: "main" },
        "2": { label: "backup", level: "warning" },
        "3": { label: "none", level: "error" },
      },
    },
    { metric: "frequency_mhz", label: "frequency", oid: "1.3.6.1.4.1.99999.1.9.0", unit: "MHz", scale: 0.01 },
  ],
};

const driver = (): Driver => Driver.parse(FILE);
const reading = (metric: string) => {
  const found = driver().readings.find((one) => one.metric === metric);
  if (!found) throw new Error(`no reading ${metric}`);
  return found;
};

/** Without one of its readings' keys, or with another value for it. */
const withReading = (index: number, change: Record<string, unknown>) => ({
  ...FILE,
  readings: FILE.readings.map((one, at) => (at === index ? { ...one, ...change } : one)),
});

const problemsOf = (input: unknown, fileId = "example-tx"): string[] => {
  const parsed = parseDriver(input, fileId);
  return parsed.ok ? [] : parsed.problems;
};

group("a driver file", () => {
  test("says what a model reports, with defaults for what it leaves out", () => {
    const parsed = parseDriver(FILE, "example-tx");
    expect(parsed.ok).toBe(true);
    const frequency = reading("frequency_mhz");
    expect(frequency).toMatchObject({ offset: 0, step: 0, decimals: 0 });
    expect(reading("audio_input")).toMatchObject({ unit: "", scale: 1 });
    expect(reading("audio_input").states?.["1"]).toEqual({ label: "main", level: "ok" });
  });

  test("is refused with what is wrong, where", () => {
    expect(problemsOf({ ...FILE, kind: "toaster" })[0]).toStartWith("kind: ");
    expect(problemsOf({ ...FILE, readings: [] })[0]).toStartWith("readings: ");
    expect(problemsOf(withReading(0, { oid: "forwardPower.0" }))[0]).toStartWith("readings.0.oid: ");
    expect(problemsOf(withReading(0, { metric: "Forward Power" }))[0]).toStartWith("readings.0.metric: ");
    expect(problemsOf(withReading(0, { oid: "1.3.6.1.4294967296.0" }))).toEqual([
      "readings.0.oid: A number in this object id is larger than SNMP allows (4294967295 at most).",
    ]);
    expect(problemsOf(withReading(0, { oid: "1.3.6.1.4294967295.0" }))).toEqual([]);
    expect(problemsOf(withReading(0, { scale: 0 }))).toEqual(["readings.0.scale: A scale of 0 makes every reading 0."]);
    expect(problemsOf(withReading(0, { warning: {} }))[0]).toStartWith("readings.0.warning: Say above which");
    expect(problemsOf(withReading(0, { colour: "red" }))[0]).toStartWith("readings.0: ");
    expect(problemsOf("a transmitter")[0]).toStartWith("driver: ");
  });

  test("names every reading and every object once", () => {
    expect(problemsOf(withReading(1, { metric: "forward_power_w" }))).toEqual([
      'driver: Two readings are called "forward_power_w".',
    ]);
    expect(problemsOf(withReading(1, { oid: FILE.readings[0]?.oid }))).toEqual([
      "driver: Two readings read 1.3.6.1.4.1.99999.1.1.0.",
    ]);
  });

  test("keeps the box's own word for answering to the box", () => {
    expect(problemsOf(withReading(3, { metric: ANSWERS_METRIC }))).toEqual([
      'readings.3.metric: "answers" is the box\'s own word for whether a device answers.',
    ]);
  });

  test("has a reading that is a number with limits or a state with meanings, never both", () => {
    expect(problemsOf(withReading(2, { warning: { above: 1 } }))).toEqual([
      "readings.2: A reading is a number with limits or a state with meanings, not both.",
    ]);
    expect(problemsOf(withReading(2, { states: {} }))).toEqual([
      "readings.2: A state needs at least one value with a meaning.",
    ]);
    expect(problemsOf(withReading(2, { states: { main: { label: "main" } } }))[0]).toStartWith(
      "readings.2.states.main",
    );
  });

  test("is called what its file is called", () => {
    expect(problemsOf(FILE, "another-tx")).toEqual([
      'id: the file is called "another-tx", the driver says "example-tx".',
    ]);
  });
});

group("what the box is told to read", () => {
  test("is the driver's numbers at the device's address, without what they mean", () => {
    const plan = planOf(
      { id: "dev_1", host: "192.168.1.103", port: 161, snmpVersion: "v2c", community: "s3cret", everyS: 30 },
      driver(),
    );
    expect(DevicePlan.parse(plan)).toEqual(plan);
    expect(plan).toMatchObject({
      deviceId: "dev_1",
      host: "192.168.1.103",
      port: 161,
      snmp: { version: "v2c", community: "s3cret" },
      everyS: 30,
    });
    expect(plan.readings).toEqual([
      { metric: "forward_power_w", oid: "1.3.6.1.4.1.99999.1.1.0", scale: 0.1, offset: 0, step: 5 },
      { metric: "reflected_power_w", oid: "1.3.6.1.4.1.99999.1.2.0", scale: 0.1, offset: 0, step: 0 },
      { metric: "audio_input", oid: "1.3.6.1.4.1.99999.2.1.0", scale: 1, offset: 0, step: 0 },
      { metric: "frequency_mhz", oid: "1.3.6.1.4.1.99999.1.9.0", scale: 0.01, offset: 0, step: 0 },
    ]);
    // No limit and no label travels: the box measures, the cloud judges.
    expect(JSON.stringify(plan)).not.toContain("forward power");
  });
});

group("what a value means", () => {
  test("a number is judged at its limits, the error first", () => {
    const forward = reading("forward_power_w");
    expect(judge(forward, 300)).toEqual({ level: "ok", state: null });
    expect(judge(forward, 250)).toEqual({ level: "ok", state: null });
    expect(judge(forward, 249.9)).toEqual({ level: "warning", state: null });
    expect(judge(forward, 100)).toEqual({ level: "warning", state: null });
    expect(judge(forward, 99.9)).toEqual({ level: "error", state: null });
    const reflected = reading("reflected_power_w");
    expect(judge(reflected, 10).level).toBe("ok");
    expect(judge(reflected, 10.1).level).toBe("warning");
    expect(judge(reflected, 25.1).level).toBe("error");
  });

  test("a state means what the driver says, and nothing when the driver does not say", () => {
    const input = reading("audio_input");
    expect(judge(input, 1)).toEqual({ level: "ok", state: "main" });
    expect(judge(input, 2)).toEqual({ level: "warning", state: "backup" });
    expect(judge(input, 3)).toEqual({ level: "error", state: "none" });
    expect(judge(input, 7)).toEqual({ level: "unknown", state: null });
    expect(judge(input, 1.5)).toEqual({ level: "unknown", state: null });
  });

  test("a reading without limits or bad states is only shown", () => {
    expect(driver().readings.map(isJudged)).toEqual([true, true, true, false]);
    expect(judge(reading("frequency_mhz"), 106.1).level).toBe("ok");
  });
});

const WELL: Record<string, number> = {
  [ANSWERS_METRIC]: 1,
  forward_power_w: 297.5,
  reflected_power_w: 2,
  audio_input: 1,
  frequency_mhz: 106.1,
};

const told = (change: Record<string, number | null> = {}, at = NOW - MINUTE): BoxReading[] =>
  Object.entries({ ...WELL, ...change }).flatMap(([metric, value]) => (value === null ? [] : [{ metric, value, at }]));

const device = (change: Partial<WatchedDevice> = {}): WatchedDevice => ({
  id: "dev_1",
  name: "TX mast",
  archivedAt: null,
  readings: told(),
  ...change,
});

const levels = (findings: readonly Finding[]): string[] =>
  findings.map(
    (finding) => `${finding.code}${finding.aspect === undefined ? "" : `/${finding.aspect}`} ${finding.level}`,
  );

const problem = (findings: readonly Finding[], aspect?: string): Problem => {
  const found = findings.find(
    (finding): finding is Problem =>
      (finding.level === "warning" || finding.level === "error") && finding.aspect === aspect,
  );
  if (!found) throw new Error(`no problem${aspect === undefined ? "" : ` about ${aspect}`}`);
  return found;
};

group("what a device's readings say", () => {
  test("a device that is well: one finding about answering, one per watched reading", () => {
    expect(levels(deviceFindings(device(), driver(), NOW))).toEqual([
      "device_silent ok",
      "device_reading/forward_power_w ok",
      "device_reading/reflected_power_w ok",
      "device_reading/audio_input ok",
    ]);
  });

  test("a value past its limit is that reading's own problem, with the facts for the words", () => {
    const findings = deviceFindings(
      device({ readings: told({ reflected_power_w: 31.5, audio_input: 2 }) }),
      driver(),
      NOW,
    );
    expect(levels(findings)).toEqual([
      "device_silent ok",
      "device_reading/forward_power_w ok",
      "device_reading/reflected_power_w error",
      "device_reading/audio_input warning",
    ]);
    const reflected = problem(findings, "reflected_power_w");
    expect(reflected.subject).toEqual({ kind: "device", id: "dev_1", name: "TX mast" });
    expect(reflected.detail).toEqual({
      code: "device_reading",
      kind: "transmitter",
      label: "reflected power",
      value: 31.5,
      unit: "W",
      decimals: 0,
      state: null,
    });
    expect(problem(findings, "audio_input").detail).toMatchObject({ state: "backup", value: 2 });
    for (const finding of findings) {
      if (finding.level === "warning" || finding.level === "error") {
        expect(AlertDetail.safeParse(finding.detail).success).toBe(true);
      }
    }
  });

  test("a device that does not answer is a warning, and nothing is said about its values", () => {
    const findings = deviceFindings(
      device({ readings: told({ [ANSWERS_METRIC]: 0, reflected_power_w: 80 }) }),
      driver(),
      NOW,
    );
    expect(levels(findings)).toEqual([
      "device_silent warning",
      "device_reading/forward_power_w unknown",
      "device_reading/reflected_power_w unknown",
      "device_reading/audio_input unknown",
    ]);
    expect(problem(findings).detail).toEqual({ code: "device_silent", kind: "transmitter" });
  });

  test("when the box has not told lately, nothing can be said either way", () => {
    const old = NOW - DEFAULT_DEVICE_LIMITS.staleAfterMs - 1;
    for (const readings of [[], told({}, old), told({ reflected_power_w: 80 }, NOW + 16 * MINUTE)]) {
      const findings = deviceFindings(device({ readings }), driver(), NOW);
      expect(new Set(findings.map((finding) => finding.level))).toEqual(new Set(["unknown"]));
      expect(findings).toHaveLength(4);
    }
    // At the limit it still counts.
    const edge = deviceFindings(device({ readings: told({}, old + 1) }), driver(), NOW);
    expect(levels(edge)[0]).toBe("device_silent ok");
  });

  test("one reading that is old or missing is unknown by itself", () => {
    const readings = [
      ...told({ forward_power_w: null, reflected_power_w: null }),
      { metric: "reflected_power_w", value: 80, at: NOW - 20 * MINUTE },
    ];
    expect(levels(deviceFindings(device({ readings }), driver(), NOW))).toEqual([
      "device_silent ok",
      "device_reading/forward_power_w unknown",
      "device_reading/reflected_power_w unknown",
      "device_reading/audio_input ok",
    ]);
  });

  test("a state the driver has no meaning for is not taken for good or bad", () => {
    const findings = deviceFindings(device({ readings: told({ audio_input: 9 }) }), driver(), NOW);
    expect(levels(findings)[3]).toBe("device_reading/audio_input unknown");
  });

  test("an archived device is not watched, and a device without its driver only for answering", () => {
    expect(deviceFindings(device({ archivedAt: NOW - MINUTE }), driver(), NOW)).toEqual([]);
    expect(levels(deviceFindings(device(), null, NOW))).toEqual(["device_silent ok"]);
    const silent = deviceFindings(device({ readings: told({ [ANSWERS_METRIC]: 0 }) }), null, NOW);
    expect(problem(silent).detail).toEqual({ code: "device_silent", kind: "other" });
  });
});

const open = (finding: Problem, id: string, over: Partial<OpenAlert> = {}): OpenAlert => ({
  id,
  code: finding.code,
  subjectId: finding.subject.id,
  aspect: finding.aspect ?? "",
  subjectName: finding.subject.name,
  severity: finding.level,
  since: finding.since,
  detail: finding.detail,
  recoveringSince: null,
  ...over,
});

group("alerts about a device", () => {
  const codes = new Set(DEVICE_CODES);
  const settleMs = settleFor(DEFAULT_WATCH_LIMITS);
  const look = (alerts: readonly OpenAlert[], readings: BoxReading[], now = NOW) =>
    reconcile({ open: alerts, findings: deviceFindings(device({ readings }), driver(), now), codes, now, settleMs });

  test("two readings past their limits are two alerts, each with its own end", () => {
    const bad = told({ reflected_power_w: 31.5, audio_input: 2 });
    const opened = look([], bad);
    expect(opened.map((change) => change.kind)).toEqual(["open", "open"]);
    const findings = deviceFindings(device({ readings: bad }), driver(), NOW);
    const reflected = open(problem(findings, "reflected_power_w"), "alr_1");
    const input = open(problem(findings, "audio_input"), "alr_2");
    const alerts = [reflected, input];
    // The same look again changes nothing.
    expect(look(alerts, bad)).toEqual([]);
    // The input is back on main; the reflected power is still high.
    expect(look(alerts, told({ reflected_power_w: 31.5 }))).toEqual([
      { kind: "recovering", alertId: "alr_2", since: NOW },
    ]);
    const later = NOW + DEFAULT_DEVICE_LIMITS.settleMs;
    const settled = [reflected, { ...input, recoveringSince: NOW }];
    expect(look(settled, told({ reflected_power_w: 31.5 }, later - MINUTE), later)).toEqual([
      { kind: "resolve", alertId: "alr_2", resolution: "recovered" },
    ]);
  });

  test("a value that moves while it is wrong changes the facts, and nobody is told again", () => {
    const first = deviceFindings(device({ readings: told({ reflected_power_w: 12 }) }), driver(), NOW);
    const alerts = [open(problem(first, "reflected_power_w"), "alr_1")];
    expect(look(alerts, told({ reflected_power_w: 14 })).map((change) => change.kind)).toEqual(["refresh"]);
    expect(look(alerts, told({ reflected_power_w: 40 })).map((change) => change.kind)).toEqual(["worse"]);
  });

  test("a device that goes quiet keeps its other alerts as they are", () => {
    const first = deviceFindings(device({ readings: told({ reflected_power_w: 31.5 }) }), driver(), NOW);
    const alerts = [open(problem(first, "reflected_power_w"), "alr_1")];
    const changes = look(alerts, told({ [ANSWERS_METRIC]: 0 }));
    expect(changes.map((change) => change.kind)).toEqual(["open"]);
    expect(changes[0]).toMatchObject({ finding: { code: "device_silent", level: "warning" } });
  });

  test("an archived device's alerts end without a word", () => {
    const first = deviceFindings(device({ readings: told({ reflected_power_w: 31.5 }) }), driver(), NOW);
    const alerts = [open(problem(first, "reflected_power_w"), "alr_1")];
    const changes = reconcile({
      open: alerts,
      findings: deviceFindings(device({ archivedAt: NOW }), driver(), NOW),
      codes,
      now: NOW,
      settleMs,
    });
    expect(changes).toEqual([{ kind: "resolve", alertId: "alr_1", resolution: "gone" }]);
  });
});

const words = (finding: Problem) =>
  describe(
    { code: finding.code, subjectName: finding.subject.name, severity: finding.level, detail: finding.detail },
    NOW,
    "Europe/Brussels",
  );

group("a device's alert in words", () => {
  test("a number is told with its unit, the way its driver shows it", () => {
    const findings = deviceFindings(device({ readings: told({ forward_power_w: 87.46 }) }), driver(), NOW);
    const said = words(problem(findings, "forward_power_w"));
    expect(said.title).toBe('Transmitter "TX mast": forward power is 87.5 W');
    expect(said.resolved).toBe('Transmitter "TX mast": forward power is right again');
    expect(said.text).toContain("The device reports this about itself");
  });

  test("a state is told by what it means", () => {
    const findings = deviceFindings(device({ readings: told({ audio_input: 3 }) }), driver(), NOW);
    expect(words(problem(findings, "audio_input")).title).toBe('Transmitter "TX mast": audio input is none');
  });

  test("a device that does not answer says what that does and does not mean", () => {
    const findings = deviceFindings(device({ readings: told({ [ANSWERS_METRIC]: 0 }) }), driver(), NOW);
    const said = words(problem(findings));
    expect(said.title).toBe('Transmitter "TX mast" does not answer the box');
    expect(said.text).toContain("This does not say the device stopped working");
    expect(said.resolved).toBe('Transmitter "TX mast" answers the box again');
  });

  test("a driver's words cannot add a line to a mail's subject", () => {
    const said = describe(
      {
        code: "device_reading",
        subjectName: "UPS",
        severity: "warning",
        detail: {
          code: "device_reading",
          kind: "ups",
          label: "battery\nBcc: someone",
          value: 5,
          unit: "%",
          decimals: 0,
          state: "low\r\nX: y",
        },
      },
      NOW,
      "UTC",
    );
    expect(said.title).not.toMatch(/[\r\n]/);
    expect(said.title).toStartWith('UPS "UPS": battery');
  });

  test("a number is shown with as many digits as its driver asks", () => {
    expect(shown(47.46, "W", 1)).toBe("47.5 W");
    expect(shown(98, "%", 0)).toBe("98 %");
    expect(shown(3, "", 0)).toBe("3");
    expect(shown(61.25, "°C", 2)).toBe("61.25 °C");
  });
});
