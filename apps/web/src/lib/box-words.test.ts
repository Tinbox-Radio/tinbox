import { describe, expect, test } from "bun:test";
import type { Box } from "../api/system.ts";
import {
  ACT_WORDS,
  actsOf,
  addWords,
  askWords,
  codeStanding,
  boxesWords,
  enrolSteps,
  listedBoxes,
  nameProblem,
  newSystemWords,
  onAirBox,
  setupWords,
} from "./box-words.ts";

const ZONE = "Europe/Brussels";
const NOW = new Date("2026-12-14T09:26:00.000Z");

const box = (id: string, over: Partial<Box> = {}): Box => ({
  id,
  name: `Box ${id}`,
  role: "standby",
  state: "enrolled",
  codeExpiresAt: null,
  enrolledAt: "2026-12-01T09:00:00.000Z",
  revokedAt: null,
  lastSeenAt: "2026-12-14T09:25:50.000Z",
  agentVersion: "0.1.0",
  systemVersion: null,
  newSystem: null,
  systemUpdate: null,
  health: null,
  clock: null,
  ...over,
});

const rack = box("rack", { name: "Studio rack", role: "on_air" });
const spare = box("spare", {
  name: "Spare rack",
  state: "pending",
  enrolledAt: null,
  lastSeenAt: null,
  agentVersion: null,
  systemVersion: null,
  newSystem: null,
  codeExpiresAt: "2026-12-15T09:20:00.000Z",
});
const old = box("old", { name: "Old rack", state: "revoked", revokedAt: "2026-11-02T10:00:00.000Z" });

describe("where a box stands between being made and playing", () => {
  test("waiting for its machine, with the hour its code works until on the station's clock", () => {
    expect(setupWords(spare, ZONE, NOW)).toEqual({
      badge: "Waiting for its machine",
      tone: "neutral",
      said: "No machine has enrolled as this box yet. Its code works until 15 Dec 10:20.",
    });
    // A code that runs out today is said by its hour alone.
    expect(setupWords({ ...spare, codeExpiresAt: "2026-12-14T15:00:00.000Z" }, ZONE, NOW).said).toBe(
      "No machine has enrolled as this box yet. Its code works until 16:00.",
    );
  });

  test("a code that ran out asks for a new one", () => {
    expect(setupWords({ ...spare, codeExpiresAt: null }, ZONE, NOW)).toEqual({
      badge: "Code ran out",
      tone: "warning",
      said: "Its code ran out before a machine used it. Give it a new code to enrol one.",
    });
  });

  test("enrolled, and what a new code that is out means for the machine that plays", () => {
    expect(setupWords(rack, ZONE, NOW)).toEqual({ badge: "Enrolled", tone: "ok", said: null });
    expect(setupWords({ ...rack, codeExpiresAt: "2026-12-15T09:20:00.000Z" }, ZONE, NOW).said).toBe(
      "A new code is out until 15 Dec 10:20. The machine that uses it takes this box's place; until then the one that enrolled keeps working.",
    );
  });

  test("shut out", () => {
    expect(setupWords(old, ZONE, NOW)).toMatchObject({ badge: "Access taken away", tone: "neutral" });
    expect(setupWords(old, ZONE, NOW).said).toContain("add a new box");
  });
});

describe("the list", () => {
  test("as the boxes were made, those shut out last", () => {
    expect(listedBoxes([old, rack, spare]).map((one) => one.id)).toEqual(["rack", "spare", "old"]);
    expect(listedBoxes([])).toEqual([]);
  });

  test("in a line: how many there are and which is on air", () => {
    expect(boxesWords([old, rack, spare])).toBe("2 boxes · Studio rack is on air");
    expect(boxesWords([spare])).toBe("1 box · none is on air");
    expect(boxesWords([old])).toBe("No box yet");
    expect(boxesWords([])).toBe("No box yet");
    // A box that is shut out is on air nowhere, whatever its role says.
    expect(onAirBox([{ ...old, role: "on_air" }, spare])).toBeUndefined();
    expect(onAirBox([rack, spare])?.id).toBe("rack");
  });
});

describe("what a person may do, and what is asked first", () => {
  test("the acts of a box", () => {
    expect(actsOf(rack)).toEqual(["rename", "standby", "code", "revoke"]);
    expect(actsOf(spare)).toEqual(["rename", "on_air", "code", "revoke"]);
    expect(actsOf(old)).toEqual([]);
    expect(ACT_WORDS.on_air).toBe("Put on air");
  });

  test("a box with a new system it takes later can be updated now, once", () => {
    const offered = { version: "20261218.ab12cd3", installAt: "2026-12-23T03:00:00.000Z", asked: false };
    expect(actsOf({ ...rack, newSystem: offered })).toEqual(["rename", "standby", "code", "system", "revoke"]);
    expect(actsOf({ ...rack, newSystem: { ...offered, asked: true } })).toEqual([
      "rename",
      "standby",
      "code",
      "revoke",
    ]);
    expect(ACT_WORDS.system).toBe("Update now");
    expect(askWords("system", { ...rack, newSystem: offered }, [rack])).toEqual({
      question: "Update Studio rack now?",
      said: "Studio rack fetches system 20261218.ab12cd3, installs it and starts again from it as soon as it has it: about a minute in which it plays nothing. If the new system does not work, it goes back to the one it has.",
      yes: "Update now",
      doing: "Asking it…",
    });
  });

  test("when a box takes its new system, in a line", () => {
    const offered = { version: "20261218.ab12cd3", installAt: "2026-12-23T03:00:00.000Z", asked: false };
    expect(newSystemWords(rack, ZONE, NOW)).toBeNull();
    expect(newSystemWords({ ...rack, newSystem: offered }, ZONE, NOW)).toMatch(
      /^20261218\.ab12cd3, by itself .+ \(about a minute off air\)$/,
    );
    expect(newSystemWords({ ...rack, newSystem: { ...offered, asked: true } }, ZONE, NOW)).toBe(
      "20261218.ab12cd3, as soon as it has it (about a minute off air)",
    );
    expect(newSystemWords({ ...old, newSystem: offered }, ZONE, NOW)).toBeNull();
  });

  test("putting a box on air says who then stands by", () => {
    expect(askWords("on_air", spare, [rack, spare])).toEqual({
      question: "Put Spare rack on air?",
      said: "Studio rack is on air now and will stand by. What Spare rack reports then counts as what the station played, and it reads the station's devices.",
      yes: "Put it on air",
      doing: "Putting it on air…",
    });
    expect(askWords("on_air", spare, [spare]).said).toBe(
      "What Spare rack reports then counts as what the station played, and it reads the station's devices.",
    );
  });

  test("standing by leaves the station without a box on air", () => {
    const asked = askWords("standby", rack, [rack, spare]);
    expect(asked.question).toBe("Have Studio rack stand by?");
    expect(asked.said).toContain("The station then has no box on air.");
  });

  test("a new code: what happens to the machine that enrolled, or to the code that is out", () => {
    expect(askWords("code", rack, [rack]).said).toBe(
      "The machine that enrolled keeps working until another one uses the new code. That one then takes its place.",
    );
    expect(askWords("code", spare, [spare]).said).toBe(
      "The code that is out stops working. The new one works once, for 24 hours, and is shown only when it is made.",
    );
    expect(askWords("code", { ...spare, codeExpiresAt: null }, [spare]).said).toBe(
      "The code works once, for 24 hours, and is shown only when it is made.",
    );
  });

  test("taking access away cannot be undone, and says so; more so for the box on air", () => {
    const asked = askWords("revoke", spare, [rack, spare]);
    expect(asked.question).toBe("Take Spare rack's access away?");
    expect(asked.said).toContain("This cannot be undone");
    expect(asked.said).not.toContain("box on air");
    expect(askWords("revoke", rack, [rack, spare]).said).toContain("It is the box on air");
  });

  test("a box that is added is on air when no box is, and stands by otherwise", () => {
    const first = "The station has no box on air, so the new one is on air from the moment its machine enrols.";
    expect(addWords([])).toBe(first);
    expect(addWords([spare])).toBe(first);
    expect(addWords([{ ...rack, state: "revoked" }, spare])).toBe(first);
    expect(addWords([rack, spare])).toStartWith(
      "Studio rack is on air, so a new box stands by until it is put on air:",
    );
  });

  test("a code on the screen: out while its box waits with it, used once a machine enrolled, over otherwise", () => {
    expect(codeStanding(spare, undefined)).toBe("out");
    expect(codeStanding(spare, spare)).toBe("out");
    const enrolled = {
      ...spare,
      state: "enrolled" as const,
      enrolledAt: "2026-12-14T09:30:00.000Z",
      codeExpiresAt: null,
    };
    expect(codeStanding(spare, enrolled)).toBe("used");
    // It ran out, or another code was made since.
    expect(codeStanding(spare, { ...spare, codeExpiresAt: null })).toBe("over");
    expect(codeStanding(spare, { ...spare, codeExpiresAt: "2026-12-15T11:00:00.000Z" })).toBe("over");
    expect(codeStanding(spare, { ...spare, state: "revoked", codeExpiresAt: null })).toBe("over");
    // A code for a box that has a machine: used when another machine takes its place.
    const coded = { ...rack, codeExpiresAt: "2026-12-15T09:20:00.000Z" };
    expect(codeStanding(coded, coded)).toBe("out");
    expect(codeStanding(coded, { ...rack, enrolledAt: "2026-12-14T09:31:00.000Z" })).toBe("used");
    expect(codeStanding(coded, rack)).toBe("over");
  });

  test("a name for a box", () => {
    expect(nameProblem("Mast")).toBeNull();
    expect(nameProblem("   ")).toBe("Give the box a name.");
    expect(nameProblem("x".repeat(80))).toBeNull();
    expect(nameProblem("x".repeat(81))).toBe("A name is 80 characters at most.");
  });

  test("what a person does with a code is done at the box's own screen", () => {
    const steps = enrolSteps("Spare rack");
    expect(steps).toEqual([
      "At the screen of the machine that is to be Spare rack, press Enter. A machine that is a box already wants the word enrol first.",
      "Type the code and press Enter. Capitals and spaces do not matter.",
    ]);
    // Nothing a person is asked to type there is a sign that keyboards have in different places.
    expect(steps.join(" ")).not.toMatch(/https:|dash/i);
  });
});
