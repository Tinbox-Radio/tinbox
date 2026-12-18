import type { AdsBook, Spot } from "../api/ads.ts";
import type { ItemKind, LibraryItem } from "../api/library.ts";
import type { Asked } from "./clock-form-words.ts";
import { say, type Lang } from "./language.ts";
import { kindWords } from "./library-words.ts";

/**
 * The words and rules of an advertiser's spots as they are changed (`src/routes/ads-spots.tsx`):
 * an item of the library made an advertiser's spot, who speaks a spot said anew, a spot taken away.
 * The API is the judge of every one of these; what is here says it before the call is made.
 */

/** The item of the library that is to be a spot, as the search found it. */
export interface ChosenItem {
  id: string;
  title: string;
  kind: ItemKind;
  code: string | null;
  lengthMs: number | null;
}

export const spotItemOf = (item: Pick<LibraryItem, "id" | "title" | "kind" | "code" | "lengthMs">): ChosenItem => ({
  id: item.id,
  title: item.title,
  kind: item.kind,
  code: item.code,
  lengthMs: item.lengthMs,
});

/** The form as it is typed. A spot that is changed keeps its item: only who speaks it is said anew. */
export interface TypedSpot {
  item: ChosenItem | null;
  voice: string;
}

export const blankSpot = (): TypedSpot => ({ item: null, voice: "" });

/** The most a voice's name takes, as the API has it. */
export const MOST_VOICE = 120;

/** The kinds of item that can be sold: a promo is the station advertising itself. */
const SOLD: ReadonlySet<ItemKind> = new Set<ItemKind>(["spot", "promo"]);

type Book = Pick<AdsBook, "spots" | "advertisers" | "campaigns">;

/** Whose spot an item is now; null for an item that is nobody's. */
const ownerOf = (itemId: string, book: Pick<AdsBook, "spots">): Spot | null =>
  book.spots.find((spot) => spot.itemId === itemId) ?? null;

/** The campaigns that name a spot, whatever their standing: what aired stays in the reports. */
export const campaignsWith = (itemId: string, book: Pick<AdsBook, "campaigns">): number =>
  book.campaigns.filter((campaign) => campaign.spots.some((held) => held.itemId === itemId)).length;

const clientName = (advertiserId: string, book: Pick<AdsBook, "advertisers">, lang: Lang): string =>
  book.advertisers.find((one) => one.id === advertiserId)?.name ??
  say(lang, { en: "another advertiser", nl: "een andere adverteerder" });

export interface SpotProblems {
  item?: string;
  voice?: string;
}

/** What keeps a new spot from being added to an advertiser. */
export function spotProblems(typed: TypedSpot, clientId: string, book: Book, lang: Lang): SpotProblems {
  const problems: SpotProblems = {};
  const { item } = typed;
  if (item === null) {
    problems.item = say(lang, {
      en: "Choose the item of the library that is their spot.",
      nl: "Kies het item uit de bibliotheek dat hun spot is.",
    });
  } else if (!SOLD.has(item.kind)) {
    const kind = kindSaid(item.kind, lang);
    problems.item = say(lang, {
      en: `Only a spot or a promo of the library can be an advertiser's spot. This is ${kind}.`,
      nl: `Alleen een spot of een promo uit de bibliotheek kan een spot van een adverteerder zijn. Dit is ${kind}.`,
    });
  } else {
    const owner = ownerOf(item.id, book);
    if (owner?.advertiserId === clientId) {
      problems.item = say(lang, { en: "This is a spot of theirs already.", nl: "Dit is al een spot van hen." });
    } else if (owner !== null && campaignsWith(item.id, book) > 0) {
      const name = clientName(owner.advertiserId, book, lang);
      problems.item = say(lang, {
        en: `This is a spot of ${name}, and a campaign of theirs names it: it stays theirs.`,
        nl: `Dit is een spot van ${name}, en een campagne van hen gebruikt hem: hij blijft van hen.`,
      });
    }
  }
  const voice = voiceProblem(typed.voice, lang);
  if (voice !== null) problems.voice = voice;
  return problems;
}

const kindSaid = (kind: ItemKind, lang: Lang): string =>
  kind === "other"
    ? say(lang, { en: "neither", nl: "geen van beide" })
    : say(lang, { en: "a ", nl: "een " }) + kindWords(kind, lang).toLowerCase();

/** What is wrong with who speaks a spot; null when nothing is. */
export const voiceProblem = (voice: string, lang: Lang): string | null =>
  voice.trim().length > MOST_VOICE
    ? say(lang, {
        en: `This takes ${MOST_VOICE} characters at most.`,
        nl: `Dit is hoogstens ${MOST_VOICE} tekens lang.`,
      })
    : null;

export const hasSpotProblems = (problems: SpotProblems): boolean => Object.keys(problems).length > 0;

/**
 * What is said under an item that can be added but is somebody else's now: adding it takes it
 * away from them. Null when the item is nobody's, or when a problem says more.
 */
export function movesFromWords(typed: TypedSpot, clientId: string, book: Book, lang: Lang): string | null {
  if (typed.item === null) return null;
  const owner = ownerOf(typed.item.id, book);
  if (owner === null || owner.advertiserId === clientId || campaignsWith(typed.item.id, book) > 0) return null;
  const name = clientName(owner.advertiserId, book, lang);
  return say(lang, {
    en: `This is a spot of ${name} now, in no campaign. Adding it here takes it away from them.`,
    nl: `Dit is nu een spot van ${name}, in geen enkele campagne. Hem hier toevoegen, neemt hem van hen weg.`,
  });
}

/** Who speaks it, as it is sent: nobody named is null. */
export const voiceOf = (typed: string): string | null => {
  const voice = typed.trim();
  return voice === "" ? null : voice;
};

/** Whether the form says another voice than the spot has. */
export const isVoiceChanged = (was: Pick<Spot, "voice">, typed: string): boolean => voiceOf(typed) !== was.voice;

/** How many voices the hint names. */
const VOICES_SAID = 5;

/**
 * Under the field of who speaks a spot: what a voice is for, and the voices the organisation's
 * other spots name, so the same person is spelled the same way.
 */
export function voiceHint(book: Pick<AdsBook, "spots">, lang: Lang): string {
  const voices = [...new Set(book.spots.flatMap((spot) => (spot.voice === null ? [] : [spot.voice])))].toSorted(
    (a, b) => a.localeCompare(b),
  );
  const why = say(lang, {
    en: "A campaign can keep spots with one voice out of the same ad break.",
    nl: "Een campagne kan spots met één stem uit hetzelfde reclameblok houden.",
  });
  if (voices.length === 0) return say(lang, { en: `Who speaks it. ${why}`, nl: `Wie hem inspreekt. ${why}` });
  const named = voices.slice(0, VOICES_SAID).join(", ");
  const rest = voices.length - VOICES_SAID;
  const more = rest > 0 ? say(lang, { en: ` and ${rest} more`, nl: ` en nog ${rest}` }) : "";
  return say(lang, {
    en: `Who speaks it, spelled as on the other spots (${named}${more}). ${why}`,
    nl: `Wie hem inspreekt, gespeld zoals bij de andere spots (${named}${more}). ${why}`,
  });
}

/** What the button that saves says. */
export const spotSaveWords = (isNew: boolean, saving: boolean, lang: Lang): string =>
  isNew
    ? saving
      ? say(lang, { en: "Adding the spot…", nl: "Spot toevoegen…" })
      : say(lang, { en: "Add the spot", nl: "Spot toevoegen" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save", nl: "Bewaren" });

/** Said above the buttons of the form that says another voice. */
export const voiceSaving = (lang: Lang): string =>
  say(lang, {
    en: "Another voice plans the campaigns that play the spot again, at every station: which spots share an ad break with it follows the voice.",
    nl: "Een andere stem plant de campagnes die de spot spelen opnieuw in, op elke zender: welke spots een reclameblok ermee delen, volgt de stem.",
  });

/** Whether a spot can be taken away from its advertiser: only while no campaign names it. */
export const canTakeAway = (itemId: string, book: Pick<AdsBook, "campaigns">): boolean =>
  campaignsWith(itemId, book) === 0;

/** What is asked before a spot is taken away from its advertiser. */
export function takeAwayWords(spot: Pick<Spot, "title">, client: { name: string }, lang: Lang): Asked {
  return {
    question: say(lang, {
      en: `Take "${spot.title}" away from ${client.name}?`,
      nl: `"${spot.title}" weghalen bij ${client.name}?`,
    }),
    said: say(lang, {
      en: "It stays in the library and is nobody's spot until it is added to an advertiser again. No campaign names it.",
      nl: "Hij blijft in de bibliotheek en is van niemand tot hij weer bij een adverteerder komt. Geen campagne gebruikt hem.",
    }),
    yes: say(lang, { en: "Take it away", nl: "Weghalen" }),
    doing: say(lang, { en: "Taking it away…", nl: "Weghalen…" }),
  };
}

/** Under the spots of an advertiser, for who may change them. */
export const spotsNote = (lang: Lang): string =>
  say(lang, {
    en: "A spot that a campaign names stays the advertiser's, also after the campaign is over: the reports tell what aired by it.",
    nl: "Een spot die een campagne gebruikt, blijft van de adverteerder, ook nadat de campagne afgelopen is: de rapporten vertellen wat ermee uitgezonden is.",
  });
