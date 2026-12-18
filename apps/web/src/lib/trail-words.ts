import type { Trail, TrailAsk, TrailEntry } from "../api/trail.ts";
import { momentWords } from "./log-search-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { dayWords } from "./schedule-words.ts";
import { say, type Lang, type Said } from "./language.ts";
import { counted } from "./words.ts";

/**
 * What the Changes page says: the audit trail of a station or of the whole organisation, who
 * changed what and when. The API keeps the trail and names what its entries point at; this
 * file reads the address, asks the API and puts words to an entry: who it was, what they did,
 * and what exactly is different since.
 */

/** How many entries a page of the trail shows. */
export const TRAIL_PAGE = 50;

/** What the ids in a page's entries are called now. */
export type TrailNames = Readonly<Record<string, string>>;

/** What it takes to say an entry: the names of what it points at, and the clock its moments are said on. */
export interface Telling {
  names: TrailNames;
  timeZone: string;
  /** The language to tell it in; English when left out. */
  lang?: Lang;
}

// ---------- What is asked ----------

/** A group of things the trail can be kept to, as the menu would name it. */
export interface TrailKind {
  id: string;
  label: Said;
  /** The kinds of thing the API keeps apart that belong to it. */
  types: readonly string[];
  /** Whether it is the organisation's own: no station's trail has it. */
  shared: boolean;
}

export const TRAIL_KINDS: readonly TrailKind[] = [
  {
    id: "programme",
    label: { en: "Clocks, days and rules", nl: "Klokken, dagen en regels" },
    types: ["clock", "day_template", "week", "special_day", "rules"],
    shared: false,
  },
  {
    id: "schedule",
    label: { en: "Schedule", nl: "Planning" },
    types: ["schedule", "schedule_hour", "schedule_entry"],
    shared: false,
  },
  { id: "bulletins", label: { en: "Bulletins", nl: "Bulletins" }, types: ["feed", "feed_edition"], shared: false },
  {
    id: "ads",
    label: { en: "Ad breaks", nl: "Reclameblokken" },
    types: ["break_type", "ad_source", "ad_source_day", "ad_placement", "ads"],
    shared: false,
  },
  {
    id: "boxes",
    label: { en: "Boxes and playout", nl: "Boxen en uitzending" },
    types: ["box", "station_playout"],
    shared: false,
  },
  {
    id: "watch",
    label: { en: "Streams, devices and alerts", nl: "Streams, studiotoestellen en meldingen" },
    types: ["stream", "device", "alert"],
    shared: false,
  },
  {
    id: "station",
    label: { en: "The station and who is told", nl: "De zender en wie verwittigd wordt" },
    types: ["station"],
    shared: false,
  },
  {
    id: "library",
    label: { en: "Library", nl: "Bibliotheek" },
    types: ["item", "artist", "category", "day_part", "attribute"],
    shared: true,
  },
  {
    id: "clients",
    label: { en: "Advertisers and campaigns", nl: "Adverteerders en campagnes" },
    types: ["sector", "advertiser", "campaign", "spot"],
    shared: true,
  },
  { id: "people", label: { en: "People", nl: "Mensen" }, types: ["member", "invitation", "org"], shared: true },
];

/** The groups one trail can be kept to: a station's has nothing of what the stations share. */
export const kindChoices = (all: boolean): TrailKind[] => TRAIL_KINDS.filter((kind) => all || !kind.shared);

/** What the address asks of the trail, as far as it is something this page knows. */
export interface TrailAsked {
  /** The whole organisation and not this station alone: its owners' to ask. */
  all: boolean;
  /** One of `TRAIL_KINDS`, by its id. */
  kind: string | null;
  /** Only what this person or box did. */
  by: string | null;
  /** Only the changes to this one thing. */
  thing: string | null;
  /** Only what is older than this entry: the page after another. */
  before: string | null;
}

const NAMED = /^[\w.:-]{1,64}$/;
const AN_ENTRY = /^[1-9]\d{0,17}$/;

const typed = (value: unknown): string | null =>
  typeof value === "string" ? value : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : null;

/**
 * What an address asks for. Whatever in it is not something the trail can be asked is left
 * out, and the whole organisation is asked only by who may read it.
 */
export function trailAskedOf(
  search: { of?: unknown; kind?: unknown; by?: unknown; thing?: unknown; before?: unknown },
  owner: boolean,
): TrailAsked {
  const all = owner && search.of === "organisation";
  const kind = typed(search.kind);
  const by = typed(search.by);
  const thing = typed(search.thing);
  const before = typed(search.before);
  return {
    all,
    kind: kind !== null && kindChoices(all).some((one) => one.id === kind) ? kind : null,
    by: by !== null && NAMED.test(by) ? by : null,
    thing: thing !== null && NAMED.test(thing) ? thing : null,
    before: before !== null && AN_ENTRY.test(before) ? before : null,
  };
}

export interface TrailAddress {
  of?: "organisation";
  kind?: string;
  by?: string;
  thing?: string;
  before?: number;
}

/** The address of what is asked; the plain page says nothing. */
export function trailAddressOf(asked: TrailAsked): TrailAddress {
  return {
    ...(asked.all ? { of: "organisation" as const } : {}),
    ...(asked.kind === null ? {} : { kind: asked.kind }),
    ...(asked.by === null ? {} : { by: asked.by }),
    ...(asked.thing === null ? {} : { thing: asked.thing }),
    // A number in the address reads as one: `before=412`, not a text in quotes.
    ...(asked.before === null ? {} : { before: Number(asked.before) }),
  };
}

/** What the API is asked for a page of the trail. */
export function trailAsk(asked: TrailAsked): TrailAsk {
  const kind = TRAIL_KINDS.find((one) => one.id === asked.kind);
  return {
    limit: TRAIL_PAGE,
    ...(kind === undefined ? {} : { entityType: kind.types }),
    ...(asked.thing === null ? {} : { entityId: asked.thing }),
    ...(asked.by === null ? {} : { actorId: asked.by }),
    ...(asked.before === null ? {} : { before: asked.before }),
  };
}

/** Whether the page shows less than everything of its trail. */
export const isKept = (asked: TrailAsked): boolean => asked.kind !== null || asked.by !== null || asked.thing !== null;

/** The trail of every person and every thing, of the kind it is kept to: from its newest entry. */
export const everyoneOf = (asked: TrailAsked): TrailAsked => ({ ...asked, by: null, thing: null, before: null });

/** The trail with nothing left out: the same station or organisation, from its newest entry. */
export const everythingOf = (asked: TrailAsked): TrailAsked => ({
  all: asked.all,
  kind: null,
  by: null,
  thing: null,
  before: null,
});

// ---------- Reading a record ----------

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fieldOf = (record: unknown, key: string): unknown => (isFields(record) ? record[key] : undefined);

const textOf = (record: unknown, key: string): string | null => {
  const value = fieldOf(record, key);
  return typeof value === "string" && value !== "" ? value : null;
};

/** Whether a yes-or-no field of the record changed, and to what. */
function flipped(entry: Pick<TrailEntry, "before" | "after">, key: string): boolean | null {
  const was = fieldOf(entry.before, key);
  const is = fieldOf(entry.after, key);
  return typeof was === "boolean" && typeof is === "boolean" && was !== is ? is : null;
}

/** What an id of the app looks like: three letters that say what it names, then 26 more. */
const AN_ID = /^([a-z]{3})_[0-9a-hjkmnp-tv-z]{26}$/;
/** The kinds of id that name something with a name; one of them without a name is gone. */
const HAS_A_NAME = new Set([
  "stn",
  "usr",
  "box",
  "itm",
  "art",
  "cat",
  "dpt",
  "atr",
  "fed",
  "brk",
  "clk",
  "dtp",
  "sec",
  "adv",
  "cmp",
  "ads",
  "str",
  "dev",
]);

const A_MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const A_DAY = /^\d{4}-\d\d-\d\d$/;
const WEEK_HOURS = /^[01]{168}$/;
const A_CODE_WORD = /^[a-z]+(_[a-z]+)+$/;

const quoted = (name: string): string => `“${name}”`;

// ---------- Who ----------

/** Who made a change: a person by name, a box, or Tinbox itself. */
export function whoWords(entry: Pick<TrailEntry, "actorKind" | "actorName">, lang: Lang = "en"): string {
  if (entry.actorKind === "box") {
    return entry.actorName === null
      ? say(lang, { en: "A box that is gone", nl: "Een box die er niet meer is" })
      : say(lang, { en: `The box ${quoted(entry.actorName)}`, nl: `De box ${quoted(entry.actorName)}` });
  }
  if (entry.actorKind === "user")
    return entry.actorName ?? say(lang, { en: "Somebody who has left", nl: "Iemand die vertrokken is" });
  return "Tinbox";
}

// ---------- What ----------

type Told = (entry: TrailEntry, telling: Telling) => string;

/** A thing a change was made to, in both languages; `het` for a Dutch noun that takes "het". */
interface Noun {
  en: string;
  nl: string;
  het?: true;
}

const N = {
  organisation: { en: "organisation", nl: "organisatie" },
  station: { en: "station", nl: "zender" },
  item: { en: "item", nl: "item", het: true },
  artist: { en: "artist", nl: "artiest" },
  category: { en: "category", nl: "categorie" },
  dayPart: { en: "day part", nl: "dagdeel", het: true },
  attribute: { en: "attribute", nl: "kenmerk", het: true },
  clock: { en: "clock", nl: "klok" },
  day: { en: "day", nl: "dag" },
  feed: { en: "feed", nl: "rubriek" },
  breakType: { en: "break type", nl: "bloktype", het: true },
  adSource: { en: "ad source", nl: "reclamebron" },
  box: { en: "box", nl: "box" },
  stream: { en: "stream", nl: "stream" },
  device: { en: "studio device", nl: "studiotoestel", het: true },
  sector: { en: "sector", nl: "sector" },
  advertiser: { en: "advertiser", nl: "adverteerder" },
  campaign: { en: "campaign", nl: "campagne" },
  spot: { en: "spot", nl: "spot" },
} as const satisfies Record<string, Noun>;

const article = (noun: string): string => (/^[aeiou]/.test(noun) ? "an" : "a");

const langOf = (telling: Telling): Lang => telling.lang ?? "en";

/** "the clock “Daytime”", or "a clock" when it has no name; in Dutch "de klok “Daytime”", "een klok". */
const the = (noun: Noun, entry: Pick<TrailEntry, "entityName">, lang: Lang): string => {
  if (lang === "nl") {
    return entry.entityName === null
      ? `een ${noun.nl}`
      : `${noun.het === true ? "het" : "de"} ${noun.nl} ${quoted(entry.entityName)}`;
  }
  return entry.entityName === null ? `${article(noun.en)} ${noun.en}` : `the ${noun.en} ${quoted(entry.entityName)}`;
};

/** A verb in the past, as a change starts: Dutch "Voegde ... toe" has a part that goes last. */
interface Verb {
  en: string;
  nl: string;
  nlLast?: string;
}

const V = {
  made: { en: "Made", nl: "Maakte" },
  added: { en: "Added", nl: "Voegde", nlLast: "toe" },
  removed: { en: "Removed", nl: "Verwijderde" },
  booked: { en: "Booked", nl: "Boekte" },
} as const satisfies Record<string, Verb>;

const act = (verb: Verb, what: string, lang: Lang): string =>
  lang === "nl" ? [verb.nl, what, ...(verb.nlLast === undefined ? [] : [verb.nlLast])].join(" ") : `${verb.en} ${what}`;

const did =
  (verb: Verb, noun: Noun): Told =>
  (entry, telling) =>
    act(verb, the(noun, entry, langOf(telling)), langOf(telling));

const changed =
  (noun: Noun): Told =>
  (entry, telling) => {
    const lang = langOf(telling);
    const it = the(noun, entry, lang);
    const away = flipped(entry, "archived");
    if (away === true) return say(lang, { en: `Archived ${it}`, nl: `Archiveerde ${it}` });
    if (away === false) return say(lang, { en: `Brought ${it} back`, nl: `Zette ${it} terug` });
    const was = textOf(entry.before, "name") ?? textOf(entry.before, "title");
    const is = textOf(entry.after, "name") ?? textOf(entry.after, "title");
    if (was !== null && is !== null && was !== is) {
      return say(lang, {
        en: `Renamed the ${noun.en} ${quoted(was)} to ${quoted(is)}`,
        nl: `Hernoemde ${noun.het === true ? "het" : "de"} ${noun.nl} ${quoted(was)} naar ${quoted(is)}`,
      });
    }
    return say(lang, { en: `Changed ${it}`, nl: `Wijzigde ${it}` });
  };

const kept = (noun: Noun, made: Verb = V.made, gone = "delete"): Record<string, Told> => ({
  create: did(made, noun),
  update: changed(noun),
  [gone]: did(V.removed, noun),
});

const under = (prefix: string, verbs: Record<string, Told>): [string, Told][] =>
  Object.entries(verbs).map(([verb, said]) => [`${prefix}.${verb}`, said]);

const dayOr = (day: string | undefined, otherwise: string, lang: Lang): string =>
  day !== undefined && A_DAY.test(day) ? dayWords(day, lang) : otherwise;

function itemIn(record: unknown, telling: Telling, otherwise: string): string {
  const id = textOf(record, "itemId");
  const title = id === null ? undefined : telling.names[id];
  return title === undefined ? otherwise : quoted(title);
}

const person = (entry: TrailEntry, lang: Lang): string =>
  entry.entityName ?? say(lang, { en: "somebody who has left", nl: "iemand die vertrokken is" });

const somebody = (entry: TrailEntry, lang: Lang): string =>
  entry.entityName ?? say(lang, { en: "somebody", nl: "iemand" });

/** Words that need nothing of the entry. */
const plain =
  (words: Said): Told =>
  (_entry, telling) =>
    say(langOf(telling), words);

const generated: Told = (entry, telling) => {
  const lang = langOf(telling);
  const days = fieldOf(entry.after, "days");
  const from = textOf(entry.after, "from");
  if (typeof days !== "number" || from === null || !A_DAY.test(from)) {
    return say(lang, { en: "Generated the schedule", nl: "Maakte de planning" });
  }
  const day = dayWords(from, lang);
  return days === 1
    ? say(lang, { en: `Generated the schedule of ${day}`, nl: `Maakte de planning van ${day}` })
    : say(lang, {
        en: `Generated the schedule of ${days} days from ${day}`,
        nl: `Maakte de planning van ${days} dagen vanaf ${day}`,
      });
};

const entryChanged: Told = (entry, telling) => {
  const lang = langOf(telling);
  const was = textOf(entry.before, "itemId");
  const is = textOf(entry.after, "itemId");
  const anEntry = say(lang, { en: "an entry", nl: "een plaats" });
  const item = itemIn(entry.after, telling, anEntry);
  if (was !== is && was !== null && is !== null) {
    const old = itemIn(entry.before, telling, anEntry);
    return say(lang, {
      en: `Replaced ${old} with ${item} in the schedule`,
      nl: `Verving ${old} door ${item} in de planning`,
    });
  }
  const locked = flipped(entry, "locked");
  if (locked !== null && fieldOf(entry.before, "position") === fieldOf(entry.after, "position")) {
    return locked
      ? say(lang, { en: `Locked ${item} in the schedule`, nl: `Zette ${item} vast in de planning` })
      : say(lang, { en: `Unlocked ${item} in the schedule`, nl: `Maakte ${item} los in de planning` });
  }
  return fieldOf(entry.before, "position") === fieldOf(entry.after, "position")
    ? say(lang, { en: `Changed ${item} in the schedule`, nl: `Wijzigde ${item} in de planning` })
    : say(lang, {
        en: `Moved ${item} in its hour of the schedule`,
        nl: `Verplaatste ${item} in zijn uur van de planning`,
      });
};

function breakOf(record: unknown, telling: Telling): string {
  const lang = langOf(telling);
  const hour = textOf(record, "hourStartsAt");
  if (hour === null || !A_MOMENT.test(hour)) return say(lang, { en: "an ad break", nl: "een reclameblok" });
  const at = momentWords(hour, telling.timeZone, lang);
  return say(lang, { en: `an ad break of the hour of ${at}`, nl: `een reclameblok van het uur van ${at}` });
}

function spotIn(record: unknown, telling: Telling): string {
  const lang = langOf(telling);
  const id = textOf(record, "itemId");
  const title = id === null ? undefined : telling.names[id];
  if (title === undefined) return say(lang, { en: "a spot", nl: "een spot" });
  return say(lang, { en: `the spot ${quoted(title)}`, nl: `de spot ${quoted(title)}` });
}

const placementChanged: Told = (entry, telling) => {
  const lang = langOf(telling);
  const spot = spotIn(entry.after, telling);
  const where = breakOf(entry.after, telling);
  const moved = ["hourStartsAt", "breakTypeId", "ordinal", "position"].some(
    (key) => fieldOf(entry.before, key) !== fieldOf(entry.after, key),
  );
  if (moved) return say(lang, { en: `Moved ${spot} to ${where}`, nl: `Verplaatste ${spot} naar ${where}` });
  const locked = flipped(entry, "locked");
  if (locked !== null) {
    return locked
      ? say(lang, { en: `Locked ${spot} in ${where}`, nl: `Zette ${spot} vast in ${where}` })
      : say(lang, { en: `Unlocked ${spot} in ${where}`, nl: `Maakte ${spot} los in ${where}` });
  }
  return say(lang, { en: `Changed ${spot} in ${where}`, nl: `Wijzigde ${spot} in ${where}` });
};

const boxChanged: Told = (entry, telling) => {
  const lang = langOf(telling);
  const it = the(N.box, entry, lang);
  const was = textOf(entry.before, "role");
  const is = textOf(entry.after, "role");
  if (was !== is && is === "on_air") return say(lang, { en: `Put ${it} on air`, nl: `Zette ${it} op antenne` });
  if (was !== is && is === "standby") return say(lang, { en: `Made ${it} stand by`, nl: `Zette ${it} stand-by` });
  return changed(N.box)(entry, telling);
};

const campaignChanged: Told = (entry, telling) => {
  const lang = langOf(telling);
  const it = the(N.campaign, entry, lang);
  const was = fieldOf(entry.before, "cancelledAt") ?? null;
  const is = fieldOf(entry.after, "cancelledAt") ?? null;
  if (was === null && is !== null) return say(lang, { en: `Cancelled ${it}`, nl: `Annuleerde ${it}` });
  if (was !== null && is === null) return say(lang, { en: `Started ${it} again`, nl: `Startte ${it} opnieuw` });
  return changed(N.campaign)(entry, telling);
};

const clientOf = (record: unknown, telling: Telling): string | null => {
  const id = textOf(record, "advertiserId");
  const name = id === null ? undefined : telling.names[id];
  return name === undefined ? null : quoted(name);
};

const spotSet: Told = (entry, telling) => {
  const lang = langOf(telling);
  const client = clientOf(entry.after, telling);
  const whose = client ?? say(lang, { en: "an advertiser", nl: "een adverteerder" });
  if (entry.before === null || entry.before === undefined) {
    const item = the(N.item, entry, lang);
    return say(lang, { en: `Made ${item} a spot of ${whose}`, nl: `Maakte ${item} een spot van ${whose}` });
  }
  const spot = the(N.spot, entry, lang);
  return fieldOf(entry.before, "advertiserId") === fieldOf(entry.after, "advertiserId")
    ? say(lang, { en: `Changed ${spot}`, nl: `Wijzigde ${spot}` })
    : say(lang, { en: `Gave ${spot} to ${whose}`, nl: `Gaf ${spot} aan ${whose}` });
};

const SAID: ReadonlyMap<string, Told> = new Map<string, Told>([
  ["org.create", did(V.made, N.organisation)],
  [
    "library.import",
    plain({
      en: "Brought in a library from another system",
      nl: "Haalde een bibliotheek uit een ander systeem binnen",
    }),
  ],
  [
    "programming.import",
    plain({
      en: "Brought in clocks, days and a week from another system",
      nl: "Haalde klokken, dagen en een week uit een ander systeem binnen",
    }),
  ],
  [
    "ads.import",
    plain({
      en: "Brought in advertisers and campaigns from another system",
      nl: "Haalde adverteerders en campagnes uit een ander systeem binnen",
    }),
  ],
  ["station.create", did(V.made, N.station)],
  ["station.update", changed(N.station)],
  [
    "station_playout.update",
    plain({ en: "Changed the playout settings", nl: "Wijzigde de instellingen van de uitzending" }),
  ],
  [
    "alert_recipients.update",
    plain({ en: "Changed who is told about alerts", nl: "Wijzigde wie over meldingen verwittigd wordt" }),
  ],
  [
    "alert.acknowledge",
    plain({ en: "Said “I have seen it” to an alert", nl: "Zei “Ik heb het gezien” bij een melding" }),
  ],

  ["member.join", plain({ en: "Joined the organisation", nl: "Kwam bij de organisatie" })],
  [
    "member.update",
    (entry, telling) =>
      say(langOf(telling), {
        en: `Changed what ${person(entry, "en")} may do`,
        nl: `Wijzigde wat ${person(entry, "nl")} mag doen`,
      }),
  ],
  [
    "member.remove",
    (entry, telling) =>
      say(langOf(telling), {
        en: `Removed ${person(entry, "en")} from the organisation`,
        nl: `Verwijderde ${person(entry, "nl")} uit de organisatie`,
      }),
  ],
  [
    "invitation.create",
    (entry, telling) =>
      say(langOf(telling), { en: `Invited ${somebody(entry, "en")}`, nl: `Nodigde ${somebody(entry, "nl")} uit` }),
  ],
  [
    "invitation.revoke",
    (entry, telling) =>
      say(langOf(telling), {
        en: `Took back the invitation of ${somebody(entry, "en")}`,
        nl: `Trok de uitnodiging van ${somebody(entry, "nl")} in`,
      }),
  ],

  [
    "item.create",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.item, entry, lang);
      return say(lang, { en: `Added ${it} to the library`, nl: `Voegde ${it} toe aan de bibliotheek` });
    },
  ],
  ["item.update", changed(N.item)],
  [
    "item.audio",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.item, entry, lang);
      return say(lang, { en: `Uploaded a file for ${it}`, nl: `Uploadde een bestand voor ${it}` });
    },
  ],
  ["artist.update", changed(N.artist)],
  ...under("category", kept(N.category, V.made, "remove")),
  ...under("day_part", kept(N.dayPart, V.made, "remove")),
  ...under("attribute", kept(N.attribute, V.made, "remove")),

  ...under("clock", kept(N.clock)),
  ...under("day_template", kept(N.day)),
  ...under("feed", kept(N.feed)),
  ...under("break_type", kept(N.breakType)),
  ...under("ad_source", kept(N.adSource, V.added)),
  ["week.update", plain({ en: "Changed the week", nl: "Wijzigde de week" })],
  ["rules.update", plain({ en: "Changed the rotation rules", nl: "Wijzigde de rotatieregels" })],
  [
    "special_day.update",
    (entry, telling) => {
      const lang = langOf(telling);
      const day = dayOr(entry.entityId, say(lang, { en: "a special day", nl: "een speciale dag" }), lang);
      return say(lang, { en: `Set what plays on ${day}`, nl: `Legde vast wat er speelt op ${day}` });
    },
  ],
  [
    "special_day.delete",
    (entry, telling) => {
      const lang = langOf(telling);
      const day = dayOr(entry.entityId, say(lang, { en: "of a date", nl: "van een datum" }), lang);
      return say(lang, { en: `Took out the special day ${day}`, nl: `Haalde de speciale dag ${day} weg` });
    },
  ],

  ["schedule.generate", generated],
  [
    "schedule_hour.regenerate",
    plain({ en: "Generated an hour of the schedule again", nl: "Maakte een uur van de planning opnieuw" }),
  ],
  [
    "schedule_entry.create",
    (entry, telling) => {
      const lang = langOf(telling);
      const item = itemIn(entry.after, telling, say(lang, { en: "an item", nl: "een item" }));
      return say(lang, {
        en: `Added ${item} to an hour of the schedule`,
        nl: `Voegde ${item} toe aan een uur van de planning`,
      });
    },
  ],
  ["schedule_entry.update", entryChanged],
  [
    "schedule_entry.delete",
    (entry, telling) => {
      const lang = langOf(telling);
      const item = itemIn(entry.before, telling, say(lang, { en: "an item", nl: "een item" }));
      return say(lang, {
        en: `Took ${item} out of an hour of the schedule`,
        nl: `Haalde ${item} uit een uur van de planning`,
      });
    },
  ],

  [
    "ad_placement.create",
    (entry, telling) => {
      const spot = spotIn(entry.after, telling);
      const where = breakOf(entry.after, telling);
      return say(langOf(telling), { en: `Put ${spot} in ${where}`, nl: `Zette ${spot} in ${where}` });
    },
  ],
  ["ad_placement.update", placementChanged],
  [
    "ad_placement.delete",
    (entry, telling) => {
      const spot = spotIn(entry.before, telling);
      const where = breakOf(entry.before, telling);
      return say(langOf(telling), { en: `Took ${spot} out of ${where}`, nl: `Haalde ${spot} uit ${where}` });
    },
  ],
  ["ads.plan", plain({ en: "Had the ads planned again", nl: "Liet de reclame opnieuw plannen" })],
  [
    "ad_source_day.receive",
    (entry, telling) => {
      const lang = langOf(telling);
      const day = dayOr(entry.entityId.split(":")[1], say(lang, { en: "a day", nl: "een dag" }), lang);
      return say(lang, {
        en: `Took in an ad source's file for ${day}`,
        nl: `Nam het bestand van een reclamebron voor ${day} binnen`,
      });
    },
  ],
  [
    "feed_edition.upload",
    (entry, telling) => {
      const lang = langOf(telling);
      const feed = textOf(entry.after, "feedId");
      const name = feed === null ? undefined : telling.names[feed];
      if (name === undefined) return say(lang, { en: "Uploaded a bulletin", nl: "Uploadde een bulletin" });
      return say(lang, {
        en: `Uploaded a bulletin for the feed ${quoted(name)}`,
        nl: `Uploadde een bulletin voor de rubriek ${quoted(name)}`,
      });
    },
  ],

  ["box.create", did(V.added, N.box)],
  ["box.update", boxChanged],
  [
    "box.code",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.box, entry, lang);
      return say(lang, { en: `Gave ${it} a new code`, nl: `Gaf ${it} een nieuwe code` });
    },
  ],
  [
    "box.system",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.box, entry, lang);
      const version = textOf(entry.after, "version");
      return version === null
        ? say(lang, { en: `Had ${it} take its new system now`, nl: `Liet ${it} nu zijn nieuwe systeem nemen` })
        : say(lang, {
            en: `Had ${it} take the system ${version} now`,
            nl: `Liet ${it} nu het systeem ${version} nemen`,
          });
    },
  ],
  [
    "box.revoke",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.box, entry, lang);
      return say(lang, { en: `Took away the access of ${it}`, nl: `Trok de toegang van ${it} in` });
    },
  ],
  [
    "box.enrol",
    plain({ en: "Was enrolled by a machine with its code", nl: "Werd door een machine met zijn code aangemeld" }),
  ],
  ["stream.create", did(V.added, N.stream)],
  ["stream.update", changed(N.stream)],
  [
    "stream.archive",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.stream, entry, lang);
      return say(lang, { en: `Stopped listening to ${it}`, nl: `Stopte met luisteren naar ${it}` });
    },
  ],
  ["device.create", did(V.added, N.device)],
  ["device.update", changed(N.device)],
  [
    "device.archive",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.device, entry, lang);
      return say(lang, { en: `Stopped reading ${it}`, nl: `Stopte met ${it} uit te lezen` });
    },
  ],

  ...under("sector", kept(N.sector)),
  ...under("advertiser", kept(N.advertiser, V.added)),
  ["campaign.create", did(V.booked, N.campaign)],
  ["campaign.update", campaignChanged],
  ["campaign.delete", did(V.removed, N.campaign)],
  ["spot.update", spotSet],
  [
    "spot.delete",
    (entry, telling) => {
      const lang = langOf(telling);
      const it = the(N.spot, entry, lang);
      return say(lang, { en: `Took ${it} away from its advertiser`, nl: `Haalde ${it} weg bij zijn adverteerder` });
    },
  ],
]);

/** Every action the trail has words for; the API's list is checked against it. */
export const SAID_ACTIONS: readonly string[] = [...SAID.keys()];

/** What a change did, in a line. An action without words still shows, by its code. */
export function whatWords(entry: TrailEntry, telling: Telling): string {
  const said = SAID.get(entry.action);
  if (said !== undefined) return said(entry, telling);
  return say(langOf(telling), {
    en: `Made a change (${entry.action})`,
    nl: `Maakte een wijziging (${entry.action})`,
  });
}

// ---------- What exactly ----------

/** One thing that is different: what it was and what it is. Null where there was or is nothing to say. */
export interface TrailChange {
  label: string;
  was: string | null;
  is: string | null;
}

/** What a field is called, where its own name does not say it well. */
const LABELS: Readonly<Record<string, Said>> = {
  name: { en: "Name", nl: "Naam" },
  title: { en: "Title", nl: "Titel" },
  archived: { en: "Archived", nl: "Gearchiveerd" },
  timezone: { en: "Time zone", nl: "Tijdzone" },
  email: { en: "Mail address", nl: "Mailadres" },
  ownerEmail: { en: "Owner's mail address", nl: "Mailadres van de eigenaar" },
  url: { en: "Address", nl: "Adres" },
  host: { en: "IP address", nl: "IP-adres" },
  slug: { en: "Short name", nl: "Korte naam" },
  elements: { en: "Places", nl: "Plaatsen" },
  categoryIds: { en: "Categories", nl: "Categorieën" },
  stationRoles: { en: "Roles at stations", nl: "Rollen bij zenders" },
  minSeverity: { en: "Told from", nl: "Verwittigd vanaf" },
  userId: { en: "Person", nl: "Persoon" },
  uploadedBy: { en: "Uploaded by", nl: "Geüpload door" },
  receivedAt: { en: "Came in", nl: "Binnengekomen" },
  hasPassword: { en: "Has a password", nl: "Heeft een wachtwoord" },
  cancelledAt: { en: "Cancelled", nl: "Geannuleerd" },
  startsOn: { en: "First day", nl: "Eerste dag" },
  endsOn: { en: "Last day", nl: "Laatste dag" },
  hourStartsAt: { en: "Hour", nl: "Uur" },
  expectedMs: { en: "Usual length", nl: "Gewone lengte" },
  durationMs: { en: "Length", nl: "Lengte" },
  maxMs: { en: "Most time", nl: "Meeste tijd" },
  maxSpots: { en: "Most spots", nl: "Meeste spots" },
  maxAgeMin: { en: "Fresh for", nl: "Actueel gedurende" },
  leadMin: { en: "In before it airs", nl: "Binnen voor het uitgezonden wordt" },
  checkEveryMin: { en: "Read every", nl: "Opgehaald elke" },
  checkEveryS: { en: "Listened to every", nl: "Beluisterd elke" },
  pollEveryS: { en: "Read every", nl: "Uitgelezen elke" },
  snmpVersion: { en: "SNMP version", nl: "SNMP-versie" },
};

/**
 * What says nothing to a person: the thing's own id, when it was written, and the generator's
 * record of a pick (the Schedule's "Why" says that one).
 */
const LEFT_OUT = new Set(["id", "createdAt", "updatedAt", "why"]);

/** The fields that come first, whatever else there is. */
const FIRST = new Set(["name", "title"]);

/** A unit at the end of a field's name: its values are said with it, its label without. */
const IN_SECONDS = /[a-z]S$/;
const IN_PERCENT = /[a-z]Pct$/;

/** A field's name in words: `titleSeparationMin` is "Title separation", `fallbackItemId` "Fallback item". */
export function labelOf(key: string, lang: Lang = "en"): string {
  const known = Object.hasOwn(LABELS, key) ? LABELS[key] : undefined;
  if (known !== undefined) return say(lang, known);
  const bare = key.replace(/(Ids?|Ms|Min|Pct|(?<=[a-z])S)$/, "");
  const words = (bare === "" ? key : bare)
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const LONGEST = 80;
/** A list names this many values (a week's seven days fit), a record this many fields. */
const LISTED = 7;
const FIELDS = 6;
const SPELLED_OUT = 3;

const cut = (text: string): string => (text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text);

function textWords(text: string, telling: Telling): string {
  const lang = langOf(telling);
  if (text === "") return say(lang, NONE);
  const id = AN_ID.exec(text);
  if (id !== null) {
    const name = telling.names[text];
    if (name !== undefined) return name;
    return HAS_A_NAME.has(id[1] ?? "")
      ? say(lang, { en: "something that is gone", nl: "iets dat er niet meer is" })
      : text;
  }
  if (A_MOMENT.test(text)) return momentWords(text, telling.timeZone, lang);
  if (A_DAY.test(text)) return dayWords(text, lang);
  if (WEEK_HOURS.test(text)) {
    const hours = text.replaceAll("0", "").length;
    if (hours === 168) return say(lang, { en: "every hour of the week", nl: "elk uur van de week" });
    return say(lang, {
      en: `${counted(hours, "hour", "hours")} of the week`,
      nl: `${counted(hours, "uur", "uren")} van de week`,
    });
  }
  return cut(A_CODE_WORD.test(text) ? text.replaceAll("_", " ") : text);
}

const isPlain = (value: unknown): boolean => value === null || typeof value !== "object";

/** Whether a value says nothing: a new thing's empty fields are not listed. */
const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === "" ||
  value === false ||
  (Array.isArray(value) && value.length === 0) ||
  (isFields(value) && Object.keys(value).length === 0);

/** A list said short: what stands several times in a row is said once, with how often. */
const NONE: Said = { en: "none", nl: "geen" };

function listWords(words: readonly string[], lang: Lang): string {
  const runs: { word: string; times: number }[] = [];
  for (const word of words) {
    const last = runs.at(-1);
    if (last !== undefined && last.word === word) last.times += 1;
    else runs.push({ word, times: 1 });
  }
  const shown = runs.slice(0, LISTED).map((run) => (run.times > 1 ? `${run.word} ×${run.times}` : run.word));
  const left = runs.slice(LISTED).reduce((sum, run) => sum + run.times, 0);
  if (left === 0) return shown.join(", ");
  return say(lang, { en: `${shown.join(", ")} and ${left} more`, nl: `${shown.join(", ")} en nog ${left}` });
}

/** An id that names nothing a person knows by a name: an entry of an hour, an invitation, a rule. */
const isBareId = (value: unknown, telling: Telling): boolean => {
  if (typeof value !== "string") return false;
  const id = AN_ID.exec(value);
  return id !== null && telling.names[value] === undefined && !HAS_A_NAME.has(id[1] ?? "");
};

/** A recorded value in words. What is long is counted, not listed: the page is no dump. */
export function valueWords(value: unknown, key: string, telling: Telling, depth = 0): string {
  const lang = langOf(telling);
  if (value === null || value === undefined) return say(lang, NONE);
  if (typeof value === "boolean")
    return value ? say(lang, { en: "yes", nl: "ja" }) : say(lang, { en: "no", nl: "nee" });
  if (typeof value === "number") {
    if (key.endsWith("Ms")) return lengthWords(value);
    if (key.endsWith("Min")) return `${value} min`;
    if (IN_SECONDS.test(key)) return `${value} s`;
    return IN_PERCENT.test(key) ? `${value}%` : String(value);
  }
  if (typeof value === "string") return textWords(value, telling);
  if (Array.isArray(value)) {
    const all: readonly unknown[] = value;
    if (all.length === 0) return say(lang, NONE);
    if (all.every(isPlain))
      return listWords(
        all.map((one) => valueWords(one, key, telling, depth + 1)),
        lang,
      );
    if (all.length <= SPELLED_OUT && depth === 0) {
      return all.map((one) => valueWords(one, key, telling, depth + 1)).join("; ");
    }
    return say(lang, { en: counted(all.length, "entry", "entries"), nl: counted(all.length, "element", "elementen") });
  }
  if (isFields(value)) {
    const fields = Object.entries(value).filter(
      ([name, inside]) => !LEFT_OUT.has(name) && !isEmpty(inside) && !isBareId(inside, telling),
    );
    if (fields.length === 0) return say(lang, NONE);
    if (depth > 1)
      return say(lang, { en: counted(fields.length, "field", "fields"), nl: counted(fields.length, "veld", "velden") });
    const shown = fields
      .slice(0, FIELDS)
      .map(([name, inside]) => `${labelOf(name, lang).toLowerCase()} ${valueWords(inside, name, telling, depth + 1)}`);
    const left = fields.length - FIELDS;
    if (left <= 0) return shown.join(", ");
    return say(lang, {
      en: `${shown.join(", ")} and ${counted(left, "more field", "more fields")}`,
      nl: `${shown.join(", ")} en nog ${counted(left, "veld", "velden")}`,
    });
  }
  return say(lang, { en: "something", nl: "iets" });
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const inOrder = (keys: readonly string[], lang: Lang): string[] =>
  keys.toSorted((a, b) => {
    const first = (FIRST.has(b) ? 1 : 0) - (FIRST.has(a) ? 1 : 0);
    return first !== 0 ? first : labelOf(a, lang).localeCompare(labelOf(b, lang), lang);
  });

/** The most differences a row lists; the rest is counted. */
export const MOST_CHANGES = 12;

/** What a record that is one value alone is called, by the action that wrote it. */
const WHOLE: Readonly<Record<string, Said>> = {
  "alert_recipients.update": { en: "Who is told", nl: "Wie verwittigd wordt" },
};

/** What an entry's record is of: something changed, something new, something that went, or nothing. */
export type RecordOf = "changed" | "made" | "gone" | "nothing";

/** What stands above an entry's differences. */
const RECORDS = {
  changed: { en: "What is different", nl: "Wat er anders is" },
  made: { en: "What it started with", nl: "Waarmee het begon" },
  gone: { en: "What it was", nl: "Wat het was" },
  nothing: { en: "Nothing more is kept of this change", nl: "Van deze wijziging is niets meer bewaard" },
} as const satisfies Record<RecordOf, Said>;

/** The heading over what a change did. */
export const recordTitle = (of: RecordOf, lang: Lang = "en"): string => say(lang, RECORDS[of]);

/** The English headings, as the tests read them. */
export const RECORD_TITLES: Readonly<Record<RecordOf, string>> = {
  changed: RECORDS.changed.en,
  made: RECORDS.made.en,
  gone: RECORDS.gone.en,
  nothing: RECORDS.nothing.en,
};

export interface TrailChanges {
  of: RecordOf;
  changes: TrailChange[];
  /** How many more differences there are than the row lists. */
  more: number;
}

/**
 * What is different since the change, field by field: for something that was changed what it
 * was and what it is, for something new what it was made with, for something removed what it
 * was. `more` counts what is not listed.
 */
export function changesOf(entry: TrailEntry, telling: Telling): TrailChanges {
  const lang = langOf(telling);
  const { before, after } = entry;
  const said = (key: string, value: unknown): string => valueWords(value, key, telling);
  /** A field that only ever held an id nobody knows by a name says nothing to a person. */
  const unsaid = (was: unknown, is: unknown): boolean =>
    [was, is].every((value) => value === null || value === undefined || isBareId(value, telling));
  let changes: TrailChange[];
  let of: RecordOf = "changed";
  if (isFields(before) && isFields(after)) {
    const keys = [...new Set([...Object.keys(after), ...Object.keys(before)])].filter(
      (key) => !LEFT_OUT.has(key) && !same(before[key], after[key]) && !unsaid(before[key], after[key]),
    );
    changes = inOrder(keys, lang).map((key) => {
      const was = said(key, before[key]);
      const is = said(key, after[key]);
      // What reads the same on both sides still changed: a long list with another order, say.
      return {
        label: labelOf(key, lang),
        was,
        is: was === is ? say(lang, { en: `${is}, changed`, nl: `${is}, gewijzigd` }) : is,
      };
    });
  } else if (isFields(after) || isFields(before)) {
    const record = isFields(after) ? after : isFields(before) ? before : {};
    const made = isFields(after);
    of = made ? "made" : "gone";
    const keys = Object.keys(record).filter(
      (key) => !LEFT_OUT.has(key) && !isEmpty(record[key]) && !isBareId(record[key], telling),
    );
    changes = inOrder(keys, lang).map((key) => ({
      label: labelOf(key, lang),
      was: made ? null : said(key, record[key]),
      is: made ? said(key, record[key]) : null,
    }));
  } else if (isEmpty(before) && isEmpty(after)) {
    changes = [];
  } else {
    const whole = WHOLE[entry.action];
    const label = whole === undefined ? say(lang, { en: "Value", nl: "Waarde" }) : say(lang, whole);
    changes = same(before, after) ? [] : [{ label, was: said("", before), is: said("", after) }];
  }
  return {
    of: changes.length === 0 ? "nothing" : of,
    changes: changes.slice(0, MOST_CHANGES),
    more: Math.max(0, changes.length - MOST_CHANGES),
  };
}

// ---------- The page around the entries ----------

/** Under a record that was cut short: how many differences are left out. */
export const moreWords = (more: number, lang: Lang = "en"): string | null =>
  more > 0
    ? say(lang, {
        en: `and ${counted(more, "more difference", "more differences")}`,
        nl: `en nog ${counted(more, "verschil", "verschillen")}`,
      })
    : null;

/** What a change was made to, for the link that keeps the page to it. */
export const thingSaid = (entry: Pick<TrailEntry, "entityName">, lang: Lang = "en"): string =>
  entry.entityName === null ? say(lang, { en: "this", nl: "dit" }) : quoted(entry.entityName);

/** When a change was made, on the station's clock. */
export const trailMoment = (entry: Pick<TrailEntry, "at">, timeZone: string, lang: Lang = "en"): string =>
  momentWords(entry.at, timeZone, lang);

/** The line under a change: who, when and, for the whole organisation, where. */
export const narrowWords = (who: string, when: string, where: string | null): string =>
  [who, when, ...(where === null ? [] : [where])].join(" · ");

/** Where a change was made, on the organisation's page. */
export const whereWords = (entry: Pick<TrailEntry, "stationId">, names: TrailNames, lang: Lang = "en"): string =>
  entry.stationId === null
    ? say(lang, { en: "The organisation", nl: "De organisatie" })
    : (names[entry.stationId] ?? say(lang, { en: "A station that is gone", nl: "Een zender die er niet meer is" }));

/** What the page is kept to, in a sentence; null when it shows everything. */
export function keptWords(
  asked: Pick<TrailAsked, "by" | "thing">,
  trail: Pick<Trail, "entries" | "names">,
  lang: Lang = "en",
): string | null {
  const parts: string[] = [];
  if (asked.thing !== null) {
    const entry = trail.entries.find((one) => one.entityId === asked.thing);
    const name = entry?.entityName ?? trail.names[asked.thing];
    parts.push(
      name === undefined || name === null
        ? say(lang, { en: "the changes to one thing", nl: "de wijzigingen aan één ding" })
        : say(lang, { en: `the changes to ${quoted(name)}`, nl: `de wijzigingen aan ${quoted(name)}` }),
    );
  }
  if (asked.by !== null) {
    const entry = trail.entries.find((one) => one.actorId === asked.by);
    const name = entry === undefined ? trail.names[asked.by] : whoWords(entry, lang);
    parts.push(
      name === undefined
        ? say(lang, { en: "what one person did", nl: "wat één persoon deed" })
        : say(lang, { en: `what ${name} did`, nl: `wat ${name} deed` }),
    );
  }
  if (parts.length === 0) return null;
  return say(lang, {
    en: `Only ${parts.join(", and of those ")}.`,
    nl: `Alleen ${parts.join(", en daarvan ")}.`,
  });
}

/** How many changes show, and which. */
export function shownWords(
  trail: Pick<Trail, "entries" | "next">,
  asked: Pick<TrailAsked, "before">,
  lang: Lang = "en",
): string {
  const count = say(lang, {
    en: counted(trail.entries.length, "change", "changes"),
    nl: counted(trail.entries.length, "wijziging", "wijzigingen"),
  });
  if (asked.before !== null) {
    return trail.next === null
      ? say(lang, { en: `${count}, the oldest`, nl: `${count}, de oudste` })
      : say(lang, { en: `${count}, older ones`, nl: `${count}, oudere` });
  }
  return trail.next === null
    ? count
    : say(lang, { en: `${count}, the newest first`, nl: `${count}, de nieuwste eerst` });
}

/** What the page says when no change shows, and where it leads instead. */
export function nothingWords(
  asked: TrailAsked,
  lang: Lang = "en",
): {
  title: string;
  text: string;
  go: { label: string; asked: TrailAsked } | null;
} {
  if (asked.before !== null) {
    return {
      title: say(lang, { en: "Nothing older", nl: "Niets ouder" }),
      text: say(lang, { en: "There are no changes before these.", nl: "Er zijn geen wijzigingen van voor deze." }),
      go: {
        label: say(lang, { en: "Back to the newest", nl: "Terug naar de nieuwste" }),
        asked: { ...asked, before: null },
      },
    };
  }
  if (isKept(asked)) {
    return {
      title: say(lang, { en: "No such change", nl: "Geen zulke wijziging" }),
      text: say(lang, {
        en: "Nothing in the trail fits what the page is kept to.",
        nl: "Niets in het overzicht past bij waartoe de pagina beperkt is.",
      }),
      go: { label: say(lang, { en: "Show every change", nl: "Elke wijziging tonen" }), asked: everythingOf(asked) },
    };
  }
  return {
    title: say(lang, { en: "Nothing was changed yet", nl: "Er is nog niets gewijzigd" }),
    text: say(lang, { en: "Every change made from now on shows here.", nl: "Elke wijziging vanaf nu staat hier." }),
    go: null,
  };
}
