import { describe, expect, test } from "bun:test";
import type { Trail, TrailEntry } from "../api/trail.ts";
import {
  MOST_CHANGES,
  RECORD_TITLES,
  SAID_ACTIONS,
  TRAIL_KINDS,
  TRAIL_PAGE,
  changesOf,
  everyoneOf,
  everythingOf,
  isKept,
  keptWords,
  kindChoices,
  labelOf,
  moreWords,
  narrowWords,
  nothingWords,
  shownWords,
  thingSaid,
  trailAddressOf,
  trailAsk,
  trailAskedOf,
  trailMoment,
  valueWords,
  whatWords,
  whereWords,
  whoWords,
  type Telling,
  type TrailAddress,
  type TrailAsked,
} from "./trail-words.ts";

const ZONE = "Europe/Brussels";
const DUNE = "stn_01jeh3q0v4k8m2n6p9r1s5t7w0";
const NOOR = "usr_01jeh3q0v4k8m2n6p9r1s5t7w1";
const RACK = "box_01jeh3q0v4k8m2n6p9r1s5t7w2";
const BOATS = "itm_01jeh3q0v4k8m2n6p9r1s5t7w3";
const KITES = "itm_01jeh3q0v4k8m2n6p9r1s5t7w4";
const DAYTIME = "clk_01jeh3q0v4k8m2n6p9r1s5t7w5";
const NIGHT = "clk_01jeh3q0v4k8m2n6p9r1s5t7w6";
const NEWS = "fed_01jeh3q0v4k8m2n6p9r1s5t7w7";
const LUNA = "adv_01jeh3q0v4k8m2n6p9r1s5t7w8";
const GONE = "itm_01jeh3q0v4k8m2n6p9r1s5t7w9";
const AN_HOUR = "shr_01jeh3q0v4k8m2n6p9r1s5t7wa";

const TELLING: Telling = {
  timeZone: ZONE,
  names: {
    [DUNE]: "Radio Dune",
    [NOOR]: "noor",
    [RACK]: "Rack at the mast",
    [BOATS]: "Paper Boats",
    [KITES]: "Glass Kites",
    [DAYTIME]: "Daytime",
    [NIGHT]: "Night",
    [NEWS]: "News",
    [LUNA]: "Café Luna",
  },
};

const entry = (action: string, over: Partial<TrailEntry> = {}): TrailEntry => ({
  id: "412",
  at: "2026-12-10T14:58:07.000Z",
  stationId: DUNE,
  actorKind: "user",
  actorId: NOOR,
  actorName: "noor",
  action,
  entityType: action.split(".")[0] ?? "",
  entityId: DAYTIME,
  entityName: null,
  before: null,
  after: null,
  ...over,
});

const what = (action: string, over: Partial<TrailEntry> = {}): string => whatWords(entry(action, over), TELLING);

const NOTHING_ASKED: TrailAsked = { all: false, kind: null, by: null, thing: null, before: null };

const said = (value: unknown, key = "value"): string => valueWords(value, key, TELLING);

const changes = (over: Partial<TrailEntry>, action = "clock.update") => changesOf(entry(action, over), TELLING);

const trail = (entries: TrailEntry[], next: string | null = null): Trail => ({ entries, names: TELLING.names, next });

describe("what an address asks of the trail", () => {
  test("the plain page asks for the station's newest changes", () => {
    expect(trailAskedOf({}, false)).toEqual(NOTHING_ASKED);
    expect(trailAddressOf(NOTHING_ASKED)).toEqual({});
    expect(trailAsk(NOTHING_ASKED)).toEqual({ limit: TRAIL_PAGE });
    expect(isKept(NOTHING_ASKED)).toBe(false);
  });

  test("everything an address can say is read, and written back the same", () => {
    const search: TrailAddress = { of: "organisation", kind: "people", by: NOOR, thing: "2026-12-25", before: 412 };
    const asked = trailAskedOf(search, true);
    expect(asked).toEqual({ all: true, kind: "people", by: NOOR, thing: "2026-12-25", before: "412" });
    expect(trailAddressOf(asked)).toEqual(search);
    expect(trailAsk(asked)).toEqual({
      limit: TRAIL_PAGE,
      entityType: ["member", "invitation", "org"],
      entityId: "2026-12-25",
      actorId: NOOR,
      before: "412",
    });
    expect(isKept(asked)).toBe(true);
  });

  test("the whole organisation is asked only by its owners", () => {
    expect(trailAskedOf({ of: "organisation" }, false).all).toBe(false);
    expect(trailAskedOf({ of: "organisation" }, true).all).toBe(true);
    expect(trailAskedOf({ of: "everything" }, true).all).toBe(false);
  });

  test("a station's trail is not kept to what the stations share", () => {
    expect(kindChoices(false).map((kind) => kind.id)).toEqual([
      "programme",
      "schedule",
      "bulletins",
      "ads",
      "boxes",
      "watch",
      "station",
    ]);
    expect(kindChoices(true)).toEqual([...TRAIL_KINDS]);
    expect(trailAskedOf({ kind: "library" }, false).kind).toBeNull();
    expect(trailAskedOf({ kind: "library" }, true).kind).toBeNull();
    expect(trailAskedOf({ of: "organisation", kind: "library" }, true).kind).toBe("library");
    expect(trailAskedOf({ kind: "schedule" }, false).kind).toBe("schedule");
  });

  test("what the trail cannot be asked is left out", () => {
    expect(trailAskedOf({ kind: "nonsense", by: "a b", thing: "x/y", before: "0" }, true)).toEqual(NOTHING_ASKED);
    expect(trailAskedOf({ kind: 7, by: {}, thing: ["a"], before: -3 }, true)).toEqual(NOTHING_ASKED);
    expect(trailAskedOf({ before: "12abc" }, true).before).toBeNull();
    expect(trailAskedOf({ before: 1.5 }, true).before).toBeNull();
    // More digits than an entry's number can have.
    expect(trailAskedOf({ before: "1234567890123456789" }, true).before).toBeNull();
    expect(trailAskedOf({ by: "x".repeat(65) }, true).by).toBeNull();
    // An id that is all digits arrives as a number.
    expect(trailAskedOf({ by: 20261210, thing: 7 }, false)).toEqual({ ...NOTHING_ASKED, by: "20261210", thing: "7" });
  });

  test("no kind names a type twice, and every kind has a name of its own", () => {
    const types = TRAIL_KINDS.flatMap((kind) => kind.types);
    expect(new Set(types).size).toBe(types.length);
    expect(new Set(TRAIL_KINDS.map((kind) => kind.id)).size).toBe(TRAIL_KINDS.length);
    expect(new Set(TRAIL_KINDS.map((kind) => kind.label)).size).toBe(TRAIL_KINDS.length);
    // The API takes twelve kinds of thing at most.
    for (const kind of TRAIL_KINDS) expect(kind.types.length).toBeLessThanOrEqual(12);
  });

  test("the ways back leave out what they say", () => {
    const asked: TrailAsked = { all: true, kind: "people", by: NOOR, thing: DAYTIME, before: "412" };
    expect(everyoneOf(asked)).toEqual({ all: true, kind: "people", by: null, thing: null, before: null });
    expect(everythingOf(asked)).toEqual({ ...NOTHING_ASKED, all: true });
  });
});

describe("who made a change", () => {
  test("a person by their name, a box as a box, a job as Tinbox", () => {
    expect(whoWords(entry("clock.update"))).toBe("noor");
    expect(whoWords(entry("box.enrol", { actorKind: "box", actorName: "Rack at the mast" }))).toBe(
      "The box “Rack at the mast”",
    );
    expect(whoWords(entry("org.create", { actorKind: "system", actorName: null }))).toBe("Tinbox");
  });

  test("who is gone is said to be gone", () => {
    expect(whoWords(entry("clock.update", { actorName: null }))).toBe("Somebody who has left");
    expect(whoWords(entry("box.enrol", { actorKind: "box", actorName: null }))).toBe("A box that is gone");
  });
});

describe("what was done", () => {
  test("a thing is made, changed and removed by its name", () => {
    expect(what("clock.create", { entityName: "Morning" })).toBe("Made the clock “Morning”");
    expect(what("clock.update", { entityName: "Morning" })).toBe("Changed the clock “Morning”");
    expect(what("clock.delete", { entityName: "Morning" })).toBe("Removed the clock “Morning”");
    expect(what("category.remove", { entityName: "Gold" })).toBe("Removed the category “Gold”");
    expect(what("advertiser.create", { entityName: "Café Luna" })).toBe("Added the advertiser “Café Luna”");
    expect(what("campaign.create", { entityName: "Winter menu" })).toBe("Booked the campaign “Winter menu”");
  });

  test("a thing without a name is still said, with the right article", () => {
    expect(what("clock.update")).toBe("Changed a clock");
    expect(what("advertiser.update")).toBe("Changed an advertiser");
    expect(what("item.create")).toBe("Added an item to the library");
  });

  test("putting away, bringing back and another name are said as what they are", () => {
    const named = { entityName: "Morning" };
    expect(what("clock.update", { ...named, before: { archived: false }, after: { archived: true } })).toBe(
      "Archived the clock “Morning”",
    );
    expect(what("clock.update", { ...named, before: { archived: true }, after: { archived: false } })).toBe(
      "Brought the clock “Morning” back",
    );
    expect(what("clock.update", { ...named, before: { name: "Daytime" }, after: { name: "Morning" } })).toBe(
      "Renamed the clock “Daytime” to “Morning”",
    );
    expect(
      what("item.update", {
        entityName: "Glass Kites",
        before: { title: "Glass Kite" },
        after: { title: "Glass Kites" },
      }),
    ).toBe("Renamed the item “Glass Kite” to “Glass Kites”");
    // The same name on both sides is no renaming.
    expect(what("clock.update", { ...named, before: { name: "Morning" }, after: { name: "Morning" } })).toBe(
      "Changed the clock “Morning”",
    );
  });

  test("the schedule: generated, an item replaced, locked, moved, added and taken out", () => {
    expect(what("schedule.generate", { after: { from: "2026-12-14", days: 2, generated: 39 } })).toBe(
      "Generated the schedule of 2 days from Mon 14 Dec 2026",
    );
    expect(what("schedule.generate", { after: { from: "2026-12-14", days: 1 } })).toBe(
      "Generated the schedule of Mon 14 Dec 2026",
    );
    expect(what("schedule.generate")).toBe("Generated the schedule");
    expect(what("schedule_hour.regenerate", { entityId: AN_HOUR })).toBe("Generated an hour of the schedule again");
    const placed = { itemId: BOATS, position: 3, locked: false };
    expect(what("schedule_entry.update", { before: placed, after: { ...placed, itemId: KITES, locked: true } })).toBe(
      "Replaced “Paper Boats” with “Glass Kites” in the schedule",
    );
    expect(what("schedule_entry.update", { before: placed, after: { ...placed, locked: true } })).toBe(
      "Locked “Paper Boats” in the schedule",
    );
    expect(what("schedule_entry.update", { before: { ...placed, locked: true }, after: placed })).toBe(
      "Unlocked “Paper Boats” in the schedule",
    );
    expect(what("schedule_entry.update", { before: placed, after: { ...placed, position: 5, locked: true } })).toBe(
      "Moved “Paper Boats” in its hour of the schedule",
    );
    expect(what("schedule_entry.create", { after: placed })).toBe("Added “Paper Boats” to an hour of the schedule");
    expect(what("schedule_entry.delete", { before: placed })).toBe("Took “Paper Boats” out of an hour of the schedule");
    // An item the library does not have any more has no title to go by.
    expect(what("schedule_entry.delete", { before: { ...placed, itemId: GONE } })).toBe(
      "Took an item out of an hour of the schedule",
    );
  });

  test("a spot in a break: put in, moved, locked and taken out, with the hour of the break", () => {
    const placed = { itemId: BOATS, hourStartsAt: "2026-12-14T09:00:00.000Z", position: 0, ordinal: 0, locked: true };
    const there = "an ad break of the hour of Mon 14 Dec 2026 at 10:00";
    expect(what("ad_placement.create", { after: placed })).toBe(`Put the spot “Paper Boats” in ${there}`);
    expect(what("ad_placement.delete", { before: placed })).toBe(`Took the spot “Paper Boats” out of ${there}`);
    expect(what("ad_placement.update", { before: placed, after: { ...placed, position: 2 } })).toBe(
      `Moved the spot “Paper Boats” to ${there}`,
    );
    expect(what("ad_placement.update", { before: { ...placed, locked: false }, after: placed })).toBe(
      `Locked the spot “Paper Boats” in ${there}`,
    );
    expect(what("ad_placement.update", { before: placed, after: placed })).toBe(
      `Changed the spot “Paper Boats” in ${there}`,
    );
    expect(what("ad_placement.create", { after: { itemId: GONE } })).toBe("Put a spot in an ad break");
  });

  test("a box: on air, standing by, renamed, a new code, shut out, enrolled", () => {
    const box = { entityId: RACK, entityName: "Rack at the mast" };
    expect(what("box.create", box)).toBe("Added the box “Rack at the mast”");
    expect(what("box.update", { ...box, before: { role: "standby" }, after: { role: "on_air" } })).toBe(
      "Put the box “Rack at the mast” on air",
    );
    expect(what("box.update", { ...box, before: { role: "on_air" }, after: { role: "standby" } })).toBe(
      "Made the box “Rack at the mast” stand by",
    );
    expect(
      what("box.update", {
        ...box,
        before: { name: "Rack", role: "on_air" },
        after: { name: "Rack at the mast", role: "on_air" },
      }),
    ).toBe("Renamed the box “Rack” to “Rack at the mast”");
    expect(what("box.code", box)).toBe("Gave the box “Rack at the mast” a new code");
    expect(what("box.system", { ...box, after: { version: "20261218.ab12cd3" } })).toBe(
      "Had the box “Rack at the mast” take the system 20261218.ab12cd3 now",
    );
    expect(what("box.revoke", box)).toBe("Took away the access of the box “Rack at the mast”");
    expect(what("box.enrol", box)).toBe("Was enrolled by a machine with its code");
  });

  test("people: who joined, whose standing changed, who was removed and who was invited", () => {
    expect(what("member.join", { entityId: NOOR, entityName: "noor" })).toBe("Joined the organisation");
    expect(what("member.update", { entityId: NOOR, entityName: "noor" })).toBe("Changed what noor may do");
    expect(what("member.remove", { entityId: NOOR, entityName: "ines" })).toBe("Removed ines from the organisation");
    expect(what("member.remove", { entityId: NOOR })).toBe("Removed somebody who has left from the organisation");
    expect(what("invitation.create", { entityName: "ines@tide.test" })).toBe("Invited ines@tide.test");
    expect(what("invitation.revoke", { entityName: "ines@tide.test" })).toBe(
      "Took back the invitation of ines@tide.test",
    );
  });

  test("a campaign is cancelled and started again, a spot is a client's", () => {
    const winter = { entityName: "Winter menu" };
    expect(
      what("campaign.update", {
        ...winter,
        before: { cancelledAt: null },
        after: { cancelledAt: "2026-12-10T10:00:00.000Z" },
      }),
    ).toBe("Cancelled the campaign “Winter menu”");
    expect(
      what("campaign.update", {
        ...winter,
        before: { cancelledAt: "2026-12-10T10:00:00.000Z" },
        after: { cancelledAt: null },
      }),
    ).toBe("Started the campaign “Winter menu” again");
    expect(what("campaign.update", { ...winter, before: { notes: null }, after: { notes: "Twice a day" } })).toBe(
      "Changed the campaign “Winter menu”",
    );
    const spot = { entityId: BOATS, entityName: "Paper Boats" };
    expect(what("spot.update", { ...spot, after: { advertiserId: LUNA } })).toBe(
      "Made the item “Paper Boats” a spot of “Café Luna”",
    );
    expect(what("spot.update", { ...spot, before: { advertiserId: GONE }, after: { advertiserId: LUNA } })).toBe(
      "Gave the spot “Paper Boats” to “Café Luna”",
    );
    expect(
      what("spot.update", {
        ...spot,
        before: { advertiserId: LUNA, voice: null },
        after: { advertiserId: LUNA, voice: "Ada" },
      }),
    ).toBe("Changed the spot “Paper Boats”");
    expect(what("spot.delete", spot)).toBe("Took the spot “Paper Boats” away from its advertiser");
  });

  test("days, bulletins and an ad source's file go by their day or their feed", () => {
    expect(what("special_day.update", { entityId: "2026-12-25" })).toBe("Set what plays on Fri 25 Dec 2026");
    expect(what("special_day.delete", { entityId: "2026-12-25" })).toBe("Took out the special day Fri 25 Dec 2026");
    expect(what("special_day.update", { entityId: "nonsense" })).toBe("Set what plays on a special day");
    expect(what("feed_edition.upload", { after: { feedId: NEWS } })).toBe("Uploaded a bulletin for the feed “News”");
    expect(what("feed_edition.upload", { after: { feedId: GONE } })).toBe("Uploaded a bulletin");
    expect(what("ad_source_day.receive", { entityId: "ads_01jeh3q0v4k8m2n6p9r1s5t7wb:2026-12-14" })).toBe(
      "Took in an ad source's file for Mon 14 Dec 2026",
    );
    expect(what("ad_source_day.receive", { entityId: "nonsense" })).toBe("Took in an ad source's file for a day");
  });

  test("a change this page has no words for is still said to be one", () => {
    expect(what("jingle_pack.shuffle")).toBe("Made a change (jingle_pack.shuffle)");
  });

  test("every action with words of its own says a sentence, whatever its record holds", () => {
    expect(SAID_ACTIONS.length).toBeGreaterThan(70);
    for (const action of SAID_ACTIONS) {
      for (const over of [
        {},
        { entityName: "Morning" },
        { before: 7, after: "x" },
        { before: [], after: { a: [1] } },
      ]) {
        const sentence = what(action, over);
        expect(sentence).toMatch(/^[A-Z]/);
        expect(sentence).not.toContain("undefined");
        expect(sentence).not.toContain("null");
        expect(sentence).not.toContain(action);
      }
    }
  });
});

describe("a recorded value in words", () => {
  test("nothing, yes and no, numbers with their unit", () => {
    expect(said(null)).toBe("none");
    expect(said(undefined)).toBe("none");
    expect(said("")).toBe("none");
    expect(said([])).toBe("none");
    expect(said({})).toBe("none");
    expect(said(true)).toBe("yes");
    expect(said(false)).toBe("no");
    expect(said(3)).toBe("3");
    expect(said(180_000, "expectedMs")).toBe("3:00");
    expect(said(120, "titleSeparationMin")).toBe("120 min");
    expect(said(30, "pollEveryS")).toBe("30 s");
    expect(said(10, "rotationSpreadPct")).toBe("10%");
    // A field that only ends in an s is no count of seconds.
    expect(said(3, "maxSpots")).toBe("3");
  });

  test("an id by what it names now, and one that names nothing any more", () => {
    expect(said(BOATS)).toBe("Paper Boats");
    expect(said(GONE)).toBe("something that is gone");
    // An id of a kind nobody knows by a name stays what it is.
    expect(said(AN_HOUR)).toBe(AN_HOUR);
  });

  test("a moment and a day on the station's clock, a week's hours counted", () => {
    expect(said("2026-12-14T08:00:00.000Z")).toBe("Mon 14 Dec 2026 at 09:00");
    expect(said("2026-12-25")).toBe("Fri 25 Dec 2026");
    expect(said("1".repeat(168))).toBe("every hour of the week");
    expect(said(`${"1".repeat(42)}${"0".repeat(126)}`)).toBe("42 hours of the week");
    expect(said(`1${"0".repeat(167)}`)).toBe("1 hour of the week");
  });

  test("a word of the API's reads as words, a long text is cut", () => {
    expect(said("on_air")).toBe("on air");
    expect(said("max_age")).toBe("max age");
    expect(said("ups-rfc1628")).toBe("ups-rfc1628");
    expect(said("x".repeat(200))).toBe(`${"x".repeat(79)}…`);
  });

  test("a list says what stands in a row once, and counts what it leaves out", () => {
    expect(said([DAYTIME, DAYTIME, DAYTIME, NIGHT])).toBe("Daytime ×3, Night");
    expect(said([2, 2, 2, 2, 2, 4, 4], "playsPerDay")).toBe("2 ×5, 4 ×2");
    expect(said(["first", "last"])).toBe("first, last");
    expect(said([1, 2, 3, 4, 5, 6, 7, 8, 9, 9])).toBe("1, 2, 3, 4, 5, 6, 7 and 3 more");
  });

  test("a small list of records is spelled out, a long one counted", () => {
    expect(said([{ userId: NOOR, minSeverity: "warning" }])).toBe("person noor, told from warning");
    expect(
      said([
        { stationId: DUNE, role: "admin" },
        { stationId: DUNE, role: "programmer" },
      ]),
    ).toBe("station Radio Dune, role admin; station Radio Dune, role programmer");
    expect(said([{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }])).toBe("4 entries");
    expect(said([{ a: 1 }])).toBe("a 1");
  });

  test("a record says its fields, without what is empty or names nothing, and counts the rest", () => {
    expect(said({ kind: "http", address: "https://news.dune.test/now.mp3", username: null })).toBe(
      "kind http, address https://news.dune.test/now.mp3",
    );
    expect(said({ id: AN_HOUR, ruleId: AN_HOUR, voice: false })).toBe("none");
    expect(said({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 })).toBe(
      "a 1, b 2, c 3, d 4, e 5, f 6 and 2 more fields",
    );
    expect(said({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 })).toBe("a 1, b 2, c 3, d 4, e 5, f 6 and 1 more field");
    // What lies deep is counted, not told.
    expect(said({ rule: { weeks: { every: 2, of: 4 } } })).toBe("rule weeks 2 fields");
  });

  test("a field's name in words", () => {
    expect(labelOf("name")).toBe("Name");
    expect(labelOf("archived")).toBe("Archived");
    expect(labelOf("titleSeparationMin")).toBe("Title separation");
    expect(labelOf("fallbackItemId")).toBe("Fallback item");
    expect(labelOf("categoryIds")).toBe("Categories");
    expect(labelOf("break_type")).toBe("Break type");
    expect(labelOf("expectedMs")).toBe("Usual length");
    expect(labelOf("rotationSpreadPct")).toBe("Rotation spread");
    expect(labelOf("pollEveryS")).toBe("Read every");
    expect(labelOf("maxSpots")).toBe("Most spots");
    expect(labelOf("ids")).toBe("Ids");
    // A field named like something every object has is still a field.
    expect(labelOf("constructor")).toBe("Constructor");
    expect(labelOf("toString")).toBe("To string");
  });
});

describe("what exactly is different", () => {
  test("a change lists only the fields that differ, the name first", () => {
    const before = {
      id: DAYTIME,
      name: "Daytime",
      archived: false,
      elements: [1, 2],
      updatedAt: "2026-12-01T10:00:00Z",
    };
    const after = { id: DAYTIME, name: "Morning", archived: true, elements: [1, 2], updatedAt: "2026-12-10T10:00:00Z" };
    expect(changes({ before, after })).toEqual({
      of: "changed",
      changes: [
        { label: "Name", was: "Daytime", is: "Morning" },
        { label: "Archived", was: "no", is: "yes" },
      ],
      more: 0,
    });
    expect(RECORD_TITLES.changed).toBe("What is different");
  });

  test("a field that came or went is one that differs", () => {
    expect(changes({ before: { name: "A" }, after: { name: "A", notes: "Twice a day" } }).changes).toEqual([
      { label: "Notes", was: "none", is: "Twice a day" },
    ]);
    expect(changes({ before: { name: "A", notes: "Twice a day" }, after: { name: "A" } }).changes).toEqual([
      { label: "Notes", was: "Twice a day", is: "none" },
    ]);
  });

  test("what reads the same on both sides is still said to have changed", () => {
    const before = { elements: [{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }] };
    const after = { elements: [{ a: 4 }, { a: 3 }, { a: 2 }, { a: 1 }] };
    expect(changes({ before, after }).changes).toEqual([
      { label: "Places", was: "4 entries", is: "4 entries, changed" },
    ]);
  });

  test("something new lists what it was made with, without what is empty", () => {
    const after = {
      id: DAYTIME,
      name: "Morning",
      archived: false,
      notes: null,
      elements: [],
      kind: "music",
      why: { pool: 3 },
    };
    expect(changes({ after }, "clock.create")).toEqual({
      of: "made",
      changes: [
        { label: "Name", was: null, is: "Morning" },
        { label: "Kind", was: null, is: "music" },
      ],
      more: 0,
    });
  });

  test("something removed lists what it was", () => {
    expect(changes({ before: { name: "Morning", elements: [1] } }, "clock.delete")).toEqual({
      of: "gone",
      changes: [
        { label: "Name", was: "Morning", is: null },
        { label: "Places", was: "1", is: null },
      ],
      more: 0,
    });
  });

  test("an id nobody knows by a name is no difference to a person", () => {
    const before = { itemId: BOATS, ruleId: AN_HOUR, why: { pool: 23 } };
    const after = { itemId: KITES, ruleId: null, why: null };
    expect(changes({ before, after }, "schedule_entry.update").changes).toEqual([
      { label: "Item", was: "Paper Boats", is: "Glass Kites" },
    ]);
    expect(changes({ after: { invitationId: AN_HOUR, role: "member" } }, "member.join").changes).toEqual([
      { label: "Role", was: null, is: "member" },
    ]);
  });

  test("a record that is one value is said whole", () => {
    const told = changes(
      { before: [], after: [{ userId: NOOR, minSeverity: "error" }], entityId: DUNE },
      "alert_recipients.update",
    );
    expect(told).toEqual({
      of: "changed",
      changes: [{ label: "Who is told", was: "none", is: "person noor, told from error" }],
      more: 0,
    });
    expect(changes({ before: 3, after: 4 }).changes).toEqual([{ label: "Value", was: "3", is: "4" }]);
    expect(changes({ before: 3, after: 3 }).of).toBe("nothing");
  });

  test("an entry without a record, or with nothing different, says so", () => {
    expect(changes({}, "schedule_hour.regenerate")).toEqual({ of: "nothing", changes: [], more: 0 });
    expect(changes({ before: { locked: true }, after: { locked: true } }).of).toBe("nothing");
    expect(changes({ before: null, after: {} }).of).toBe("nothing");
    expect(RECORD_TITLES.nothing).toBe("Nothing more is kept of this change");
  });

  test("a long record lists its first differences and counts the rest", () => {
    const fields = Object.fromEntries(
      Array.from({ length: 20 }, (_, at) => [`field${String(at).padStart(2, "0")}`, at]),
    );
    const told = changes({ after: fields }, "clock.create");
    expect(told.changes).toHaveLength(MOST_CHANGES);
    expect(told.more).toBe(20 - MOST_CHANGES);
    expect(told.changes[0]).toEqual({ label: "Field00", was: null, is: "0" });
    expect(moreWords(told.more)).toBe("and 8 more differences");
    expect(moreWords(1)).toBe("and 1 more difference");
    expect(moreWords(0)).toBeNull();
  });
});

describe("the page around the entries", () => {
  test("an entry's moment is told on the station's clock", () => {
    expect(trailMoment(entry("clock.update"), ZONE)).toBe("Thu 10 Dec 2026 at 15:58");
    expect(trailMoment(entry("clock.update"), "Asia/Hong_Kong")).toBe("Thu 10 Dec 2026 at 22:58");
  });

  test("where a change was made, for the whole organisation's trail", () => {
    expect(whereWords(entry("clock.update"), TELLING.names)).toBe("Radio Dune");
    expect(whereWords(entry("item.update", { stationId: null }), TELLING.names)).toBe("The organisation");
    expect(whereWords(entry("clock.update", { stationId: GONE }), TELLING.names)).toBe("A station that is gone");
  });

  test("who, when and where in one line, for a narrow list", () => {
    expect(narrowWords("noor", "Thu 10 Dec 2026 at 15:58", null)).toBe("noor · Thu 10 Dec 2026 at 15:58");
    expect(narrowWords("noor", "Thu 10 Dec 2026 at 15:58", "Radio Dune")).toBe(
      "noor · Thu 10 Dec 2026 at 15:58 · Radio Dune",
    );
  });

  test("what the page is kept to is said in a sentence", () => {
    const one = entry("clock.update", { entityName: "Morning" });
    expect(keptWords(NOTHING_ASKED, trail([one]))).toBeNull();
    expect(keptWords({ by: null, thing: DAYTIME }, trail([one]))).toBe("Only the changes to “Morning”.");
    expect(keptWords({ by: NOOR, thing: null }, trail([one]))).toBe("Only what noor did.");
    expect(keptWords({ by: NOOR, thing: DAYTIME }, trail([one]))).toBe(
      "Only the changes to “Morning”, and of those what noor did.",
    );
    const box = entry("box.enrol", { actorKind: "box", actorId: RACK, actorName: "Rack at the mast" });
    expect(keptWords({ by: RACK, thing: null }, trail([box]))).toBe("Only what The box “Rack at the mast” did.");
  });

  test("with no entry to go by, the names of the reply say it, or nothing does", () => {
    expect(keptWords({ by: NOOR, thing: DAYTIME }, trail([]))).toBe(
      "Only the changes to “Daytime”, and of those what noor did.",
    );
    expect(keptWords({ by: "somebody", thing: "2026-12-25" }, trail([]))).toBe(
      "Only the changes to one thing, and of those what one person did.",
    );
  });

  test("how much shows, under the list", () => {
    const one = entry("clock.update");
    expect(shownWords(trail([one]), { before: null })).toBe("1 change");
    expect(shownWords(trail([one, one], "410"), { before: null })).toBe("2 changes, the newest first");
    expect(shownWords(trail([one, one], "380"), { before: "410" })).toBe("2 changes, older ones");
    expect(shownWords(trail([one]), { before: "410" })).toBe("1 change, the oldest");
  });

  test("the thing a row's link names", () => {
    expect(thingSaid(entry("clock.update", { entityName: "Morning" }))).toBe("“Morning”");
    expect(thingSaid(entry("schedule_hour.regenerate"))).toBe("this");
  });

  test("an empty page says why, with the way on", () => {
    expect(nothingWords(NOTHING_ASKED)).toEqual({
      title: "Nothing was changed yet",
      text: "Every change made from now on shows here.",
      go: null,
    });
    const kept: TrailAsked = { ...NOTHING_ASKED, all: true, kind: "people", by: NOOR };
    expect(nothingWords(kept)).toEqual({
      title: "No such change",
      text: "Nothing in the trail fits what the page is kept to.",
      go: { label: "Show every change", asked: { ...NOTHING_ASKED, all: true } },
    });
    expect(nothingWords({ ...kept, before: "3" })).toEqual({
      title: "Nothing older",
      text: "There are no changes before these.",
      go: { label: "Back to the newest", asked: kept },
    });
  });
});
