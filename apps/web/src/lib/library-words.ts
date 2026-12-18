import type { ContentType } from "@tinbox/ui";
import type { AudioFormat, Category, ItemKind, ItemsAsked, LibraryItem } from "../api/library.ts";
import { formatWords } from "./system-words.ts";
import type { LevelWords } from "./words.ts";
import { LOCALES, say, type Lang, type Said } from "./language.ts";

/**
 * What the Library screen says about items and their audio. The API measures and judges: a fault
 * is the API's word, and nothing here holds a limit. This file puts words to it.
 */

/** How many items a page of the list holds. */
export const PAGE_SIZE = 50;

const KINDS: Readonly<Record<ItemKind, { one: Said; many: Said; mark: ContentType | null }>> = {
  song: { one: { en: "Song", nl: "Nummer" }, many: { en: "Songs", nl: "Nummers" }, mark: "music" },
  jingle: { one: { en: "Jingle", nl: "Jingle" }, many: { en: "Jingles", nl: "Jingles" }, mark: "jingles" },
  spot: { one: { en: "Spot", nl: "Spot" }, many: { en: "Spots", nl: "Spots" }, mark: "ads" },
  promo: { one: { en: "Promo", nl: "Promo" }, many: { en: "Promos", nl: "Promo's" }, mark: "jingles" },
  other: { one: { en: "Other", nl: "Ander" }, many: { en: "Other", nl: "Andere" }, mark: null },
};

/** The kinds in the order the screen offers them. */
export const KIND_ORDER: readonly ItemKind[] = ["song", "jingle", "spot", "promo", "other"];

export const kindWords = (kind: ItemKind, lang: Lang = "en"): string => say(lang, KINDS[kind].one);
export const kindsWords = (kind: ItemKind, lang: Lang = "en"): string => say(lang, KINDS[kind].many);
/** The colour mark of a kind, as the schedule and the hour bar use it. */
export const kindMark = (kind: ItemKind): ContentType | null => KINDS[kind].mark;

/** Which items the list shows besides the search, the kind and the category. */
export const SHOWS = ["no-audio", "fault", "shared", "archived"] as const;
export type Show = (typeof SHOWS)[number];

const SHOW_WORDS: Readonly<Record<Show, Said>> = {
  "no-audio": { en: "Without audio", nl: "Zonder audio" },
  fault: { en: "With a fault", nl: "Met een fout" },
  shared: { en: "Sharing a file", nl: "Met een gedeeld bestand" },
  archived: { en: "Archived", nl: "Gearchiveerd" },
};

export const showWords = (show: Show | null, lang: Lang = "en"): string =>
  show === null ? say(lang, { en: "Everything", nl: "Alles" }) : say(lang, SHOW_WORDS[show]);

const isOneOf = <T extends string>(all: readonly T[], value: unknown): value is T =>
  typeof value === "string" && all.some((one) => one === value);

/** What the address asks for, as far as it is something this screen knows; the rest is not asked for. */
export interface Asked {
  q: string;
  kind: ItemKind | null;
  show: Show | null;
  category: string | null;
  /** From 1. */
  page: number;
}

export function askedOf(search: {
  q?: unknown;
  kind?: unknown;
  show?: unknown;
  category?: unknown;
  page?: unknown;
}): Asked {
  const page = typeof search.page === "number" ? search.page : Number(search.page);
  return {
    q: typeof search.q === "string" || typeof search.q === "number" ? String(search.q).trim().slice(0, 100) : "",
    kind: isOneOf(KIND_ORDER, search.kind) ? search.kind : null,
    show: isOneOf(SHOWS, search.show) ? search.show : null,
    category: typeof search.category === "string" && search.category !== "" ? search.category : null,
    page: Number.isInteger(page) && page >= 1 && page <= 200_000 ? page : 1,
  };
}

/** What the address must say to ask for this: nothing for what is asked without saying so. */
export function addressOf(asked: Asked): {
  q?: string;
  kind?: ItemKind;
  show?: Show;
  category?: string;
  page?: number;
} {
  return {
    ...(asked.q === "" ? {} : { q: asked.q }),
    ...(asked.kind === null ? {} : { kind: asked.kind }),
    ...(asked.show === null ? {} : { show: asked.show }),
    ...(asked.category === null ? {} : { category: asked.category }),
    ...(asked.page === 1 ? {} : { page: asked.page }),
  };
}

/** Is anything asked for that narrows the list? */
export const isNarrowed = (asked: Asked): boolean =>
  asked.q !== "" || asked.kind !== null || asked.show !== null || asked.category !== null;

/** The same question as the API takes it. */
export function itemsAsked(asked: Asked): ItemsAsked {
  return {
    ...(asked.q === "" ? {} : { q: asked.q }),
    ...(asked.kind === null ? {} : { kind: asked.kind }),
    ...(asked.category === null ? {} : { categoryId: asked.category }),
    ...(asked.show === "no-audio" ? { audio: "missing" as const } : {}),
    ...(asked.show === "shared" ? { audio: "shared" as const } : {}),
    ...(asked.show === "fault" ? { fault: "any" as const } : {}),
    ...(asked.show === "archived" ? { archived: "only" as const } : {}),
    limit: PAGE_SIZE,
    offset: (asked.page - 1) * PAGE_SIZE,
  };
}

/** A number with its thousands apart, as the language writes it: "26,418" / "26.418". */
export const countWords = (count: number, lang: Lang = "en"): string => count.toLocaleString(LOCALES[lang]);

/** Which items of how many a page shows: "51–100 of 1,234". Null when the page shows none. */
export function pageWords(total: number, page: number, shown: number, lang: Lang = "en"): string | null {
  if (shown === 0) return null;
  const first = (page - 1) * PAGE_SIZE + 1;
  const of = say(lang, { en: "of", nl: "van" });
  return `${countWords(first, lang)}–${countWords(first + shown - 1, lang)} ${of} ${countWords(total, lang)}`;
}

/** The pages around this one: null where there is none. */
export function pagesAround(total: number, page: number): { before: number | null; after: number | null } {
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return { before: page > 1 ? Math.min(page - 1, last) : null, after: page < last ? page + 1 : null };
}

/** A category with how deep it lies in the tree. */
export interface TreeRow {
  category: Category;
  depth: number;
  /** The items in it and in everything below it: what choosing it shows. An item in two of them counts twice. */
  items: number;
}

/**
 * The categories as a tree, written out top to bottom: every category is followed by what lies
 * below it, names in order. A category whose parent is unknown, or that lies in a circle, stands
 * at the top: it is never left out.
 */
export function categoryTree(categories: readonly Category[]): TreeRow[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const below = new Map<string | null, Category[]>();
  const inOrder = [...categories].toSorted((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
  for (const category of inOrder) {
    const parent = category.parentId !== null && byId.has(category.parentId) ? category.parentId : null;
    below.set(parent, [...(below.get(parent) ?? []), category]);
  }
  const rows: TreeRow[] = [];
  const seen = new Set<string>();
  /** Writes out a category and what lies below it, and answers how many items that is. */
  const write = (category: Category, depth: number): number => {
    seen.add(category.id);
    const row: TreeRow = { category, depth, items: category.items };
    rows.push(row);
    for (const child of below.get(category.id) ?? []) {
      if (!seen.has(child.id)) row.items += write(child, depth + 1);
    }
    return row.items;
  };
  for (const category of below.get(null) ?? []) write(category, 0);
  // What a circle kept away from the top.
  for (const category of inOrder) {
    if (!seen.has(category.id)) write(category, 0);
  }
  return rows;
}

/** The names of an item's categories, in order; one that is not known (made a moment ago) is left out. */
export function categoryNames(item: Pick<LibraryItem, "categoryIds">, categories: readonly Category[]): string[] {
  const names = new Map(categories.map((category) => [category.id, category.name]));
  return item.categoryIds
    .map((id) => names.get(id))
    .filter((name) => name !== undefined)
    .toSorted((a, b) => a.localeCompare(b, "en"));
}

/** Who sings or speaks: "Rosa and the Regulars", "A, B". Null for an item that names nobody. */
export const artistsWords = (item: Pick<LibraryItem, "artists">): string | null =>
  item.artists.length === 0 ? null : item.artists.map((artist) => artist.name).join(", ");

/** What a fault is called, how bad it is and what it means for who listens. */
export interface FaultWords extends LevelWords {
  means: string;
}

/** With one of these a file does not go on air at all; the others are heard, and still play. */
const FAULTS: Readonly<Record<string, { tone: FaultWords["tone"]; word: Said; means: Said }>> = {
  unreadable: {
    tone: "error",
    word: { en: "Cannot be played", nl: "Niet speelbaar" },
    means: {
      en: "Tinbox cannot play this file: its format is not one it knows, there is no audio in it, or it is damaged.",
      nl: "Tinbox kan dit bestand niet spelen: het formaat is onbekend, er zit geen audio in, of het is beschadigd.",
    },
  },
  silent: {
    tone: "error",
    word: { en: "Silent", nl: "Stil" },
    means: {
      en: "The file plays, and there is nothing to hear.",
      nl: "Het bestand speelt, maar er is niets te horen.",
    },
  },
  flipped_channel: {
    tone: "warning",
    word: { en: "One side flipped", nl: "Eén kant omgekeerd" },
    means: {
      en: "Left and right work against each other: fine on headphones, hollow or gone on a mono radio.",
      nl: "Links en rechts werken elkaar tegen: goed in een koptelefoon, hol of weg op een monoradio.",
    },
  },
  one_side_silent: {
    tone: "warning",
    word: { en: "One side silent", nl: "Eén kant stil" },
    means: { en: "Left or right is silent, or nearly.", nl: "Links of rechts is stil, of bijna." },
  },
  low_bitrate: {
    tone: "warning",
    word: { en: "Low bit rate", nl: "Lage bitrate" },
    means: {
      en: "It is coded with few bits, which a transmitter's sound processing makes easy to hear.",
      nl: "Het is gecodeerd met weinig bits, wat de klankbewerking van een zender goed hoorbaar maakt.",
    },
  },
  low_sample_rate: {
    tone: "warning",
    word: { en: "Low sample rate", nl: "Lage samplefrequentie" },
    means: {
      en: "It is sampled too slowly to carry the high tones FM does.",
      nl: "Het is te traag gesampled om de hoge tonen van FM te dragen.",
    },
  },
  odd_sample_rate: {
    tone: "warning",
    word: { en: "Odd sample rate", nl: "Vreemde samplefrequentie" },
    means: {
      en: "It is sampled at a rate the box does not play as it is, mostly because the file says the wrong one.",
      nl: "Het is gesampled aan een frequentie die de box niet zo speelt, meestal omdat het bestand de verkeerde vermeldt.",
    },
  },
  clipping: {
    tone: "warning",
    word: { en: "Clipping", nl: "Clipping" },
    means: {
      en: "The top of the wave is cut off, again and again.",
      nl: "De top van de golf wordt telkens afgesneden.",
    },
  },
  dropouts: {
    tone: "warning",
    word: { en: "Dropouts", nl: "Haperingen" },
    means: {
      en: "Parts of the file are damaged: each one is a short gap in the sound.",
      nl: "Delen van het bestand zijn beschadigd: elk is een kort gat in de klank.",
    },
  },
  dead_air: {
    tone: "warning",
    word: { en: "Silence inside", nl: "Stilte binnenin" },
    means: {
      en: "There is a silence in the middle, long enough to sound like the station fell off air.",
      nl: "Er zit een stilte in het midden, lang genoeg om te klinken alsof de zender uit de lucht viel.",
    },
  },
};

/** What a fault of a file means, as a badge and a sentence; a fault this page does not know is still one. */
export function faultWords(fault: string, lang: Lang = "en"): FaultWords {
  const known = FAULTS[fault];
  if (known === undefined) {
    return {
      tone: "warning",
      word: say(lang, { en: "A fault", nl: "Een fout" }),
      means: say(lang, { en: "Something is wrong with this file.", nl: "Er is iets mis met dit bestand." }),
    };
  }
  return { tone: known.tone, word: say(lang, known.word), means: say(lang, known.means) };
}

type Sounding = Pick<LibraryItem, "audio">;

/** How an item's audio stands, as badges: the worst first. Without a fault it is one badge. */
export function qualityOf(item: Sounding, lang: Lang = "en"): LevelWords[] {
  if (item.audio === null) return [{ tone: "warning", word: say(lang, { en: "No audio", nl: "Geen audio" }) }];
  if (!item.audio.analysed)
    return [{ tone: "neutral", word: say(lang, { en: "Not measured yet", nl: "Nog niet gemeten" }) }];
  if (item.audio.faults.length === 0) return [{ tone: "ok", word: say(lang, { en: "Clean", nl: "In orde" }) }];
  return item.audio.faults
    .map((fault) => faultWords(fault, lang))
    .toSorted((a, b) => Number(b.tone === "error") - Number(a.tone === "error"))
    .map(({ tone, word }) => ({ tone, word }));
}

/**
 * Why an item cannot go on air, in a sentence; null when it can. The API judges the same way
 * when it makes a day's log: no audio, a file that cannot be played or is silent, or no length.
 */
export function offAirWords(item: Pick<LibraryItem, "audio" | "lengthMs">, lang: Lang = "en"): string | null {
  if (item.audio === null)
    return say(lang, { en: "No audio is stored for it.", nl: "Er is geen audio voor opgeslagen." });
  if (item.audio.faults.includes("unreadable"))
    return say(lang, { en: "Its file cannot be played.", nl: "Het bestand kan niet gespeeld worden." });
  if (item.audio.faults.includes("silent")) return say(lang, { en: "Its file is silent.", nl: "Het bestand is stil." });
  if (item.audio.analysed && item.lengthMs === null)
    return say(lang, {
      en: "Neither its cue points nor its file say how long it is.",
      nl: "Noch de cuepunten noch het bestand zeggen hoe lang het is.",
    });
  return null;
}

const CODINGS: Readonly<Record<string, string>> = {
  mp1: "MP1",
  mp2: "MP2",
  mp3: "MP3",
  aac: "AAC",
  flac: "FLAC",
  vorbis: "Vorbis",
  opus: "Opus",
  alac: "ALAC",
};
const CONTAINERS: Readonly<Record<string, string>> = { wave: "WAV", wav: "WAV", aiff: "AIFF", caf: "CAF" };

/** How a file is coded: "MP3, 192 kbps, 44.1 kHz, stereo"; a file that is not packed goes by what holds it ("WAV"). */
export function codingWords(format: AudioFormat): string {
  const codec = format.codec.toLowerCase();
  const name = codec.startsWith("pcm")
    ? (CONTAINERS[format.container.toLowerCase()] ?? "PCM")
    : (CODINGS[codec] ?? format.codec);
  const words = formatWords({
    codec: name,
    contentType: null,
    bitrateKbps: format.bitrateKbps,
    sampleRate: format.sampleRate,
    channels: format.channels,
  });
  return words ?? name;
}

/** Loudness as radio measures it: "−9.4 LUFS", with a minus sign that is one. */
export const loudnessWords = (lufs: number): string => `${lufs < 0 ? "−" : ""}${Math.abs(lufs).toFixed(1)} LUFS`;

/** A file's size: "412 kB", "6.3 MB", "48 MB". In thousands, as a disk counts. */
export function fileSizeWords(bytes: number): string {
  if (bytes < 999_500) return `${Math.max(1, Math.round(bytes / 1000))} kB`;
  const mb = bytes / 1e6;
  if (mb < 999.5) return `${mb.toFixed(mb < 9.95 ? 1 : 0)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** A place in a file, to the tenth of a second: "0:12.3", "4:14.0". */
export function cueWords(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths % 10}`;
}

/** An item's cue points in the order they come in the file, each with what happens there. Null points are left out. */
export type CueKey = "inMs" | "introMs" | "outroMs" | "segueMs" | "outMs";

const CUES: Readonly<Record<CueKey, { label: Said; means: Said }>> = {
  inMs: { label: { en: "Start", nl: "Start" }, means: { en: "Where it goes on air", nl: "Waar het op antenne gaat" } },
  introMs: {
    label: { en: "Intro ends", nl: "Einde intro" },
    means: {
      en: "Where the singing starts: a voice may talk up to here",
      nl: "Waar het zingen begint: een stem mag tot hier praten",
    },
  },
  outroMs: {
    label: { en: "Outro starts", nl: "Begin outro" },
    means: { en: "Where the singing ends", nl: "Waar het zingen stopt" },
  },
  segueMs: {
    label: { en: "Next starts", nl: "Volgende start" },
    means: {
      en: "Where the next item starts, over what is left of this one",
      nl: "Waar het volgende item start, over wat van dit overblijft",
    },
  },
  outMs: { label: { en: "End", nl: "Einde" }, means: { en: "Where it is off air", nl: "Waar het van antenne gaat" } },
};

/** A cue point's name, as the item page and its sound call it. */
export const cueLabel = (key: CueKey, lang: Lang = "en"): string => say(lang, CUES[key].label);

export function cueRows(
  cues: NonNullable<LibraryItem["cues"]>,
  lang: Lang = "en",
): { key: CueKey; label: string; means: string; atMs: number }[] {
  const at = (key: CueKey, atMs: number | null) => ({
    key,
    label: say(lang, CUES[key].label),
    means: say(lang, CUES[key].means),
    atMs,
  });
  const all: { key: CueKey; label: string; means: string; atMs: number | null }[] = [
    at("inMs", cues.inMs),
    at("introMs", cues.introMs),
    at("outroMs", cues.outroMs),
    at("segueMs", cues.segueMs),
    at("outMs", cues.outMs),
  ];
  return all.flatMap(({ key, label, means, atMs }) => (atMs === null ? [] : [{ key, label, means, atMs }]));
}

const CUE_SOURCES: Readonly<Record<NonNullable<NonNullable<LibraryItem["cues"]>["source"]>, Said>> = {
  import: { en: "They came with the import.", nl: "Ze kwamen mee met de import." },
  analysis: { en: "Tinbox measured them from the file.", nl: "Tinbox mat ze in het bestand." },
  manual: { en: "Somebody set them by hand.", nl: "Iemand zette ze met de hand." },
};

/** Where an item's cue points come from, in a sentence; null when that is not known. */
export const cueSourceWords = (cues: NonNullable<LibraryItem["cues"]>, lang: Lang = "en"): string | null =>
  cues.source === null ? null : say(lang, CUE_SOURCES[cues.source]);

/** A cue point this far past the file's end is the file's end, written a little differently. */
const PAST_THE_END_MS = 100;

/**
 * What to know of cue points that lie past the end of the item's file: they were made for
 * another recording, and a box plays no further than the file. Null when they fit, and when
 * nothing says how long the file is.
 */
export function cuesPastFileWords(item: Pick<LibraryItem, "cues" | "audio">, lang: Lang = "en"): string | null {
  const fileMs = item.audio?.durationMs ?? null;
  if (item.cues === null || fileMs === null) return null;
  const past = cueRows(item.cues, lang).filter((row) => row.atMs > fileMs + PAST_THE_END_MS);
  if (past.length === 0) return null;
  const length = cueWords(fileMs);
  if (lang === "nl") {
    const which = past.length === 1 ? `“${past[0]?.label}” ligt` : `${past.length} ervan liggen`;
    return `Het bestand is ${length} lang en ${which} voorbij het einde, dus ze werden voor een andere opname gezet. Een box speelt niet verder dan het bestand.`;
  }
  const which = past.length === 1 ? `“${past[0]?.label}” lies` : `${past.length} of them lie`;
  return `The file is ${length} long and ${which} past its end, so they were set for another recording. A box plays no further than the file.`;
}
