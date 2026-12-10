import type { AdsBook, Spot } from "../api/ads.ts";
import type { ItemKind, LibraryItem } from "../api/library.ts";
import type { Asked } from "./clock-form-words.ts";
import { kindWords } from "./library-words.ts";

/**
 * The words and rules of a client's spots as they are changed (`src/routes/ads-spots.tsx`): an
 * item of the library made a client's spot, who speaks a spot said anew, a spot taken away.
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

const clientName = (advertiserId: string, book: Pick<AdsBook, "advertisers">): string =>
  book.advertisers.find((one) => one.id === advertiserId)?.name ?? "another client";

export interface SpotProblems {
  item?: string;
  voice?: string;
}

/** What keeps a new spot from being added to a client. */
export function spotProblems(typed: TypedSpot, clientId: string, book: Book): SpotProblems {
  const problems: SpotProblems = {};
  const { item } = typed;
  if (item === null) {
    problems.item = "Choose the item of the library that is their spot.";
  } else if (!SOLD.has(item.kind)) {
    problems.item = `Only a spot or a promo of the library can be a client's spot. This is ${kindSaid(item.kind)}.`;
  } else {
    const owner = ownerOf(item.id, book);
    if (owner?.advertiserId === clientId) {
      problems.item = "This is a spot of theirs already.";
    } else if (owner !== null && campaignsWith(item.id, book) > 0) {
      problems.item = `This is a spot of ${clientName(owner.advertiserId, book)}, and a campaign of theirs names it: it stays theirs.`;
    }
  }
  const voice = voiceProblem(typed.voice);
  if (voice !== null) problems.voice = voice;
  return problems;
}

const kindSaid = (kind: ItemKind): string => (kind === "other" ? "neither" : `a ${kindWords(kind).toLowerCase()}`);

/** What is wrong with who speaks a spot; null when nothing is. */
export const voiceProblem = (voice: string): string | null =>
  voice.trim().length > MOST_VOICE ? `This takes ${MOST_VOICE} characters at most.` : null;

export const hasSpotProblems = (problems: SpotProblems): boolean => Object.keys(problems).length > 0;

/**
 * What is said under an item that can be added but is somebody else's now: adding it takes it
 * away from them. Null when the item is nobody's, or when a problem says more.
 */
export function movesFromWords(typed: TypedSpot, clientId: string, book: Book): string | null {
  if (typed.item === null) return null;
  const owner = ownerOf(typed.item.id, book);
  if (owner === null || owner.advertiserId === clientId || campaignsWith(typed.item.id, book) > 0) return null;
  return `This is a spot of ${clientName(owner.advertiserId, book)} now, in no campaign. Adding it here takes it away from them.`;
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
export function voiceHint(book: Pick<AdsBook, "spots">): string {
  const voices = [...new Set(book.spots.flatMap((spot) => (spot.voice === null ? [] : [spot.voice])))].toSorted(
    (a, b) => a.localeCompare(b),
  );
  const why = "A campaign can keep spots with one voice out of the same break.";
  if (voices.length === 0) return `Who speaks it. ${why}`;
  const named = voices.slice(0, VOICES_SAID).join(", ");
  const more = voices.length > VOICES_SAID ? ` and ${voices.length - VOICES_SAID} more` : "";
  return `Who speaks it, spelled as on the other spots (${named}${more}). ${why}`;
}

/** What the button that saves says. */
export const spotSaveWords = (isNew: boolean, saving: boolean): string =>
  isNew ? (saving ? "Adding the spot…" : "Add the spot") : saving ? "Saving…" : "Save";

/** Said above the buttons of the form that says another voice. */
export const VOICE_SAVING =
  "Another voice plans the campaigns that play the spot again, at every station: which spots share a break with it follows the voice.";

/** Whether a spot can be taken away from its client: only while no campaign names it. */
export const canTakeAway = (itemId: string, book: Pick<AdsBook, "campaigns">): boolean =>
  campaignsWith(itemId, book) === 0;

/** What is asked before a spot is taken away from its client. */
export function takeAwayWords(spot: Pick<Spot, "title">, client: { name: string }): Asked {
  return {
    question: `Take "${spot.title}" away from ${client.name}?`,
    said: "It stays in the library and is nobody's spot until it is added to a client again. No campaign names it.",
    yes: "Take it away",
    doing: "Taking it away…",
  };
}

/** Under the spots of a client, for who may change them. */
export const SPOTS_NOTE =
  "A spot that a campaign names stays the client's, also after the campaign is over: the reports tell what aired by it.";
