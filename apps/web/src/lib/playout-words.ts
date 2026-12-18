import type { Category } from "../api/library.ts";
import type { PlayoutSettings } from "../api/playout.ts";
import { categoryChoices } from "./clock-form-words.ts";
import { categoryTree } from "./library-words.ts";
import { say, type Lang, type Said } from "./language.ts";

/**
 * The words and rules of how a station's boxes play: the loudness every item is brought to, the
 * ceiling no peak goes over and where the emergency list comes from, as the Rules page shows
 * them and as its form takes them. Nothing here reads or sends anything.
 */

/** What the API takes, and what a station can mean: from a whisper to as loud as a master. */
export const LOUDNESS_RANGE = { least: -40, most: -5 } as const;
export const CEILING_RANGE = { least: -20, most: 0 } as const;

/** How many songs the emergency list holds (`EMERGENCY_CLIPS` of @tinbox/playout). */
export const EMERGENCY_SONGS = 60;

/** A level as radio says it, with a minus sign that is one: "−18 LUFS", "−18.5 LUFS". */
export function levelWords(value: number, unit: "LUFS" | "dBTP"): string {
  const rounded = Math.round(value * 10) / 10;
  const digits = Number.isInteger(rounded) ? String(Math.abs(rounded)) : Math.abs(rounded).toFixed(1);
  return `${rounded < 0 ? "−" : ""}${digits} ${unit}`;
}

/** The settings as they are typed: a number is text until it is sent, and "" is the whole library. */
export interface TypedPlayout {
  loudness: string;
  ceiling: string;
  category: string;
}

/** A number as a person types it: "−18" or "-18", "−18.5" or "-18,5". */
const numberWords = (value: number): string => {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded < 0 ? "−" : ""}${Math.abs(rounded)}`;
};

export const typedPlayoutOf = (settings: PlayoutSettings): TypedPlayout => ({
  loudness: numberWords(settings.loudnessLufs),
  ceiling: numberWords(settings.peakCeilingDbtp),
  category: settings.emergencyCategoryId ?? "",
});

/** A level as it was typed, to a tenth, within `range`; null for anything else. */
function levelOf(text: string, range: { least: number; most: number }): number | null {
  const plain = text
    .trim()
    .replace(/^[−–]/u, "-")
    .replace(",", ".")
    .replace(/\s*(lufs|dbtp|db)$/iu, "");
  if (!/^-?\d{1,3}(\.\d)?$/u.test(plain)) return null;
  const value = Number(plain);
  // "-0" is 0.
  const level = value === 0 ? 0 : value;
  return level >= range.least && level <= range.most ? level : null;
}

export interface PlayoutProblems {
  loudness?: string;
  ceiling?: string;
  category?: string;
}

const NOT_LOUDNESS: Said = {
  en: "Give a level from −40 to −5 LUFS, to a tenth, such as −18.",
  nl: "Geef een niveau van −40 tot −5 LUFS, tot op een tiende, zoals −18.",
};
const NOT_CEILING: Said = {
  en: "Give a level from −20 to 0 dBTP, to a tenth, such as −1.",
  nl: "Geef een niveau van −20 tot 0 dBTP, tot op een tiende, zoals −1.",
};

/**
 * What keeps the settings from being saved, said at the field it is about. A category with
 * nothing in it would leave a box with nothing to play when it needs it most.
 */
export function playoutProblems(
  typed: TypedPlayout,
  categories: readonly Category[],
  lang: Lang = "en",
): PlayoutProblems {
  const chosen = typed.category === "" ? null : rowOf(typed.category, categories);
  return {
    ...(levelOf(typed.loudness, LOUDNESS_RANGE) === null ? { loudness: say(lang, NOT_LOUDNESS) } : {}),
    ...(levelOf(typed.ceiling, CEILING_RANGE) === null ? { ceiling: say(lang, NOT_CEILING) } : {}),
    ...(chosen !== null && chosen.items === 0
      ? {
          category: say(lang, {
            en: `${chosen.name} holds nothing yet: the emergency list would be empty. Choose one that holds songs.`,
            nl: `${chosen.name} bevat nog niets: de noodlijst zou leeg zijn. Kies er een met nummers.`,
          }),
        }
      : {}),
  };
}

export const hasPlayoutProblems = (problems: PlayoutProblems): boolean =>
  problems.loudness !== undefined || problems.ceiling !== undefined || problems.category !== undefined;

/** The settings as the API takes them; null while a level cannot be read. */
export function playoutOf(typed: TypedPlayout): PlayoutSettings | null {
  const loudnessLufs = levelOf(typed.loudness, LOUDNESS_RANGE);
  const peakCeilingDbtp = levelOf(typed.ceiling, CEILING_RANGE);
  if (loudnessLufs === null || peakCeilingDbtp === null) return null;
  return { loudnessLufs, peakCeilingDbtp, emergencyCategoryId: typed.category === "" ? null : typed.category };
}

/** Whether what is typed differs from these settings; what cannot be read differs. */
export function isPlayoutChanged(settings: PlayoutSettings, typed: TypedPlayout): boolean {
  const said = playoutOf(typed);
  return (
    said === null ||
    said.loudnessLufs !== settings.loudnessLufs ||
    said.peakCeilingDbtp !== settings.peakCeilingDbtp ||
    said.emergencyCategoryId !== settings.emergencyCategoryId
  );
}

/** A category as the emergency list sees it: its name with what it lies under, and the items in it and below it. */
interface CategoryRow {
  id: string;
  name: string;
  items: number;
}

/** The categories to draw the emergency list from, in the order of the tree, each with what lies below it counted. */
export function emergencyChoices(categories: readonly Category[]): CategoryRow[] {
  const tree = categoryTree(categories);
  const named = categoryChoices(tree);
  return tree.map((row, nth) => ({
    id: row.category.id,
    name: named[nth]?.name ?? row.category.name,
    items: row.items,
  }));
}

const rowOf = (categoryId: string, categories: readonly Category[]): CategoryRow | null =>
  emergencyChoices(categories).find((row) => row.id === categoryId) ?? null;

/** How a setting reads on the page: its name, what it is set to, and what that does. */
export interface PlayoutRow {
  name: string;
  value: string;
  means: string;
}

/**
 * The settings, each with what it does to what plays. A category that is not among those given
 * (put away, or not read yet) is said as such rather than by an id.
 */
export function playoutRows(
  settings: PlayoutSettings,
  categories: readonly Category[],
  lang: Lang = "en",
): PlayoutRow[] {
  const loudness = levelWords(settings.loudnessLufs, "LUFS");
  const ceiling = levelWords(settings.peakCeilingDbtp, "dBTP");
  const chosen = settings.emergencyCategoryId === null ? null : rowOf(settings.emergencyCategoryId, categories);
  return [
    {
      name: say(lang, { en: "Loudness", nl: "Luidheid" }),
      value: loudness,
      means: say(lang, {
        en: `Every song, jingle, spot and bulletin is turned up or down so that it sounds as loud as the rest: ${loudness} on average.`,
        nl: `Elk nummer, elke jingle, spot en elk bulletin wordt luider of stiller gezet zodat het even luid klinkt als de rest: gemiddeld ${loudness}.`,
      }),
    },
    {
      name: say(lang, { en: "Peak ceiling", nl: "Piekplafond" }),
      value: ceiling,
      means: say(lang, {
        en: `No peak goes above ${ceiling}. A file whose peaks would is turned down further, and sounds a little quieter than the rest.`,
        nl: `Geen piek gaat boven ${ceiling}. Een bestand waarvan de pieken dat zouden doen, wordt verder stiller gezet en klinkt iets stiller dan de rest.`,
      }),
    },
    {
      name: say(lang, { en: "Emergency list", nl: "Noodlijst" }),
      value:
        settings.emergencyCategoryId === null
          ? say(lang, { en: "The whole library", nl: "De hele bibliotheek" })
          : chosen === null
            ? say(lang, { en: "A category that is gone", nl: "Een categorie die er niet meer is" })
            : chosen.name,
      means: emergencyMeans(settings.emergencyCategoryId === null ? "all" : chosen, lang),
    },
  ];
}

const EMERGENCY_IS: Said = {
  en: "What the box plays when nothing planned may: an hour without a plan, a file it does not have.",
  nl: "Wat de box speelt als niets geplands mag: een uur zonder planning, een bestand dat hij niet heeft.",
};

function emergencyMeans(chosen: CategoryRow | "all" | null, lang: Lang): string {
  const is = say(lang, EMERGENCY_IS);
  const drawn = say(lang, {
    en: `${is} ${EMERGENCY_SONGS} songs are drawn anew every Monday`,
    nl: `${is} Elke maandag worden opnieuw ${EMERGENCY_SONGS} nummers getrokken`,
  });
  if (chosen === "all")
    return say(lang, {
      en: `${drawn} from all the songs of the library.`,
      nl: `${drawn} uit alle nummers van de bibliotheek.`,
    });
  if (chosen === null) {
    return say(lang, {
      en: `${drawn}, but the category they came from is no longer in the library.`,
      nl: `${drawn}, maar de categorie waaruit ze kwamen, staat niet meer in de bibliotheek.`,
    });
  }
  const items = say(lang, {
    en: chosen.items === 1 ? "1 item" : `${chosen.items} items`,
    nl: chosen.items === 1 ? "1 item" : `${chosen.items} items`,
  });
  const few =
    chosen.items === 0
      ? say(lang, {
          en: " It holds nothing now: the box has no songs to fall back on.",
          nl: " Ze bevat nu niets: de box heeft geen nummers om op terug te vallen.",
        })
      : chosen.items < EMERGENCY_SONGS
        ? say(lang, {
            en: ` It holds ${items}, so they come round more often.`,
            nl: ` Ze bevat ${items}, dus die komen vaker terug.`,
          })
        : "";
  return say(lang, {
    en: `${drawn} from ${chosen.name} and the categories below it.${few}`,
    nl: `${drawn} uit ${chosen.name} en de categorieën eronder.${few}`,
  });
}

/** What the form says about the category it has, under the field. */
export function categoryHint(
  typed: Pick<TypedPlayout, "category">,
  categories: readonly Category[],
  lang: Lang = "en",
): string {
  if (typed.category === "") {
    return say(lang, {
      en: `${EMERGENCY_SONGS} songs drawn from all the songs of the library, anew every Monday.`,
      nl: `${EMERGENCY_SONGS} nummers getrokken uit alle nummers van de bibliotheek, elke maandag opnieuw.`,
    });
  }
  const chosen = rowOf(typed.category, categories);
  if (chosen === null) {
    return say(lang, {
      en: "This category is no longer in the library: choose another.",
      nl: "Deze categorie staat niet meer in de bibliotheek: kies een andere.",
    });
  }
  return say(lang, {
    en: `${chosen.name} holds ${chosen.items === 1 ? "1 item" : `${chosen.items} items`} with what lies below it.`,
    nl: `${chosen.name} bevat ${chosen.items === 1 ? "1 item" : `${chosen.items} items`} met wat eronder ligt.`,
  });
}

/** What saving does, said under the form. */
export const playoutSaving = (lang: Lang = "en"): string =>
  say(lang, {
    en: "The station's box takes it up within a minute: what plays then plays on as it started, the next item plays the new way.",
    nl: "De box van de zender neemt het binnen een minuut over: wat dan speelt, speelt verder zoals het begon, het volgende item speelt op de nieuwe manier.",
  });

/** The English words of saving, as the tests read them. */
export const PLAYOUT_SAVING = playoutSaving("en");
