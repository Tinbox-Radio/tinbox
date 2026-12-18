import { describe, expect, test } from "bun:test";
import type { BreakType } from "../api/programme.ts";
import {
  awayTypeWords,
  blankBreakType,
  breakTypeChange,
  breakTypeProblems,
  breakTypeSaving,
  hasBreakTypeProblems,
  limitNote,
  newBreakTypeOf,
  positionChoices,
  spanOf,
  tuneNote,
  tuneOf,
  typedBreakTypeOf,
  typeSaveWords,
  withPosition,
  type TypedBreakType,
} from "./break-type-form-words.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const type = (more: Partial<BreakType> = {}): BreakType => ({
  name: "After the news",
  expectedMs: 2 * MINUTE,
  lengthMs: 2 * MINUTE + 4 * SECOND,
  maxSpots: 6,
  maxMs: 3 * MINUTE,
  positions: ["first", "last"],
  opensWith: { itemId: "itm_open", title: "Ads open", lengthMs: 4 * SECOND, problem: null },
  closesWith: null,
  adSourceId: null,
  archived: false,
  ...more,
});

const typed = (more: Partial<TypedBreakType> = {}): TypedBreakType => ({ ...typedBreakTypeOf(type()), ...more });

describe("a length as it is typed", () => {
  test("minutes and seconds, or minutes alone, up to an hour", () => {
    expect(spanOf("2:30")).toBe(150 * SECOND);
    expect(spanOf(" 0:45 ")).toBe(45 * SECOND);
    expect(spanOf("3")).toBe(3 * MINUTE);
    expect(spanOf("0")).toBe(0);
    expect(spanOf("60:00")).toBe(60 * MINUTE);
    expect(spanOf("60")).toBe(60 * MINUTE);
  });

  test("nothing else is a length", () => {
    for (const wrong of ["", "two", "2:5", "2:60", "60:01", "61", "1:02:03", "-1", "2.5", "2,5", "2m"]) {
      expect(spanOf(wrong)).toBeNull();
    }
  });
});

describe("a break type as a form", () => {
  test("a new one starts empty, with every place a rule may ask for", () => {
    expect(blankBreakType()).toEqual({
      name: "",
      usual: "",
      mostSpots: "",
      mostTime: "",
      opens: null,
      closes: null,
      positions: ["first", "second", "last"],
    });
    expect(positionChoices("en").map((choice) => choice.name)).toEqual(["First", "Second", "Last"]);
  });

  test("opens with what the type says, in the words the page shows", () => {
    expect(typedBreakTypeOf(type())).toEqual({
      name: "After the news",
      usual: "2:00",
      mostSpots: "6",
      mostTime: "3:00",
      opens: { itemId: "itm_open", title: "Ads open", artists: [], kind: null, lengthMs: 4 * SECOND, problem: null },
      closes: null,
      positions: ["first", "last"],
    });
    expect(typedBreakTypeOf(type({ maxSpots: null, maxMs: null })).mostSpots).toBe("");
    expect(typedBreakTypeOf(type({ maxSpots: null, maxMs: null })).mostTime).toBe("");
  });

  test("an item of the library becomes a tune with what the picker shows of it, and why it would not play", () => {
    const tune = tuneOf({
      id: "itm_close",
      title: "Ads close",
      kind: "jingle",
      artists: [{ id: "art_1", name: "The Tidelines" }],
      lengthMs: 3 * SECOND,
      archived: false,
      audio: null,
    });
    expect(tune).toEqual({
      itemId: "itm_close",
      title: "Ads close",
      artists: ["The Tidelines"],
      kind: "jingle",
      lengthMs: 3000,
      problem: "no_audio",
    });
    expect(tuneNote(tune)).toBe(
      "It will not play as it is: no audio is stored for it. An ad break then plays without it.",
    );
    expect(tuneNote(typedBreakTypeOf(type()).opens)).toBeNull();
    expect(tuneNote(null)).toBeNull();
    // What the programme says of a saved tune is said in the form that opens on it.
    const saved = type({ closesWith: { itemId: "itm_close", title: "Ads close", lengthMs: 0, problem: "archived" } });
    expect(tuneNote(typedBreakTypeOf(saved).closes)).toBe(
      "It will not play as it is: it is archived in the library. An ad break then plays without it.",
    );
  });

  test("what is missing or cannot be read is said at its field", () => {
    expect(breakTypeProblems(typed(), "en")).toEqual({});
    expect(hasBreakTypeProblems({})).toBe(false);
    expect(breakTypeProblems(blankBreakType(), "en")).toEqual({
      name: "Give the break type a name.",
      usual: "Give a length as minutes and seconds, such as 2:00, or minutes alone. At most an hour.",
    });
    expect(breakTypeProblems(typed({ name: "x".repeat(121) }), "en")).toEqual({
      name: "A name has at most 120 signs.",
    });
    const spots = "Give a whole number from 1 to 100, or leave it empty for no limit.";
    for (const wrong of ["0", "101", "six", "2.5", "-1"]) {
      expect(breakTypeProblems(typed({ mostSpots: wrong }), "en")).toEqual({ mostSpots: spots });
    }
    expect(breakTypeProblems(typed({ mostSpots: " 100 " }), "en")).toEqual({});
    const time = "Give a length such as 3:00, or leave it empty for no limit. At most an hour.";
    for (const wrong of ["0", "0:00", "long", "61"]) {
      expect(breakTypeProblems(typed({ mostTime: wrong }), "en")).toEqual({ mostTime: time });
    }
    expect(hasBreakTypeProblems(breakTypeProblems(typed({ mostTime: "0" }), "en"))).toBe(true);
    // A usual length of nothing is a length: a break that is planned with its tunes alone.
    expect(breakTypeProblems(typed({ usual: "0" }), "en")).toEqual({});
  });

  test("a break that usually holds more than it may says so, and is still saved", () => {
    expect(limitNote(typed(), "en")).toBeNull();
    expect(limitNote(typed({ usual: "4:00" }), "en")).toBe(
      "Its spots usually take 4:00, which is more than the 3:00 they may: an hour is planned with an ad break that cannot be filled that far.",
    );
    expect(limitNote(typed({ usual: "4:00", mostTime: "" }), "en")).toBeNull();
    expect(limitNote(typed({ usual: "soon" }), "en")).toBeNull();
    expect(breakTypeProblems(typed({ usual: "4:00" }), "en")).toEqual({});
  });

  test("a place is ticked and unticked, and stays in the order of the break", () => {
    expect(withPosition(typed(), "second", true).positions).toEqual(["first", "second", "last"]);
    expect(withPosition(typed(), "first", false).positions).toEqual(["last"]);
    expect(withPosition(typed(), "first", true).positions).toEqual(["first", "last"]);
    // A place this page does not know yet is kept as the type has it.
    expect(withPosition(typed({ positions: ["middle", "last"] }), "first", true).positions).toEqual([
      "first",
      "last",
      "middle",
    ]);
  });

  test("a new break type is sent whole, with null where there is no limit and no tune", () => {
    expect(newBreakTypeOf(blankBreakType())).toBeNull();
    expect(newBreakTypeOf(typed({ name: "  In the hour ", mostSpots: "", mostTime: "", opens: null }))).toEqual({
      name: "In the hour",
      expectedMs: 2 * MINUTE,
      maxSpots: null,
      maxMs: null,
      openItemId: null,
      closeItemId: null,
      positions: ["first", "last"],
    });
    expect(newBreakTypeOf(typed())?.openItemId).toBe("itm_open");
  });

  test("a change sends only what differs; a form that says what the type says sends nothing", () => {
    expect(breakTypeChange(type(), typed())).toBeNull();
    expect(breakTypeChange(type(), typed({ name: " After the news " }))).toBeNull();
    expect(breakTypeChange(type(), typed({ positions: ["last", "first"] }))).toBeNull();
    expect(breakTypeChange(type(), typed({ name: "Top of the hour", mostSpots: "", usual: "1:30" }))).toEqual({
      name: "Top of the hour",
      expectedMs: 90 * SECOND,
      maxSpots: null,
    });
    expect(
      breakTypeChange(
        type(),
        typed({
          mostTime: "2:45",
          opens: null,
          closes: {
            itemId: "itm_close",
            title: "Ads close",
            artists: [],
            kind: "jingle",
            lengthMs: 3 * SECOND,
            problem: null,
          },
          positions: ["first", "second", "last"],
        }),
      ),
    ).toEqual({
      maxMs: 165 * SECOND,
      openItemId: null,
      closeItemId: "itm_close",
      positions: ["first", "second", "last"],
    });
    // While a field cannot be read nothing can be said of the change.
    expect(breakTypeChange(type(), typed({ usual: "soon" }))).toBeNull();
  });

  test("a length that was not touched keeps its milliseconds, however the page rounds it", () => {
    const odd = type({ expectedMs: 90_400, maxMs: 150_600 });
    const opened = typedBreakTypeOf(odd);
    expect([opened.usual, opened.mostTime]).toEqual(["1:30", "2:31"]);
    expect(breakTypeChange(odd, opened)).toBeNull();
    expect(breakTypeChange(odd, { ...opened, usual: "1:31" })).toEqual({ expectedMs: 91 * SECOND });
  });

  test("the buttons say what they do, and saving says what it does to the breaks", () => {
    expect(typeSaveWords(undefined, false, "en")).toBe("Make the break type");
    expect(typeSaveWords(undefined, true, "en")).toBe("Making the break type…");
    expect(typeSaveWords(type(), false, "en")).toBe("Save");
    expect(typeSaveWords(type(), true, "en")).toBe("Saving…");
    expect(breakTypeSaving("en")).toBe(
      "Saving plans the campaigns again from today on, so the ad breaks to come follow what stands here. Hours that have started stay as they are.",
    );
  });

  test("putting a break type away says what becomes of its breaks", () => {
    expect(awayTypeWords(type(), 0, "en")).toEqual({
      question: 'Archive "After the news"?',
      said: "No clock of the week has an ad break of it. No campaign is planned into it while it is archived.",
      yes: "Archive it",
      doing: "Archiving it…",
    });
    expect(awayTypeWords(type(), 168, "en").said).toBe(
      "The week has 168 ad breaks of it. They stay in their clocks, but no campaign is planned into them while it is archived: they play nothing.",
    );
    expect(awayTypeWords(type(), 1, "en").said).toStartWith("The week has 1 ad break of it.");
    // What another planner fills goes on being filled: only the clocks are no longer offered it.
    expect(awayTypeWords(type({ adSourceId: "src_1" }), 24, "en").said).toBe(
      "Another planner fills its ad breaks and goes on doing so. A clock that does not have it is no longer offered it.",
    );
    expect(awayTypeWords(type({ archived: true }), 24, "en")).toEqual({
      question: 'Bring "After the news" back?',
      said: "Campaigns are planned into its ad breaks again, from today on.",
      yes: "Bring it back",
      doing: "Bringing it back…",
    });
    expect(awayTypeWords(type({ archived: true, adSourceId: "src_1" }), 24, "en").said).toBe(
      "It stands among the station's break types again, for a clock to name.",
    );
  });
});
