import type { Box } from "../api/system.ts";
import { whenWords } from "./clock.ts";
import { counted } from "./words.ts";

/**
 * What the settings say about a station's boxes as things to set up: whether a machine has
 * enrolled, what a person may do to a box, and what is asked before it is done. The API decides
 * what happens; these are the words around it. How a box fares is the Devices screen's business.
 */

export interface SetupWords {
  badge: string;
  tone: "ok" | "neutral" | "warning";
  /** What there is to know or to do about it; null when there is nothing. */
  said: string | null;
}

/** Where a box stands between being made and playing: waiting for its machine, enrolled, or shut out. */
export function setupWords(box: Box, timeZone: string, now: Date): SetupWords {
  const until = box.codeExpiresAt === null ? null : whenWords(new Date(box.codeExpiresAt), timeZone, now);
  if (box.state === "revoked") {
    return {
      badge: "Access taken away",
      tone: "neutral",
      said: "Tinbox refuses this machine. What it reported is kept; to bring a machine back, add a new box.",
    };
  }
  if (box.state === "pending") {
    return until === null
      ? {
          badge: "Code ran out",
          tone: "warning",
          said: "Its code ran out before a machine used it. Give it a new code to enrol one.",
        }
      : {
          badge: "Waiting for its machine",
          tone: "neutral",
          said: `No machine has enrolled as this box yet. Its code works until ${until}.`,
        };
  }
  return {
    badge: "Enrolled",
    tone: "ok",
    said:
      until === null
        ? null
        : `A new code is out until ${until}. The machine that uses it takes this box's place; until then the one that enrolled keeps working.`,
  };
}

/** The boxes as a settings list has them: in the order they were made, those shut out last. */
export function listedBoxes(boxes: readonly Box[]): Box[] {
  return [...boxes.filter((box) => box.state !== "revoked"), ...boxes.filter((box) => box.state === "revoked")];
}

/** The station's box on air, when it has one. */
export const onAirBox = (boxes: readonly Box[]): Box | undefined =>
  boxes.find((box) => box.role === "on_air" && box.state !== "revoked");

/** The boxes in a line: "2 boxes · Studio rack is on air". */
export function boxesWords(boxes: readonly Box[]): string {
  const live = boxes.filter((box) => box.state !== "revoked");
  if (live.length === 0) return "No box yet";
  const onAir = onAirBox(boxes);
  return `${counted(live.length, "box", "boxes")} · ${onAir === undefined ? "none is on air" : `${onAir.name} is on air`}`;
}

/** What becomes of a box that is added now: the API puts it on air when no box is. */
export function addWords(boxes: readonly Box[]): string {
  const onAir = onAirBox(boxes);
  return onAir === undefined
    ? "The station has no box on air, so the new one is on air from the moment its machine enrols."
    : `${onAir.name} is on air, so a new box stands by until it is put on air: it holds everything the box on air holds, and what it reports counts for nothing.`;
}

/**
 * What a person may do to a box. Nothing is left to do to one that is shut out; a box with a new
 * system it takes by itself later can be updated now.
 */
export type BoxAct = "rename" | "on_air" | "standby" | "code" | "system" | "revoke";

export const actsOf = (box: Pick<Box, "state" | "role" | "newSystem">): BoxAct[] =>
  box.state === "revoked"
    ? []
    : [
        "rename",
        box.role === "on_air" ? "standby" : "on_air",
        "code",
        ...(box.newSystem !== null && !box.newSystem.asked ? (["system"] as const) : []),
        "revoke",
      ];

/** What the button of an act says. */
export const ACT_WORDS: Readonly<Record<BoxAct, string>> = {
  rename: "Rename",
  on_air: "Put on air",
  standby: "Have it stand by",
  code: "New code",
  system: "Update now",
  revoke: "Take access away",
};

export interface Asked {
  question: string;
  /** What follows from it. */
  said: string;
  /** The button that does it, and what it says while it is being done. */
  yes: string;
  doing: string;
}

/** What a person is asked before a box is changed: each of these changes what the station counts on. */
export function askWords(act: Exclude<BoxAct, "rename">, box: Box, boxes: readonly Box[]): Asked {
  if (act === "on_air") {
    const now = onAirBox(boxes);
    const counts = `What ${box.name} reports then counts as what the station played, and it reads the station's devices.`;
    return {
      question: `Put ${box.name} on air?`,
      said: now === undefined || now.id === box.id ? counts : `${now.name} is on air now and will stand by. ${counts}`,
      yes: "Put it on air",
      doing: "Putting it on air…",
    };
  }
  if (act === "standby") {
    return {
      question: `Have ${box.name} stand by?`,
      said: "The station then has no box on air. What its boxes report is kept, but counts for nothing until one is on air again, and nobody reads the station's devices.",
      yes: "Have it stand by",
      doing: "Changing it…",
    };
  }
  if (act === "code") {
    return {
      question: `Give ${box.name} a new code?`,
      said:
        box.state === "enrolled"
          ? "The machine that enrolled keeps working until another one uses the new code. That one then takes its place."
          : box.codeExpiresAt === null
            ? "The code works once, for 24 hours, and is shown only when it is made."
            : "The code that is out stops working. The new one works once, for 24 hours, and is shown only when it is made.",
      yes: "Give a new code",
      doing: "Making a code…",
    };
  }
  if (act === "system" && box.newSystem !== null) {
    return {
      question: `Update ${box.name} now?`,
      said: `${box.name} fetches system ${box.newSystem.version}, installs it and starts again from it as soon as it has it: about a minute in which it plays nothing. If the new system does not work, it goes back to the one it has.`,
      yes: "Update now",
      doing: "Asking it…",
    };
  }
  const gone =
    "Tinbox refuses the machine from then on, whatever it holds. This cannot be undone: to bring the machine back, add a new box and enrol it again.";
  return {
    question: `Take ${box.name}'s access away?`,
    said:
      box.role === "on_air"
        ? `${gone} It is the box on air: put another one on air first if the station should go on reporting what it plays.`
        : gone,
    yes: "Take its access away",
    doing: "Taking it away…",
  };
}

/** A box as it was when a code was made for it: what tells that code from a later one. */
export type CodedBox = Pick<Box, "id" | "name" | "codeExpiresAt" | "enrolledAt">;

/**
 * What became of a code the screen still shows, told from how its box stands now: it is `out`
 * while the box still waits with it, `used` once a machine has enrolled since, and `over` when
 * it ran out, another code took its place or the box is shut out. A box that is not listed
 * (not read yet) leaves the code out.
 */
export function codeStanding(made: CodedBox, now: Box | undefined): "out" | "used" | "over" {
  if (now === undefined) return "out";
  if (now.state === "revoked") return "over";
  if (now.enrolledAt !== null && now.enrolledAt !== made.enrolledAt) return "used";
  return now.codeExpiresAt !== null && now.codeExpiresAt === made.codeExpiresAt ? "out" : "over";
}

/** The longest name the API takes for a box. */
export const BOX_NAME_MAX = 80;

/** What is wrong with a name for a box; null when it will do. */
export function nameProblem(typed: string): string | null {
  const name = typed.trim();
  if (name === "") return "Give the box a name.";
  return name.length > BOX_NAME_MAX ? `A name is ${BOX_NAME_MAX} characters at most.` : null;
}

/**
 * What a person does with a code, at the screen and keyboard of the machine that is to be the
 * box. The box does not know which keyboard is plugged into it, so everything it asks for (Enter,
 * the word enrol, the code's letters) is in the same place on every keyboard.
 */
export const enrolSteps = (name: string): string[] => [
  `At the screen of the machine that is to be ${name}, press Enter. A machine that is a box already wants the word enrol first.`,
  "Type the code and press Enter. Capitals and spaces do not matter.",
];

/**
 * When a box takes its new system, in a line: by itself at its moment, or as soon as it can once
 * a person asked. Null when there is none for it.
 */
export function newSystemWords(box: Pick<Box, "newSystem" | "state">, timeZone: string, now: Date): string | null {
  if (box.newSystem === null || box.state === "revoked") return null;
  const { version, installAt, asked } = box.newSystem;
  const at = new Date(installAt);
  if (asked || at <= now) return `${version}, as soon as it has it (about a minute off air)`;
  return `${version}, by itself ${whenWords(at, timeZone, now)} (about a minute off air)`;
}
