import { describe, expect, test } from "bun:test";
import { poolKey } from "@tinbox/scheduler";
import { ApiError } from "../api/client.ts";
import type { LibraryItem } from "../api/library.ts";
import type { Clock, ClockElement, Programme } from "../api/programme.ts";
import {
  KIND_ORDER,
  KIND_WORDS,
  MAX_PLACES,
  MAX_SLOT_CATEGORIES,
  STARTS_CHOICES,
  atHint,
  atOf,
  awayWords,
  blankClock,
  byAnother,
  bodyOf,
  categoryChoices,
  choicesOf,
  clockProblems,
  elementOf,
  hasClockProblems,
  isChanged,
  nameRefused,
  namedOf,
  namesWith,
  nothingToChoose,
  saveWords,
  savingWords,
  sketchOf,
  startsOf,
  typedOf,
  uncountedPools,
  withChange,
  withMove,
  withPlace,
  withoutPlace,
  type TypedClock,
  type TypedPlace,
} from "./clock-form-words.ts";
import type { Names } from "./clock-words.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const follow = { kind: "follow" } as const;

const ELEMENTS: ClockElement[] = [
  { kind: "bulletin", feedId: "news", start: { kind: "fixed", offsetMs: 0 } },
  { kind: "break", breakTypeId: "ads", start: follow },
  { kind: "category", categoryIds: ["hits", "gold"], start: follow },
  { kind: "item", itemId: "signal", start: { kind: "soft", offsetMs: 30 * MINUTE } },
];

const CLOCK: Clock = {
  id: "clk",
  name: "Daytime",
  archived: false,
  elements: ELEMENTS,
  updatedAt: "2026-12-07T08:00:00.000Z",
};

const NAMES: Names = {
  items: { signal: { title: "Time signal", kind: "jingle", artists: [], lengthMs: 10 * SECOND, problem: null } },
  feeds: { news: { name: "News", kind: "news", lengthMs: 3 * MINUTE, archived: false } },
  breakTypes: { ads: { name: "After the news", lengthMs: 2 * MINUTE, archived: false } },
  categories: { hits: { name: "Hits" }, gold: { name: "Gold" } },
  pools: { [poolKey(["hits", "gold"])]: { items: 24, typicalMs: 4 * MINUTE, kind: "song" } },
};

const place = (typed: TypedClock, index: number): TypedPlace => {
  const found = typed.places[index];
  if (found === undefined) throw new Error(`no place ${index}`);
  return found;
};

describe("the form of a clock", () => {
  test("a clock is read into its form and comes out of it as it went in", () => {
    const typed = typedOf(CLOCK);
    expect(typed.name).toBe("Daytime");
    expect(typed.places.map((one) => [one.key, one.kind, one.starts, one.at])).toEqual([
      ["p0", "bulletin", "fixed", "00:00"],
      ["p1", "break", "follow", ""],
      ["p2", "category", "follow", ""],
      ["p3", "item", "soft", "30:00"],
    ]);
    expect(bodyOf(typed, false)).toEqual({ name: "Daytime", elements: ELEMENTS, archived: false });
    expect(isChanged(CLOCK, typed)).toBe(false);
    expect(hasClockProblems(clockProblems(typed))).toBe(false);
  });

  test("a new clock starts empty, and asks for a name only", () => {
    const typed = blankClock();
    expect(typed).toEqual({ name: "", places: [] });
    expect(clockProblems(typed)).toEqual({ name: "Give the clock a name.", byPlace: {} });
    expect(clockProblems({ ...typed, name: "  " }).name).toBe("Give the clock a name.");
    // A clock without places is one: its hours stay empty, which its page says.
    expect(hasClockProblems(clockProblems({ ...typed, name: "Night" }))).toBe(false);
    expect(bodyOf({ ...typed, name: " Night " }, false)).toEqual({ name: "Night", elements: [], archived: false });
  });

  test("a place is added at the end with a key of its own, changed, moved and taken away", () => {
    let typed = withPlace(typedOf(CLOCK), "category");
    expect(place(typed, 4)).toEqual({
      key: "p4",
      kind: "category",
      categoryIds: [],
      itemId: null,
      feedId: null,
      breakTypeId: null,
      starts: "follow",
      at: "",
    });
    const before = typed;
    typed = withChange(typed, "p4", { categoryIds: ["hits"] });
    expect(place(typed, 4).categoryIds).toEqual(["hits"]);
    // The others are the same objects still: only the place that changed is made again.
    expect(place(typed, 0)).toBe(place(before, 0));
    expect(place(typed, 4)).not.toBe(place(before, 4));

    typed = withMove(typed, "p4", -1);
    expect(typed.places.map((one) => one.key)).toEqual(["p0", "p1", "p2", "p4", "p3"]);
    typed = withMove(typed, "p0", 1);
    expect(typed.places.map((one) => one.key)).toEqual(["p1", "p0", "p2", "p4", "p3"]);
    // Nowhere to go: the first cannot go up, the last cannot go down, and a key nobody has moves nothing.
    expect(withMove(typed, "p1", -1)).toBe(typed);
    expect(withMove(typed, "p3", 1)).toBe(typed);
    expect(withMove(typed, "p9", 1)).toBe(typed);

    typed = withoutPlace(typed, "p0");
    expect(typed.places.map((one) => one.key)).toEqual(["p1", "p2", "p4", "p3"]);
    // A key that was given away is not given again while another place could still hold it.
    expect(withPlace(typed, "item").places.at(-1)?.key).toBe("p5");
    expect(withPlace(withoutPlace(typed, "p4"), "item").places.at(-1)?.key).toBe("p4");
  });

  test("a place in the hour is read as minutes and seconds, or minutes alone", () => {
    expect(atOf("30:00")).toBe(30 * MINUTE);
    expect(atOf(" 7:30 ")).toBe(7 * MINUTE + 30 * SECOND);
    expect(atOf("0")).toBe(0);
    expect(atOf("00:00")).toBe(0);
    expect(atOf("59:59")).toBe(59 * MINUTE + 59 * SECOND);
    expect(atOf("45")).toBe(45 * MINUTE);
    for (const text of ["", "60:00", "60", "12:60", "1:5", "1:234", "half past", "-5", "3.5", "100"]) {
      expect(atOf(text)).toBeNull();
    }
  });

  test("a place is sent once everything of it is chosen", () => {
    const blank = place(withPlace(blankClock(), "category"), 0);
    expect(elementOf(blank)).toBeNull();
    expect(elementOf({ ...blank, categoryIds: ["hits"] })).toEqual({
      kind: "category",
      categoryIds: ["hits"],
      start: follow,
    });
    expect(elementOf({ ...blank, categoryIds: ["hits"], starts: "fixed", at: "soon" })).toBeNull();
    expect(elementOf({ ...blank, categoryIds: ["hits"], starts: "fixed", at: "15" })).toEqual({
      kind: "category",
      categoryIds: ["hits"],
      start: { kind: "fixed", offsetMs: 15 * MINUTE },
    });
    const many = Array.from({ length: MAX_SLOT_CATEGORIES + 1 }, (_, index) => `cat${index}`);
    expect(elementOf({ ...blank, categoryIds: many })).toBeNull();
    // What was chosen for another kind of place is not sent with this one.
    expect(elementOf({ ...blank, kind: "item", categoryIds: ["hits"] })).toBeNull();
    expect(elementOf({ ...blank, kind: "item", itemId: "signal", categoryIds: ["hits"] })).toEqual({
      kind: "item",
      itemId: "signal",
      start: follow,
    });
    expect(elementOf({ ...blank, kind: "bulletin" })).toBeNull();
    expect(elementOf({ ...blank, kind: "bulletin", feedId: "news", starts: "soft", at: "29:50" })).toEqual({
      kind: "bulletin",
      feedId: "news",
      start: { kind: "soft", offsetMs: 29 * MINUTE + 50 * SECOND },
    });
    expect(elementOf({ ...blank, kind: "break" })).toBeNull();
    expect(elementOf({ ...blank, kind: "break", breakTypeId: "ads" })).toEqual({
      kind: "break",
      breakTypeId: "ads",
      start: follow,
    });
  });

  test("what is wrong shows per place, before anything is sent", () => {
    let typed: TypedClock = { name: "Daytime", places: [] };
    for (const kind of ["category", "item", "bulletin", "break"] as const) typed = withPlace(typed, kind);
    expect(clockProblems(typed).byPlace).toEqual({
      p0: { what: "Choose at least one category to pick from." },
      p1: { what: "Choose the item that plays here." },
      p2: { what: "Choose the feed whose bulletin plays here." },
      p3: { what: "Choose the kind of break." },
    });
    typed = withChange(typed, "p0", {
      categoryIds: Array.from({ length: MAX_SLOT_CATEGORIES + 1 }, (_, index) => `cat${index}`),
    });
    expect(clockProblems(typed).byPlace["p0"]).toEqual({ what: "A slot picks from 20 categories at most." });

    typed = withChange(typed, "p0", { categoryIds: ["hits"], starts: "fixed", at: "half" });
    typed = withChange(typed, "p1", { itemId: "signal" });
    typed = withChange(typed, "p2", { feedId: "news" });
    typed = withChange(typed, "p3", { breakTypeId: "ads" });
    expect(clockProblems(typed)).toEqual({ byPlace: { p0: { at: "Write a place in the hour, such as 30:00." } } });
    // A place that follows needs no time, whatever stands in its field still.
    expect(hasClockProblems(clockProblems(withChange(typed, "p0", { starts: "follow" })))).toBe(false);
  });

  test("a fixed or a soft start must lie later than the one set before it", () => {
    let typed = typedOf(CLOCK);
    // 00:00 fixed, then 30:00 soft: in order.
    expect(hasClockProblems(clockProblems(typed))).toBe(false);
    typed = withChange(typed, "p2", { starts: "fixed", at: "30:00" });
    expect(clockProblems(typed).byPlace).toEqual({
      p3: { at: "This must be later than 30:00, the start that is set before it." },
    });
    typed = withChange(typed, "p2", { at: "0" });
    expect(clockProblems(typed).byPlace).toEqual({
      p2: { at: "This must be later than 00:00, the start that is set before it." },
    });
    // One that is out of order does not hide the next: each is judged against the latest before it.
    typed = withChange(typed, "p2", { at: "40:00" });
    expect(clockProblems(typed).byPlace).toEqual({
      p3: { at: "This must be later than 40:00, the start that is set before it." },
    });
    // A time that cannot be read is said as that, and is no start to be later than.
    typed = withChange(typed, "p2", { at: "soon" });
    expect(clockProblems(typed).byPlace).toEqual({ p2: { at: "Write a place in the hour, such as 30:00." } });
  });

  test("a clock holds no more places than the API takes", () => {
    let typed: TypedClock = { name: "Full", places: [] };
    for (let index = 0; index < MAX_PLACES; index += 1) typed = withPlace(typed, "break");
    typed = { ...typed, places: typed.places.map((one) => ({ ...one, breakTypeId: "ads" })) };
    expect(hasClockProblems(clockProblems(typed))).toBe(false);
    typed = withChange(withPlace(typed, "break"), `p${MAX_PLACES}`, { breakTypeId: "ads" });
    expect(clockProblems(typed)).toEqual({ places: "A clock has 200 places at most.", byPlace: {} });
  });

  test("the form says whether it differs from the clock; a slot's categories count as a set", () => {
    const typed = typedOf(CLOCK);
    expect(isChanged(CLOCK, { ...typed, name: " Daytime " })).toBe(false);
    expect(isChanged(CLOCK, { ...typed, name: "Evening" })).toBe(true);
    expect(isChanged(CLOCK, withChange(typed, "p2", { categoryIds: ["gold", "hits"] }))).toBe(false);
    expect(isChanged(CLOCK, withChange(typed, "p2", { categoryIds: ["gold"] }))).toBe(true);
    expect(isChanged(CLOCK, withChange(typed, "p3", { at: "30" }))).toBe(false);
    expect(isChanged(CLOCK, withChange(typed, "p3", { at: "31" }))).toBe(true);
    expect(isChanged(CLOCK, withChange(typed, "p3", { starts: "fixed" }))).toBe(true);
    expect(isChanged(CLOCK, withMove(typed, "p1", 1))).toBe(true);
    expect(isChanged(CLOCK, withoutPlace(typed, "p1"))).toBe(true);
    expect(isChanged(CLOCK, withPlace(typed, "break"))).toBe(true);
    // A place that cannot be read is a change: the form no longer says what the clock does.
    expect(isChanged(CLOCK, withChange(typed, "p3", { at: "" }))).toBe(true);
  });
});

const item = (more: Partial<LibraryItem> = {}): LibraryItem => ({
  id: "itm",
  kind: "jingle",
  title: "Top of the hour",
  artists: [{ id: "art", name: "The Tidelines" }],
  categoryIds: [],
  attributes: {},
  year: null,
  album: null,
  code: null,
  dayPartId: null,
  cues: null,
  lengthMs: 8 * SECOND,
  audio: {
    id: "aud",
    bytes: 1000,
    analysed: true,
    durationMs: 8 * SECOND,
    loudnessLufs: -16,
    format: null,
    faults: [],
  },
  sourcePath: null,
  archived: false,
  createdAt: "2026-12-07T08:00:00.000Z",
  updatedAt: "2026-12-07T08:00:00.000Z",
  ...more,
});

describe("the hour as the form's clock would lie", () => {
  test("an item from the library is named as the programme names the ones a clock has", () => {
    expect(namedOf(item({ audio: null, lengthMs: null }))).toMatchObject({ lengthMs: null, problem: "no_audio" });
    expect(namedOf(item())).toEqual({
      title: "Top of the hour",
      kind: "jingle",
      artists: ["The Tidelines"],
      lengthMs: 8 * SECOND,
      problem: null,
    });
  });

  test("the pools the page does not know yet are named once each, by their key", () => {
    let typed = typedOf(CLOCK);
    expect(uncountedPools(typed, NAMES.pools)).toEqual([]);
    typed = withChange(withPlace(typed, "category"), "p4", { categoryIds: ["hits"] });
    typed = withChange(withPlace(typed, "category"), "p5", { categoryIds: ["hits"] });
    typed = withChange(withPlace(typed, "category"), "p6", { categoryIds: ["rock", "gold"] });
    // Nothing chosen yet, and more than a slot takes: neither is asked for.
    typed = withPlace(typed, "category");
    typed = withChange(withPlace(typed, "category"), "p8", {
      categoryIds: Array.from({ length: MAX_SLOT_CATEGORIES + 1 }, (_, index) => `cat${index}`),
    });
    expect(uncountedPools(typed, NAMES.pools)).toEqual(["hits", "gold rock"]);
    expect(uncountedPools(typed, { ...NAMES.pools, hits: { items: 3, typicalMs: null, kind: null } })).toEqual([
      "gold rock",
    ]);
  });

  test("what the form brought in is named beside what the programme names", () => {
    const names = namesWith(NAMES, {
      categories: [
        { id: "rock", name: "Rock" },
        { id: "hits", name: "Hits of now" },
      ],
      items: { itm: namedOf(item()) },
      pools: { rock: { items: 9, typicalMs: 5 * MINUTE, kind: "song" } },
    });
    expect(names.categories).toEqual({ hits: { name: "Hits of now" }, gold: { name: "Gold" }, rock: { name: "Rock" } });
    expect(Object.keys(names.items)).toEqual(["signal", "itm"]);
    expect(Object.keys(names.pools)).toEqual([poolKey(["hits", "gold"]), "rock"]);
    expect(names.feeds).toBe(NAMES.feeds);
    expect(names.breakTypes).toBe(NAMES.breakTypes);
  });

  test("the sketch lays out the places that are chosen, and leaves the others out", () => {
    let typed = typedOf(CLOCK);
    const whole = sketchOf(typed, NAMES);
    expect(whole.clock.elements).toEqual(ELEMENTS);
    expect(whole.rows.map((row) => [row.place, row.title, row.offsetMs])).toEqual([
      [1, "News", 0],
      [2, "After the news", 3 * MINUTE],
      [3, "Pick from Gold or Hits", 5 * MINUTE],
      // A soft start waits for what plays at its time to end.
      [4, "Time signal", 9 * MINUTE],
    ]);
    expect([...whole.byPlace.keys()]).toEqual(["p0", "p1", "p2", "p3"]);
    expect(whole.byPlace.get("p2")).toBe(whole.rows[2]);

    // A slot with nothing chosen yet is not there; what follows it moves up.
    typed = withMove(withPlace(typed, "category"), "p4", -1);
    typed = withMove(typed, "p4", -1);
    typed = withMove(typed, "p4", -1);
    expect(typed.places.map((one) => one.key)).toEqual(["p0", "p4", "p1", "p2", "p3"]);
    const partly = sketchOf(typed, NAMES);
    expect(partly.rows.map((row) => row.title)).toEqual(whole.rows.map((row) => row.title));
    // Every row keeps the number its place has in the form: what is said of "place 3" is the form's third.
    expect(partly.rows.map((row) => row.place)).toEqual([1, 3, 4, 5]);
    expect(partly.byPlace.get("p4")).toBeUndefined();
    expect(partly.byPlace.get("p1")?.offsetMs).toBe(3 * MINUTE);

    // Chosen, but nothing says yet what it picks from: still not there, and not a slot with nothing to pick.
    typed = withChange(typed, "p4", { categoryIds: ["rock"] });
    expect(sketchOf(typed, NAMES).rows.map((row) => row.place)).toEqual([1, 3, 4, 5]);
    expect(bodyOf(typed, false).elements).toHaveLength(5);

    // Once its pool is known it takes its time.
    const names = namesWith(NAMES, {
      categories: [{ id: "rock", name: "Rock" }],
      items: {},
      pools: { rock: { items: 9, typicalMs: 5 * MINUTE, kind: "song" } },
    });
    const filled = sketchOf(typed, names);
    expect(filled.byPlace.get("p4")).toMatchObject({ place: 2, title: "Pick from Rock", offsetMs: 3 * MINUTE });
    expect(filled.byPlace.get("p1")?.offsetMs).toBe(8 * MINUTE);
  });
});

const programme = (hours: (string | null)[]): Pick<Programme, "week" | "dayTemplates"> => ({
  dayTemplates: [{ id: "day", name: "Weekday", hours }],
  week: ["day", "day", null, null, null, null, null],
});
const always = Array.from({ length: 24 }, () => "clk");
const never = Array.from({ length: 24 }, () => null);

/** A category as the tree of the library lists it. */
const treeRow = (id: string, name: string, depth: number) => ({ category: { id, name }, depth });

describe("the words of the form", () => {
  test("a category is said with what it lies under, in the order of the tree", () => {
    expect(
      categoryChoices([
        treeRow("m", "Music", 0),
        treeRow("g", "Gold", 1),
        treeRow("e", "Eighties", 2),
        treeRow("h", "Hits", 1),
        treeRow("s", "Station sound", 0),
        treeRow("h2", "Hits", 1),
      ]),
    ).toEqual([
      { id: "m", name: "Music" },
      { id: "g", name: "Music / Gold" },
      { id: "e", name: "Music / Gold / Eighties" },
      { id: "h", name: "Music / Hits" },
      { id: "s", name: "Station sound" },
      { id: "h2", name: "Station sound / Hits" },
    ]);
    expect(categoryChoices([])).toEqual([]);
  });

  test("feeds and break types are offered by name; one put away or gone stays only where a place has it", () => {
    const feeds = {
      w: { name: "Weather", archived: false },
      n: { name: "News", archived: false },
      t: { name: "Traffic", archived: true },
    };
    expect(choicesOf(feeds, null, "A feed that is gone")).toEqual([
      { id: "n", name: "News" },
      { id: "w", name: "Weather" },
    ]);
    expect(choicesOf(feeds, "t", "A feed that is gone")).toEqual([
      { id: "n", name: "News" },
      { id: "t", name: "Traffic (put away)" },
      { id: "w", name: "Weather" },
    ]);
    expect(choicesOf(feeds, "x", "A feed that is gone")).toEqual([
      { id: "x", name: "A feed that is gone" },
      { id: "n", name: "News" },
      { id: "w", name: "Weather" },
    ]);
  });

  test("a kind of place says what the station lacks for it", () => {
    const empty = { feeds: {}, breakTypes: {} };
    expect(nothingToChoose("category", empty, 0)).toBe(
      "The library has no categories yet: a slot picks from the items of one.",
    );
    expect(nothingToChoose("category", empty, 3)).toBeNull();
    expect(nothingToChoose("item", empty, 0)).toBeNull();
    expect(nothingToChoose("bulletin", empty, 3)).toBe("This station has no feeds yet.");
    expect(nothingToChoose("break", empty, 3)).toBe("This station has no kinds of break yet.");
    const news = { name: "News", kind: "news" as const, lengthMs: 0 };
    expect(nothingToChoose("bulletin", { feeds: { n: { ...news, archived: false } }, breakTypes: {} }, 0)).toBeNull();
    // One that is put away is nothing to choose.
    expect(nothingToChoose("bulletin", { feeds: { n: { ...news, archived: true } }, breakTypes: {} }, 0)).toBe(
      "This station has no feeds yet.",
    );
  });

  test("how a place starts, what a time means, and what the button says", () => {
    expect(STARTS_CHOICES.map((choice) => choice.value)).toEqual(["follow", "fixed", "soft"]);
    expect(startsOf("soft")).toBe("soft");
    expect(startsOf("later")).toBeNull();
    expect(atHint("follow")).toBeUndefined();
    expect(atHint("fixed")).toBe("Past the hour, to the second: what still plays then is cut.");
    expect(atHint("soft")).toBe("Past the hour: what plays then plays out first.");
    expect(KIND_ORDER.map((kind) => KIND_WORDS[kind].add)).toEqual(["A slot", "An item", "A bulletin", "A break"]);
    expect([saveWords(true, false), saveWords(true, true), saveWords(false, false), saveWords(false, true)]).toEqual([
      "Make the clock",
      "Making the clock…",
      "Save",
      "Saving…",
    ]);
    // What the API holds against the name is said at the name; anything else is not the name's to say.
    expect(nameRefused(new ApiError(409, "name_taken", "This name is in use already at this station."))).toBe(
      "This name is in use already at this station.",
    );
    expect(
      nameRefused(
        new ApiError(400, "invalid_request", "The request is not valid.", [
          { path: "name", message: "Needs at least one letter or digit." },
        ]),
      ),
    ).toBe("Needs at least one letter or digit.");
    expect(
      nameRefused(
        new ApiError(400, "invalid_request", "The request is not valid.", [
          { path: "", message: "Names something that does not exist at this station." },
        ]),
      ),
    ).toBeUndefined();
    expect(nameRefused(new Error("no"))).toBeUndefined();
  });

  test("a change that shows while our own save is under way is ours, not somebody else's", () => {
    // The page reads the station again before a save is called done: that reading shows our change.
    expect(byAnother("pending")).toBe(false);
    expect(byAnother("success")).toBe(false);
    expect(byAnother("idle")).toBe(true);
    expect(byAnother("error")).toBe(true);
  });
});

describe("putting a clock away", () => {
  test("saving a clock says what it does to the hours", () => {
    expect(savingWords(CLOCK, programme(always))).toBe(
      "The week plays this clock in 48 hours. Hours that are planned already keep their plan; what is generated from now on follows the clock as it is saved.",
    );
    expect(savingWords(CLOCK, programme(never))).toBe(
      "No day of the week plays this clock, so no hour changes with it.",
    );
  });

  test("what is asked says how much of the week still plays it", () => {
    expect(awayWords(CLOCK, programme(always))).toEqual({
      question: 'Put "Daytime" away?',
      said: "The week still plays it in 48 hours: those are generated with it until their days name another clock. Hours that are planned keep their plan.",
      yes: "Put it away",
      doing: "Putting it away…",
    });
    expect(awayWords(CLOCK, programme(never)).said).toBe(
      "No day of the week plays it. Hours that were planned with it keep their plan.",
    );
    expect(awayWords({ ...CLOCK, archived: true }, programme(always))).toEqual({
      question: 'Bring "Daytime" back?',
      said: "It stands among the station's clocks again, for a day to name.",
      yes: "Bring it back",
      doing: "Bringing it back…",
    });
  });
});
