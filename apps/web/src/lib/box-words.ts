import type { Box } from "../api/system.ts";
import { whenWords } from "./clock.ts";
import { counted } from "./words.ts";
import { say, type Lang } from "./language.ts";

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
export function setupWords(box: Box, timeZone: string, now: Date, lang: Lang = "en"): SetupWords {
  const until = box.codeExpiresAt === null ? null : whenWords(new Date(box.codeExpiresAt), timeZone, now, lang);
  if (box.state === "revoked") {
    return {
      badge: say(lang, { en: "Access taken away", nl: "Toegang ingetrokken" }),
      tone: "neutral",
      said: say(lang, {
        en: "Tinbox refuses this machine. What it reported is kept; to bring a machine back, add a new box.",
        nl: "Tinbox weigert deze machine. Wat ze meldde, blijft bewaard; voeg een nieuwe box toe om een machine terug te brengen.",
      }),
    };
  }
  if (box.state === "pending") {
    return until === null
      ? {
          badge: say(lang, { en: "Code ran out", nl: "Code verlopen" }),
          tone: "warning",
          said: say(lang, {
            en: "Its code ran out before a machine used it. Give it a new code to enrol one.",
            nl: "De code verliep voordat een machine ze gebruikte. Geef een nieuwe code om er een aan te melden.",
          }),
        }
      : {
          badge: say(lang, { en: "Waiting for its machine", nl: "Wacht op zijn machine" }),
          tone: "neutral",
          said: say(lang, {
            en: `No machine has enrolled as this box yet. Its code works until ${until}.`,
            nl: `Er heeft zich nog geen machine als deze box aangemeld. De code werkt tot ${until}.`,
          }),
        };
  }
  return {
    badge: say(lang, { en: "Enrolled", nl: "Aangemeld" }),
    tone: "ok",
    said:
      until === null
        ? null
        : say(lang, {
            en: `A new code is out until ${until}. The machine that uses it takes this box's place; until then the one that enrolled keeps working.`,
            nl: `Een nieuwe code werkt tot ${until}. De machine die ze gebruikt, neemt de plaats van deze box in; tot dan blijft de aangemelde machine werken.`,
          }),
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
export function boxesWords(boxes: readonly Box[], lang: Lang = "en"): string {
  const live = boxes.filter((box) => box.state !== "revoked");
  if (live.length === 0) return say(lang, { en: "No box yet", nl: "Nog geen box" });
  const onAir = onAirBox(boxes);
  const count = say(lang, { en: counted(live.length, "box", "boxes"), nl: counted(live.length, "box", "boxen") });
  const which =
    onAir === undefined
      ? say(lang, { en: "none is on air", nl: "geen enkele is op antenne" })
      : say(lang, { en: `${onAir.name} is on air`, nl: `${onAir.name} is op antenne` });
  return `${count} · ${which}`;
}

/** What becomes of a box that is added now: the API puts it on air when no box is. */
export function addWords(boxes: readonly Box[], lang: Lang = "en"): string {
  const onAir = onAirBox(boxes);
  return onAir === undefined
    ? say(lang, {
        en: "The station has no box on air, so the new one is on air from the moment its machine enrols.",
        nl: "De zender heeft geen box op antenne, dus de nieuwe is op antenne zodra zijn machine zich aanmeldt.",
      })
    : say(lang, {
        en: `${onAir.name} is on air, so a new box stands by until it is put on air: it holds everything the box on air holds, and what it reports counts for nothing.`,
        nl: `${onAir.name} is op antenne, dus een nieuwe box staat stand-by tot hij op antenne gezet wordt: hij heeft alles wat de box op antenne heeft, en wat hij meldt telt niet mee.`,
      });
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
const ACTS = {
  rename: { en: "Rename", nl: "Naam wijzigen" },
  on_air: { en: "Put on air", nl: "Op antenne zetten" },
  standby: { en: "Have it stand by", nl: "Stand-by zetten" },
  code: { en: "New code", nl: "Nieuwe code" },
  system: { en: "Update now", nl: "Nu updaten" },
  revoke: { en: "Take access away", nl: "Toegang intrekken" },
} as const satisfies Record<BoxAct, { en: string; nl: string }>;

export const actWords = (act: BoxAct, lang: Lang = "en"): string => say(lang, ACTS[act]);

/** The English words of the buttons, as the tests read them. */
export const ACT_WORDS: Readonly<Record<BoxAct, string>> = {
  rename: ACTS.rename.en,
  on_air: ACTS.on_air.en,
  standby: ACTS.standby.en,
  code: ACTS.code.en,
  system: ACTS.system.en,
  revoke: ACTS.revoke.en,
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
export function askWords(act: Exclude<BoxAct, "rename">, box: Box, boxes: readonly Box[], lang: Lang = "en"): Asked {
  if (act === "on_air") {
    const now = onAirBox(boxes);
    const counts = say(lang, {
      en: `What ${box.name} reports then counts as what the station played, and it reads the station's devices.`,
      nl: `Wat ${box.name} dan meldt, telt als wat de zender speelde, en hij leest de studiotoestellen van de zender uit.`,
    });
    return {
      question: say(lang, { en: `Put ${box.name} on air?`, nl: `${box.name} op antenne zetten?` }),
      said:
        now === undefined || now.id === box.id
          ? counts
          : say(lang, {
              en: `${now.name} is on air now and will stand by. ${counts}`,
              nl: `${now.name} is nu op antenne en gaat stand-by. ${counts}`,
            }),
      yes: say(lang, { en: "Put it on air", nl: "Op antenne zetten" }),
      doing: say(lang, { en: "Putting it on air…", nl: "Op antenne zetten…" }),
    };
  }
  if (act === "standby") {
    return {
      question: say(lang, { en: `Have ${box.name} stand by?`, nl: `${box.name} stand-by zetten?` }),
      said: say(lang, {
        en: "The station then has no box on air. What its boxes report is kept, but counts for nothing until one is on air again, and nobody reads the station's devices.",
        nl: "De zender heeft dan geen box op antenne. Wat de boxen melden, blijft bewaard maar telt niet mee tot er weer een op antenne is, en niemand leest de studiotoestellen van de zender uit.",
      }),
      yes: say(lang, { en: "Have it stand by", nl: "Stand-by zetten" }),
      doing: say(lang, { en: "Changing it…", nl: "Wijzigen…" }),
    };
  }
  if (act === "code") {
    return {
      question: say(lang, { en: `Give ${box.name} a new code?`, nl: `${box.name} een nieuwe code geven?` }),
      said:
        box.state === "enrolled"
          ? say(lang, {
              en: "The machine that enrolled keeps working until another one uses the new code. That one then takes its place.",
              nl: "De aangemelde machine blijft werken tot een andere de nieuwe code gebruikt. Die neemt dan haar plaats in.",
            })
          : box.codeExpiresAt === null
            ? say(lang, {
                en: "The code works once, for 24 hours, and is shown only when it is made.",
                nl: "De code werkt één keer, 24 uur lang, en wordt alleen getoond wanneer ze gemaakt wordt.",
              })
            : say(lang, {
                en: "The code that is out stops working. The new one works once, for 24 hours, and is shown only when it is made.",
                nl: "De huidige code werkt niet meer. De nieuwe werkt één keer, 24 uur lang, en wordt alleen getoond wanneer ze gemaakt wordt.",
              }),
      yes: say(lang, { en: "Give a new code", nl: "Nieuwe code geven" }),
      doing: say(lang, { en: "Making a code…", nl: "Code maken…" }),
    };
  }
  if (act === "system" && box.newSystem !== null) {
    return {
      question: say(lang, { en: `Update ${box.name} now?`, nl: `${box.name} nu updaten?` }),
      said: say(lang, {
        en: `${box.name} fetches system ${box.newSystem.version}, installs it and starts again from it as soon as it has it: about a minute in which it plays nothing. If the new system does not work, it goes back to the one it has.`,
        nl: `${box.name} haalt systeem ${box.newSystem.version} op, installeert het en start ermee opnieuw zodra hij het heeft: ongeveer een minuut waarin hij niets speelt. Als het nieuwe systeem niet werkt, gaat hij terug naar het systeem dat hij heeft.`,
      }),
      yes: say(lang, { en: "Update now", nl: "Nu updaten" }),
      doing: say(lang, { en: "Asking it…", nl: "Vragen…" }),
    };
  }
  const gone = say(lang, {
    en: "Tinbox refuses the machine from then on, whatever it holds. This cannot be undone: to bring the machine back, add a new box and enrol it again.",
    nl: "Tinbox weigert de machine vanaf dan, wat ze ook bevat. Dit kan niet ongedaan gemaakt worden: om de machine terug te brengen, voeg je een nieuwe box toe en meld je ze opnieuw aan.",
  });
  return {
    question: say(lang, { en: `Take ${box.name}'s access away?`, nl: `De toegang van ${box.name} intrekken?` }),
    said:
      box.role === "on_air"
        ? say(lang, {
            en: `${gone} It is the box on air: put another one on air first if the station should go on reporting what it plays.`,
            nl: `${gone} Het is de box op antenne: zet eerst een andere op antenne als de zender moet blijven melden wat hij speelt.`,
          })
        : gone,
    yes: say(lang, { en: "Take its access away", nl: "Toegang intrekken" }),
    doing: say(lang, { en: "Taking it away…", nl: "Intrekken…" }),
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
export function nameProblem(typed: string, lang: Lang = "en"): string | null {
  const name = typed.trim();
  if (name === "") return say(lang, { en: "Give the box a name.", nl: "Geef de box een naam." });
  return name.length > BOX_NAME_MAX
    ? say(lang, {
        en: `A name is ${BOX_NAME_MAX} characters at most.`,
        nl: `Een naam is hoogstens ${BOX_NAME_MAX} tekens lang.`,
      })
    : null;
}

/**
 * What a person does with a code, at the screen and keyboard of the machine that is to be the
 * box. The box does not know which keyboard is plugged into it, so everything it asks for (Enter,
 * the word enrol, the code's letters) is in the same place on every keyboard.
 */
export const enrolSteps = (name: string, lang: Lang = "en"): string[] => [
  say(lang, {
    en: `At the screen of the machine that is to be ${name}, press Enter. A machine that is a box already wants the word enrol first.`,
    nl: `Druk aan het scherm van de machine die ${name} moet worden op Enter. Een machine die al een box is, wil eerst het woord enrol.`,
  }),
  say(lang, {
    en: "Type the code and press Enter. Capitals and spaces do not matter.",
    nl: "Typ de code en druk op Enter. Hoofdletters en spaties maken niet uit.",
  }),
];

/**
 * When a box takes its new system, in a line: by itself at its moment, or as soon as it can once
 * a person asked. Null when there is none for it.
 */
export function newSystemWords(
  box: Pick<Box, "newSystem" | "state">,
  timeZone: string,
  now: Date,
  lang: Lang = "en",
): string | null {
  if (box.newSystem === null || box.state === "revoked") return null;
  const { version, installAt, asked } = box.newSystem;
  const at = new Date(installAt);
  if (asked || at <= now)
    return say(lang, {
      en: `${version}, as soon as it has it (about a minute off air)`,
      nl: `${version}, zodra hij het heeft (ongeveer een minuut niet op antenne)`,
    });
  return say(lang, {
    en: `${version}, by itself ${whenWords(at, timeZone, now, lang)} (about a minute off air)`,
    nl: `${version}, vanzelf ${whenWords(at, timeZone, now, lang)} (ongeveer een minuut niet op antenne)`,
  });
}
