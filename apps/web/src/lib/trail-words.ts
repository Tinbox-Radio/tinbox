import type { Trail, TrailAsk, TrailEntry } from "../api/trail.ts";
import { momentWords } from "./log-search-words.ts";
import { lengthWords } from "./on-air-words.ts";
import { dayWords } from "./schedule-words.ts";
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
}

// ---------- What is asked ----------

/** A group of things the trail can be kept to, as the menu would name it. */
export interface TrailKind {
  id: string;
  label: string;
  /** The kinds of thing the API keeps apart that belong to it. */
  types: readonly string[];
  /** Whether it is the organisation's own: no station's trail has it. */
  shared: boolean;
}

export const TRAIL_KINDS: readonly TrailKind[] = [
  {
    id: "programme",
    label: "Clocks, days and rules",
    types: ["clock", "day_template", "week", "special_day", "rules"],
    shared: false,
  },
  { id: "schedule", label: "Schedule", types: ["schedule", "schedule_hour", "schedule_entry"], shared: false },
  { id: "bulletins", label: "Bulletins", types: ["feed", "feed_edition"], shared: false },
  {
    id: "ads",
    label: "Ad breaks",
    types: ["break_type", "ad_source", "ad_source_day", "ad_placement", "ads"],
    shared: false,
  },
  { id: "boxes", label: "Boxes and playout", types: ["box", "station_playout"], shared: false },
  { id: "watch", label: "Streams, devices and alerts", types: ["stream", "device", "alert"], shared: false },
  { id: "station", label: "The station and who is told", types: ["station"], shared: false },
  {
    id: "library",
    label: "Library",
    types: ["item", "artist", "category", "day_part", "attribute"],
    shared: true,
  },
  {
    id: "clients",
    label: "Advertisers and campaigns",
    types: ["sector", "advertiser", "campaign", "spot"],
    shared: true,
  },
  { id: "people", label: "People", types: ["member", "invitation", "org"], shared: true },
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

/** Who made the change, as the row names them. */
export function whoWords(entry: Pick<TrailEntry, "actorKind" | "actorName">): string {
  if (entry.actorKind === "box") {
    return entry.actorName === null ? "A box that is gone" : `The box ${quoted(entry.actorName)}`;
  }
  if (entry.actorKind === "user") return entry.actorName ?? "Somebody who has left";
  return "Tinbox";
}

// ---------- What ----------

type Said = (entry: TrailEntry, telling: Telling) => string;

const article = (noun: string): string => (/^[aeiou]/.test(noun) ? "an" : "a");

/** The thing by its name: `the clock “Morning”`, or `a clock` where no name is known. */
const the = (noun: string, entry: Pick<TrailEntry, "entityName">): string =>
  entry.entityName === null ? `${article(noun)} ${noun}` : `the ${noun} ${quoted(entry.entityName)}`;

const did =
  (verb: string, noun: string): Said =>
  (entry) =>
    `${verb} ${the(noun, entry)}`;

/**
 * A change to something that has a name and may be put away: putting it away, bringing it back
 * and giving it another name are said as what they are.
 */
const changed =
  (noun: string): Said =>
  (entry) => {
    const away = flipped(entry, "archived");
    if (away === true) return `Put ${the(noun, entry)} away`;
    if (away === false) return `Brought ${the(noun, entry)} back`;
    const was = textOf(entry.before, "name") ?? textOf(entry.before, "title");
    const is = textOf(entry.after, "name") ?? textOf(entry.after, "title");
    if (was !== null && is !== null && was !== is) return `Renamed the ${noun} ${quoted(was)} to ${quoted(is)}`;
    return `Changed ${the(noun, entry)}`;
  };

/** The three things that happen to what a station or the library has a list of. */
const kept = (noun: string, made = "Made", gone = "delete"): Record<string, Said> => ({
  create: did(made, noun),
  update: changed(noun),
  [gone]: did("Removed", noun),
});

const under = (prefix: string, verbs: Record<string, Said>): [string, Said][] =>
  Object.entries(verbs).map(([verb, said]) => [`${prefix}.${verb}`, said]);

const dayOr = (day: string | undefined, otherwise: string): string =>
  day !== undefined && A_DAY.test(day) ? dayWords(day) : otherwise;

/** The item a record of the schedule or of a break names, as a title in quotes. */
function itemIn(record: unknown, telling: Telling, otherwise: string): string {
  const id = textOf(record, "itemId");
  const title = id === null ? undefined : telling.names[id];
  return title === undefined ? otherwise : quoted(title);
}

const person = (entry: TrailEntry): string => entry.entityName ?? "somebody who has left";

const generated: Said = (entry) => {
  const days = fieldOf(entry.after, "days");
  const from = textOf(entry.after, "from");
  if (typeof days !== "number" || from === null || !A_DAY.test(from)) return "Generated the schedule";
  return days === 1
    ? `Generated the schedule of ${dayWords(from)}`
    : `Generated the schedule of ${days} days from ${dayWords(from)}`;
};

const entryChanged: Said = (entry, telling) => {
  const was = textOf(entry.before, "itemId");
  const is = textOf(entry.after, "itemId");
  const item = itemIn(entry.after, telling, "an entry");
  if (was !== is && was !== null && is !== null) {
    return `Replaced ${itemIn(entry.before, telling, "an entry")} with ${item} in the schedule`;
  }
  const locked = flipped(entry, "locked");
  if (locked !== null && fieldOf(entry.before, "position") === fieldOf(entry.after, "position")) {
    return `${locked ? "Locked" : "Unlocked"} ${item} in the schedule`;
  }
  return fieldOf(entry.before, "position") === fieldOf(entry.after, "position")
    ? `Changed ${item} in the schedule`
    : `Moved ${item} in its hour of the schedule`;
};

/** The break a placement stands in, by when its hour starts. */
function breakOf(record: unknown, telling: Telling): string {
  const hour = textOf(record, "hourStartsAt");
  return hour !== null && A_MOMENT.test(hour)
    ? `a break of the hour of ${momentWords(hour, telling.timeZone)}`
    : "a break";
}

/** The spot a placement's record names: `the spot “Bike shop open day”`, or `a spot` once its item is gone. */
function spotIn(record: unknown, telling: Telling): string {
  const id = textOf(record, "itemId");
  const title = id === null ? undefined : telling.names[id];
  return title === undefined ? "a spot" : `the spot ${quoted(title)}`;
}

const placementChanged: Said = (entry, telling) => {
  const spot = spotIn(entry.after, telling);
  const moved = ["hourStartsAt", "breakTypeId", "ordinal", "position"].some(
    (key) => fieldOf(entry.before, key) !== fieldOf(entry.after, key),
  );
  if (moved) return `Moved ${spot} to ${breakOf(entry.after, telling)}`;
  const locked = flipped(entry, "locked");
  if (locked !== null) return `${locked ? "Locked" : "Unlocked"} ${spot} in ${breakOf(entry.after, telling)}`;
  return `Changed ${spot} in ${breakOf(entry.after, telling)}`;
};

const boxChanged: Said = (entry, telling) => {
  const was = textOf(entry.before, "role");
  const is = textOf(entry.after, "role");
  if (was !== is && is === "on_air") return `Put ${the("box", entry)} on air`;
  if (was !== is && is === "standby") return `Made ${the("box", entry)} stand by`;
  return changed("box")(entry, telling);
};

const campaignChanged: Said = (entry, telling) => {
  const was = fieldOf(entry.before, "cancelledAt") ?? null;
  const is = fieldOf(entry.after, "cancelledAt") ?? null;
  if (was === null && is !== null) return `Cancelled ${the("campaign", entry)}`;
  if (was !== null && is === null) return `Started ${the("campaign", entry)} again`;
  return changed("campaign")(entry, telling);
};

/** Whose spot it is, where the record's advertiser still has a name. */
const clientOf = (record: unknown, telling: Telling): string | null => {
  const id = textOf(record, "advertiserId");
  const name = id === null ? undefined : telling.names[id];
  return name === undefined ? null : quoted(name);
};

const spotSet: Said = (entry, telling) => {
  const client = clientOf(entry.after, telling);
  const whose = client === null ? "an advertiser" : client;
  if (entry.before === null || entry.before === undefined) return `Made ${the("item", entry)} a spot of ${whose}`;
  return fieldOf(entry.before, "advertiserId") === fieldOf(entry.after, "advertiserId")
    ? `Changed ${the("spot", entry)}`
    : `Gave ${the("spot", entry)} to ${whose}`;
};

const SAID: ReadonlyMap<string, Said> = new Map<string, Said>([
  ["org.create", did("Made", "organisation")],
  ["library.import", () => "Brought in a library from another system"],
  ["programming.import", () => "Brought in clocks, days and a week from another system"],
  ["ads.import", () => "Brought in advertisers and campaigns from another system"],
  ["station.create", did("Made", "station")],
  ["station.update", changed("station")],
  ["station_playout.update", () => "Changed the playout settings"],
  ["alert_recipients.update", () => "Changed who is told about alerts"],
  ["alert.acknowledge", () => "Said “I have seen it” to an alert"],

  ["member.join", () => "Joined the organisation"],
  ["member.update", (entry) => `Changed what ${person(entry)} may do`],
  ["member.remove", (entry) => `Removed ${person(entry)} from the organisation`],
  ["invitation.create", (entry) => `Invited ${entry.entityName ?? "somebody"}`],
  ["invitation.revoke", (entry) => `Took back the invitation of ${entry.entityName ?? "somebody"}`],

  ["item.create", (entry) => `Added ${the("item", entry)} to the library`],
  ["item.update", changed("item")],
  ["item.audio", (entry) => `Sent in a file for ${the("item", entry)}`],
  ["artist.update", changed("artist")],
  ...under("category", kept("category", "Made", "remove")),
  ...under("day_part", kept("day part", "Made", "remove")),
  ...under("attribute", kept("attribute", "Made", "remove")),

  ...under("clock", kept("clock")),
  ...under("day_template", kept("day")),
  ...under("feed", kept("feed")),
  ...under("break_type", kept("break type")),
  ...under("ad_source", kept("ad source", "Added")),
  ["week.update", () => "Changed the week"],
  ["rules.update", () => "Changed the rotation rules"],
  ["special_day.update", (entry) => `Set what plays on ${dayOr(entry.entityId, "a special day")}`],
  ["special_day.delete", (entry) => `Took out the special day ${dayOr(entry.entityId, "of a date")}`],

  ["schedule.generate", generated],
  ["schedule_hour.regenerate", () => "Generated an hour of the schedule again"],
  [
    "schedule_entry.create",
    (entry, telling) => `Added ${itemIn(entry.after, telling, "an item")} to an hour of the schedule`,
  ],
  ["schedule_entry.update", entryChanged],
  [
    "schedule_entry.delete",
    (entry, telling) => `Took ${itemIn(entry.before, telling, "an item")} out of an hour of the schedule`,
  ],

  [
    "ad_placement.create",
    (entry, telling) => `Put ${spotIn(entry.after, telling)} in ${breakOf(entry.after, telling)}`,
  ],
  ["ad_placement.update", placementChanged],
  [
    "ad_placement.delete",
    (entry, telling) => `Took ${spotIn(entry.before, telling)} out of ${breakOf(entry.before, telling)}`,
  ],
  ["ads.plan", () => "Had the ads planned again"],
  [
    "ad_source_day.receive",
    (entry) => `Took in an ad source's file for ${dayOr(entry.entityId.split(":")[1], "a day")}`,
  ],
  [
    "feed_edition.upload",
    (entry, telling) => {
      const feed = textOf(entry.after, "feedId");
      const name = feed === null ? undefined : telling.names[feed];
      return name === undefined ? "Sent in a bulletin" : `Sent in a bulletin for the feed ${quoted(name)}`;
    },
  ],

  ["box.create", did("Added", "box")],
  ["box.update", boxChanged],
  ["box.code", (entry) => `Gave ${the("box", entry)} a new code`],
  [
    "box.system",
    (entry) => {
      const version = textOf(entry.after, "version");
      return version === null
        ? `Had ${the("box", entry)} take its new system now`
        : `Had ${the("box", entry)} take the system ${version} now`;
    },
  ],
  ["box.revoke", (entry) => `Took away the access of ${the("box", entry)}`],
  ["box.enrol", () => "Was enrolled by a machine with its code"],
  ["stream.create", did("Added", "stream")],
  ["stream.update", changed("stream")],
  ["stream.archive", (entry) => `Stopped listening to ${the("stream", entry)}`],
  ["device.create", did("Added", "studio device")],
  ["device.update", changed("studio device")],
  ["device.archive", (entry) => `Stopped reading ${the("studio device", entry)}`],

  ...under("sector", kept("sector")),
  ...under("advertiser", kept("advertiser", "Added")),
  ["campaign.create", did("Booked", "campaign")],
  ["campaign.update", campaignChanged],
  ["campaign.delete", did("Removed", "campaign")],
  ["spot.update", spotSet],
  ["spot.delete", (entry) => `Took ${the("spot", entry)} away from its advertiser`],
]);

/** Every action this page has words of its own for. */
export const SAID_ACTIONS: readonly string[] = [...SAID.keys()];

/**
 * What was done, as a sentence without its subject: "Renamed the clock “Daytime” to “Morning”".
 * A change this page has no words for yet is still said to be one, by the API's own name.
 */
export function whatWords(entry: TrailEntry, telling: Telling): string {
  const said = SAID.get(entry.action);
  return said === undefined ? `Made a change (${entry.action})` : said(entry, telling);
}

// ---------- What exactly ----------

/** One thing that is different: what it was and what it is. Null where there was or is nothing to say. */
export interface TrailChange {
  label: string;
  was: string | null;
  is: string | null;
}

/** What a field is called, where its own name does not say it well. */
const LABELS: Readonly<Record<string, string>> = {
  name: "Name",
  title: "Title",
  archived: "Put away",
  timezone: "Time zone",
  email: "Mail address",
  ownerEmail: "Owner's mail address",
  url: "Address",
  host: "IP address",
  slug: "Short name",
  elements: "Places",
  categoryIds: "Categories",
  stationRoles: "Roles at stations",
  minSeverity: "Told from",
  userId: "Person",
  uploadedBy: "Sent in by",
  receivedAt: "Came in",
  hasPassword: "Has a password",
  cancelledAt: "Cancelled",
  startsOn: "First day",
  endsOn: "Last day",
  hourStartsAt: "Hour",
  expectedMs: "Usual length",
  durationMs: "Length",
  maxMs: "Most time",
  maxSpots: "Most spots",
  maxAgeMin: "Fresh for",
  leadMin: "In before it airs",
  checkEveryMin: "Read every",
  checkEveryS: "Listened to every",
  pollEveryS: "Read every",
  snmpVersion: "SNMP version",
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
export function labelOf(key: string): string {
  const known = Object.hasOwn(LABELS, key) ? LABELS[key] : undefined;
  if (known !== undefined) return known;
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
  if (text === "") return "none";
  const id = AN_ID.exec(text);
  if (id !== null) {
    const name = telling.names[text];
    if (name !== undefined) return name;
    return HAS_A_NAME.has(id[1] ?? "") ? "something that is gone" : text;
  }
  if (A_MOMENT.test(text)) return momentWords(text, telling.timeZone);
  if (A_DAY.test(text)) return dayWords(text);
  if (WEEK_HOURS.test(text)) {
    const hours = text.replaceAll("0", "").length;
    return hours === 168 ? "every hour of the week" : `${counted(hours, "hour", "hours")} of the week`;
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
function listWords(words: readonly string[]): string {
  const runs: { word: string; times: number }[] = [];
  for (const word of words) {
    const last = runs.at(-1);
    if (last !== undefined && last.word === word) last.times += 1;
    else runs.push({ word, times: 1 });
  }
  const shown = runs.slice(0, LISTED).map((run) => (run.times > 1 ? `${run.word} ×${run.times}` : run.word));
  const left = runs.slice(LISTED).reduce((sum, run) => sum + run.times, 0);
  return left > 0 ? `${shown.join(", ")} and ${left} more` : shown.join(", ");
}

/** An id that names nothing a person knows by a name: an entry of an hour, an invitation, a rule. */
const isBareId = (value: unknown, telling: Telling): boolean => {
  if (typeof value !== "string") return false;
  const id = AN_ID.exec(value);
  return id !== null && telling.names[value] === undefined && !HAS_A_NAME.has(id[1] ?? "");
};

/** A recorded value in words. What is long is counted, not listed: the page is no dump. */
export function valueWords(value: unknown, key: string, telling: Telling, depth = 0): string {
  if (value === null || value === undefined) return "none";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") {
    if (key.endsWith("Ms")) return lengthWords(value);
    if (key.endsWith("Min")) return `${value} min`;
    if (IN_SECONDS.test(key)) return `${value} s`;
    return IN_PERCENT.test(key) ? `${value}%` : String(value);
  }
  if (typeof value === "string") return textWords(value, telling);
  if (Array.isArray(value)) {
    const all: readonly unknown[] = value;
    if (all.length === 0) return "none";
    if (all.every(isPlain)) return listWords(all.map((one) => valueWords(one, key, telling, depth + 1)));
    if (all.length <= SPELLED_OUT && depth === 0) {
      return all.map((one) => valueWords(one, key, telling, depth + 1)).join("; ");
    }
    return counted(all.length, "entry", "entries");
  }
  if (isFields(value)) {
    const fields = Object.entries(value).filter(
      ([name, inside]) => !LEFT_OUT.has(name) && !isEmpty(inside) && !isBareId(inside, telling),
    );
    if (fields.length === 0) return "none";
    if (depth > 1) return counted(fields.length, "field", "fields");
    const shown = fields
      .slice(0, FIELDS)
      .map(([name, inside]) => `${labelOf(name).toLowerCase()} ${valueWords(inside, name, telling, depth + 1)}`);
    const left = fields.length - FIELDS;
    return left > 0 ? `${shown.join(", ")} and ${counted(left, "more field", "more fields")}` : shown.join(", ");
  }
  return "something";
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const inOrder = (keys: readonly string[]): string[] =>
  keys.toSorted((a, b) => {
    const first = (FIRST.has(b) ? 1 : 0) - (FIRST.has(a) ? 1 : 0);
    return first !== 0 ? first : labelOf(a).localeCompare(labelOf(b), "en");
  });

/** The most differences a row lists; the rest is counted. */
export const MOST_CHANGES = 12;

/** What a record that is one value alone is called, by the action that wrote it. */
const WHOLE: Readonly<Record<string, string>> = { "alert_recipients.update": "Who is told" };

/** What an entry's record is of: something changed, something new, something that went, or nothing. */
export type RecordOf = "changed" | "made" | "gone" | "nothing";

/** What stands above an entry's differences. */
export const RECORD_TITLES: Readonly<Record<RecordOf, string>> = {
  changed: "What is different",
  made: "What it started with",
  gone: "What it was",
  nothing: "Nothing more is kept of this change",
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
    changes = inOrder(keys).map((key) => {
      const was = said(key, before[key]);
      const is = said(key, after[key]);
      // What reads the same on both sides still changed: a long list with another order, say.
      return { label: labelOf(key), was, is: was === is ? `${is}, changed` : is };
    });
  } else if (isFields(after) || isFields(before)) {
    const record = isFields(after) ? after : isFields(before) ? before : {};
    const made = isFields(after);
    of = made ? "made" : "gone";
    const keys = Object.keys(record).filter(
      (key) => !LEFT_OUT.has(key) && !isEmpty(record[key]) && !isBareId(record[key], telling),
    );
    changes = inOrder(keys).map((key) => ({
      label: labelOf(key),
      was: made ? null : said(key, record[key]),
      is: made ? said(key, record[key]) : null,
    }));
  } else if (isEmpty(before) && isEmpty(after)) {
    changes = [];
  } else {
    const label = WHOLE[entry.action] ?? "Value";
    changes = same(before, after) ? [] : [{ label, was: said("", before), is: said("", after) }];
  }
  return {
    of: changes.length === 0 ? "nothing" : of,
    changes: changes.slice(0, MOST_CHANGES),
    more: Math.max(0, changes.length - MOST_CHANGES),
  };
}

// ---------- The page around the entries ----------

/** How many differences a row leaves out, in words; null when it lists them all. */
export const moreWords = (more: number): string | null =>
  more > 0 ? `and ${counted(more, "more difference", "more differences")}` : null;

/** The thing an entry changed, as a link to all its changes names it. */
export const thingSaid = (entry: Pick<TrailEntry, "entityName">): string =>
  entry.entityName === null ? "this" : quoted(entry.entityName);

/** The moment of an entry on the station's clock: "Thu 10 Dec 2026 at 22:58". */
export const trailMoment = (entry: Pick<TrailEntry, "at">, timeZone: string): string => momentWords(entry.at, timeZone);

/** Who, when and where in one line, for a list too narrow for a column each. */
export const narrowWords = (who: string, when: string, where: string | null): string =>
  [who, when, ...(where === null ? [] : [where])].join(" · ");

/** Where it was changed, for a trail of the whole organisation. */
export const whereWords = (entry: Pick<TrailEntry, "stationId">, names: TrailNames): string =>
  entry.stationId === null ? "The organisation" : (names[entry.stationId] ?? "A station that is gone");

/**
 * What the page is kept to besides a kind, in a sentence; null when it is not. The names come
 * from the entries on the page where there are any, else from what the reply names.
 */
export function keptWords(
  asked: Pick<TrailAsked, "by" | "thing">,
  trail: Pick<Trail, "entries" | "names">,
): string | null {
  const parts: string[] = [];
  if (asked.thing !== null) {
    const entry = trail.entries.find((one) => one.entityId === asked.thing);
    const name = entry?.entityName ?? trail.names[asked.thing];
    parts.push(name === undefined || name === null ? "the changes to one thing" : `the changes to ${quoted(name)}`);
  }
  if (asked.by !== null) {
    const entry = trail.entries.find((one) => one.actorId === asked.by);
    const name = entry === undefined ? trail.names[asked.by] : whoWords(entry);
    parts.push(name === undefined ? "what one person did" : `what ${name} did`);
  }
  if (parts.length === 0) return null;
  return `Only ${parts.join(", and of those ")}.`;
}

/** How much the page shows, under the list. */
export function shownWords(trail: Pick<Trail, "entries" | "next">, asked: Pick<TrailAsked, "before">): string {
  const count = counted(trail.entries.length, "change", "changes");
  if (asked.before !== null) return trail.next === null ? `${count}, the oldest` : `${count}, older ones`;
  return trail.next === null ? count : `${count}, the newest first`;
}

/** Why the list is empty, with the way on. */
export function nothingWords(asked: TrailAsked): {
  title: string;
  text: string;
  go: { label: string; asked: TrailAsked } | null;
} {
  if (asked.before !== null) {
    return {
      title: "Nothing older",
      text: "There are no changes before these.",
      go: { label: "Back to the newest", asked: { ...asked, before: null } },
    };
  }
  if (isKept(asked)) {
    return {
      title: "No such change",
      text: "Nothing in the trail fits what the page is kept to.",
      go: { label: "Show every change", asked: everythingOf(asked) },
    };
  }
  return { title: "Nothing was changed yet", text: "Every change made from now on shows here.", go: null };
}
